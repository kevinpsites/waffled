// H-01: PUT /api/persons/:id/login writes to the member's global account. An admin
// may only set credentials on an account this household created and that has no
// other membership (a child's or kiosk profile's login). Any credential change
// revokes the account's refresh tokens.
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
let jerryHousehold = ''
let kramerInJerrys = ''
let kramerHousehold = ''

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
const login = (email: string, password: string) => call('POST', '/api/auth/login', undefined, { email, password })
const addPerson = async (name: string, memberType = 'adult') =>
  json(await call('POST', '/api/persons', jerryToken, { name, memberType })).person.id as string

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
  jerryToken = json(setup).accessToken
  jerryHousehold = (await query(`select household_id from persons where name = 'Jerry'`)).rows[0].household_id

  // Kramer has his own account and household, where he is the admin, and is also a
  // member of Jerry's household through that same account.
  const { hashPassword } = await import('../src/modules/auth/auth')
  const acct = (await query(
    `insert into accounts (email, password_hash) values ('kramer@kramerica.demo', $1) returning id`,
    [hashPassword('kramerpass1')]
  )).rows[0].id
  kramerHousehold = (await query(`insert into households (name, timezone) values ('Kramerica','America/New_York') returning id`)).rows[0].id
  await query(
    `insert into persons (household_id, name, member_type, is_admin, account_id) values ($1,'Kramer','adult',true,$2)`,
    [kramerHousehold, acct]
  )
  kramerInJerrys = (await query(
    `insert into persons (household_id, name, member_type, account_id) values ($1,'Kramer','adult',$2) returning id`,
    [jerryHousehold, acct]
  )).rows[0].id
}, 60_000)

afterAll(async () => {
  await closePool?.()
  await pg?.stop()
})

describe('H-01 admin-set member login', () => {
  it("refuses to overwrite a member's global login that has another household (Jerry → Kramer)", async () => {
    const kramerSession = json(await login('kramer@kramerica.demo', 'kramerpass1'))

    const r = await call('PUT', `/api/persons/${kramerInJerrys}/login`, jerryToken, {
      email: 'kramer@kramerica.demo',
      password: 'jerry-owns-you1',
    })
    expect(r.statusCode).toBe(403)
    expect(json(r).message).toMatch(/own/i)

    expect((await login('kramer@kramerica.demo', 'jerry-owns-you1')).statusCode).toBe(401)
    expect((await login('kramer@kramerica.demo', 'kramerpass1')).statusCode).toBe(200)
    // Kramer's own session is untouched.
    expect((await call('POST', '/api/auth/refresh', undefined, { refreshToken: kramerSession.refreshToken })).statusCode).toBe(200)
  })

  it('refuses to change the email of such an account too', async () => {
    const r = await call('PUT', `/api/persons/${kramerInJerrys}/login`, jerryToken, { email: 'jerry-controls@seinfeld.demo' })
    expect(r.statusCode).toBe(403)
    const email = (await query(`select a.email from persons p join accounts a on a.id = p.account_id where p.id = $1`, [kramerInJerrys])).rows[0].email
    expect(email).toBe('kramer@kramerica.demo')
  })

  it("refuses an account this household didn't create, even with a single membership", async () => {
    // Elaine signed herself up elsewhere and was linked here; her only membership is Jerry's.
    const { hashPassword } = await import('../src/modules/auth/auth')
    const acct = (await query(
      `insert into accounts (email, password_hash) values ('elaine@pendant.demo', $1) returning id`,
      [hashPassword('elainepass1')]
    )).rows[0].id
    const elaine = (await query(
      `insert into persons (household_id, name, member_type, account_id) values ($1,'Elaine','adult',$2) returning id`,
      [jerryHousehold, acct]
    )).rows[0].id
    const r = await call('PUT', `/api/persons/${elaine}/login`, jerryToken, { email: 'elaine@pendant.demo', password: 'jerry-owns-you1' })
    expect(r.statusCode).toBe(403)
    expect((await login('elaine@pendant.demo', 'elainepass1')).statusCode).toBe(200)
  })

  it("refuses the admin's own login (that goes through account settings)", async () => {
    const jerry = (await query(`select id from persons where name = 'Jerry'`)).rows[0].id
    const r = await call('PUT', `/api/persons/${jerry}/login`, jerryToken, { email: 'jerry@seinfeld.demo', password: 'newjerrypass1' })
    expect(r.statusCode).toBe(403)
  })

  it("still lets the admin create and reset a child's login, and a reset revokes the child's sessions", async () => {
    const george = await addPerson('George', 'kid')
    expect((await call('PUT', `/api/persons/${george}/login`, jerryToken, { email: 'george@seinfeld.demo', password: 'georgepass1' })).statusCode).toBe(200)
    const session = json(await login('george@seinfeld.demo', 'georgepass1'))

    const reset = await call('PUT', `/api/persons/${george}/login`, jerryToken, { email: 'george@seinfeld.demo', password: 'georgepass2' })
    expect(reset.statusCode).toBe(200)
    expect((await login('george@seinfeld.demo', 'georgepass2')).statusCode).toBe(200)
    expect((await call('POST', '/api/auth/refresh', undefined, { refreshToken: session.refreshToken })).statusCode).toBe(401)

    // An email-only change is a credential change as well.
    const s2 = json(await login('george@seinfeld.demo', 'georgepass2'))
    expect((await call('PUT', `/api/persons/${george}/login`, jerryToken, { email: 'costanza@seinfeld.demo' })).statusCode).toBe(200)
    expect((await call('POST', '/api/auth/refresh', undefined, { refreshToken: s2.refreshToken })).statusCode).toBe(401)
  })

  it("a reset also revokes the member's API keys and connected apps", async () => {
    const kid = await addPerson('Kenny', 'teen')
    expect((await call('PUT', `/api/persons/${kid}/login`, jerryToken, { email: 'kenny@rogers.demo', password: 'kennypass1' })).statusCode).toBe(200)
    // Only admins mint keys now (security M-11); a member can still hold one from before.
    await query(
      `insert into api_keys (household_id, person_id, name, key_hash, key_prefix, scopes)
       values ($1, $2, 'mine', 'kenny-key-hash', 'waffled_kenn', '{family:read}')`,
      [jerryHousehold, kid]
    )
    await query(
      `insert into oauth_grants (household_id, person_id, client_id, client_name, redirect_uri, resource, scopes)
       values ($1, $2, 'c1', 'Claude', 'https://claude.ai/cb', 'https://w/mcp', '{family:read}')`,
      [jerryHousehold, kid]
    )

    expect((await call('PUT', `/api/persons/${kid}/login`, jerryToken, { email: 'kenny@rogers.demo', password: 'kennypass2' })).statusCode).toBe(200)
    const live = async (table: string) => (await query(`select count(*)::int n from ${table} where person_id = $1 and revoked_at is null`, [kid])).rows[0].n
    expect(await live('api_keys')).toBe(0)
    expect(await live('oauth_grants')).toBe(0)
  })

  it('refuses once a household-created login has joined another household', async () => {
    const newman = await addPerson('Newman')
    expect((await call('PUT', `/api/persons/${newman}/login`, jerryToken, { email: 'newman@usps.demo', password: 'newmanpass1' })).statusCode).toBe(200)
    const acct = (await query(`select account_id from persons where id = $1`, [newman])).rows[0].account_id
    await query(`insert into persons (household_id, name, member_type, account_id) values ($1,'Newman','adult',$2)`, [kramerHousehold, acct])

    expect((await call('PUT', `/api/persons/${newman}/login`, jerryToken, { email: 'newman@usps.demo', password: 'jerry-owns-you1' })).statusCode).toBe(403)
  })

  it("can't get around the check by removing the login and setting it again", async () => {
    const { hashPassword } = await import('../src/modules/auth/auth')
    const acct = (await query(
      `insert into accounts (email, password_hash) values ('puddy@saab.demo', $1) returning id`,
      [hashPassword('puddypass1')]
    )).rows[0].id
    const puddy = (await query(
      `insert into persons (household_id, name, member_type, account_id) values ($1,'Puddy','adult',$2) returning id`,
      [jerryHousehold, acct]
    )).rows[0].id
    expect((await call('DELETE', `/api/persons/${puddy}/login`, jerryToken)).statusCode).toBe(200)
    // The human's account survives (it isn't the household's to delete), now in no household.
    const after = await login('puddy@saab.demo', 'puddypass1')
    expect(after.statusCode).toBe(403)
    expect(json(after).message).toMatch(/any household/)
    const r = await call('PUT', `/api/persons/${puddy}/login`, jerryToken, { email: 'puddy@saab.demo', password: 'jerry-owns-you1' })
    expect(r.statusCode).toBe(409)
    expect((await login('puddy@saab.demo', 'jerry-owns-you1')).statusCode).toBe(401)

    // The way back in is an invite: signing in with no household claims it.
    expect((await call('POST', '/api/households/invites', jerryToken, { email: 'puddy@saab.demo' })).statusCode).toBe(201)
    const back = await login('puddy@saab.demo', 'puddypass1')
    expect(back.statusCode).toBe(200)
    expect(json(back).memberships.map((m: { householdId: string }) => m.householdId)).toEqual([jerryHousehold])
  })

  it('signing in with no household claims only a single, non-admin invite', async () => {
    const { hashPassword } = await import('../src/modules/auth/auth')
    const strand = async (email: string) => {
      await query(`insert into accounts (email, password_hash) values ($1, $2)`, [email, hashPassword('strandedpass1')])
    }
    const kramerToken = json(await login('kramer@kramerica.demo', 'kramerpass1')).accessToken

    await strand('bob@sacamano.demo')
    expect((await call('POST', '/api/households/invites', jerryToken, { email: 'bob@sacamano.demo', isAdmin: true })).statusCode).toBe(201)
    const bob = await login('bob@sacamano.demo', 'strandedpass1')
    expect(bob.statusCode).toBe(403)
    expect(json(bob).message).toMatch(/admin invite/i)

    await strand('joe@davola.demo')
    expect((await call('POST', '/api/households/invites', jerryToken, { email: 'joe@davola.demo' })).statusCode).toBe(201)
    expect((await call('POST', '/api/households/invites', kramerToken, { email: 'joe@davola.demo' })).statusCode).toBe(201)
    const joe = await login('joe@davola.demo', 'strandedpass1')
    expect(joe.statusCode).toBe(403)
    expect(json(joe).message).toMatch(/2 invites/)
    expect((await query(`select count(*)::int n from household_invites where lower(email) = 'joe@davola.demo' and accepted_at is not null`)).rows[0].n).toBe(0)
  })

  it('an unconfirmed login with no household is told how to get back in', async () => {
    const { hashPassword } = await import('../src/modules/auth/auth')
    await query(`insert into accounts (email, password_hash, email_verified) values ('lloyd@braun.demo', $1, false)`, [hashPassword('lloydpass1')])
    const r = await login('lloyd@braun.demo', 'lloydpass1')
    expect(r.statusCode).toBe(403)
    expect(json(r).message).toMatch(/not been confirmed/i)
    expect(json(r).message).toMatch(/admin add-member/)
  })

  it('a managed login a real person has linked SSO to is no longer the household\'s', async () => {
    const tim = await addPerson('Tim', 'teen')
    expect((await call('PUT', `/api/persons/${tim}/login`, jerryToken, { email: 'tim@whatley.demo', password: 'timpass123' })).statusCode).toBe(200)
    const acct = (await query(`select account_id from persons where id = $1`, [tim])).rows[0].account_id
    const { linkIdentity } = await import('../src/modules/households/households')
    await linkIdentity({ householdId: jerryHousehold, personId: tim, provider: 'oidc', subject: 'oidc:tim', email: 'tim@whatley.demo', emailVerified: true, accountId: acct })
    expect((await call('PUT', `/api/persons/${tim}/login`, jerryToken, { email: 'tim@whatley.demo', password: 'jerry-owns-you1' })).statusCode).toBe(403)
  })
})
