// The one reader of households.settings: always an object, fresh by household id,
// memoised for the life of a request's Tenant.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from './helpers/pg'
import { runMigrations } from '../src/migrate'
import type { Tenant } from '../src/modules/households/households'

let pg: StartedPostgreSqlContainer
let q: typeof import('../src/platform/db').query
let closePool: () => Promise<void>
let hs: typeof import('../src/platform/household-settings')
let householdId: string

const tenantOf = (id: string): Tenant => ({ sub: 's', personId: 'p', householdId: id, isAdmin: false, memberType: 'adult' })

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16').start()
  await runMigrations(pg.getConnectionUri())
  process.env.DATABASE_URL = pg.getConnectionUri()
  const db = await import('../src/platform/db')
  q = db.query
  closePool = db.closePool
  hs = await import('../src/platform/household-settings')
  householdId = (await q<{ id: string }>(`insert into households (name, timezone) values ('H', 'UTC') returning id`)).rows[0].id
})

afterAll(async () => {
  await closePool?.()
  await pg?.stop()
})

const setSettings = (v: unknown) =>
  q(`update households set settings = $2::jsonb where id = $1`, [householdId, JSON.stringify(v)])

describe('readHouseholdSettings', () => {
  it('returns the stored object', async () => {
    await setSettings({ modules: { meals: false } })
    expect(await hs.readHouseholdSettings(householdId)).toEqual({ modules: { meals: false } })
  })

  it('returns {} for a non-object or an unknown household', async () => {
    await setSettings([1, 2])
    expect(await hs.readHouseholdSettings(householdId)).toEqual({})
    expect(await hs.readHouseholdSettings('00000000-0000-4000-8000-000000000000')).toEqual({})
  })

  it('is never cached', async () => {
    await setSettings({ a: 1 })
    expect(await hs.readHouseholdSettings(householdId)).toEqual({ a: 1 })
    await setSettings({ a: 2 })
    expect(await hs.readHouseholdSettings(householdId)).toEqual({ a: 2 })
  })
})

describe('getHouseholdSettings', () => {
  it('reads once per tenant (request), so guards and the handler share one read', async () => {
    await setSettings({ a: 1 })
    const tenant = tenantOf(householdId)
    expect(await hs.getHouseholdSettings(tenant)).toEqual({ a: 1 })
    await setSettings({ a: 2 })
    expect(await hs.getHouseholdSettings(tenant)).toEqual({ a: 1 })
    expect(await hs.getHouseholdSettings(tenantOf(householdId))).toEqual({ a: 2 })
  })

  it('forgets a failed read instead of caching the rejection', async () => {
    const tenant = tenantOf('not-a-uuid')
    await expect(hs.getHouseholdSettings(tenant)).rejects.toThrow()
    tenant.householdId = householdId
    await setSettings({ a: 3 })
    expect(await hs.getHouseholdSettings(tenant)).toEqual({ a: 3 })
  })
})
