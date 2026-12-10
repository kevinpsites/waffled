// H-05: an email change is unverified (no outbound mail), so it must never let an
// account claim a household invite. Invites expire after 14 days.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from './helpers/pg'
import { randomBytes } from 'node:crypto'
import { runMigrations } from '../src/migrate'

let pg: StartedPostgreSqlContainer
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let app: any
let closePool: () => Promise<void>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let query: any

let jerryToken = ''
let kramerToken = ''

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
const login = async (email: string, password: string) => json(await call('POST', '/api/auth/login', undefined, { email, password }))
const invite = async (email: string, isAdmin = true) => {
  const r = await call('POST', '/api/households/invites', kramerToken, { email, isAdmin })
  expect(r.statusCode).toBe(201)
  return json(r).invite as { id: string; expiresAt: string }
}
const changeEmail = (token: string, email: string, currentPassword: string) =>
  call('PUT', '/api/account/email', token, { email, currentPassword })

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
  const { hashPassword } = await import('../src/modules/auth/auth')

  const setup = await call('POST', '/api/auth/setup', undefined, {
    household: { name: 'Seinfeld', timezone: 'America/New_York' },
    admin: { name: 'Jerry', email: 'jerry@seinfeld.demo', password: 'jerrypass1' },
  })
  expect(setup.statusCode).toBe(201)
  jerryToken = json(setup).accessToken

  const acct = (await query(
    `insert into accounts (email, password_hash) values ('kramer@kramerica.demo', $1) returning id`,
    [hashPassword('kramerpass1')]
  )).rows[0].id
  const hh = (await query(`insert into households (name, timezone) values ('Kramerica','America/New_York') returning id`)).rows[0].id
  await query(`insert into persons (household_id, name, member_type, is_admin, account_id) values ($1,'Kramer','adult',true,$2)`, [hh, acct])
  kramerToken = (await login('kramer@kramerica.demo', 'kramerpass1')).accessToken
}, 60_000)

afterAll(async () => {
  await closePool?.()
  await pg?.stop()
})

describe('H-05 email change vs. household invites', () => {
  it('refuses an email change to an address with a pending invite', async () => {
    await invite('grandma@example.com')
    const r = await changeEmail(jerryToken, 'GRANDMA@example.com', 'jerrypass1')
    expect(r.statusCode).toBe(409)
    expect(json(r).message).toMatch(/invite/i)
    const email = (await query(`select email from accounts where lower(email) = 'jerry@seinfeld.demo'`)).rows
    expect(email.length).toBe(1)
  })

  it('an account whose email was changed cannot see or accept an invite sent to that address later', async () => {
    expect((await changeEmail(jerryToken, 'nana@example.com', 'jerrypass1')).statusCode).toBe(200)
    const inv = await invite('nana@example.com')

    const s = await login('nana@example.com', 'jerrypass1')
    expect(s.pendingInvites).toEqual([])
    expect(json(await call('GET', '/api/auth/invites', s.accessToken)).invites).toEqual([])
    const accept = await call('POST', `/api/auth/invites/${inv.id}/accept`, s.accessToken)
    expect(accept.statusCode).toBe(403)
    const members = (await query(`select count(*)::int n from persons p join households h on h.id = p.household_id where h.name = 'Kramerica'`)).rows[0].n
    expect(members).toBe(1)
  })

  it("an admin can't move a managed login onto an invited address either", async () => {
    await invite('auntie@example.com')
    const george = json(await call('POST', '/api/persons', jerryToken, { name: 'George', memberType: 'kid' })).person.id
    expect((await call('PUT', `/api/persons/${george}/login`, jerryToken, { email: 'george@seinfeld.demo', password: 'georgepass1' })).statusCode).toBe(200)
    expect((await call('PUT', `/api/persons/${george}/login`, jerryToken, { email: 'auntie@example.com' })).statusCode).toBe(409)
  })

  it('a login an admin created (with a password) cannot claim an invite to its address', async () => {
    const puddy = json(await call('POST', '/api/persons', jerryToken, { name: 'Puddy', memberType: 'adult' })).person.id
    expect((await call('PUT', `/api/persons/${puddy}/login`, jerryToken, { email: 'aunt-maple@example.com', password: 'puddypass1' })).statusCode).toBe(200)
    const inv = await invite('aunt-maple@example.com')
    const s = await login('aunt-maple@example.com', 'puddypass1')
    expect(s.pendingInvites).toEqual([])
    expect((await call('POST', `/api/auth/invites/${inv.id}/accept`, s.accessToken)).statusCode).toBe(403)
  })

  it('invites expire after 14 days and are not matched once expired', async () => {
    const inv = await invite('cousin@example.com', false)
    const days = (new Date(inv.expiresAt).getTime() - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(13.9)
    expect(days).toBeLessThanOrEqual(14)

    // Newman's account was created with this address before the invite: a real, unchanged email.
    const { hashPassword } = await import('../src/modules/auth/auth')
    const acct = (await query(`insert into accounts (email, password_hash) values ('cousin@example.com', $1) returning id`, [hashPassword('cousinpass1')])).rows[0].id
    const hh = (await query(`select household_id from persons where name = 'Jerry'`)).rows[0].household_id
    await query(`insert into persons (household_id, name, member_type, account_id) values ($1,'Cousin','adult',$2)`, [hh, acct])
    const s = await login('cousin@example.com', 'cousinpass1')
    expect(s.pendingInvites.map((i: { id: string }) => i.id)).toEqual([inv.id])

    await query(`update household_invites set expires_at = now() - interval '1 minute' where id = $1`, [inv.id])
    expect(json(await call('GET', '/api/auth/invites', s.accessToken)).invites).toEqual([])
    expect((await call('POST', `/api/auth/invites/${inv.id}/accept`, s.accessToken)).statusCode).toBe(403)
    // An expired invite neither blocks a new one nor appears in the admin's pending list.
    expect(json(await call('GET', '/api/households/invites', kramerToken)).invites.map((i: { id: string }) => i.id)).not.toContain(inv.id)
    await invite('cousin@example.com', false)
  })

  it('a valid invite to an unchanged email is still accepted', async () => {
    const { hashPassword } = await import('../src/modules/auth/auth')
    const acct = (await query(`insert into accounts (email, password_hash) values ('elaine@pendant.demo', $1) returning id`, [hashPassword('elainepass1')])).rows[0].id
    const hh = (await query(`select household_id from persons where name = 'Jerry'`)).rows[0].household_id
    await query(`insert into persons (household_id, name, member_type, account_id) values ($1,'Elaine','adult',$2)`, [hh, acct])
    const inv = await invite('elaine@pendant.demo', false)
    const s = await login('elaine@pendant.demo', 'elainepass1')
    expect((await call('POST', `/api/auth/invites/${inv.id}/accept`, s.accessToken)).statusCode).toBe(201)
  })
})
