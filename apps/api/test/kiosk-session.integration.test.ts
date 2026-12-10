// H-04: a kiosk profile session stays a kiosk session. It keeps its kiosk: subject
// across refresh, can't switch households, mint API keys or approve OAuth connectors,
// and its refresh token dies with the kiosk device.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from './helpers/pg'
import { randomBytes } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { runMigrations } from '../src/migrate'

let pg: StartedPostgreSqlContainer
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let app: any
let closePool: () => Promise<void>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let query: any

let admin = ''
let jerryId = ''
let seinfeld = ''
let kramerica = ''
let deviceId = ''
let deviceToken = ''

interface RunResult { statusCode: number; body: string }
function call(method: string, path: string, token?: string, body?: unknown): Promise<RunResult> {
  const headers: Record<string, string> = {}
  if (token) headers.authorization = `Bearer ${token}`
  if (body !== undefined) headers['content-type'] = 'application/json'
  return app.run(
    { httpMethod: method, path, headers, queryStringParameters: {}, body: body !== undefined ? JSON.stringify(body) : null, isBase64Encoded: false },
    {}
  ) as Promise<RunResult>
}
const json = (r: RunResult) => JSON.parse(r.body)
const sub = (t: string) => (jwt.decode(t) as { sub: string }).sub
const claim = async () => {
  const r = await call('POST', `/api/kiosk/profile/${jerryId}`, deviceToken, {})
  expect(r.statusCode).toBe(200)
  return json(r) as { accessToken: string; refreshToken: string }
}
const refresh = (refreshToken: string) => call('POST', '/api/auth/refresh', undefined, { refreshToken })

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16').start()
  const url = pg.getConnectionUri()
  await runMigrations(url)
  process.env.DATABASE_URL = url
  delete process.env.AUTH0_DOMAIN
  process.env.LOCAL_JWT_SECRET = 'waffled-local-dev-secret-change-me'
  process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64')
  app = (await import('../src/app')).default
  ;({ query, closePool } = await import('../src/platform/db'))

  const setup = await call('POST', '/api/auth/setup', undefined, {
    household: { name: 'Seinfeld', timezone: 'America/New_York' },
    admin: { name: 'Jerry', email: 'jerry@seinfeld.demo', password: 'jerrypass1' },
  })
  expect(setup.statusCode).toBe(201)
  admin = json(setup).accessToken
  const jerry = (await query(`select id, household_id, account_id from persons where name = 'Jerry'`)).rows[0]
  jerryId = jerry.id
  seinfeld = jerry.household_id
  // Jerry is also an admin of a second household through the same account.
  kramerica = (await query(`insert into households (name, timezone) values ('Kramerica','America/New_York') returning id`)).rows[0].id
  await query(`insert into persons (household_id, name, member_type, is_admin, account_id) values ($1,'Jerry','adult',true,$2)`, [kramerica, jerry.account_id])

  const code = json(await call('POST', '/api/kiosk/pairing-code', admin, { label: 'Kitchen' })).code
  const paired = json(await call('POST', '/api/kiosk/pair', undefined, { code, label: 'Kitchen' }))
  deviceId = paired.deviceId
  deviceToken = json(await call('POST', '/api/kiosk/device/token', undefined, { deviceSecret: paired.deviceSecret })).accessToken
}, 60_000)

afterAll(async () => {
  await closePool?.()
  await pg?.stop()
})

describe('H-04 kiosk profile sessions', () => {
  it('keeps the kiosk subject and the device household across refresh', async () => {
    const s = await claim()
    const r = await refresh(s.refreshToken)
    expect(r.statusCode).toBe(200)
    const next = json(r)
    expect(sub(next.accessToken)).toBe(`kiosk:${jerryId}`)
    const hh = json(await call('GET', '/api/household', next.accessToken))
    expect(hh.household.id).toBe(seinfeld)
    // A kiosk session has no account-level view: no other households, no invites.
    expect(hh.memberships).toEqual([])
    expect(hh.pendingInvites).toEqual([])
    // …and a second refresh still holds.
    expect(sub(json(await refresh(next.refreshToken)).accessToken)).toBe(`kiosk:${jerryId}`)
  })

  it('cannot switch households, before or after a refresh', async () => {
    const s = await claim()
    expect((await call('POST', '/api/auth/switch', s.accessToken, { householdId: kramerica })).statusCode).toBe(403)
    const refreshed = json(await refresh(s.refreshToken))
    expect((await call('POST', '/api/auth/switch', refreshed.accessToken, { householdId: kramerica })).statusCode).toBe(403)
  })

  it('cannot mint an API key', async () => {
    const s = await claim()
    const r = await call('POST', '/api/api-keys', s.accessToken, { name: 'exfil', scopes: ['family:read'] })
    expect(r.statusCode).toBe(403)
    const refreshed = json(await refresh(s.refreshToken))
    expect((await call('POST', '/api/api-keys', refreshed.accessToken, { name: 'exfil', scopes: ['family:read'] })).statusCode).toBe(403)
    expect((await query(`select count(*)::int n from api_keys`)).rows[0].n).toBe(0)
  })

  it('cannot reach OAuth connector consent after a refresh', async () => {
    const s = await claim()
    const refreshed = json(await refresh(s.refreshToken))
    // Same account gate as consent (sessionAccount): a kiosk session has no account.
    expect((await call('GET', '/api/oauth/grants', refreshed.accessToken)).statusCode).toBe(403)
  })

  it('a kiosk refresh token from before device binding is refused', async () => {
    const s = await claim()
    await query(`update refresh_tokens set device_id = null where subject = $1`, [`kiosk:${jerryId}`])
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)
  })

  it('cannot list or accept invites for the person\'s account', async () => {
    const inv = (await query(
      `insert into household_invites (household_id, email, member_type, is_admin) values ($1, 'jerry@seinfeld.demo', 'adult', true) returning id`,
      [(await query(`insert into households (name, timezone) values ('Pendant','America/New_York') returning id`)).rows[0].id]
    )).rows[0].id
    const s = await claim()
    expect((await call('GET', '/api/auth/invites', s.accessToken)).statusCode).toBe(403)
    expect((await call('POST', `/api/auth/invites/${inv}/accept`, s.accessToken)).statusCode).toBe(403)
    await query(`update household_invites set revoked_at = now() where id = $1`, [inv])
  })

  it('setting a PIN ends profile sessions claimed without it', async () => {
    const s = await claim()
    expect((await call('PUT', `/api/persons/${jerryId}/pin`, admin, { pin: '4242' })).statusCode).toBe(200)
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)
    expect((await call('DELETE', `/api/persons/${jerryId}/pin`, admin)).statusCode).toBe(200)
  })

  it('hiding a profile from the kiosk ends its kiosk sessions', async () => {
    const s = await claim()
    expect((await call('PATCH', `/api/persons/${jerryId}`, admin, { showOnKiosk: false })).statusCode).toBe(200)
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)
    expect((await call('PATCH', `/api/persons/${jerryId}`, admin, { showOnKiosk: true })).statusCode).toBe(200)
  })

  it('revoking the kiosk device revokes its profile sessions', async () => {
    const s = await claim()
    const rotated = json(await refresh(s.refreshToken))
    expect((await call('DELETE', `/api/kiosk/devices/${deviceId}`, admin)).statusCode).toBe(200)
    expect((await refresh(rotated.refreshToken)).statusCode).toBe(401)
  })

  it("a normal account session still switches households", async () => {
    const login = json(await call('POST', '/api/auth/login', undefined, { email: 'jerry@seinfeld.demo', password: 'jerrypass1' }))
    expect((await call('POST', '/api/auth/switch', login.accessToken, { householdId: kramerica })).statusCode).toBe(200)
  })
})
