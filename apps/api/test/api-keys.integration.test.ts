// Per-user API keys: management CRUD (session-authed) + the x-api-key auth path and
// its central scope gate, against a real Postgres (Testcontainers).
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from './helpers/pg'
import jwt from 'jsonwebtoken'
import { runMigrations } from '../src/migrate'

const SECRET = 'waffled-local-dev-secret-change-me'

let pg: StartedPostgreSqlContainer
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let app: any
let closePool: () => Promise<void>

function mint(sub: string): string {
  return jwt.sign({}, SECRET, { algorithm: 'HS256', subject: sub, issuer: 'waffled-local', audience: 'waffled-api', expiresIn: '1h' })
}

function call(method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = {}
  if (token) headers.authorization = `Bearer ${token}`
  if (body !== undefined) headers['content-type'] = 'application/json'
  return app.run(
    { httpMethod: method, path, headers, queryStringParameters: {}, body: body !== undefined ? JSON.stringify(body) : null, isBase64Encoded: false },
    {}
  ) as Promise<{ statusCode: number; body: string }>
}

function keyCall(method: string, path: string, key: string, body?: unknown) {
  const headers: Record<string, string> = { 'x-api-key': key }
  if (body !== undefined) headers['content-type'] = 'application/json'
  return app.run(
    { httpMethod: method, path, headers, queryStringParameters: {}, body: body !== undefined ? JSON.stringify(body) : null, isBase64Encoded: false },
    {}
  ) as Promise<{ statusCode: number; body: string }>
}

const kevin = mint('dev|kevin')
let householdId = ''
let ownerId = ''

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16').start()
  const url = pg.getConnectionUri()
  await runMigrations(url)
  process.env.DATABASE_URL = url
  delete process.env.AUTH0_DOMAIN
  app = (await import('../src/app')).default
  closePool = (await import('../src/platform/db')).closePool

  const setup = await call('POST', '/api/auth/setup', undefined, {
    household: { name: 'Sites', timezone: 'America/Chicago' },
    admin: { name: 'Kevin', email: 'kevin@example.com', password: 'ownerpass1' },
  })
  householdId = JSON.parse(setup.body).household.id
  ownerId = JSON.parse(setup.body).person.id
  const { query } = await import('../src/platform/db')
  await query(
    `insert into identities (household_id, person_id, provider, auth0_user_id, email_verified) values ($1,$2,'password','dev|kevin',true)`,
    [householdId, ownerId]
  )
})

afterAll(async () => {
  await closePool?.()
  await pg?.stop()
})

describe('api-keys management (session)', () => {
  it('requires a session to manage keys', async () => {
    expect((await call('POST', '/api/api-keys', undefined, { name: 'x', scopes: ['lists:read'] })).statusCode).toBe(401)
  })

  it('exposes the grantable scope catalog', async () => {
    const res = await call('GET', '/api/api-keys/scopes', kevin)
    expect(res.statusCode).toBe(200)
    const resources = JSON.parse(res.body).scopes.map((s: { resource: string }) => s.resource)
    expect(resources).toEqual(expect.arrayContaining(['family', 'lists', 'chores', 'meals']))
  })

  it('validates name + scopes on create', async () => {
    expect((await call('POST', '/api/api-keys', kevin, { scopes: ['lists:read'] })).statusCode).toBe(400)
    expect((await call('POST', '/api/api-keys', kevin, { name: 'x', scopes: [] })).statusCode).toBe(400)
    expect((await call('POST', '/api/api-keys', kevin, { name: 'x', scopes: ['bogus:read'] })).statusCode).toBe(400)
    expect((await call('POST', '/api/api-keys', kevin, { name: 'x', scopes: ['family:write'] })).statusCode).toBe(400) // family is read-only
  })

  it('mints a key (secret returned once) and lists it without the secret', async () => {
    const res = await call('POST', '/api/api-keys', kevin, { name: 'Home Assistant', scopes: ['family:read', 'lists:read'] })
    expect(res.statusCode).toBe(201)
    const body = JSON.parse(res.body)
    expect(body.key).toMatch(/^waffled_/)
    expect(body.apiKey).toMatchObject({ name: 'Home Assistant', scopes: ['family:read', 'lists:read'] })
    expect(body.apiKey.prefix).toBe(body.key.slice(0, 12))

    const list = JSON.parse((await call('GET', '/api/api-keys', kevin)).body)
    expect(list.keys).toHaveLength(1)
    expect(list.keys[0]).not.toHaveProperty('key')
    expect(list.keys[0]).not.toHaveProperty('keyHash')
  })
})

// Security M-11: a key is durable access that outlives the session, so only an admin
// mints one, and a key expires unless the creator picks a date or explicitly opts into never.
describe('who may mint a key, and for how long', () => {
  const kid = mint('dev|keys-kid')
  const adult = mint('dev|keys-adult')
  beforeAll(async () => {
    const { query } = await import('../src/platform/db')
    for (const [name, type, sub] of [['Wally', 'kid', 'dev|keys-kid'], ['Kelly', 'adult', 'dev|keys-adult']]) {
      const p = await query<{ id: string }>(
        `insert into persons (household_id, name, member_type, is_admin) values ($1,$2,$3,false) returning id`,
        [householdId, name, type]
      )
      await query(
        `insert into identities (household_id, person_id, provider, auth0_user_id, email_verified) values ($1,$2,'password',$3,true)`,
        [householdId, p.rows[0].id, sub]
      )
    }
  })

  it('refuses any member who is not an admin, kid or adult', async () => {
    expect((await call('POST', '/api/api-keys', kid, { name: 'sneaky', scopes: ['family:read'] })).statusCode).toBe(403)
    expect((await call('POST', '/api/api-keys', adult, { name: 'Kelly HA', scopes: ['lists:read'] })).statusCode).toBe(403)
  })

  it('expires a key after 90 days unless a date is given', async () => {
    const dflt = JSON.parse((await call('POST', '/api/api-keys', kevin, { name: 'default', scopes: ['lists:read'] })).body).apiKey
    const days = (Date.parse(dflt.expiresAt) - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(89.9)
    expect(days).toBeLessThan(90.1)
    const in200Days = new Date(Date.now() + 200 * 86_400_000).toISOString()
    const chosen = JSON.parse((await call('POST', '/api/api-keys', kevin, { name: 'chosen', scopes: ['lists:read'], expiresAt: in200Days })).body).apiKey
    expect(chosen.expiresAt).toBe(in200Days)
    const nulled = JSON.parse((await call('POST', '/api/api-keys', kevin, { name: 'nulled', scopes: ['lists:read'], expiresAt: null })).body).apiKey
    expect(nulled.expiresAt).not.toBeNull()
  })

  it('refuses an expiry in the past or more than a year out', async () => {
    const past = await call('POST', '/api/api-keys', kevin, { name: 'past', scopes: ['lists:read'], expiresAt: '2000-01-01T00:00:00Z' })
    expect(past.statusCode).toBe(400)
    expect(JSON.parse(past.body).message).toMatch(/future/)
    const forever = await call('POST', '/api/api-keys', kevin, { name: 'forever', scopes: ['lists:read'], expiresAt: '9999-12-31T00:00:00Z' })
    expect(forever.statusCode).toBe(400)
    expect(JSON.parse(forever.body).message).toMatch(/365 days/)
  })

  it('mints a never-expiring key only on an explicit neverExpires: true', async () => {
    const res = await call('POST', '/api/api-keys', kevin, { name: 'Janet', scopes: ['lists:read'], neverExpires: true })
    expect(res.statusCode).toBe(201)
    const body = JSON.parse(res.body)
    expect(body.apiKey.expiresAt).toBeNull()
    const listed = JSON.parse((await call('GET', '/api/api-keys', kevin)).body).keys.find((k: { id: string }) => k.id === body.apiKey.id)
    expect(listed.expiresAt).toBeNull()

    const notNever = JSON.parse((await call('POST', '/api/api-keys', kevin, { name: 'not-never', scopes: ['lists:read'], neverExpires: false })).body).apiKey
    expect(notNever.expiresAt).not.toBeNull()
  })

  it('refuses neverExpires alongside a date, or as anything but a boolean', async () => {
    const both = await call('POST', '/api/api-keys', kevin, {
      name: 'both', scopes: ['lists:read'], neverExpires: true, expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    })
    expect(both.statusCode).toBe(400)
    expect(JSON.parse(both.body).message).toMatch(/neverExpires/)
    expect((await call('POST', '/api/api-keys', kevin, { name: 'str', scopes: ['lists:read'], neverExpires: 'yes' })).statusCode).toBe(400)
  })

  it('still refuses a non-admin who asks for a never-expiring key', async () => {
    expect((await call('POST', '/api/api-keys', adult, { name: 'Kelly forever', scopes: ['lists:read'], neverExpires: true })).statusCode).toBe(403)
    expect((await call('POST', '/api/api-keys', kid, { name: 'kid forever', scopes: ['lists:read'], neverExpires: true })).statusCode).toBe(403)
  })

  it('a never-expiring key keeps authenticating far in the future, until revoked', async () => {
    const created = JSON.parse((await call('POST', '/api/api-keys', kevin, { name: 'forever-agent', scopes: ['lists:read'], neverExpires: true })).body)
    // Only Date is faked: the expiry predicate runs on the Postgres clock, so this pins
    // that nothing on the Node side derives an expiry for a null expires_at.
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2046-06-01T00:00:00Z'))
      expect((await keyCall('GET', '/api/lists', created.key)).statusCode).toBe(200)
    } finally {
      vi.useRealTimers()
    }
    const { query } = await import('../src/platform/db')
    const { rows } = await query<{ ok: boolean }>(
      `select (expires_at is null or expires_at > timestamptz '2046-06-01') as ok from api_keys where id = $1`,
      [created.apiKey.id]
    )
    expect(rows[0].ok).toBe(true)

    expect((await call('DELETE', `/api/api-keys/${created.apiKey.id}`, kevin)).statusCode).toBe(204)
    expect((await keyCall('GET', '/api/lists', created.key)).statusCode).toBe(401)
  })

  it('revokes never-expiring keys when their owner stops being an admin', async () => {
    const { query } = await import('../src/platform/db')
    const p = await query<{ id: string }>(
      `insert into persons (household_id, name, member_type, is_admin) values ($1,'Bea','adult',true) returning id`,
      [householdId]
    )
    await query(
      `insert into identities (household_id, person_id, provider, auth0_user_id, email_verified) values ($1,$2,'password','dev|keys-bea',true)`,
      [householdId, p.rows[0].id]
    )
    const bea = mint('dev|keys-bea')
    const never = JSON.parse((await call('POST', '/api/api-keys', bea, { name: 'bea-forever', scopes: ['lists:read'], neverExpires: true })).body).key
    const dated = JSON.parse((await call('POST', '/api/api-keys', bea, { name: 'bea-dated', scopes: ['lists:read'] })).body).key
    expect((await keyCall('GET', '/api/lists', never)).statusCode).toBe(200)

    expect((await call('PATCH', `/api/persons/${p.rows[0].id}`, kevin, { isAdmin: false })).statusCode).toBe(200)
    expect((await keyCall('GET', '/api/lists', never)).statusCode).toBe(401)
    expect((await keyCall('GET', '/api/lists', dated)).statusCode).toBe(200)
  })

  it('revokes every key of a member whose login is removed', async () => {
    const { query } = await import('../src/platform/db')
    const p = await query<{ id: string }>(
      `insert into persons (household_id, name, member_type, is_admin) values ($1,'Cal','adult',true) returning id`,
      [householdId]
    )
    await query(
      `insert into identities (household_id, person_id, provider, auth0_user_id, email_verified) values ($1,$2,'password','dev|keys-cal',true)`,
      [householdId, p.rows[0].id]
    )
    const cal = mint('dev|keys-cal')
    const never = JSON.parse((await call('POST', '/api/api-keys', cal, { name: 'cal-forever', scopes: ['lists:read'], neverExpires: true })).body).key
    const dated = JSON.parse((await call('POST', '/api/api-keys', cal, { name: 'cal-dated', scopes: ['lists:read'] })).body).key
    expect((await keyCall('GET', '/api/lists', never)).statusCode).toBe(200)

    expect((await call('DELETE', `/api/persons/${p.rows[0].id}/login`, kevin)).statusCode).toBe(200)
    expect((await keyCall('GET', '/api/lists', never)).statusCode).toBe(401)
    expect((await keyCall('GET', '/api/lists', dated)).statusCode).toBe(401)
  })

  it('leaves keys minted before the change (no expiry) working', async () => {
    const res = JSON.parse((await call('POST', '/api/api-keys', kevin, { name: 'legacy', scopes: ['lists:read'] })).body)
    const { query } = await import('../src/platform/db')
    await query(`update api_keys set expires_at = null where id = $1`, [res.apiKey.id])
    expect((await keyCall('GET', '/api/lists', res.key)).statusCode).toBe(200)
  })
})

describe('api-key authentication + scope gate', () => {
  let readKey = '' // family:read + lists:read
  let writeKey = '' // lists:read + lists:write

  beforeAll(async () => {
    readKey = JSON.parse((await call('POST', '/api/api-keys', kevin, { name: 'reader', scopes: ['family:read', 'lists:read'] })).body).key
    writeKey = JSON.parse((await call('POST', '/api/api-keys', kevin, { name: 'writer', scopes: ['lists:read', 'lists:write'] })).body).key
  })

  it('rejects an unknown key (401)', async () => {
    expect((await keyCall('GET', '/api/household', 'waffled_not_a_real_key')).statusCode).toBe(401)
  })

  it('resolves the owner tenant on a scoped read', async () => {
    const res = await keyCall('GET', '/api/household', readKey)
    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.provisioned).toBe(true)
    expect(body.household.id).toBe(householdId)
  })

  it('allows reads within scope, denies reads outside it', async () => {
    expect((await keyCall('GET', '/api/lists', readKey)).statusCode).toBe(200)
    expect((await keyCall('GET', '/api/chores/today', readKey)).statusCode).toBe(403)
  })

  it('requires :write for mutations', async () => {
    expect((await keyCall('POST', '/api/lists', readKey, { name: 'Camping' })).statusCode).toBe(403)
    expect((await keyCall('POST', '/api/lists', writeKey, { name: 'Camping' })).statusCode).toBe(201)
  })

  it('never allows writes to a read-only resource', async () => {
    expect((await keyCall('PATCH', `/api/persons/${ownerId}`, readKey, { name: 'Kev' })).statusCode).toBe(403)
  })

  it('blocks paths not exposed to keys, including key management', async () => {
    expect((await keyCall('GET', '/api/permissions', readKey)).statusCode).toBe(403)
    expect((await keyCall('GET', '/api/api-keys', readKey)).statusCode).toBe(403)
    expect((await keyCall('POST', '/api/api-keys', readKey, { name: 'x', scopes: ['lists:read'] })).statusCode).toBe(403)
  })

  it('stops working once revoked', async () => {
    const created = JSON.parse((await call('POST', '/api/api-keys', kevin, { name: 'temp', scopes: ['lists:read'] })).body)
    const key = created.key
    expect((await keyCall('GET', '/api/lists', key)).statusCode).toBe(200)
    expect((await call('DELETE', `/api/api-keys/${created.apiKey.id}`, kevin)).statusCode).toBe(204)
    expect((await keyCall('GET', '/api/lists', key)).statusCode).toBe(401)
  })

  it('rejects an expired key', async () => {
    const created = JSON.parse((await call('POST', '/api/api-keys', kevin, { name: 'old', scopes: ['lists:read'] })).body)
    const { query } = await import('../src/platform/db')
    await query(`update api_keys set expires_at = '2000-01-01' where id = $1`, [created.apiKey.id])
    const key = created.key
    expect((await keyCall('GET', '/api/lists', key)).statusCode).toBe(401)
  })
})

// Hyphenated sibling routes (/api/chore-instances, /api/goal-lists, …) belong to a resource
// that IS in the catalog, but `pathMatches` needs a `/` boundary, so each 403'd until its
// prefix was listed. Assert on the MESSAGE: a bare 403 passes either way.
describe('hyphenated sibling routes are reachable with the right scope', () => {
  const BOGUS = '00000000-0000-4000-8000-000000000000'
  let listsRead = ''
  let listsWrite = ''
  let goalsRead = ''
  let goalsWrite = ''
  let choresRead = ''
  let choresWrite = ''

  const msg = (res: { body: string }): string => JSON.parse(res.body).message as string

  beforeAll(async () => {
    const mintKey = async (name: string, scopes: string[]): Promise<string> =>
      JSON.parse((await call('POST', '/api/api-keys', kevin, { name, scopes })).body).key as string
    listsRead = await mintKey('lists-r', ['lists:read'])
    listsWrite = await mintKey('lists-w', ['lists:write'])
    goalsRead = await mintKey('goals-r', ['goals:read'])
    goalsWrite = await mintKey('goals-w', ['goals:write'])
    choresRead = await mintKey('chores-r', ['chores:read'])
    choresWrite = await mintKey('chores-w', ['chores:write'])
  })

  it('/api/pantry-staples answers to the lists scope (not pantry)', async () => {
    expect((await keyCall('GET', '/api/pantry-staples', listsRead)).statusCode).toBe(200)

    const wrong = await keyCall('GET', '/api/pantry-staples', goalsRead)
    expect(wrong.statusCode).toBe(403)
    expect(msg(wrong)).toMatch(/missing the required scope: lists:read/)

    const denied = await keyCall('POST', '/api/pantry-staples', listsRead, { name: 'Olive oil' })
    expect(denied.statusCode).toBe(403)
    expect(msg(denied)).toMatch(/missing the required scope: lists:write/)
    expect((await keyCall('POST', '/api/pantry-staples', listsWrite, { name: 'Olive oil' })).statusCode).toBe(201)

    expect((await keyCall('DELETE', `/api/pantry-staples/${BOGUS}`, listsWrite)).statusCode).toBe(404)
  })

  it('/api/goal-lists answers to the goals scope', async () => {
    expect((await keyCall('GET', '/api/goal-lists', goalsRead)).statusCode).toBe(200)

    const denied = await keyCall('POST', '/api/goal-lists', goalsRead, { name: 'Summer' })
    expect(denied.statusCode).toBe(403)
    expect(msg(denied)).toMatch(/missing the required scope: goals:write/)
    expect((await keyCall('POST', '/api/goal-lists', goalsWrite, { name: 'Summer' })).statusCode).toBe(201)
  })

  it('/api/chore-instances answers to the chores scope', async () => {
    expect((await keyCall('GET', '/api/chore-instances/today', choresRead)).statusCode).toBe(200)
    expect((await keyCall('GET', '/api/chore-instances/awaiting', choresRead)).statusCode).toBe(200)

    const denied = await keyCall('POST', `/api/chore-instances/${BOGUS}/complete`, choresRead)
    expect(denied.statusCode).toBe(403)
    expect(msg(denied)).toMatch(/missing the required scope: chores:write/)

    expect((await keyCall('POST', `/api/chore-instances/${BOGUS}/complete`, choresWrite)).statusCode).toBe(404)
  })

  it('/api/chore-proofs answers to the chores scope (admin-owned key)', async () => {
    // adminRoute is satisfiable by a key: apiKeyTenant carries the owner person's is_admin.
    expect((await keyCall('GET', '/api/chore-proofs', choresRead)).statusCode).toBe(200)

    const denied = await keyCall('DELETE', '/api/chore-proofs', choresRead)
    expect(denied.statusCode).toBe(403)
    expect(msg(denied)).toMatch(/missing the required scope: chores:write/)
    expect((await keyCall('DELETE', '/api/chore-proofs', choresWrite)).statusCode).toBe(200)
  })
})

// Currency conversions are half of the currencies surface and sit in the same file, but only
// /api/currencies was given to the `rewards` resource — so a key could manage the
// denominations and not the rates between them.
describe('currency conversions answer to the rewards scope', () => {
  const BOGUS = '00000000-0000-4000-8000-000000000000'
  let rewardsRead = ''
  let rewardsWrite = ''
  let otherKey = '' // a key for an unrelated resource

  const msg = (res: { body: string }): string => JSON.parse(res.body).message as string

  beforeAll(async () => {
    const mintKey = async (name: string, scopes: string[]): Promise<string> =>
      JSON.parse((await call('POST', '/api/api-keys', kevin, { name, scopes })).body).key as string
    rewardsRead = await mintKey('rewards-r', ['rewards:read'])
    rewardsWrite = await mintKey('rewards-w', ['rewards:write'])
    otherKey = await mintKey('photos-r', ['photos:read'])
    await call('POST', '/api/currencies', kevin, { label: 'Bucks', symbol: '💵' })
  })

  it('reads with rewards:read and writes only with rewards:write', async () => {
    expect((await keyCall('GET', '/api/conversions', rewardsRead)).statusCode).toBe(200)

    // An unrelated key is refused for a MISSING SCOPE, not as an unexposed path.
    const wrong = await keyCall('GET', '/api/conversions', otherKey)
    expect(wrong.statusCode).toBe(403)
    expect(msg(wrong)).toMatch(/missing the required scope: rewards:read/)

    const rate = { fromCurrency: 'stars', toCurrency: 'bucks', fromAmount: 10, toAmount: 1 }
    const denied = await keyCall('POST', '/api/conversions', rewardsRead, rate)
    expect(denied.statusCode).toBe(403)
    expect(msg(denied)).toMatch(/missing the required scope: rewards:write/)

    const created = await keyCall('POST', '/api/conversions', rewardsWrite, rate)
    expect(created.statusCode).toBe(201)
    expect(JSON.parse(created.body).conversion).toMatchObject({ fromCurrency: 'stars', toCurrency: 'bucks' })

    expect((await keyCall('DELETE', `/api/conversions/${BOGUS}`, rewardsWrite)).statusCode).toBe(404)
  })
})

// ── the catalog covers every live route, or the route says why not ──────────────
// The bug above was silent because nothing tied API_SCOPES to the route table. This walks
// lambda-api's own table, so it can't drift, and fails on any route that is neither
// scope-matched nor named in a deny bucket.
//
// The buckets ship in src/modules/api-keys/api-keys.ts and the gate consults them, so these
// tests check the shipped lists rather than a copy that could drift from them. Imported
// lazily like every other src module here — the beforeAll above sets DATABASE_URL and
// clears AUTH0_DOMAIN before anything under src/ loads.
type DenyLists = typeof import('../src/modules/api-keys/api-keys')
let NEVER_KEY_REACHABLE: DenyLists['NEVER_KEY_REACHABLE'] = []
let UNSCOPED_YET: DenyLists['UNSCOPED_YET'] = []
let NOT_KEY_REACHABLE: DenyLists['NOT_KEY_REACHABLE'] = []

beforeAll(async () => {
  const m = await import('../src/modules/api-keys/api-keys')
  NEVER_KEY_REACHABLE = m.NEVER_KEY_REACHABLE
  UNSCOPED_YET = m.UNSCOPED_YET
  NOT_KEY_REACHABLE = m.NOT_KEY_REACHABLE
})

// A denied path answers 403 whether it was DECLARED denied or merely absent, so a test that
// just hits one and sees 403 passes for the wrong reason. The discriminator: the answer must
// not depend on API_SCOPES. Give a denied prefix a real scope and hold that scope — the key
// still gets the same 403, with the same AuthError name and message, because the deny list is
// checked first and is authoritative.
describe('the deny list, not mere absence, refuses a denied path', () => {
  const DENIED_PATH = '/api/permissions' // a live GET route, and a NEVER_KEY_REACHABLE prefix
  let familyRead = ''

  beforeAll(async () => {
    familyRead = JSON.parse(
      (await call('POST', '/api/api-keys', kevin, { name: 'deny-probe', scopes: ['family:read'] })).body
    ).key as string
  })

  it('refuses the path even when API_SCOPES would grant it', async () => {
    expect(NEVER_KEY_REACHABLE.some((e) => e.prefixes.includes(DENIED_PATH))).toBe(true)

    const { API_SCOPES } = await import('../src/modules/api-keys/api-keys')
    const family = API_SCOPES.find((s) => s.resource === 'family')
    if (!family) throw new Error('the family resource went missing from API_SCOPES')
    const restore = [...family.prefixes]
    family.prefixes = [...restore, DENIED_PATH] // family:read would now cover it
    try {
      const res = await keyCall('GET', DENIED_PATH, familyRead)
      // Byte-identical to the absence 403: never leak WHY a path is excluded to a key holder.
      expect(res.statusCode).toBe(403)
      expect(JSON.parse(res.body)).toEqual({
        error: 'AuthError',
        message: 'This endpoint is not available to API keys',
      })
    } finally {
      family.prefixes = restore
    }
  })
})

describe('scope catalog covers the route table', () => {
  it('leaves no live route both unscoped and unlisted', async () => {
    const { scopeForRequest } = await import('../src/modules/api-keys/api-keys')
    const { SCOPED_PER_CALL } = await import('../src/modules/api-keys/api-keys')
    const allowed = NOT_KEY_REACHABLE.flatMap((g) => g.prefixes)
    const perCall = SCOPED_PER_CALL.flatMap((g) => g.paths)
    const covered = (path: string) =>
      perCall.includes(path) || allowed.some((p) => path === p || path.startsWith(p + '/'))

    const orphans = (app.routes() as string[][])
      .map(([method, path]) => [method, path] as const)
      .filter(([method, path]) => !scopeForRequest(method, path) && !covered(path))
      .map(([method, path]) => `${method} ${path}`)

    expect(orphans).toEqual([])
  })

  // The test above passes a route with EITHER a scope OR an allowlist entry, so it cannot
  // notice an entry that has outlived its reason — one that gains a real scope drops out
  // while its entry sits here claiming a key is kept out. So assert the other direction too.
  it('has no stale allowlist entry — every listed prefix is still unscoped', async () => {
    const { scopeForRequest } = await import('../src/modules/api-keys/api-keys')
    const routes = (app.routes() as string[][]).map(([method, path]) => [method, path] as const)
    const under = (prefix: string, path: string) => path === prefix || path.startsWith(prefix + '/')

    const stale = NOT_KEY_REACHABLE.flatMap((entry) =>
      entry.prefixes
        .filter((prefix) => routes.some(([method, path]) => under(prefix, path) && scopeForRequest(method, path)))
        .map((prefix) =>
          'tracked' in entry
            ? `${prefix}: the work tracked at "${entry.tracked}" has landed and given this a scope — DELETE its entry (and the comment above it) from UNSCOPED_YET`
            : `${prefix}: now covered by API_SCOPES, so it is no longer excluded from anything — DELETE its entry from NEVER_KEY_REACHABLE`
        )
    )

    // Assert on the joined text: vitest collapses a long string inside an array to
    // "expected [ Array(1) ]", hiding the instruction this test exists to give.
    expect(stale.join('\n')).toBe('')
  })

  // A per-call path skips the central scope check, so it must be a live route that neither
  // API_SCOPES nor a deny entry also claims — either overlap would make the gate ambiguous.
  it('every per-call-scoped path is a live route claimed by nothing else', async () => {
    const { SCOPED_PER_CALL, scopeForRequest, denyForPath } = await import('../src/modules/api-keys/api-keys')
    const routes = (app.routes() as string[][]).map(([method, path]) => [method, path] as const)
    const problems = SCOPED_PER_CALL.flatMap((entry) =>
      entry.paths.flatMap((path) => {
        const out: string[] = []
        if (!routes.some(([, p]) => p === path)) out.push(`${path}: no live route — DELETE its SCOPED_PER_CALL entry`)
        if (routes.some(([m, p]) => p === path && scopeForRequest(m, p))) out.push(`${path}: also matched by an API_SCOPES prefix`)
        if (denyForPath(path)) out.push(`${path}: also on a deny list`)
        return out
      })
    )
    expect(problems.join('\n')).toBe('')
  })

  // A debt entry that doesn't say where the work lives is indistinguishable from a decision.
  it('every unscoped-yet entry names where its work is tracked', () => {
    const followable = /#\d+|docs\/[\w./-]+/
    const untracked = UNSCOPED_YET.filter((e) => !followable.test(e.tracked)).map(
      (e) =>
        `${e.prefixes.join(', ')}: tracked=${JSON.stringify(e.tracked)} — name a PR/issue (#123) or a docs/ path, or move it to NEVER_KEY_REACHABLE if it is really a decision`
    )
    expect(untracked.join('\n')).toBe('')
  })
})
