// Calendar — outbound write-back (5.4): events authored in Waffled are routed to the
// owner's write-target calendar and created/updated/deleted on Google, exercised
// against an in-process stub for the token + event write/list endpoints. Covers
// routing to a single target when a person owns several writable calendars, the
// write-target override, update + delete mirroring, local-only events (no push),
// and the push_failed → retry path via POST /api/calendar/sync.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from './helpers/pg'
import { createServer, type Server } from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { runMigrations } from '../src/migrate'

const SECRET = 'waffled-local-dev-secret-change-me'

let pg: StartedPostgreSqlContainer
let stub: Server
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let app: any
let closePool: () => Promise<void>
let kevinId = ''

// Records every event write so tests can assert which calendar received what.
let writeCalls: Array<{ method: string; calendar: string; eventId?: string }> = []
let failInsertOnce = false
let seq = 0

// The Google-side copy of each written event. PATCH merges nested objects field by
// field and a null clears a field; POST/PUT replace. Google rejects a start/end that
// ends up holding both `date` and `dateTime`.
type GoogleSide = Record<string, unknown>
const googleEvents = new Map<string, GoogleSide>()
function mergePatch(target: GoogleSide, patch: GoogleSide): GoogleSide {
  const out: GoogleSide = { ...target }
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k]
    else if (typeof v === 'object' && !Array.isArray(v) && typeof out[k] === 'object' && out[k] !== null) out[k] = mergePatch(out[k] as GoogleSide, v as GoogleSide)
    else out[k] = v
  }
  return out
}
function invalidTime(ev: GoogleSide): string | null {
  for (const key of ['start', 'end'] as const) {
    const t = (ev[key] ?? {}) as GoogleSide
    if (('date' in t) === ('dateTime' in t)) return key === 'start' ? 'Invalid start time.' : 'Invalid end time.'
  }
  return null
}
function readBody(req: import('node:http').IncomingMessage): Promise<GoogleSide | null> {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => resolve(raw ? (JSON.parse(raw) as GoogleSide) : null))
  })
}

function mint(sub: string): string {
  return jwt.sign({}, SECRET, { algorithm: 'HS256', subject: sub, issuer: 'waffled-local', audience: 'waffled-api', expiresIn: '1h' })
}

interface RunResult { statusCode: number; body: string }
function call(method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = {}
  if (token) headers.authorization = `Bearer ${token}`
  if (body !== undefined) headers['content-type'] = 'application/json'
  const [rawPath, qs] = path.split('?')
  const queryStringParameters: Record<string, string> = {}
  if (qs) for (const pair of qs.split('&')) {
    const [k, v] = pair.split('=')
    queryStringParameters[k] = decodeURIComponent(v ?? '')
  }
  return app.run(
    { httpMethod: method, path: rawPath, headers, queryStringParameters, body: body !== undefined ? JSON.stringify(body) : null, isBase64Encoded: false },
    {}
  ) as Promise<RunResult>
}

const kevin = mint('dev|kevin')

function startStub(): Promise<number> {
  return new Promise((resolve) => {
    stub = createServer(async (req, res) => {
      const u = new URL(req.url ?? '', 'http://stub')
      res.setHeader('content-type', 'application/json')
      const path = u.pathname
      const method = req.method ?? 'GET'

      if (method === 'POST' && path === '/token') {
        res.end(JSON.stringify({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3599, scope: 'openid email https://www.googleapis.com/auth/calendar', id_token: 'id-1' }))
        return
      }
      if (path === '/userinfo') {
        res.end(JSON.stringify({ sub: 'google-sub-123', email: 'kevin@example.com' }))
        return
      }
      if (path === '/users/me/calendarList') {
        res.end(JSON.stringify({ items: [
          { id: 'primary', summary: 'Kevin', primary: true, accessRole: 'owner', timeZone: 'America/Chicago', backgroundColor: '#4285F4' },
          { id: 'work@group.calendar.google.com', summary: 'Work', accessRole: 'owner', timeZone: 'America/Chicago', backgroundColor: '#0B8043' },
          { id: 'holidays@group.calendar.google.com', summary: 'Holidays', accessRole: 'reader', timeZone: 'America/Chicago', backgroundColor: '#999' },
        ] }))
        return
      }

      const m = path.match(/^\/calendars\/(.+?)\/events(?:\/(.+))?$/)
      if (m) {
        const calendar = decodeURIComponent(m[1])
        const eventId = m[2] ? decodeURIComponent(m[2]) : undefined

        if (method === 'GET') {
          // events.list (inbound, run after pushes during /api/calendar/sync)
          res.end(JSON.stringify({ items: [], nextSyncToken: 'synctok-1' }))
          return
        }
        writeCalls.push({ method, calendar, eventId })
        if (method === 'DELETE') { res.statusCode = 204; res.end(); return }
        if (method === 'POST' && failInsertOnce) { failInsertOnce = false; res.statusCode = 500; res.end('{"error":"boom"}'); return }
        const body = (await readBody(req)) ?? {}
        seq++
        const id = eventId ?? `g-evt-${seq}`
        const next = method === 'PATCH' ? mergePatch(googleEvents.get(id) ?? {}, body) : body
        const invalid = invalidTime(next)
        if (invalid) {
          res.statusCode = 400
          res.end(JSON.stringify({ error: { errors: [{ domain: 'global', reason: 'invalid', message: invalid }], code: 400, message: invalid } }))
          return
        }
        googleEvents.set(id, next)
        res.end(JSON.stringify({ id, etag: `"w${seq}"`, sequence: 0, updated: '2026-07-01T00:00:00Z' }))
        return
      }

      res.statusCode = 404
      res.end('{}')
    })
    stub.listen(0, '127.0.0.1', () => resolve((stub.address() as { port: number }).port))
  })
}

function stateFrom(url: string): string {
  return new URL(url).searchParams.get('state') ?? ''
}
async function calBySummary(summary: string) {
  const status = JSON.parse((await call('GET', '/api/calendar/google/status', kevin)).body)
  return status.calendars.find((c: { summary: string }) => c.summary === summary)
}
function writesSince(n: number) {
  return writeCalls.slice(n)
}

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16').start()
  const dbUrl = pg.getConnectionUri()
  await runMigrations(dbUrl)
  const port = await startStub()

  process.env.DATABASE_URL = dbUrl
  delete process.env.AUTH0_DOMAIN
  process.env.GOOGLE_CLIENT_ID = 'client-abc'
  process.env.GOOGLE_CLIENT_SECRET = 'secret-xyz'
  process.env.GOOGLE_CALENDAR_REDIRECT_URI = 'http://localhost:8080/auth/google/calendar/callback'
  process.env.GOOGLE_TOKEN_URL = `http://127.0.0.1:${port}/token`
  process.env.GOOGLE_USERINFO_URL = `http://127.0.0.1:${port}/userinfo`
  process.env.GOOGLE_CALENDAR_API_BASE = `http://127.0.0.1:${port}`
  process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64')

  app = (await import('../src/app')).default
  closePool = (await import('../src/platform/db')).closePool

  const query = (await import('../src/platform/db')).query
  const setup = await call('POST', '/api/auth/setup', undefined, {
    household: { name: 'Sites', timezone: 'America/Chicago' },
    admin: { name: 'Kevin', email: 'kevin@example.com', password: 'ownerpass1' },
  })
  expect(setup.statusCode).toBe(201)
  const sb = JSON.parse(setup.body)
  kevinId = sb.person.id
  // Seed an identity so the legacy mint('dev|kevin') token resolves to the owner.
  await query(
    `insert into identities (household_id, person_id, provider, auth0_user_id, email_verified) values ($1,$2,'password','dev|kevin',true)`,
    [sb.household.id, kevinId]
  )

  // Connect; primary auto-maps to Kevin. Also map the second writable calendar
  // (Work) to Kevin so he owns two writable calendars — the routing test.
  const state = stateFrom(JSON.parse((await call('POST', '/api/calendar/google/connect', kevin, {})).body).url)
  await call('GET', `/auth/google/calendar/callback?code=code-1&state=${state}`)
  const work = await calBySummary('Work')
  await call('PATCH', `/api/calendar/google/calendars/${work.id}`, kevin, { personId: kevinId })
}, 60_000)

afterAll(async () => {
  await closePool?.()
  await new Promise<void>((r) => stub?.close(() => r()))
  await pg?.stop()
})

describe('outbound write-back', () => {
  it('routes a new event to the owner’s primary (default) calendar — only one', async () => {
    const n = writeCalls.length
    const res = await call('POST', '/api/events', kevin, { title: 'Dentist', startsAt: '2026-07-02T15:00:00Z', personId: kevinId })
    expect(res.statusCode).toBe(201)
    const writes = writesSince(n)
    expect(writes).toHaveLength(1) // not duplicated across Kevin's two calendars
    expect(writes[0]).toMatchObject({ method: 'POST', calendar: 'primary' })
  })

  it('honors the write-target override (events go to Work instead)', async () => {
    const work = await calBySummary('Work')
    await call('PATCH', `/api/calendar/google/calendars/${work.id}`, kevin, { isWriteTarget: true })

    const n = writeCalls.length
    await call('POST', '/api/events', kevin, { title: 'Standup', startsAt: '2026-07-03T14:00:00Z', personId: kevinId })
    const writes = writesSince(n)
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({ method: 'POST', calendar: 'work@group.calendar.google.com' })
  })

  it('mirrors edits (PATCH) and deletes (DELETE) to Google', async () => {
    const created = JSON.parse((await call('POST', '/api/events', kevin, { title: 'Lunch', startsAt: '2026-07-04T17:00:00Z', personId: kevinId })).body).event

    let n = writeCalls.length
    await call('PATCH', `/api/events/${created.id}`, kevin, { title: 'Lunch with Kelly' })
    expect(writesSince(n)).toEqual([{ method: 'PATCH', calendar: 'work@group.calendar.google.com', eventId: expect.stringContaining('g-evt') }])

    n = writeCalls.length
    await call('DELETE', `/api/events/${created.id}`, kevin)
    expect(writesSince(n)).toEqual([{ method: 'DELETE', calendar: 'work@group.calendar.google.com', eventId: expect.stringContaining('g-evt') }])
  })

  it('does not push an event with no Google-mapped owner (stays local)', async () => {
    const n = writeCalls.length
    const res = await call('POST', '/api/events', kevin, { title: 'Private note', startsAt: '2026-07-05T12:00:00Z' })
    expect(res.statusCode).toBe(201)
    expect(writesSince(n)).toHaveLength(0)
  })

  it('retries a failed push on the next sync (push_failed → synced)', async () => {
    failInsertOnce = true
    const created = JSON.parse((await call('POST', '/api/events', kevin, { title: 'Flaky', startsAt: '2026-07-06T16:00:00Z', personId: kevinId })).body).event
    expect(created.id).toBeTruthy() // create still succeeds despite the push failing

    const { query } = await import('../src/platform/db')
    const failure = async () => (await query<{ cause: string; status: number | null; message: string }>(
      `select cause, status, message from event_push_failures where event_id = $1`, [created.id])).rows[0]
    expect(await failure()).toMatchObject({ cause: 'other', status: 500, message: expect.stringContaining('boom') })

    const n = writeCalls.length
    const sync = JSON.parse((await call('POST', '/api/calendar/sync', kevin, {})).body)
    expect(sync.pushed.created).toBe(1) // the queued event was pushed on sync
    expect(await failure()).toBeUndefined() // a successful push clears the recorded reason
    const retried = writesSince(n).filter((w) => w.method === 'POST')
    expect(retried).toHaveLength(1)
    expect(retried[0].calendar).toBe('work@group.calendar.google.com')
  })

  it('honors an explicit calendarId from the create picker (overrides the ★ target)', async () => {
    // Work is the write target, but the picker explicitly chooses primary.
    const status = JSON.parse((await call('GET', '/api/calendar/google/status', kevin)).body)
    const primaryCal = status.calendars.find((c: { isPrimary: boolean }) => c.isPrimary)
    const n = writeCalls.length
    await call('POST', '/api/events', kevin, {
      title: 'Explicit cal',
      startsAt: '2026-07-07T15:00:00Z',
      personId: kevinId,
      calendarId: primaryCal.id,
    })
    const writes = writesSince(n)
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({ method: 'POST', calendar: 'primary' })
  })

  // An event made with nobody on it has no owner calendar, so it is saved Waffled-only. Putting
  // somebody with a connected calendar on it later has to send it there.
  describe('a Waffled-only event that gains a person', () => {
    const localEvent = async (title: string, extra: Record<string, unknown> = {}) => {
      const res = await call('POST', '/api/events', kevin, { title, startsAt: '2026-07-10T15:00:00Z', ...extra })
      expect(res.statusCode).toBe(201)
      return JSON.parse(res.body).event as { id: string }
    }
    const stored = async (id: string) => {
      const { query } = await import('../src/platform/db')
      const { rows } = await query<{ calendar_id: string | null; sync_state: string; google_event_id: string | null; owner_person_id: string | null }>(
        `select calendar_id, sync_state, google_event_id, owner_person_id from events where id = $1`, [id])
      return rows[0]
    }

    it('moves to the new person’s calendar and is created on Google (REST, participants)', async () => {
      const ev = await localEvent('Piano recital')
      const n = writeCalls.length
      const res = await call('PATCH', `/api/events/${ev.id}`, kevin, { participantIds: [kevinId] })
      expect(res.statusCode).toBe(200)
      const writes = writesSince(n)
      expect(writes).toHaveLength(1)
      expect(writes[0]).toMatchObject({ method: 'POST', calendar: 'work@group.calendar.google.com' })
      const row = await stored(ev.id)
      expect(row.calendar_id).not.toBeNull()
      expect(row.sync_state).toBe('synced')
      expect(row.google_event_id).toMatch(/^g-evt/)
      expect(row.owner_person_id).toBe(kevinId)

      // From here it is an ordinary synced event: the next edit patches the Google copy.
      const m = writeCalls.length
      await call('PATCH', `/api/events/${ev.id}`, kevin, { title: 'Piano recital (moved)' })
      expect(writesSince(m)).toEqual([{ method: 'PATCH', calendar: 'work@group.calendar.google.com', eventId: row.google_event_id }])
    })

    it('moves when only person_id changes — the shape an offline edit uploads', async () => {
      const ev = await localEvent('Book fair')
      const n = writeCalls.length
      const res = await call('POST', '/api/powersync/crud', kevin, {
        ops: [{ op: 'PATCH', table: 'events', id: ev.id, data: { title: 'Book fair', person_id: kevinId } }],
      })
      expect(res.statusCode).toBe(200)
      expect(writesSince(n)).toEqual([expect.objectContaining({ method: 'POST', calendar: 'work@group.calendar.google.com' })])
      expect((await stored(ev.id)).calendar_id).not.toBeNull()
    })

    it('moves an event made offline with nobody on it, once an offline edit adds somebody', async () => {
      // Both halves through the PowerSync upload — how the iPhone and the offline web make and edit events.
      const id = randomUUID()
      const made = await call('POST', '/api/powersync/crud', kevin, {
        ops: [{ op: 'PUT', table: 'events', id, data: {
          title: 'Swim meet', starts_at: '2026-07-11T15:00:00Z', ends_at: '2026-07-11T16:00:00Z',
          all_day: 0, timezone: 'America/Chicago', person_id: null,
        } }],
      })
      expect(made.statusCode).toBe(200)
      expect((await stored(id)).calendar_id).toBeNull()

      const n = writeCalls.length
      await call('POST', '/api/powersync/crud', kevin, {
        ops: [{ op: 'PATCH', table: 'events', id, data: { person_id: kevinId } }],
      })
      expect(writesSince(n)).toEqual([expect.objectContaining({ method: 'POST', calendar: 'work@group.calendar.google.com' })])
      expect((await stored(id)).sync_state).toBe('synced')
    })

    it('stays Waffled-only when the new person has no connected calendar', async () => {
      const { query } = await import('../src/platform/db')
      const hh = await query<{ household_id: string }>(`select household_id from persons where id = $1`, [kevinId])
      const kid = await query<{ id: string }>(
        `insert into persons (household_id, name, member_type) values ($1, 'Wren', 'kid') returning id`,
        [hh.rows[0].household_id])
      const ev = await localEvent('Library day')
      const n = writeCalls.length
      await call('PATCH', `/api/events/${ev.id}`, kevin, { participantIds: [kid.rows[0].id] })
      expect(writesSince(n)).toHaveLength(0)
      expect((await stored(ev.id)).calendar_id).toBeNull()
    })

    it('keeps an explicit “Waffled only” choice made with a calendar-owning person on it', async () => {
      const ev = await localEvent('Surprise party', { personId: kevinId, calendarId: null })
      const n = writeCalls.length
      await call('PATCH', `/api/events/${ev.id}`, kevin, { participantIds: [kevinId], title: 'Surprise party!' })
      expect(writesSince(n)).toHaveLength(0)
      expect((await stored(ev.id)).calendar_id).toBeNull()
    })
  })

  it('creates a Waffled-only event when calendarId is null (no push)', async () => {
    const n = writeCalls.length
    const res = await call('POST', '/api/events', kevin, {
      title: 'Waffled only',
      startsAt: '2026-07-08T15:00:00Z',
      personId: kevinId,
      calendarId: null,
    })
    expect(res.statusCode).toBe(201)
    expect(writesSince(n)).toHaveLength(0)
  })

  // Google's PATCH merges `start`/`end` field by field, so flipping an already-synced
  // event between timed and all-day must clear the field it no longer uses.
  describe('flipping a synced event between timed and all-day', () => {
    const syncedRow = async (id: string) => {
      const { query } = await import('../src/platform/db')
      const { rows } = await query<{ sync_state: string; google_event_id: string | null }>(
        `select sync_state, google_event_id from events where id = $1`, [id])
      return rows[0]
    }

    it('timed → all-day reaches Google as a valid all-day event', async () => {
      const res = await call('POST', '/api/events', kevin, {
        title: 'Camping', startsAt: '2026-09-25T19:00:00Z', endsAt: '2026-09-25T20:00:00Z', personId: kevinId,
      })
      expect(res.statusCode).toBe(201)
      const ev = JSON.parse(res.body).event as { id: string }
      const before = await syncedRow(ev.id)
      expect(before.sync_state).toBe('synced')
      expect(googleEvents.get(before.google_event_id!)?.start).toHaveProperty('dateTime')

      const patched = await call('PATCH', `/api/events/${ev.id}`, kevin, { allDay: true, endsAt: null })
      expect(patched.statusCode).toBe(200)

      const after = await syncedRow(ev.id)
      expect(after.sync_state).toBe('synced')
      const g = googleEvents.get(after.google_event_id!)!
      expect(g.start).toEqual({ date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
      expect(g.end).toEqual({ date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
    })

    it('all-day → timed reaches Google as a valid timed event', async () => {
      const res = await call('POST', '/api/events', kevin, {
        title: 'Field day', startsAt: '2026-09-26T05:00:00Z', allDay: true, personId: kevinId,
      })
      expect(res.statusCode).toBe(201)
      const ev = JSON.parse(res.body).event as { id: string }
      const before = await syncedRow(ev.id)
      expect(before.sync_state).toBe('synced')
      expect(googleEvents.get(before.google_event_id!)?.start).toHaveProperty('date')

      const patched = await call('PATCH', `/api/events/${ev.id}`, kevin, {
        allDay: false, startsAt: '2026-09-26T15:00:00Z', endsAt: '2026-09-26T16:00:00Z',
      })
      expect(patched.statusCode).toBe(200)

      const after = await syncedRow(ev.id)
      expect(after.sync_state).toBe('synced')
      const g = googleEvents.get(after.google_event_id!)!
      expect(g.start).toEqual({ dateTime: '2026-09-26T15:00:00.000Z', timeZone: expect.any(String) })
      expect(g.end).toEqual({ dateTime: '2026-09-26T16:00:00.000Z', timeZone: expect.any(String) })
    })
  })
})
