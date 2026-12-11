// Calendar (Waffled-native events) — migration + api. Shares one PG container + app.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from './helpers/pg'
import { Client } from 'pg'
import jwt from 'jsonwebtoken'
import { runMigrations } from '../src/migrate'

const SECRET = 'waffled-local-dev-secret-change-me'

let pg: StartedPostgreSqlContainer
let url: string
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let app: any
let closePool: () => Promise<void>
let kevinId = ''
let householdId = ''
let localPersonId = ''
let foreignPersonId = ''
let localGoalId = ''
let localGoalStepId = ''
let foreignGoalId = ''
let foreignGoalStepId = ''
let foreignCalendarId = ''

function mint(sub: string): string {
  return jwt.sign({}, SECRET, {
    algorithm: 'HS256',
    subject: sub,
    issuer: 'waffled-local',
    audience: 'waffled-api',
    expiresIn: '1h',
  })
}

interface RunResult {
  statusCode: number
  body: string
}

function call(method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = {}
  if (token) headers.authorization = `Bearer ${token}`
  if (body !== undefined) headers['content-type'] = 'application/json'
  const [rawPath, qs] = path.split('?')
  const queryStringParameters: Record<string, string> = {}
  if (qs) {
    for (const pair of qs.split('&')) {
      const [k, v] = pair.split('=')
      queryStringParameters[k] = decodeURIComponent(v ?? '')
    }
  }
  return app.run(
    {
      httpMethod: method,
      path: rawPath,
      headers,
      queryStringParameters,
      body: body !== undefined ? JSON.stringify(body) : null,
      isBase64Encoded: false,
    },
    {}
  ) as Promise<RunResult>
}

const kevin = mint('dev|kevin')

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16').start()
  url = pg.getConnectionUri()
  await runMigrations(url)
  process.env.DATABASE_URL = url
  delete process.env.AUTH0_DOMAIN
  app = (await import('../src/app')).default
  closePool = (await import('../src/platform/db')).closePool
  const setup = await call('POST', '/api/auth/setup', undefined, {
    household: { name: 'Sites', timezone: 'America/Chicago' },
    admin: { name: 'Kevin', email: 'kevin@example.com', password: 'ownerpass1' },
  })
  expect(setup.statusCode).toBe(201)
  kevinId = JSON.parse(setup.body).person.id
  householdId = JSON.parse(setup.body).household.id
  // Seed an identity so the legacy mint('dev|kevin') token resolves to the owner.
  await withClient((c) =>
    c.query(
      `insert into identities (household_id, person_id, provider, auth0_user_id, email_verified) values ($1,$2,'password','dev|kevin',true)`,
      [householdId, kevinId]
    )
  )
  await withClient(async (c) => {
    localGoalId = (await c.query<{ id: string }>(
      `insert into goals (household_id, title, goal_type, tracking_mode)
       values ($1,'Local goal','checklist','shared_total') returning id`,
      [householdId]
    )).rows[0].id
    localGoalStepId = (await c.query<{ id: string }>(
      `insert into goal_steps (household_id, goal_id, label) values ($1,$2,'Local step') returning id`,
      [householdId, localGoalId]
    )).rows[0].id
    localPersonId = (await c.query<{ id: string }>(
      `insert into persons (household_id, name, member_type) values ($1,'Alex','adult') returning id`,
      [householdId]
    )).rows[0].id
    const h = await c.query<{ id: string }>(
      `insert into households (name, timezone) values ('Other events','UTC') returning id`
    )
    const foreignHouseholdId = h.rows[0].id
    const p = await c.query<{ id: string }>(
      `insert into persons (household_id, name, member_type) values ($1,'Outsider','adult') returning id`,
      [foreignHouseholdId]
    )
    foreignPersonId = p.rows[0].id
    const g = await c.query<{ id: string }>(
      `insert into goals (household_id, title, goal_type, tracking_mode)
       values ($1,'Foreign goal','checklist','shared_total') returning id`,
      [foreignHouseholdId]
    )
    foreignGoalId = g.rows[0].id
    const s = await c.query<{ id: string }>(
      `insert into goal_steps (household_id, goal_id, label) values ($1,$2,'Foreign step') returning id`,
      [foreignHouseholdId, foreignGoalId]
    )
    foreignGoalStepId = s.rows[0].id
    const a = await c.query<{ id: string }>(
      `insert into calendar_accounts
         (household_id, person_id, google_sub, refresh_token_encrypted)
       values ($1,$2,'foreign-sub','encrypted') returning id`,
      [foreignHouseholdId, foreignPersonId]
    )
    const cal = await c.query<{ id: string }>(
      `insert into calendars (household_id, account_id, person_id, google_calendar_id, summary)
       values ($1,$2,$3,'foreign-primary','Foreign calendar') returning id`,
      [foreignHouseholdId, a.rows[0].id, foreignPersonId]
    )
    foreignCalendarId = cal.rows[0].id
  })
})

afterAll(async () => {
  await closePool?.()
  await pg?.stop()
})

async function withClient<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

describe('events schema', () => {
  it('creates the events table', async () => {
    const res = await withClient((c) =>
      c.query(`select table_name from information_schema.tables where table_name='events'`)
    )
    expect(res.rowCount).toBe(1)
  })

  it('requires title/starts_at/timezone and links a person', async () => {
    await withClient(async (c) => {
      const h = await c.query<{ id: string }>(
        `insert into households (name, timezone) values ('E','UTC') returning id`
      )
      const hid = h.rows[0].id
      const p = await c.query<{ id: string }>(
        `insert into persons (household_id, name, member_type) values ($1,'Kid','kid') returning id`,
        [hid]
      )
      const ok = await c.query<{ id: string; origin: string; sync_state: string }>(
        `insert into events (household_id, title, starts_at, timezone, person_id)
         values ($1,'Swim','2026-06-08T13:30:00Z','UTC',$2) returning id, origin, sync_state`,
        [hid, p.rows[0].id]
      )
      expect(ok.rows[0].origin).toBe('manual')
      expect(ok.rows[0].sync_state).toBe('local_only')

      await expect(
        c.query(`insert into events (household_id, starts_at, timezone) values ($1, now(), 'UTC')`, [hid])
      ).rejects.toThrow() // missing title (not null)
    })
  })
})

describe('event_participants schema', () => {
  it('creates the event_participants table', async () => {
    const res = await withClient((c) =>
      c.query(`select table_name from information_schema.tables where table_name='event_participants'`)
    )
    expect(res.rowCount).toBe(1)
  })

  it('enforces one row per person per event', async () => {
    await withClient(async (c) => {
      const h = await c.query<{ id: string }>(
        `insert into households (name,timezone) values ('EP','UTC') returning id`
      )
      const hid = h.rows[0].id
      const p = await c.query<{ id: string }>(
        `insert into persons (household_id,name,member_type) values ($1,'A','adult') returning id`,
        [hid]
      )
      const e = await c.query<{ id: string }>(
        `insert into events (household_id,title,starts_at,timezone) values ($1,'X',now(),'UTC') returning id`,
        [hid]
      )
      await c.query(
        `insert into event_participants (household_id,event_id,person_id) values ($1,$2,$3)`,
        [hid, e.rows[0].id, p.rows[0].id]
      )
      await expect(
        c.query(`insert into event_participants (household_id,event_id,person_id) values ($1,$2,$3)`, [
          hid,
          e.rows[0].id,
          p.rows[0].id,
        ])
      ).rejects.toThrow()
    })
  })
})

describe('events api', () => {
  it('403s for a caller with no household', async () => {
    expect((await call('GET', '/api/events/today', mint('dev|nobody'))).statusCode).toBe(403)
  })

  it('400 without title or with a bad startsAt', async () => {
    expect((await call('POST', '/api/events', kevin, { startsAt: '2026-06-08T13:30:00Z' })).statusCode).toBe(400)
    expect((await call('POST', '/api/events', kevin, { title: 'X', startsAt: 'not-a-date' })).statusCode).toBe(400)
  })

  // Pins the route's error bodies before its body moved into createEventFromInput.
  it('keeps its create error bodies, including a bad rrule', async () => {
    const body = async (b: unknown) => JSON.parse((await call('POST', '/api/events', kevin, b)).body)
    expect(await body({ startsAt: '2026-06-08T13:30:00Z' })).toEqual({ error: 'BadRequest', message: 'title is required' })
    expect(await body({ title: 'X', startsAt: 'nope' })).toEqual({ error: 'BadRequest', message: 'startsAt must be a valid timestamp' })
    expect(await body({ title: 'X', startsAt: '2026-06-08T13:30:00Z', rrule: 'NOT A RULE' })).toEqual({
      error: 'BadRequest', message: 'rrule is not a valid RFC5545 recurrence rule',
    })
  })

  it('rejects foreign people, goals, steps, and calendars on create and update', async () => {
    const base = { title: 'Boundary event', startsAt: '2026-06-08T18:00:00Z' }
    for (const foreignRef of [
      { personId: foreignPersonId },
      { participantIds: [kevinId, foreignPersonId] },
      { goalId: foreignGoalId },
      { goalId: localGoalId, goalStepId: foreignGoalStepId },
      { calendarId: foreignCalendarId },
    ]) {
      expect((await call('POST', '/api/events', kevin, { ...base, ...foreignRef })).statusCode).toBe(404)
    }

    const created = await call('POST', '/api/events', kevin, base)
    expect(created.statusCode).toBe(201)
    const id = JSON.parse(created.body).event.id as string
    for (const foreignRef of [
      { personId: foreignPersonId },
      { participantIds: [foreignPersonId] },
      { goalId: foreignGoalId },
      { goalId: localGoalId, goalStepId: foreignGoalStepId },
    ]) {
      expect((await call('PATCH', `/api/events/${id}`, kevin, foreignRef)).statusCode).toBe(404)
    }
  })

  it('creates an event and lists it in today with the person color', async () => {
    // 13:30Z = 08:30 in America/Chicago → local date 2026-06-08
    const add = await call('POST', '/api/events', kevin, {
      title: 'Swim lessons',
      startsAt: '2026-06-08T13:30:00Z',
      personId: kevinId,
    })
    expect(add.statusCode).toBe(201)

    const today = JSON.parse((await call('GET', '/api/events/today?date=2026-06-08', kevin)).body)
    const ev = today.events.find((e: { title: string }) => e.title === 'Swim lessons')
    expect(ev).toMatchObject({ title: 'Swim lessons', personName: 'Kevin', allDay: false })
  })

  it('orders all-day events after timed ones', async () => {
    await call('POST', '/api/events', kevin, {
      title: 'Recital tickets',
      startsAt: '2026-06-08T12:00:00Z',
      allDay: true,
    })
    const events = JSON.parse((await call('GET', '/api/events/today?date=2026-06-08', kevin)).body).events
    const flags = events.map((e: { allDay: boolean }) => Number(e.allDay))
    expect(flags).toEqual([...flags].sort((a, b) => a - b)) // timed (0) before all-day (1)
  })

  it('returns events within a date range', async () => {
    const r = JSON.parse((await call('GET', '/api/events?from=2026-06-08&to=2026-06-09', kevin)).body)
    expect(r.events.some((e: { title: string }) => e.title === 'Swim lessons')).toBe(true)
  })

  // A week or month grid draws a trip that began before it, so the range has to include it. All-day
  // ends are exclusive: "Lake week" covers Jun 5–9 in Chicago, "Long weekend" Jun 5–7.
  it('returns an all-day trip that started before the range and is still on in it', async () => {
    const lake = await call('POST', '/api/events', kevin, {
      title: 'Lake week', startsAt: '2026-06-05T17:00:00Z', endsAt: '2026-06-10T17:00:00Z', allDay: true,
    })
    expect(lake.statusCode).toBe(201)
    const weekend = await call('POST', '/api/events', kevin, {
      title: 'Long weekend', startsAt: '2026-06-05T17:00:00Z', endsAt: '2026-06-08T17:00:00Z', allDay: true,
    })
    expect(weekend.statusCode).toBe(201)

    const r = JSON.parse((await call('GET', '/api/events?from=2026-06-08&to=2026-06-09', kevin)).body)
    const titles = r.events.map((e: { title: string }) => e.title)
    expect(titles).toContain('Lake week')
    expect(titles).not.toContain('Long weekend')
  })

  it('supports multiple participants (date night) and replaces them on edit', async () => {
    const kelly = JSON.parse(
      (await call('POST', '/api/persons', kevin, { name: 'Kelly', memberType: 'adult', colorHex: '#E0548B' })).body
    ).person.id

    const add = await call('POST', '/api/events', kevin, {
      title: 'Date night',
      startsAt: '2026-06-08T23:00:00Z',
      participantIds: [kevinId, kelly],
    })
    expect(add.statusCode).toBe(201)
    const id = JSON.parse(add.body).event.id

    let ev = JSON.parse((await call('GET', '/api/events/today?date=2026-06-08', kevin)).body).events.find(
      (e: { id: string }) => e.id === id
    )
    expect(ev.participants.map((p: { name: string }) => p.name).sort()).toEqual(['Kelly', 'Kevin'])
    expect(ev.personName).toBe('Kevin') // color owner = first participant

    await call('PATCH', `/api/events/${id}`, kevin, { participantIds: [kelly] })
    ev = JSON.parse((await call('GET', '/api/events/today?date=2026-06-08', kevin)).body).events.find(
      (e: { id: string }) => e.id === id
    )
    expect(ev.participants.map((p: { name: string }) => p.name)).toEqual(['Kelly'])
    expect(ev.personName).toBe('Kelly')
  })

  it('updates and deletes an event', async () => {
    const add = await call('POST', '/api/events', kevin, {
      title: 'Vet appt',
      startsAt: '2026-06-08T20:00:00Z',
    })
    const id = JSON.parse(add.body).event.id

    // edit title + assign a person
    const patched = await call('PATCH', `/api/events/${id}`, kevin, { title: 'Vet checkup', personId: kevinId })
    expect(patched.statusCode).toBe(200)
    let today = JSON.parse((await call('GET', '/api/events/today?date=2026-06-08', kevin)).body)
    const ev = today.events.find((e: { id: string }) => e.id === id)
    expect(ev).toMatchObject({ title: 'Vet checkup', personName: 'Kevin' })

    // empty patch → 400; unknown → 404
    expect((await call('PATCH', `/api/events/${id}`, kevin, {})).statusCode).toBe(400)
    expect(
      (await call('PATCH', '/api/events/00000000-0000-0000-0000-000000000000', kevin, { title: 'x' }))
        .statusCode
    ).toBe(404)

    // delete
    expect((await call('DELETE', `/api/events/${id}`, kevin)).statusCode).toBe(204)
    today = JSON.parse((await call('GET', '/api/events/today?date=2026-06-08', kevin)).body)
    expect(today.events.some((e: { id: string }) => e.id === id)).toBe(false)
    expect((await call('DELETE', `/api/events/${id}`, kevin)).statusCode).toBe(404)
  })
})

describe('recurring events api', () => {
  // The fixtures below are fixed Sep–Dec 2026 dates, and occurrences are only kept
  // PAST_MONTHS back from the JS clock (expansion.service.ts). Pin that clock (Date
  // only; timers stay real) so the series never age out of the window.
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T12:00:00Z'))
  })
  afterAll(() => {
    vi.useRealTimers()
  })

  // Sep 1 2026 is a Tuesday. Weekly, bounded so the count is deterministic.
  const WEEKLY = 'FREQ=WEEKLY;BYDAY=TU'
  let seriesId = ''

  it('rejects an invalid rrule', async () => {
    const bad = await call('POST', '/api/events', kevin, {
      title: 'Bad',
      startsAt: '2026-09-01T14:00:00Z',
      rrule: 'this-is-not-a-rule',
    })
    expect(bad.statusCode).toBe(400)
  })

  // Security M-01: this exact request once held the API for 33s and restarted the container.
  it('refuses FREQ=SECONDLY quickly, and MINUTELY or an oversized COUNT on update', async () => {
    const t0 = Date.now()
    const bad = await call('POST', '/api/events', kevin, { title: 'Flood', startsAt: '2026-09-01T14:00:00Z', rrule: 'FREQ=SECONDLY' })
    expect(bad.statusCode).toBe(400)
    expect(JSON.parse(bad.body).message).toMatch(/too often/)
    expect(Date.now() - t0).toBeLessThan(2000)
    const ok = await call('POST', '/api/events', kevin, { title: 'Calm', startsAt: '2026-09-01T15:00:00Z' })
    const id = JSON.parse(ok.body).event.id
    expect((await call('PATCH', `/api/events/${id}`, kevin, { rrule: 'FREQ=MINUTELY' })).statusCode).toBe(400)
    expect((await call('PATCH', `/api/events/${id}`, kevin, { rrule: 'FREQ=DAILY;COUNT=50000' })).statusCode).toBe(400)
  })

  // Lore review of M-01: an hourly rule starting in year 100 blocked each expansion ~30s.
  it('expands a series that started in year 100 without walking every slot since', async () => {
    const t0 = performance.now() // Date is faked in this suite
    const add = await call('POST', '/api/events', kevin, {
      title: 'Ancient', startsAt: '0100-06-01T12:00:00Z', rrule: 'FREQ=HOURLY;BYMINUTE=0,15,30,45',
    })
    expect(add.statusCode).toBe(201)
    const id = JSON.parse(add.body).event.id
    expect((await call('PATCH', `/api/events/${id}`, kevin, { title: 'Still ancient' })).statusCode).toBe(200)
    const list = await call('GET', '/api/events?from=2026-06-08&to=2026-06-09', kevin)
    expect(list.statusCode).toBe(200)
    await call('DELETE', `/api/events/${id}`, kevin)
    expect(performance.now() - t0).toBeLessThan(3000)
  })

  it('creates a weekly series and materializes its occurrences (no duplicate master row)', async () => {
    const add = await call('POST', '/api/events', kevin, {
      title: 'Soccer',
      startsAt: '2026-09-01T14:00:00Z',
      endsAt: '2026-09-01T15:00:00Z',
      participantIds: [kevinId],
      rrule: WEEKLY,
      recurrenceEndAt: '2026-09-22T23:59:59Z',
    })
    expect(add.statusCode).toBe(201)
    const master = JSON.parse(add.body).event
    seriesId = master.id
    expect(master.rrule).toBe(WEEKLY)
    expect(master.seriesId).toBe(master.id)
    expect(master.occurrenceStart).toBeNull()

    const r = JSON.parse((await call('GET', '/api/events?from=2026-09-01&to=2026-09-30', kevin)).body)
    const occ = r.events.filter((e: { seriesId: string }) => e.seriesId === seriesId)
    // Tuesdays Sep 1, 8, 15, 22
    expect(occ).toHaveLength(4)
    // each occurrence inherits master fields + carries its own slot handle
    for (const o of occ) {
      expect(o.title).toBe('Soccer')
      expect(o.rrule).toBe(WEEKLY)
      expect(o.occurrenceStart).not.toBeNull()
      expect(o.participants.map((p: { name: string }) => p.name)).toEqual(['Kevin'])
    }
    // the master itself is NOT returned as its own row (only occurrences render)
    expect(r.events.some((e: { id: string }) => e.id === seriesId)).toBe(false)
  })

  it('re-materializes occurrences when the master is edited (scope=all)', async () => {
    await call('PATCH', `/api/events/${seriesId}`, kevin, { title: 'Soccer practice' })
    const r = JSON.parse((await call('GET', '/api/events?from=2026-09-01&to=2026-09-30', kevin)).body)
    const occ = r.events.filter((e: { seriesId: string }) => e.seriesId === seriesId)
    expect(occ).toHaveLength(4)
    expect(occ.every((o: { title: string }) => o.title === 'Soccer practice')).toBe(true)
  })

  // Fresh series per edit-scope test (Oct/Nov 2026) to avoid cross-test coupling.
  interface Occ {
    id: string
    seriesId: string
    occurrenceStart: string
    startsAt: string
    endsAt: string | null
    title: string
    description: string | null
    location: string | null
    allDay: boolean
    isCountdown: boolean
    goalId: string | null
    goalStepId: string | null
    participants: Array<{ id: string; name: string }>
  }
  async function makeWeekly(
    title: string,
    firstTueIso: string,
    endIso: string,
    extra: Record<string, unknown> = {}
  ): Promise<string> {
    const add = await call('POST', '/api/events', kevin, {
      title,
      startsAt: firstTueIso,
      endsAt: null,
      rrule: 'FREQ=WEEKLY;BYDAY=TU',
      recurrenceEndAt: endIso,
      ...extra,
    })
    return JSON.parse(add.body).event.id
  }
  const list = async (sid: string, from: string, to: string): Promise<Occ[]> => {
    const r = JSON.parse((await call('GET', `/api/events?from=${from}&to=${to}`, kevin)).body)
    return r.events.filter((e: Occ) => e.seriesId === sid).sort((a: Occ, b: Occ) => a.startsAt.localeCompare(b.startsAt))
  }

  it('scope=this edits a single occurrence without touching its siblings', async () => {
    const sid = await makeWeekly('Yoga', '2026-10-06T14:00:00Z', '2026-10-27T23:59:59Z', {
      description: 'Weekly class',
      location: 'Studio',
    }) // Oct 6,13,20,27
    const before = await list(sid, '2026-10-01', '2026-10-31')
    expect(before).toHaveLength(4)
    const target = before[1] // Oct 13
    const resp = await call('PATCH', `/api/events/${sid}`, kevin, {
      scope: 'this',
      occurrenceStart: target.occurrenceStart,
      title: 'Yoga (special)',
      description: 'Bring a yoga block',
      location: null,
      startsAt: '2026-10-13T16:00:00Z', // moved +2h
    })
    expect(resp.statusCode).toBe(200)
    const after = await list(sid, '2026-10-01', '2026-10-31')
    expect(after).toHaveLength(4)
    const moved = after.find((o) => o.occurrenceStart === target.occurrenceStart)!
    expect(moved.startsAt).toBe('2026-10-13T16:00:00.000Z')
    expect(moved.title).toBe('Yoga (special)')
    expect(moved.description).toBe('Bring a yoga block')
    expect(moved.location).toBeNull()
    // siblings unchanged
    expect(after.filter((o) => o.title === 'Yoga')).toHaveLength(3)
    expect(after.filter((o) => o.title === 'Yoga').every((o) => o.location === 'Studio')).toBe(true)
  })

  it('scope=this rejects series-only fields instead of silently ignoring them', async () => {
    const sid = await makeWeekly('Run club', '2026-12-01T14:00:00Z', '2026-12-22T23:59:59Z', {
      participantIds: [kevinId],
    })
    const target = (await list(sid, '2026-12-01', '2026-12-31'))[1]
    const resp = await call('PATCH', `/api/events/${sid}`, kevin, {
      scope: 'this',
      occurrenceStart: target.occurrenceStart,
      title: 'Run club special',
      allDay: true,
      isCountdown: true,
      personId: localPersonId,
      participantIds: [localPersonId],
      goalId: localGoalId,
      goalStepId: localGoalStepId,
      rrule: 'FREQ=DAILY',
      recurrenceEndAt: null,
    })

    expect(resp.statusCode).toBe(400)
    expect(JSON.parse(resp.body)).toEqual({
      error: 'UnsupportedOccurrenceFields',
      message: 'scope=this cannot update fields that belong to the recurring series',
      fields: ['allDay', 'goalId', 'goalStepId', 'isCountdown', 'participantIds', 'personId', 'recurrenceEndAt', 'rrule'],
    })
  })

  it('scope=this delete cancels a single occurrence', async () => {
    const sid = await makeWeekly('Piano', '2026-11-03T14:00:00Z', '2026-11-24T23:59:59Z') // Nov 3,10,17,24
    const before = await list(sid, '2026-11-01', '2026-11-30')
    expect(before).toHaveLength(4)
    const drop = before[2] // Nov 17
    const del = await call('DELETE', `/api/events/${sid}?scope=this&occurrenceStart=${encodeURIComponent(drop.occurrenceStart)}`, kevin)
    expect(del.statusCode).toBe(204)
    const after = await list(sid, '2026-11-01', '2026-11-30')
    expect(after).toHaveLength(3)
    expect(after.some((o) => o.occurrenceStart === drop.occurrenceStart)).toBe(false)
  })

  it('scope=all preserves earlier occurrences when changing the series time', async () => {
    const sid = await makeWeekly('Practice', '2026-10-06T14:00:00Z', '2026-10-27T23:59:59Z', {
      endsAt: '2026-10-06T15:00:00Z',
    })
    const before = await list(sid, '2026-10-01', '2026-10-31')
    expect(before).toHaveLength(4)
    const selected = before[2]

    const resp = await call('PATCH', `/api/events/${sid}`, kevin, {
      scope: 'all',
      occurrenceStart: selected.occurrenceStart,
      title: 'Practice (later)',
      startsAt: '2026-10-20T16:00:00Z',
      endsAt: '2026-10-20T17:00:00Z',
    })
    expect(resp.statusCode).toBe(200)

    const after = await list(sid, '2026-10-01', '2026-10-31')
    expect(after.map((o) => o.startsAt)).toEqual([
      '2026-10-06T16:00:00.000Z',
      '2026-10-13T16:00:00.000Z',
      '2026-10-20T16:00:00.000Z',
      '2026-10-27T16:00:00.000Z',
    ])
    expect(after.map((o) => o.endsAt)).toEqual([
      '2026-10-06T17:00:00.000Z',
      '2026-10-13T17:00:00.000Z',
      '2026-10-20T17:00:00.000Z',
      '2026-10-27T17:00:00.000Z',
    ])
    expect(after.every((o) => o.title === 'Practice (later)')).toBe(true)
  })

  it('scope=following splits the series and applies every editable series field', async () => {
    const sid = await makeWeekly('Standup', '2026-10-06T14:00:00Z', '2026-10-27T23:59:59Z', {
      participantIds: [kevinId],
    })
    const before = await list(sid, '2026-10-01', '2026-10-31')
    const splitAt = before[2] // Oct 20 — this and following change
    const resp = await call('PATCH', `/api/events/${sid}`, kevin, {
      scope: 'following',
      occurrenceStart: splitAt.occurrenceStart,
      title: 'Standup (new format)',
      description: 'Bring an update',
      location: 'Library',
      startsAt: '2026-10-20T12:00:00Z',
      endsAt: null,
      allDay: true,
      isCountdown: true,
      personId: localPersonId,
      participantIds: [localPersonId],
      goalId: localGoalId,
      goalStepId: localGoalStepId,
      rrule: 'FREQ=DAILY;COUNT=2',
      recurrenceEndAt: null,
    })
    expect(resp.statusCode).toBe(200)
    const master = JSON.parse(resp.body).event
    const newSeriesId = master.id
    expect(newSeriesId).not.toBe(sid)
    expect(master).toMatchObject({
      title: 'Standup (new format)',
      description: 'Bring an update',
      location: 'Library',
      allDay: true,
      isCountdown: true,
      personId: localPersonId,
      goalId: localGoalId,
      goalStepId: localGoalStepId,
      rrule: 'FREQ=DAILY;COUNT=2',
      recurrenceEndAt: null,
    })

    const all = JSON.parse((await call('GET', '/api/events?from=2026-10-01&to=2026-10-31', kevin)).body).events as Occ[]
    const old = all.filter((e) => e.seriesId === sid).sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    const fresh = all.filter((e) => e.seriesId === newSeriesId).sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    // Original keeps Oct 6, 13; the replacement cadence starts at the split point.
    expect(old.map((o) => o.startsAt)).toEqual(['2026-10-06T14:00:00.000Z', '2026-10-13T14:00:00.000Z'])
    expect(old.every((o) => o.title === 'Standup')).toBe(true)
    expect(fresh.map((o) => o.startsAt)).toEqual(['2026-10-20T12:00:00.000Z', '2026-10-21T12:00:00.000Z'])
    expect(fresh.every((o) => o.title === 'Standup (new format)')).toBe(true)
    expect(fresh.every((o) => o.allDay && o.isCountdown)).toBe(true)
    expect(fresh.every((o) => o.goalId === localGoalId && o.goalStepId === localGoalStepId)).toBe(true)
    expect(fresh.every((o) => o.participants.map((p) => p.name).join(',') === 'Alex')).toBe(true)
  })

  it('scope=following delete drops the occurrence and everything after it', async () => {
    const sid = await makeWeekly('Cleanup', '2026-11-03T14:00:00Z', '2026-11-24T23:59:59Z') // Nov 3,10,17,24
    const before = await list(sid, '2026-11-01', '2026-11-30')
    const cutoff = before[2] // Nov 17 → drop 17 & 24
    const del = await call('DELETE', `/api/events/${sid}?scope=following&occurrenceStart=${encodeURIComponent(cutoff.occurrenceStart)}`, kevin)
    expect(del.statusCode).toBe(204)
    const after = await list(sid, '2026-11-01', '2026-11-30')
    expect(after.map((o) => o.startsAt)).toEqual(['2026-11-03T14:00:00.000Z', '2026-11-10T14:00:00.000Z'])
  })
})

// An event that ends before it starts renders as a negative-length block and sorts
// nonsensically on every surface. Refuse it at the API, because the clients each
// reach events by a different route (REST, the PowerSync upload sink, quick-add) —
// see the CRUD sink's own coverage for the offline path.
describe('event times: endsAt must be after startsAt', () => {
  const at = (h: number) => `2027-03-04T${String(h).padStart(2, '0')}:00:00.000Z`

  async function makeEvent(body: Record<string, unknown>): Promise<string> {
    const r = await call('POST', '/api/events', kevin, { title: 'Timed', startsAt: at(9), endsAt: at(10), ...body })
    expect(r.statusCode).toBe(201)
    return JSON.parse(r.body).event.id
  }

  it('refuses a create whose end precedes its start', async () => {
    const r = await call('POST', '/api/events', kevin, { title: 'Backwards', startsAt: at(10), endsAt: at(9) })
    expect(r.statusCode).toBe(400)
    expect(JSON.parse(r.body)).toMatchObject({ error: 'BadRequest', message: 'endsAt must be after startsAt' })
  })

  it('refuses a zero-length timed create', async () => {
    const r = await call('POST', '/api/events', kevin, { title: 'Instant', startsAt: at(10), endsAt: at(10) })
    expect(r.statusCode).toBe(400)
  })

  it('refuses a patch that moves both ends into the wrong order', async () => {
    const id = await makeEvent({})
    const r = await call('PATCH', `/api/events/${id}`, kevin, { startsAt: at(14), endsAt: at(13) })
    expect(r.statusCode).toBe(400)
    expect(JSON.parse(r.body).message).toBe('endsAt must be after startsAt')
  })

  // The case the fork's version misses: with no startsAt in the patch there is
  // nothing to compare against unless you go and read the stored one.
  it('compares a patch that carries only endsAt against the STORED startsAt', async () => {
    const id = await makeEvent({})
    const r = await call('PATCH', `/api/events/${id}`, kevin, { endsAt: at(8) })
    expect(r.statusCode).toBe(400)
    expect(JSON.parse(r.body).message).toBe('endsAt must be after startsAt')
    const kept = JSON.parse((await call('GET', `/api/events/${id}`, kevin)).body).event
    expect(kept.endsAt).toBe(at(10))
  })

  // …and the mirror image: only startsAt, pushed past the stored end.
  it('compares a patch that carries only startsAt against the STORED endsAt', async () => {
    const id = await makeEvent({})
    const r = await call('PATCH', `/api/events/${id}`, kevin, { startsAt: at(11) })
    expect(r.statusCode).toBe(400)
    expect(JSON.parse(r.body).message).toBe('endsAt must be after startsAt')
  })

  it('still allows clearing the end, and a patch that keeps the order', async () => {
    const id = await makeEvent({})
    expect((await call('PATCH', `/api/events/${id}`, kevin, { endsAt: at(12) })).statusCode).toBe(200)
    expect((await call('PATCH', `/api/events/${id}`, kevin, { endsAt: null })).statusCode).toBe(200)
    // With no stored end, moving the start alone is unconstrained.
    expect((await call('PATCH', `/api/events/${id}`, kevin, { startsAt: at(20) })).statusCode).toBe(200)
  })

  // All-day spans are day-granular and Google's all-day end is exclusive, so a
  // same-day all-day event legitimately lands on start == end.
  it('allows an all-day event that starts and ends on the same instant', async () => {
    const r = await call('POST', '/api/events', kevin, {
      title: 'Field trip', allDay: true, startsAt: at(0), endsAt: at(0),
    })
    expect(r.statusCode).toBe(201)
  })

  // Turning off all-day re-reads the SAME stored pair under the stricter timed rule,
  // so the patch has to be checked even though it carries neither timestamp.
  it('refuses turning a same-instant all-day event into a timed one', async () => {
    const r = await call('POST', '/api/events', kevin, {
      title: 'Sports day', allDay: true, startsAt: at(0), endsAt: at(0),
    })
    expect(r.statusCode).toBe(201)
    const id = JSON.parse(r.body).event.id
    expect((await call('PATCH', `/api/events/${id}`, kevin, { allDay: false })).statusCode).toBe(400)
  })

  it('still refuses an all-day event that ends before it starts', async () => {
    const r = await call('POST', '/api/events', kevin, {
      title: 'Backwards trip', allDay: true, startsAt: '2027-03-05T00:00:00.000Z', endsAt: at(0),
    })
    expect(r.statusCode).toBe(400)
  })

  it('refuses a backwards scope=this override and a backwards scope=following split', async () => {
    const add = await call('POST', '/api/events', kevin, {
      title: 'Weekly thing', startsAt: '2027-04-06T14:00:00Z', endsAt: '2027-04-06T15:00:00Z',
      rrule: 'FREQ=WEEKLY;BYDAY=TU', recurrenceEndAt: '2027-04-27T23:59:59Z',
    })
    expect(add.statusCode).toBe(201)
    const sid = JSON.parse(add.body).event.id
    const occ = JSON.parse((await call('GET', '/api/events?from=2027-04-01&to=2027-04-30', kevin)).body)
      .events.filter((e: { seriesId: string }) => e.seriesId === sid)
    const slot = occ[1].occurrenceStart

    const one = await call('PATCH', `/api/events/${sid}`, kevin, {
      scope: 'this', occurrenceStart: slot, startsAt: '2027-04-13T16:00:00Z', endsAt: '2027-04-13T15:00:00Z',
    })
    expect(one.statusCode).toBe(400)

    const following = await call('PATCH', `/api/events/${sid}`, kevin, {
      scope: 'following', occurrenceStart: slot, startsAt: '2027-04-13T16:00:00Z', endsAt: '2027-04-13T15:00:00Z',
    })
    expect(following.statusCode).toBe(400)
  })

  // A materialized event_occurrences row is not guaranteed to be there: cancelling an
  // occurrence tombstones it, and slots past the expansion horizon were never written.
  // The guard has to reconstruct the slot from the series master in that case, or a
  // one-sided patch has nothing to compare against and silently passes.
  it('compares a one-sided override against the slot even when the occurrence row is gone', async () => {
    const add = await call('POST', '/api/events', kevin, {
      title: 'Cancelled then re-edited', startsAt: '2027-05-04T14:00:00Z', endsAt: '2027-05-04T15:00:00Z',
      rrule: 'FREQ=WEEKLY;BYDAY=TU', recurrenceEndAt: '2027-05-25T23:59:59Z',
    })
    expect(add.statusCode).toBe(201)
    const sid = JSON.parse(add.body).event.id
    const occ = JSON.parse((await call('GET', '/api/events?from=2027-05-01&to=2027-05-31', kevin)).body)
      .events.filter((e: { seriesId: string }) => e.seriesId === sid)
    const slot = occ[1].occurrenceStart

    // Cancelling tombstones the row the guard used to read.
    const del = await call('DELETE', `/api/events/${sid}?scope=this&occurrenceStart=${encodeURIComponent(slot)}`, kevin)
    expect(del.statusCode).toBe(204)

    // endsAt alone, an hour before the slot starts. Nothing in the patch says when
    // that is — it has to come from the master's rule slot.
    const r = await call('PATCH', `/api/events/${sid}`, kevin, {
      scope: 'this', occurrenceStart: slot, endsAt: '2027-05-11T13:00:00Z',
    })
    expect(r.statusCode).toBe(400)
    expect(JSON.parse(r.body).message).toBe('endsAt must be after startsAt')
  })

  // The mirror failure of the same missing row: without the master to fall back on,
  // an all-day series' occurrence is judged by the stricter timed rule and a
  // legitimate same-instant all-day override is refused.
  it('keeps the all-day rule for an override whose occurrence row is gone', async () => {
    const add = await call('POST', '/api/events', kevin, {
      title: 'Weekly all-day', allDay: true,
      startsAt: '2027-06-01T00:00:00Z', endsAt: '2027-06-01T00:00:00Z',
      rrule: 'FREQ=WEEKLY;BYDAY=TU', recurrenceEndAt: '2027-06-22T23:59:59Z',
    })
    expect(add.statusCode).toBe(201)
    const sid = JSON.parse(add.body).event.id
    const occ = JSON.parse((await call('GET', '/api/events?from=2027-06-01&to=2027-06-30', kevin)).body)
      .events.filter((e: { seriesId: string }) => e.seriesId === sid)
    const slot = occ[1].occurrenceStart

    const del = await call('DELETE', `/api/events/${sid}?scope=this&occurrenceStart=${encodeURIComponent(slot)}`, kevin)
    expect(del.statusCode).toBe(204)

    const r = await call('PATCH', `/api/events/${sid}`, kevin, {
      scope: 'this', occurrenceStart: slot,
      startsAt: '2027-06-09T00:00:00Z', endsAt: '2027-06-09T00:00:00Z',
    })
    expect(r.statusCode).toBe(200)
  })
})
