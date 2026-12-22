// Pantry module CRUD + the module gate, against a real Postgres (Testcontainers).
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

const kevin = mint('dev|kevin')
let householdId = ''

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
  const ownerId = JSON.parse(setup.body).person.id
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

describe('pantry module gate', () => {
  it('403s while the module is disabled', async () => {
    expect((await call('GET', '/api/pantry', kevin)).statusCode).toBe(403)
    expect((await call('POST', '/api/pantry', kevin, { name: 'x' })).statusCode).toBe(403)
  })

  it('enables the module (admin)', async () => {
    const res = await call('PATCH', '/api/household/modules', kevin, { pantry: true })
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body).modules).toMatchObject({ pantry: true })
  })
})

describe('pantry CRUD', () => {
  let itemId = ''

  it('starts empty with the default locations + Today on', async () => {
    const res = await call('GET', '/api/pantry', kevin)
    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.items).toEqual([])
    expect(body.locations).toEqual(['Freezer', 'Fridge', 'Pantry'])
    expect(body.showOnToday).toBe(true)
  })

  it('adds an item with amount + unit + location', async () => {
    const res = await call('POST', '/api/pantry', kevin, { name: 'Ground beef', amount: '2', unit: 'lbs', location: 'Freezer', expiresOn: '2026-07-10' })
    expect(res.statusCode).toBe(201)
    const item = JSON.parse(res.body).item
    itemId = item.id
    expect(item).toMatchObject({ name: 'Ground beef', amount: '2', unit: 'lbs', location: 'Freezer', expiresOn: '2026-07-10' })
  })

  it('rejects a nameless item and a bad date (400)', async () => {
    expect((await call('POST', '/api/pantry', kevin, { amount: '1' })).statusCode).toBe(400)
    expect((await call('POST', '/api/pantry', kevin, { name: 'Eggs', expiresOn: 'soon' })).statusCode).toBe(400)
  })

  it('lists the item', async () => {
    const body = JSON.parse((await call('GET', '/api/pantry', kevin)).body)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].name).toBe('Ground beef')
  })

  it('updates an item', async () => {
    const res = await call('PATCH', `/api/pantry/${itemId}`, kevin, { amount: '1', note: 'half used' })
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body).item).toMatchObject({ amount: '1', note: 'half used', name: 'Ground beef' })
  })

  it('marks an item used up and back (soft, recoverable)', async () => {
    let res = await call('PATCH', `/api/pantry/${itemId}`, kevin, { usedUp: true })
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body).item.usedUp).toBe(true)
    // still listed (used-up is not removal)
    const body = JSON.parse((await call('GET', '/api/pantry', kevin)).body)
    expect(body.items.find((i: { id: string }) => i.id === itemId).usedUp).toBe(true)
    res = await call('PATCH', `/api/pantry/${itemId}`, kevin, { usedUp: false })
    expect(JSON.parse(res.body).item.usedUp).toBe(false)
  })

  it('sets custom locations (adds a garage freezer) via config', async () => {
    const res = await call('PUT', '/api/pantry/config', kevin, { locations: ['Freezer', 'Garage freezer', 'Fridge', 'Pantry'] })
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body).locations).toContain('Garage freezer')
    const body = JSON.parse((await call('GET', '/api/pantry', kevin)).body)
    expect(body.locations).toContain('Garage freezer')
  })

  it('toggles the Today card off via config (locations preserved)', async () => {
    const res = await call('PUT', '/api/pantry/config', kevin, { showOnToday: false })
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body).showOnToday).toBe(false)
    const body = JSON.parse((await call('GET', '/api/pantry', kevin)).body)
    expect(body.showOnToday).toBe(false)
    expect(body.locations).toContain('Garage freezer') // not clobbered
  })

  it('deletes an item (204) and it stops listing', async () => {
    expect((await call('DELETE', `/api/pantry/${itemId}`, kevin)).statusCode).toBe(204)
    expect(JSON.parse((await call('GET', '/api/pantry', kevin)).body).items).toEqual([])
  })

  it('404s deleting an unknown id', async () => {
    expect((await call('DELETE', '/api/pantry/00000000-0000-0000-0000-000000000000', kevin)).statusCode).toBe(404)
  })

  it('403s for a caller with no household', async () => {
    expect((await call('GET', '/api/pantry', mint('dev|nobody'))).statusCode).toBe(403)
  })
})

// Open Food Facts lookup + cache + snapshot. fetch is stubbed so no real network.
describe('pantry Open Food Facts integration', () => {
  const FOUND = '11111111'
  const UNKNOWN = '99999999'
  const BEAUTY = '22222222' // not in food, but in Open Beauty Facts (non-food)
  const offProduct = {
    product_name: 'Chicken Pot Pie',
    brands: "Marie Callender's",
    quantity: '2-ct family size',
    serving_size: '1 pie',
    image_front_url: 'https://img/pie.jpg',
    allergens_tags: ['en:gluten', 'en:milk', 'en:soybeans'],
    ingredients_analysis_tags: ['en:non-vegan', 'en:non-vegetarian'],
    nutriscore_grade: 'd',
    nova_group: 4,
    nutriments: { 'energy-kcal_serving': 520, proteins_serving: 13, fat_serving: 31, carbohydrates_serving: 49, sodium_serving: 0.8 },
  }
  // A non-food product carries no nutrition/allergens/serving — the normalizer must
  // tolerate that and still return name/brand/image.
  const beautyProduct = { product_name: 'Gentle Hand Soap', brands: 'Method', quantity: '354 mL', image_front_url: 'https://img/soap.jpg' }
  let fetchMock: ReturnType<typeof vi.fn>

  beforeAll(() => {
    // The stub answers per Open * Facts host so the cascade (food → beauty → …) can
    // be exercised: FOUND lives in food, BEAUTY only in Open Beauty Facts.
    const foundBody = (product: unknown) => ({ ok: true, json: async () => ({ status: 'success', result: { id: 'product_found' }, product }) })
    const notFoundBody = { ok: true, json: async () => ({ status: 'failure', result: { id: 'product_not_found' } }) }
    fetchMock = vi.fn(async (url: string) => {
      const u = String(url)
      const code = u.match(/product\/(\d+)/)?.[1] ?? ''
      if (code === FOUND && u.includes('openfoodfacts')) return foundBody(offProduct)
      if (code === BEAUTY && u.includes('openbeautyfacts')) return foundBody(beautyProduct)
      return notFoundBody
    })
    vi.stubGlobal('fetch', fetchMock)
  })
  afterAll(() => vi.unstubAllGlobals())

  it('looks up a barcode, normalizes it, and caches (no second fetch)', async () => {
    const before = fetchMock.mock.calls.length
    const r1 = await call('GET', `/api/pantry/lookup/${FOUND}`, kevin)
    expect(r1.statusCode).toBe(200)
    const p = JSON.parse(r1.body).product
    expect(p).toMatchObject({ name: 'Chicken Pot Pie', brand: "Marie Callender's", servingBasis: 'per 1 pie' })
    expect(p.nutrition).toEqual({ calories: 520, protein_g: 13, fat_g: 31, carbs_g: 49, sodium_mg: 800 })
    expect(p.allergens.sort()).toEqual(['gluten', 'milk', 'soy'])
    expect(fetchMock.mock.calls.length).toBe(before + 1)

    // Second lookup is served from cache — no new fetch.
    const r2 = await call('GET', `/api/pantry/lookup/${FOUND}`, kevin)
    expect(r2.statusCode).toBe(200)
    expect(fetchMock.mock.calls.length).toBe(before + 1)
  })

  it('404s an unknown barcode (cached not_found)', async () => {
    const r = await call('GET', `/api/pantry/lookup/${UNKNOWN}`, kevin)
    expect(r.statusCode).toBe(404)
    expect(JSON.parse(r.body).found).toBe(false)
  })

  it('falls through to a sibling database for a non-food barcode', async () => {
    const r = await call('GET', `/api/pantry/lookup/${BEAUTY}`, kevin)
    expect(r.statusCode).toBe(200)
    const p = JSON.parse(r.body).product
    // Resolved from Open Beauty Facts, with name/brand/image but no food fields.
    expect(p).toMatchObject({ name: 'Gentle Hand Soap', brand: 'Method', source: 'openbeautyfacts' })
    expect(p.nutrition).toEqual({})
    expect(p.allergens).toEqual([])
  })

  it('recalls a household-entered name for an unknown barcode on a later scan', async () => {
    const REMEMBER = '33333333' // in no database — only this household knows it
    // First scan: unknown barcode, manually named + added.
    const add = await call('POST', '/api/pantry/scan', kevin, { name: 'Costco Toilet Paper', location: 'Pantry', barcode: REMEMBER })
    expect(add.statusCode).toBe(201)
    // Re-scan: OFF still doesn't know it, but the household's own entry is recalled.
    const r = await call('GET', `/api/pantry/lookup/${REMEMBER}`, kevin)
    expect(r.statusCode).toBe(200)
    expect(JSON.parse(r.body).product).toMatchObject({ barcode: REMEMBER, name: 'Costco Toilet Paper', source: 'manual' })
  })

  it('stores the OFF snapshot on an added item', async () => {
    const res = await call('POST', '/api/pantry', kevin, {
      name: 'Chicken Pot Pie', location: 'Freezer', barcode: FOUND, brand: "Marie Callender's",
      quantityText: '2-ct family size', servingBasis: 'per 1 pie',
      nutrition: { calories: 520, protein_g: 13 }, allergens: ['gluten', 'milk', 'soy'], dietary: [], source: 'openfoodfacts',
    })
    expect(res.statusCode).toBe(201)
    const item = JSON.parse(res.body).item
    expect(item).toMatchObject({ barcode: FOUND, brand: "Marie Callender's", source: 'openfoodfacts' })
    expect(item.nutrition).toEqual({ calories: 520, protein_g: 13 })
    expect(item.allergens).toEqual(['gluten', 'milk', 'soy'])
  })

  it('round-trips the household avoid-allergen list (known keys only)', async () => {
    const res = await call('PUT', '/api/pantry/config', kevin, { avoidAllergens: ['gluten', 'bogus', 'milk'] })
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body).avoidAllergens.sort()).toEqual(['gluten', 'milk'])
    const body = JSON.parse((await call('GET', '/api/pantry', kevin)).body)
    expect(body.avoidAllergens.sort()).toEqual(['gluten', 'milk'])
  })

  it('stores a backdated added_on and round-trips the stale-months threshold', async () => {
    const it = JSON.parse((await call('POST', '/api/pantry', kevin, { name: 'Old beef', location: 'Freezer', addedOn: '2025-12-01' })).body).item
    expect(it.addedOn).toBe('2025-12-01')
    const cfg = await call('PUT', '/api/pantry/config', kevin, { staleMonths: 9 })
    expect(cfg.statusCode).toBe(200)
    expect(JSON.parse(cfg.body).staleMonths).toBe(9)
    expect(JSON.parse((await call('GET', '/api/pantry', kevin)).body).staleMonths).toBe(9)
  })

  it('round-trips the running-low threshold and per-location icons', async () => {
    const res = await call('PUT', '/api/pantry/config', kevin, { lowThreshold: 2, locationIcons: { Freezer: '🧊', Fridge: '' } })
    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.lowThreshold).toBe(2)
    expect(body.locationIcons).toEqual({ Freezer: '🧊' }) // blank dropped
    const list = JSON.parse((await call('GET', '/api/pantry', kevin)).body)
    expect(list.lowThreshold).toBe(2)
    expect(list.locationIcons).toEqual({ Freezer: '🧊' })
  })

  it('stores a per-item low_at override', async () => {
    const created = JSON.parse((await call('POST', '/api/pantry', kevin, { name: 'Olive oil', location: 'Pantry', amount: '3', lowAt: 2 })).body).item
    expect(created.lowAt).toBe(2)
    const patched = JSON.parse((await call('PATCH', `/api/pantry/${created.id}`, kevin, { lowAt: null })).body).item
    expect(patched.lowAt).toBeNull()
  })

  it('scan upserts: re-scanning a barcode increments the existing item', async () => {
    const first = await call('POST', '/api/pantry/scan', kevin, { name: 'Sparkling water', location: 'Pantry', amount: '1', barcode: '55550001' })
    expect(first.statusCode).toBe(201)
    expect(JSON.parse(first.body)).toMatchObject({ incremented: false })
    expect(JSON.parse(first.body).item.amount).toBe('1')

    const second = await call('POST', '/api/pantry/scan', kevin, { name: 'Sparkling water', location: 'Pantry', amount: '2', barcode: '55550001' })
    expect(second.statusCode).toBe(200)
    expect(JSON.parse(second.body)).toMatchObject({ incremented: true })
    expect(JSON.parse(second.body).item.amount).toBe('3')

    // No-barcode items match by name.
    await call('POST', '/api/pantry/scan', kevin, { name: 'Bananas', location: 'Pantry', amount: '4' })
    const dup = await call('POST', '/api/pantry/scan', kevin, { name: 'bananas', location: 'Pantry', amount: '1' })
    expect(JSON.parse(dup.body)).toMatchObject({ incremented: true })
    expect(JSON.parse(dup.body).item.amount).toBe('5')
  })

  // Half a bag, a quarter of a block — pantry amounts aren't always whole.
  it('scan counts up in fractions without float noise', async () => {
    const half = await call('POST', '/api/pantry/scan', kevin, { name: 'Rice', location: 'Pantry', unit: 'bag', amount: '0.5', barcode: '55550002' })
    expect(JSON.parse(half.body).item.amount).toBe('0.5')

    // A leading-dot amount is what people actually type.
    const quarter = await call('POST', '/api/pantry/scan', kevin, { name: 'Rice', location: 'Pantry', amount: '.25', barcode: '55550002' })
    expect(JSON.parse(quarter.body)).toMatchObject({ incremented: true })
    expect(JSON.parse(quarter.body).item.amount).toBe('0.75')

    const rest = await call('POST', '/api/pantry/scan', kevin, { name: 'Rice', location: 'Pantry', amount: '0.25', barcode: '55550002' })
    expect(JSON.parse(rest.body).item.amount).toBe('1')

    // 0.1 + 0.2 must not surface as 0.30000000000000004.
    await call('POST', '/api/pantry/scan', kevin, { name: 'Yeast', location: 'Pantry', amount: '0.1', barcode: '55550003' })
    const noisy = await call('POST', '/api/pantry/scan', kevin, { name: 'Yeast', location: 'Pantry', amount: '0.2', barcode: '55550003' })
    expect(JSON.parse(noisy.body).item.amount).toBe('0.3')
  })

  // The amount field is clearable on both clients, and a blank one used to parse as 0 —
  // so a re-scan reported "incremented" while moving nothing.
  it('treats a blank or junk scan amount as one', async () => {
    const first = await call('POST', '/api/pantry/scan', kevin, { name: 'Olive oil', location: 'Pantry', amount: '', barcode: '55550004' })
    expect(JSON.parse(first.body).item.amount).toBe('1')

    const second = await call('POST', '/api/pantry/scan', kevin, { name: 'Olive oil', location: 'Pantry', amount: '   ', barcode: '55550004' })
    expect(JSON.parse(second.body)).toMatchObject({ incremented: true })
    expect(JSON.parse(second.body).item.amount).toBe('2')

    const third = await call('POST', '/api/pantry/scan', kevin, { name: 'Olive oil', location: 'Pantry', amount: 'a splash', barcode: '55550004' })
    expect(JSON.parse(third.body).item.amount).toBe('3')
  })

  // Both scan sheets offer a free-text amount, so "half a bag" is a legitimate answer
  // for something you measure by eye. Coercing that to "1" on the way in throws away
  // what the person actually said; only a blank amount means "one of these".
  it('keeps a free-text amount on the first scan', async () => {
    const r = await call('POST', '/api/pantry/scan', kevin, { name: 'Flour', location: 'Pantry', amount: 'half a bag', barcode: '55550005' })
    expect(r.statusCode).toBe(201)
    expect(JSON.parse(r.body).item.amount).toBe('half a bag')

    // Blank still means one of the thing...
    const blank = await call('POST', '/api/pantry/scan', kevin, { name: 'Cornmeal', location: 'Pantry', amount: '', barcode: '55550006' })
    expect(JSON.parse(blank.body).item.amount).toBe('1')
    // ...and so does a number that isn't a positive count — you can't scan zero of
    // something, so that's a cleared field, not an answer.
    const zero = await call('POST', '/api/pantry/scan', kevin, { name: 'Semolina', location: 'Pantry', amount: '0', barcode: '55550007' })
    expect(JSON.parse(zero.body).item.amount).toBe('1')

    // The ceiling, written down: text isn't a number, so the next scan of the same
    // product can only count up from zero. Keeping it buys the first scan, not more.
    const again = await call('POST', '/api/pantry/scan', kevin, { name: 'Flour', location: 'Pantry', amount: '1', barcode: '55550005' })
    expect(JSON.parse(again.body)).toMatchObject({ incremented: true })
    expect(JSON.parse(again.body).item.amount).toBe('1')
  })

  // This endpoint exists to be hit mid-add from whichever device is in your hand, so
  // two of them landing together is the ordinary case, not a stress test. A
  // read-modify-write loses one: both read the same list and the second write wins.
  it('keeps both sections when two devices add different ones at once', async () => {
    const [a, b] = await Promise.all([
      call('POST', '/api/pantry/locations', kevin, { name: 'Beer fridge' }),
      call('POST', '/api/pantry/locations', kevin, { name: 'Chest freezer' }),
    ])
    expect([a.statusCode, b.statusCode]).toEqual([201, 201])

    const after = JSON.parse((await call('GET', '/api/pantry', kevin)).body).locations as string[]
    expect(after).toContain('Beer fridge')
    expect(after).toContain('Chest freezer')
    // ...and neither trampled the sections that were already there.
    expect(after).toContain('Pantry')
  })

  // A client looping on this endpoint shouldn't be able to grow the household row
  // without bound. Saves and restores the real list so the rest of the file is unaffected.
  it('refuses to add a section past the cap', async () => {
    const before = JSON.parse((await call('GET', '/api/pantry', kevin)).body).locations as string[]
    const full = Array.from({ length: 40 }, (_, i) => `Shelf ${i + 1}`)
    expect((await call('PUT', '/api/pantry/config', kevin, { locations: full })).statusCode).toBe(200)

    const over = await call('POST', '/api/pantry/locations', kevin, { name: 'One too many' })
    expect(over.statusCode).toBe(400)
    // Settings has to honour the same ceiling, or a household could be pushed past it
    // there and then never be able to use ＋ New again.
    const tooMany = await call('PUT', '/api/pantry/config', kevin, { locations: [...full, 'Shelf 41'] })
    expect(tooMany.statusCode).toBe(400)
    // A name already on the (full) list is still a no-op rather than an error.
    const dup = await call('POST', '/api/pantry/locations', kevin, { name: 'shelf 1' })
    expect(dup.statusCode).toBe(200)
    expect(JSON.parse(dup.body).added).toBe(false)

    expect((await call('PUT', '/api/pantry/config', kevin, { locations: before })).statusCode).toBe(200)
  })

  it('adds a new section on the fly and files an item under it', async () => {
    const before = JSON.parse((await call('GET', '/api/pantry', kevin)).body).locations as string[]
    expect(before).not.toContain('Garage shelf')

    const add = await call('POST', '/api/pantry/locations', kevin, { name: '  Garage shelf ' })
    expect(add.statusCode).toBe(201)
    const locations = JSON.parse(add.body).locations as string[]
    expect(locations).toContain('Garage shelf')
    expect(locations.slice(0, before.length)).toEqual(before) // appended, nothing clobbered

    // Adding it again (any casing) is a no-op, not a duplicate.
    const again = await call('POST', '/api/pantry/locations', kevin, { name: 'garage shelf' })
    expect(again.statusCode).toBe(200)
    expect((JSON.parse(again.body).locations as string[]).filter((l) => l.toLowerCase() === 'garage shelf')).toHaveLength(1)

    expect((await call('POST', '/api/pantry/locations', kevin, { name: '   ' })).statusCode).toBe(400)

    // An item filed there lands in the new section (not the "Other" catch-all).
    const item = JSON.parse((await call('POST', '/api/pantry', kevin, { name: 'Paper towels', location: 'Garage shelf' })).body).item
    expect(item.location).toBe('Garage shelf')
    const list = JSON.parse((await call('GET', '/api/pantry', kevin)).body)
    expect(list.locations).toContain('Garage shelf')
    expect((list.items as Array<{ name: string; location: string }>).find((i) => i.name === 'Paper towels')?.location).toBe('Garage shelf')
  })

  it("rolls a member's allergens into allergenPeople (known keys only)", async () => {
    const me = JSON.parse((await call('GET', '/api/persons', kevin)).body).persons[0]
    const upd = await call('PATCH', `/api/persons/${me.id}`, kevin, { allergens: ['gluten', 'bogus'] })
    expect(upd.statusCode).toBe(200)
    expect(JSON.parse(upd.body).person.allergens).toEqual(['gluten']) // bogus dropped
    const body = JSON.parse((await call('GET', '/api/pantry', kevin)).body)
    expect(body.allergenPeople.gluten).toContain(me.name)
  })

  let beefId = ''
  it('cook-from-pantry: finds recipes makeable from on-hand items (staple-aware)', async () => {
    const rec = await call('POST', '/api/recipes', kevin, { title: 'Taco Night', ingredients: [{ name: 'Ground beef' }, { name: 'Tortillas' }, { name: 'Salt' }] })
    expect(rec.statusCode).toBe(201)
    beefId = JSON.parse((await call('POST', '/api/pantry', kevin, { name: 'Ground Beef', location: 'Freezer' })).body).item.id
    await call('POST', '/api/pantry', kevin, { name: 'Tortillas', location: 'Pantry' })
    // Salt isn't on hand, but it's a default staple → recipe is still "makeable".
    const ck = await call('GET', '/api/pantry/cookable', kevin)
    expect(ck.statusCode).toBe(200)
    expect(JSON.parse(ck.body).ready.map((r: { title: string }) => r.title)).toContain('Taco Night')
  })

  it('cook-from-pantry: surfaces an on-hand protein as a "main" (with a recipe count)', async () => {
    // Two pork recipes; the protein ingredient (pork chops) is on hand, a side is not.
    await call('POST', '/api/recipes', kevin, { title: 'Pork & Asparagus', protein: 'pork', ingredients: [{ name: 'Pork chops' }, { name: 'Asparagus' }] })
    await call('POST', '/api/recipes', kevin, { title: 'Pork & Beans', protein: 'pork', ingredients: [{ name: 'Pork chops' }, { name: 'Beans' }] })
    await call('POST', '/api/pantry', kevin, { name: 'Pork chops', location: 'Freezer' })
    const ck = JSON.parse((await call('GET', '/api/pantry/cookable', kevin)).body)
    const pork = ck.mains.find((m: { protein: string }) => m.protein === 'pork')
    expect(pork).toBeTruthy()
    expect(pork.count).toBeGreaterThanOrEqual(2) // both pork recipes counted
  })

  it('cook-from-pantry: lists recipes that use a given item', async () => {
    const r = await call('GET', `/api/pantry/${beefId}/recipes`, kevin)
    expect(r.statusCode).toBe(200)
    expect(JSON.parse(r.body).recipes.map((x: { title: string }) => x.title)).toContain('Taco Night')
  })

  describe('cook → decrement pantry', () => {
    let recipeId = ''
    let steakId = ''
    let pepperId = ''

    it('for-recipe: matches on-hand items with a suggested action (staples skipped)', async () => {
      recipeId = JSON.parse((await call('POST', '/api/recipes', kevin, {
        title: 'Pepper Steak', ingredients: [{ name: 'Chuck steak' }, { name: 'Bell pepper' }, { name: 'Salt' }],
      })).body).recipe.id
      steakId = JSON.parse((await call('POST', '/api/pantry', kevin, { name: 'Chuck steak', amount: '3', location: 'Freezer' })).body).item.id
      pepperId = JSON.parse((await call('POST', '/api/pantry', kevin, { name: 'Bell pepper', amount: '1', location: 'Fridge' })).body).item.id
      await call('POST', '/api/pantry', kevin, { name: 'Salt', amount: '1', location: 'Pantry' })

      const res = await call('GET', `/api/pantry/for-recipe/${recipeId}`, kevin)
      expect(res.statusCode).toBe(200)
      const matches: Array<{ id: string; name: string; suggested: string; isStaple: boolean }> = JSON.parse(res.body).matches
      const byName = Object.fromEntries(matches.map((m) => [m.name, m]))
      expect(byName['Chuck steak'].suggested).toBe('decrement') // amount 3 > 1
      expect(byName['Bell pepper'].suggested).toBe('used_up') // amount 1
      expect(byName['Salt'].suggested).toBe('skip') // default staple
      expect(byName['Salt'].isStaple).toBe(true)
    })

    it('consume: decrements a countable item and uses up a single one', async () => {
      const res = await call('POST', '/api/pantry/consume', kevin, {
        items: [{ id: steakId, mode: 'decrement' }, { id: pepperId, mode: 'used_up' }],
      })
      expect(res.statusCode).toBe(200)
      const steak = JSON.parse(res.body).items.find((i: { id: string }) => i.id === steakId)
      expect(steak.amount).toBe('2') // 3 → 2
      expect(steak.usedUp).toBe(false)

      const list = JSON.parse((await call('GET', '/api/pantry', kevin)).body).items
      expect(list.find((i: { id: string }) => i.id === steakId).amount).toBe('2')
      expect(list.find((i: { id: string }) => i.id === pepperId).usedUp).toBe(true) // used up (recoverable, flagged)
    })

    it('consume: a decrement that reaches zero becomes used-up', async () => {
      const id = JSON.parse((await call('POST', '/api/pantry', kevin, { name: 'Last egg', amount: '1', location: 'Fridge' })).body).item.id
      const res = await call('POST', '/api/pantry/consume', kevin, { items: [{ id, mode: 'decrement' }] })
      expect(res.statusCode).toBe(200)
      expect(JSON.parse(res.body).items[0].usedUp).toBe(true)
    })

    it('consume: a fractional decrement keeps the remainder', async () => {
      const id = JSON.parse((await call('POST', '/api/pantry', kevin, { name: 'Butter block', amount: '1.5', unit: 'lb', location: 'Fridge' })).body).item.id
      const res = await call('POST', '/api/pantry/consume', kevin, { items: [{ id, mode: 'decrement' }] })
      const item = JSON.parse(res.body).items[0]
      expect(item.amount).toBe('0.5') // 1.5 → 0.5, still on hand
      expect(item.usedUp).toBe(false)
    })

    it('marking a recipe cooked flips the household\'s planned slot for today to cooked', async () => {
      const { query } = await import('../src/platform/db')
      const { householdToday } = await import('../src/modules/cookbook/cookbook.service')
      const today = await householdToday(householdId)
      const planId = (await query<{ id: string }>(
        `insert into meal_plans (household_id, start_date, end_date, status)
           values ($1, $2::date, $2::date, 'active') returning id`,
        [householdId, today]
      )).rows[0].id
      await query(
        `insert into meal_plan_entries (household_id, meal_plan_id, date, meal_type, recipe_id, status)
           values ($1, $2, $4::date, 'dinner', $3, 'planned')`,
        [householdId, planId, recipeId, today]
      )
      await call('POST', `/api/recipes/${recipeId}/cooked`, kevin)
      const { rows } = await query<{ status: string }>(
        `select status from meal_plan_entries where household_id = $1 and recipe_id = $2 and date = $3::date`,
        [householdId, recipeId, today]
      )
      expect(rows[0]?.status).toBe('cooked')
    })

    it('a back-dated cook leaves today\'s planned slot alone', async () => {
      const { query } = await import('../src/platform/db')
      const { householdToday } = await import('../src/modules/cookbook/cookbook.service')
      const rid = JSON.parse((await call('POST', '/api/recipes', kevin, { title: 'Back-dated stew' })).body).recipe.id
      const planId = (await query<{ id: string }>(
        `insert into meal_plans (household_id, start_date, end_date, status)
           values ($1, $2::date, $2::date, 'active') returning id`,
        [householdId, await householdToday(householdId)]
      )).rows[0].id
      await query(
        `insert into meal_plan_entries (household_id, meal_plan_id, date, meal_type, recipe_id, status)
           values ($1, $2, $4::date, 'dinner', $3, 'planned')`,
        [householdId, planId, rid, await householdToday(householdId)]
      )
      const res = await call('POST', `/api/recipes/${rid}/cooked`, kevin, { date: '2020-01-15', note: 'last time' })
      expect(res.statusCode).toBe(200)
      const { rows } = await query<{ status: string }>(
        `select status from meal_plan_entries where household_id = $1 and recipe_id = $2`,
        [householdId, rid]
      )
      expect(rows[0]?.status).toBe('planned')
    })
  })
})
