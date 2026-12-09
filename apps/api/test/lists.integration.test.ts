// Lists domain — migration + api. Shares one Postgres testcontainer + app.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from './helpers/pg'
import { Client } from 'pg'
import jwt from 'jsonwebtoken'
import { readFileSync } from 'node:fs'
import { runMigrations } from '../src/migrate'
import { localYmd } from '../src/modules/capture/tz'

const SECRET = 'waffled-local-dev-secret-change-me'

let pg: StartedPostgreSqlContainer
let url: string
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let app: any
let closePool: () => Promise<void>
let foreignPersonId = ''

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
  // lambda-api reads query params from queryStringParameters, not the path
  const [rawPath, qs] = path.split('?')
  return app.run(
    {
      httpMethod: method,
      path: rawPath,
      headers,
      queryStringParameters: qs ? Object.fromEntries(new URLSearchParams(qs)) : {},
      body: body !== undefined ? JSON.stringify(body) : null,
      isBase64Encoded: false,
    },
    {}
  ) as Promise<RunResult>
}

// Provisioned via /api/auth/setup in beforeAll (first-run onboarding).
let kevin = ''

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16').start()
  url = pg.getConnectionUri()
  await runMigrations(url)
  process.env.DATABASE_URL = url
  process.env.LOCAL_JWT_SECRET = SECRET
  delete process.env.AUTH0_DOMAIN
  app = (await import('../src/app')).default
  const db = await import('../src/platform/db')
  closePool = db.closePool
  const query = db.query

  // First-run onboarding: creates the first household + owner admin, returns a token.
  const setup = await call('POST', '/api/auth/setup', undefined, {
    household: { name: 'Sites', timezone: 'America/Chicago' },
    admin: { name: 'Kevin', email: 'kevin@example.com', password: 'ownerpass1' },
  })
  expect(setup.statusCode).toBe(201)
  kevin = JSON.parse(setup.body).accessToken

  // Second tenant for the cross-household isolation test. Setup is now locked, so
  // seed kelly's household directly; mint('dev|kelly') resolves via this identity.
  const kh = await query<{ id: string }>(`insert into households (name, timezone) values ('K','UTC') returning id`)
  const kHid = kh.rows[0].id
  const kp = await query<{ id: string }>(
    `insert into persons (household_id, name, member_type, is_admin) values ($1,'Kelly','adult',true) returning id`,
    [kHid]
  )
  const kPid = kp.rows[0].id
  foreignPersonId = kPid
  await query(
    `insert into identities (household_id, person_id, provider, auth0_user_id, email, email_verified)
     values ($1,$2,'password','dev|kelly','kelly@example.com',true)`,
    [kHid, kPid]
  )
})

afterAll(async () => {
  await closePool?.()
  await pg?.stop()
})

const isoAdd = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

async function withClient<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

describe('lists schema', () => {
  it('creates lists and list_items', async () => {
    const res = await withClient((c) =>
      c.query<{ table_name: string }>(
        `select table_name from information_schema.tables
          where table_schema='public' and table_name = any($1)`,
        [['lists', 'list_items']]
      )
    )
    expect(res.rows.map((r) => r.table_name).sort()).toEqual(['list_items', 'lists'])
  })

  it('defaults checked to false and enforces the list_id FK', async () => {
    await withClient(async (c) => {
      const h = await c.query<{ id: string }>(
        `insert into households (name, timezone) values ('L','UTC') returning id`
      )
      const hid = h.rows[0].id
      const l = await c.query<{ id: string }>(
        `insert into lists (household_id, name, list_type) values ($1,'Grocery','grocery') returning id`,
        [hid]
      )
      const item = await c.query<{ checked: boolean; checked_at: Date | null }>(
        `insert into list_items (household_id, list_id, name) values ($1,$2,'Milk')
         returning checked, checked_at`,
        [hid, l.rows[0].id]
      )
      expect(item.rows[0].checked).toBe(false)
      expect(item.rows[0].checked_at).toBeNull()

      await expect(
        c.query(`insert into list_items (household_id, list_id, name) values ($1,$2,'Orphan')`, [
          hid,
          '00000000-0000-0000-0000-000000000000',
        ])
      ).rejects.toThrow()
    })
  })
})

describe('grocery api', () => {
  it('403s for a caller with no household', async () => {
    const res = await call('GET', '/api/lists/grocery', mint('dev|nobody'))
    expect(res.statusCode).toBe(403)
  })

  it('GET /api/lists/grocery get-or-creates an empty grocery list', async () => {
    const res = await call('GET', '/api/lists/grocery', kevin)
    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.list).toMatchObject({ listType: 'grocery' })
    expect(body.items).toEqual([])
  })

  it('POST adds an item, and GET then shows it', async () => {
    const add = await call('POST', '/api/lists/grocery/items', kevin, { name: 'Bananas' })
    expect(add.statusCode).toBe(201)
    expect(JSON.parse(add.body).item).toMatchObject({ name: 'Bananas', checked: false })

    const res = await call('GET', '/api/lists/grocery', kevin)
    const names = JSON.parse(res.body).items.map((i: { name: string }) => i.name)
    expect(names).toContain('Bananas')
  })

  it('rejects an item with no name (400)', async () => {
    const res = await call('POST', '/api/lists/grocery/items', kevin, { quantity: '2' })
    expect(res.statusCode).toBe(400)
  })

  it('attributes a hand-added item to the acting person (addedBy) and marks it manual', async () => {
    const kevinId = (
      await withClient((c) => c.query<{ id: string }>(`select id from persons where name='Kevin' limit 1`))
    ).rows[0].id

    const add = await call('POST', '/api/lists/grocery/items', kevin, { name: 'Yogurt' })
    expect(add.statusCode).toBe(201)
    const created = JSON.parse(add.body).item
    expect(created.source).toBe('manual')
    expect(created.sourceRecipeIds).toEqual([])
    expect(created.addedBy).toMatchObject({ personId: kevinId, name: 'Kevin' })

    // and the attribution survives a read-back
    const item = JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).items.find(
      (i: { name: string }) => i.name === 'Yogurt'
    )
    expect(item.source).toBe('manual')
    expect(item.addedBy).toMatchObject({ personId: kevinId, name: 'Kevin' })
  })
})

describe('grocery item mutations', () => {
  let itemId = ''

  beforeAll(async () => {
    const add = await call('POST', '/api/lists/grocery/items', kevin, { name: 'Eggs' })
    itemId = JSON.parse(add.body).item.id
  })

  it('checks and unchecks an item', async () => {
    const checked = await call('PATCH', `/api/list-items/${itemId}`, kevin, { checked: true })
    expect(checked.statusCode).toBe(200)
    const c = JSON.parse(checked.body).item
    expect(c.checked).toBe(true)
    expect(c.checkedAt).not.toBeNull()

    const unchecked = await call('PATCH', `/api/list-items/${itemId}`, kevin, { checked: false })
    const u = JSON.parse(unchecked.body).item
    expect(u.checked).toBe(false)
    expect(u.checkedAt).toBeNull()
  })

  it('rejects a non-boolean checked (400)', async () => {
    expect(
      (await call('PATCH', `/api/list-items/${itemId}`, kevin, { checked: 'yes' })).statusCode
    ).toBe(400)
  })

  it('404s for unknown / non-uuid / another household', async () => {
    expect((await call('PATCH', '/api/list-items/not-a-uuid', kevin, { checked: true })).statusCode).toBe(404)
    expect(
      (await call('PATCH', '/api/list-items/00000000-0000-0000-0000-000000000000', kevin, { checked: true }))
        .statusCode
    ).toBe(404)
    const kelly = mint('dev|kelly') // resolves via the identity seeded in beforeAll
    expect((await call('PATCH', `/api/list-items/${itemId}`, kelly, { checked: true })).statusCode).toBe(404)
  })

  it('soft-deletes an item', async () => {
    expect((await call('DELETE', `/api/list-items/${itemId}`, kevin)).statusCode).toBe(204)
    const names = JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).items.map(
      (i: { name: string }) => i.name
    )
    expect(names).not.toContain('Eggs')
    expect((await call('DELETE', `/api/list-items/${itemId}`, kevin)).statusCode).toBe(404)
  })
})

describe('lists sidebar + custom-list CRUD', () => {
  it('GET /api/lists seeds + returns the grocery list with a live count', async () => {
    const res = await call('GET', '/api/lists', kevin)
    expect(res.statusCode).toBe(200)
    const lists = JSON.parse(res.body).lists as Array<{ name: string; listType: string; itemCount: number }>
    const groc = lists.find((l) => l.listType === 'grocery')
    expect(groc).toBeTruthy()
    expect(groc!.name).toBe('Grocery') // seeded name (Today's Grocery card depends on this)
    // grocery list sorts first in the rail
    expect(lists[0].listType).toBe('grocery')
  })

  it('requires a tenant', async () => {
    expect((await call('GET', '/api/lists')).statusCode).toBe(401)
  })

  it('creates → renames → deletes a named list', async () => {
    const created = await call('POST', '/api/lists', kevin, { name: 'Lake trip packing', emoji: '🧳' })
    expect(created.statusCode).toBe(201)
    const list = JSON.parse(created.body).list
    expect(list).toMatchObject({ name: 'Lake trip packing', emoji: '🧳', listType: 'custom' })

    // shows in the sidebar with a zero count
    const sidebar = JSON.parse((await call('GET', '/api/lists', kevin)).body).lists as Array<{ id: string; itemCount: number }>
    expect(sidebar.find((l) => l.id === list.id)?.itemCount).toBe(0)

    const renamed = await call('PATCH', `/api/lists/${list.id}`, kevin, { name: 'Lake packing', emoji: '🏖️' })
    expect(renamed.statusCode).toBe(200)
    expect(JSON.parse(renamed.body).list).toMatchObject({ name: 'Lake packing', emoji: '🏖️' })

    expect((await call('DELETE', `/api/lists/${list.id}`, kevin)).statusCode).toBe(204)
    expect((await call('GET', `/api/lists/${list.id}`, kevin)).statusCode).toBe(404)
  })

  it('rejects an empty list name (400) and 404s bad ids', async () => {
    expect((await call('POST', '/api/lists', kevin, { name: '  ' })).statusCode).toBe(400)
    expect((await call('GET', '/api/lists/not-a-uuid', kevin)).statusCode).toBe(404)
    expect((await call('GET', '/api/lists/00000000-0000-0000-0000-000000000000', kevin)).statusCode).toBe(404)
  })

  it('deleting a list cascades to its items — no orphans left behind', async () => {
    const list = JSON.parse((await call('POST', '/api/lists', kevin, { name: 'Costco run' })).body).list
    await call('POST', `/api/lists/${list.id}/items`, kevin, { name: 'Paper towels' })
    await call('POST', `/api/lists/${list.id}/items`, kevin, { name: 'Rotisserie chicken' })

    // grab one item id to prove it's gone after the list delete
    const items = JSON.parse((await call('GET', `/api/lists/${list.id}`, kevin)).body).items
    expect(items).toHaveLength(2)
    const itemId = items[0].id

    expect((await call('DELETE', `/api/lists/${list.id}`, kevin)).statusCode).toBe(204)

    // the item is soft-deleted with the list, not orphaned (live)
    const row = await withClient((c) => c.query(`select deleted_at from list_items where id=$1`, [itemId]))
    expect(row.rows[0].deleted_at).not.toBeNull()
  })
})

describe('list items — sections, quantity, assignee', () => {
  let listId = ''
  let kellyId = ''
  let itemId = ''

  beforeAll(async () => {
    const p = await call('POST', '/api/persons', kevin, {
      name: 'Kelly',
      memberType: 'adult',
      avatarEmoji: '🦊',
      colorHex: '#EC6049',
    })
    kellyId = JSON.parse(p.body).person.id
    listId = JSON.parse((await call('POST', '/api/lists', kevin, { name: 'Packing', emoji: '🧳' })).body).list.id
  })

  it('adds an item with section, quantity and assignee (resolves the avatar)', async () => {
    const res = await call('POST', `/api/lists/${listId}/items`, kevin, {
      name: 'Swimsuits',
      quantity: '×4',
      category: 'Clothes',
      assignedTo: kellyId,
    })
    expect(res.statusCode).toBe(201)
    const item = JSON.parse(res.body).item
    expect(item).toMatchObject({ name: 'Swimsuits', quantity: '×4', section: 'Clothes' })
    expect(item.assignee).toMatchObject({ personId: kellyId, avatarEmoji: '🦊', colorHex: '#EC6049' })
    itemId = item.id
  })

  it('returns items with their sections in the list detail', async () => {
    await call('POST', `/api/lists/${listId}/items`, kevin, { name: 'Sunscreen', category: 'Gear' })
    const res = await call('GET', `/api/lists/${listId}`, kevin)
    const items = JSON.parse(res.body).items as Array<{ name: string; section: string | null }>
    expect(items.map((i) => i.name).sort()).toEqual(['Sunscreen', 'Swimsuits'])
    expect(new Set(items.map((i) => i.section))).toEqual(new Set(['Clothes', 'Gear']))
  })

  it('rejects an item with no name (400) and 404s an unknown list', async () => {
    expect((await call('POST', `/api/lists/${listId}/items`, kevin, { name: '' })).statusCode).toBe(400)
    expect(
      (await call('POST', `/api/lists/00000000-0000-0000-0000-000000000000/items`, kevin, { name: 'X' })).statusCode
    ).toBe(404)
  })

  // Pins the route's error bodies before its body moved into addItemFromInput.
  it('keeps its error bodies for a bad name, a bad priority and a missing list', async () => {
    const body = async (path: string, b: unknown) => JSON.parse((await call('POST', path, kevin, b)).body)
    expect(await body(`/api/lists/${listId}/items`, { name: '' })).toEqual({ error: 'BadRequest', message: 'name is required' })
    expect(await body(`/api/lists/${listId}/items`, { name: 'X', priority: 9 })).toEqual({
      error: 'BadRequest', message: 'priority must be an integer from 1 (not urgent) to 5 (urgent)',
    })
    expect(await body('/api/lists/not-a-uuid/items', { name: 'X' })).toEqual({ error: 'NotFound', message: 'list not found' })
    expect(await body('/api/lists/00000000-0000-0000-0000-000000000000/items', { name: 'X' })).toEqual({ error: 'NotFound', message: 'list not found' })
  })

  it('rejects assignees from another household on create and patch', async () => {
    expect((await call('POST', `/api/lists/${listId}/items`, kevin, {
      name: 'Unsafe assignee', assignedTo: foreignPersonId,
    })).statusCode).toBe(404)
    expect((await call('PATCH', `/api/list-items/${itemId}`, kevin, {
      assignedTo: foreignPersonId,
    })).statusCode).toBe(404)
  })

  it('patches an item: reassign + re-quantity, then clears the assignee', async () => {
    const re = await call('PATCH', `/api/list-items/${itemId}`, kevin, { quantity: '×2', assignedTo: null })
    expect(re.statusCode).toBe(200)
    const item = JSON.parse(re.body).item
    expect(item.quantity).toBe('×2')
    expect(item.assignee).toBeNull()
  })

  it('rejects a patch with no known fields (400)', async () => {
    expect((await call('PATCH', `/api/list-items/${itemId}`, kevin, { bogus: 1 })).statusCode).toBe(400)
  })
})

describe('list items — store assignment + quick-select', () => {
  let listId = ''
  let itemId = ''

  beforeAll(async () => {
    listId = JSON.parse((await call('POST', '/api/lists', kevin, { name: 'Store test', emoji: '🏪' })).body).list.id
  })

  it('creates an item with a store and returns it', async () => {
    const res = await call('POST', `/api/lists/${listId}/items`, kevin, { name: 'Rotisserie chicken', store: 'Costco' })
    expect(res.statusCode).toBe(201)
    const item = JSON.parse(res.body).item
    expect(item).toMatchObject({ name: 'Rotisserie chicken', store: 'Costco' })
    itemId = item.id
  })

  it('patches an item to set, change, then clear its store', async () => {
    let item = JSON.parse((await call('PATCH', `/api/list-items/${itemId}`, kevin, { store: 'Walmart' })).body).item
    expect(item.store).toBe('Walmart')
    item = JSON.parse((await call('PATCH', `/api/list-items/${itemId}`, kevin, { store: null })).body).item
    expect(item.store).toBeNull()
  })

  it('GET /api/lists/stores returns previously-used stores, most-used first', async () => {
    // Costco used on 3 items, Trader Joe's on 1 → Costco leads.
    await call('POST', `/api/lists/${listId}/items`, kevin, { name: 'Muffins', store: 'Costco' })
    await call('POST', `/api/lists/${listId}/items`, kevin, { name: 'Batteries', store: 'Costco' })
    await call('POST', `/api/lists/${listId}/items`, kevin, { name: 'Wine', store: "Trader Joe's" })
    const stores = JSON.parse((await call('GET', '/api/lists/stores', kevin)).body).stores as string[]
    expect(stores).toContain('Costco')
    expect(stores).toContain("Trader Joe's")
    expect(stores.indexOf('Costco')).toBeLessThan(stores.indexOf("Trader Joe's"))
  })

  it('bulk-assigns a store across a multi-selection', async () => {
    const a = JSON.parse((await call('POST', `/api/lists/${listId}/items`, kevin, { name: 'Paper towels' })).body).item.id
    const b = JSON.parse((await call('POST', `/api/lists/${listId}/items`, kevin, { name: 'Napkins' })).body).item.id
    const res = await call('PATCH', '/api/list-items/bulk', kevin, { ids: [a, b], patch: { store: 'Target' } })
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body).updated).toBe(2)
    const items = JSON.parse((await call('GET', `/api/lists/${listId}`, kevin)).body).items as Array<{ id: string; store: string | null }>
    expect(items.find((i) => i.id === a)!.store).toBe('Target')
    expect(items.find((i) => i.id === b)!.store).toBe('Target')
  })

  // The store box is free text and every client writes it (web + iOS), so the same
  // shop typed with different capitalisation must land on one store — otherwise the
  // By-store view shows two identically-labelled sections.
  it('snaps a differently-cased store onto the casing already in use', async () => {
    const created = JSON.parse((await call('POST', `/api/lists/${listId}/items`, kevin, { name: 'Hot dogs', store: 'costco' })).body).item
    expect(created.store).toBe('Costco')

    const patched = JSON.parse((await call('PATCH', `/api/list-items/${itemId}`, kevin, { store: 'COSTCO' })).body).item
    expect(patched.store).toBe('Costco')

    const bulkId = JSON.parse((await call('POST', `/api/lists/${listId}/items`, kevin, { name: 'Buns' })).body).item.id
    await call('PATCH', '/api/list-items/bulk', kevin, { ids: [bulkId], patch: { store: 'cOsTcO' } })
    const items = JSON.parse((await call('GET', `/api/lists/${listId}`, kevin)).body).items as Array<{ id: string; store: string | null }>
    expect(items.find((i) => i.id === bulkId)!.store).toBe('Costco')

    const stores = JSON.parse((await call('GET', '/api/lists/stores', kevin)).body).stores as string[]
    expect(stores.filter((s) => s.toLowerCase() === 'costco')).toHaveLength(1)
  })

  it('keeps a genuinely new store as typed, and trims surrounding space', async () => {
    const item = JSON.parse((await call('POST', `/api/lists/${listId}/items`, kevin, { name: 'Sourdough', store: '  Whole Foods  ' })).body).item
    expect(item.store).toBe('Whole Foods')
  })
})

describe('list item priority', () => {
  let listId = ''

  beforeAll(async () => {
    listId = JSON.parse((await call('POST', '/api/lists', kevin, { name: 'Errands' })).body).list.id
  })

  it('defaults new items to priority 3 (normal) and accepts a 1–5 priority on create', async () => {
    const plain = JSON.parse((await call('POST', `/api/lists/${listId}/items`, kevin, { name: 'Milk' })).body).item
    expect(plain.priority).toBe(3)
    const urgent = JSON.parse((await call('POST', `/api/lists/${listId}/items`, kevin, { name: 'Passport', priority: 5 })).body).item
    expect(urgent.priority).toBe(5)
  })

  it('patches an item priority and rejects values outside 1–5', async () => {
    const id = JSON.parse((await call('POST', `/api/lists/${listId}/items`, kevin, { name: 'Batteries' })).body).item.id
    const up = await call('PATCH', `/api/list-items/${id}`, kevin, { priority: 2 })
    expect(up.statusCode).toBe(200)
    expect(JSON.parse(up.body).item.priority).toBe(2)
    expect((await call('PATCH', `/api/list-items/${id}`, kevin, { priority: 0 })).statusCode).toBe(400)
    expect((await call('PATCH', `/api/list-items/${id}`, kevin, { priority: 6 })).statusCode).toBe(400)
    expect((await call('PATCH', `/api/list-items/${id}`, kevin, { priority: 'high' })).statusCode).toBe(400)
  })

  it('keeps items in manual (insertion) order — priority is stored/returned but does NOT reorder', async () => {
    const fresh = JSON.parse((await call('POST', '/api/lists', kevin, { name: 'Trip prep' })).body).list.id
    await call('POST', `/api/lists/${fresh}/items`, kevin, { name: 'Snacks' }) // priority 3 (normal)
    await call('POST', `/api/lists/${fresh}/items`, kevin, { name: 'Tickets', priority: 5 })
    await call('POST', `/api/lists/${fresh}/items`, kevin, { name: 'Sunhat', priority: 4 })
    const items = JSON.parse((await call('GET', `/api/lists/${fresh}`, kevin)).body).items as Array<{ name: string; priority: number }>
    // insertion order preserved (changing priority no longer jumps items around) —
    // priority-first ordering is now an opt-in client-side view.
    expect(items.map((i) => i.name)).toEqual(['Snacks', 'Tickets', 'Sunhat'])
    // ...but priority is still persisted and returned so the client can flag/sort it
    expect(items.map((i) => i.priority)).toEqual([3, 5, 4])
  })
})

describe('grocery auto-build from a recipe', () => {
  let recipeId = ''

  beforeAll(async () => {
    const r = await call('POST', '/api/recipes', kevin, { title: 'Chorizo Tacos', emoji: '🌮' })
    recipeId = JSON.parse(r.body).recipe.id
    await call('POST', `/api/recipes/${recipeId}/ingredients`, kevin, {
      ingredients: [
        { name: 'Tortillas', amount: 8, unit: 'count' },
        { name: 'Chorizo', amount: 1, unit: 'lb' },
        { name: 'Bananas' }, // already on the list from the 'grocery api' describe → skip
      ],
    })
  })

  it("adds a recipe's ingredients, skipping duplicates", async () => {
    const res = await call('POST', `/api/lists/grocery/from-recipe/${recipeId}`, kevin)
    expect(res.statusCode).toBe(201)
    expect(JSON.parse(res.body).added).toBe(2) // Tortillas + Chorizo; Bananas skipped

    const items = JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).items
    const names = items.map((i: { name: string }) => i.name)
    expect(names).toContain('Tortillas')
    expect(names).toContain('Chorizo')
    expect(names.filter((n: string) => n === 'Bananas')).toHaveLength(1)

    // auto-built items carry source='auto', the originating recipe, and the actor
    const kevinId = (
      await withClient((c) => c.query<{ id: string }>(`select id from persons where name='Kevin' limit 1`))
    ).rows[0].id
    const tortillas = items.find((i: { name: string }) => i.name === 'Tortillas')
    expect(tortillas.source).toBe('recipe') // explicit off-plan add — NOT 'auto', so rebuild can't wipe it
    expect(tortillas.sourceRecipeIds).toContain(recipeId)
    expect(tortillas.addedBy).toMatchObject({ personId: kevinId, name: 'Kevin' })
  })

  it('404 for an unknown recipe', async () => {
    expect(
      (await call('POST', '/api/lists/grocery/from-recipe/00000000-0000-0000-0000-000000000000', kevin))
        .statusCode
    ).toBe(404)
  })

  it('adds only the selected subset when ingredientIds is provided', async () => {
    const r = await call('POST', '/api/recipes', kevin, { title: 'Subset Stew', emoji: '🍲' })
    const rid = JSON.parse(r.body).recipe.id
    await call('POST', `/api/recipes/${rid}/ingredients`, kevin, {
      ingredients: [
        { name: 'Beef chuck', amount: 2, unit: 'lb' },
        { name: 'Rutabaga', amount: 1 },
        { name: 'Parsnip', amount: 3 },
      ],
    })
    const ings = (
      await withClient((c) =>
        c.query<{ id: string; name: string }>(
          `select id, name from recipe_ingredients where recipe_id=$1`,
          [rid]
        )
      )
    ).rows
    const keep = ings.filter((i) => i.name !== 'Parsnip').map((i) => i.id)

    const res = await call('POST', `/api/lists/grocery/from-recipe/${rid}`, kevin, { ingredientIds: keep })
    expect(res.statusCode).toBe(201)
    expect(JSON.parse(res.body).added).toBe(2)

    const names = JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).items.map((i: { name: string }) => i.name)
    expect(names).toContain('Beef chuck')
    expect(names).toContain('Rutabaga')
    expect(names).not.toContain('Parsnip') // left off — the shopper had it on hand
  })

  it('rejects a non-array / bad ingredientIds (400)', async () => {
    const r = await call('POST', '/api/recipes', kevin, { title: 'Bad Subset', emoji: '🥔' })
    const rid = JSON.parse(r.body).recipe.id
    expect((await call('POST', `/api/lists/grocery/from-recipe/${rid}`, kevin, { ingredientIds: 'nope' })).statusCode).toBe(400)
    expect((await call('POST', `/api/lists/grocery/from-recipe/${rid}`, kevin, { ingredientIds: ['not-a-uuid'] })).statusCode).toBe(400)
  })

  it('bumps the quantity when two recipes need the same item (no silent skip)', async () => {
    const mk = async (title: string) => {
      const r = await call('POST', '/api/recipes', kevin, { title, emoji: '🍋' })
      const rid = JSON.parse(r.body).recipe.id
      await call('POST', `/api/recipes/${rid}/ingredients`, kevin, {
        ingredients: [{ name: 'Limes', amount: 1, unit: 'count' }],
      })
      return rid
    }
    const a = await mk('Lime Tart A')
    const b = await mk('Lime Tart B')
    await call('POST', `/api/lists/grocery/from-recipe/${a}`, kevin)
    await call('POST', `/api/lists/grocery/from-recipe/${b}`, kevin)
    const items = JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).items
    const limes = items.filter((i: { name: string }) => i.name === 'Limes')
    expect(limes).toHaveLength(1) // one row, not two
    expect(limes[0].quantity).toBe('2 count') // 1 + 1 summed
  })

  it('leaves pantry staples off the list', async () => {
    const r = await call('POST', '/api/recipes', kevin, { title: 'Garlic Bread', emoji: '🧄' })
    const rid = JSON.parse(r.body).recipe.id
    await call('POST', `/api/recipes/${rid}/ingredients`, kevin, {
      ingredients: [
        { name: 'Garlic', amount: 3, unit: 'clove' }, // staple → skipped
        { name: 'Baguette', amount: 1 },
      ],
    })
    await call('POST', `/api/lists/grocery/from-recipe/${rid}`, kevin)
    const names = JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).items.map((i: { name: string }) => i.name)
    expect(names).toContain('Baguette')
    expect(names).not.toContain('Garlic')
  })

  it('writes a recipe fraction as a fraction, not the float it is stored as', async () => {
    const r = await call('POST', '/api/recipes', kevin, { title: 'Fudge', emoji: '🍫' })
    const rid = JSON.parse(r.body).recipe.id
    const householdId = (await withClient((c) => c.query<{ id: string }>(`select id from households limit 1`))).rows[0].id
    // "⅔ cup" in the source markdown parses to 0.6666666666666666 in the DB
    await withClient((c) =>
      c.query(
        `insert into recipe_ingredients (household_id, recipe_id, name, amount, unit, aisle, is_staple)
           values ($1,$2,'evaporated milk',$3,'cup','Dairy & Chilled',false)`,
        [householdId, rid, 2 / 3]
      )
    )
    await call('POST', `/api/lists/grocery/from-recipe/${rid}`, kevin)

    const items = JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).items
    const milk = items.find((i: { name: string }) => i.name === 'evaporated milk')
    expect(milk.quantity).toBe('⅔ cup')
    // …and the edit box gets a version someone can actually retype
    expect(milk.quantityInput).toBe('2/3 cup')
  })

  it('accepts a typed fraction back and stores it as the display form', async () => {
    const listId = JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).list.id
    const created = await call('POST', `/api/lists/${listId}/items`, kevin, { name: 'buttermilk', quantity: '1 1/2 cup' })
    expect(created.statusCode).toBe(201)
    const items = JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).items
    const bm = items.find((i: { name: string }) => i.name === 'buttermilk')
    expect(bm.quantity).toBe('1½ cup')
    expect(bm.quantityInput).toBe('1 1/2 cup')
  })

  it('tidies a raw float already stored on a row when serving the board', async () => {
    // Rows written before the formatter existed still read back as fractions — the
    // normalization happens on the way out too, so nobody needs a data migration.
    const householdId = (await withClient((c) => c.query<{ id: string }>(`select id from households limit 1`))).rows[0].id
    const listId = JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).list.id
    await withClient((c) =>
      c.query(
        `insert into list_items (household_id, list_id, name, quantity, category, source)
           values ($1,$2,'legacy condensed milk','0.6666666666666666 cup','Dairy & Chilled','manual')`,
        [householdId, listId]
      )
    )
    const items = JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).items
    expect(items.find((i: { name: string }) => i.name === 'legacy condensed milk').quantity).toBe('⅔ cup')
  })

  it('adds a pantry staple when the picker explicitly selects it', async () => {
    const r = await call('POST', '/api/recipes', kevin, { title: 'Focaccia', emoji: '🫓' })
    const rid = JSON.parse(r.body).recipe.id
    // Insert directly so the staple is flagged on the row (`is_staple`) under a name
    // no other test asserts on — the shared household list is read whole elsewhere.
    const householdId = (await withClient((c) => c.query<{ id: string }>(`select id from households limit 1`))).rows[0].id
    await withClient((c) =>
      c.query(
        `insert into recipe_ingredients (household_id, recipe_id, name, amount, unit, aisle, is_staple) values
           ($1,$2,'Zaatar blend',1,'Tbsp','Pantry',true),
           ($1,$2,'Semolina',2,'cup','Pantry',false)`,
        [householdId, rid]
      )
    )
    const ings = (
      await withClient((c) =>
        c.query<{ id: string; name: string }>(`select id, name from recipe_ingredients where recipe_id=$1`, [rid])
      )
    ).rows

    // The picker now opens with everything ticked, staples included, so a staple can
    // arrive in ingredientIds. That is a deliberate "yes, I need this" from the shopper
    // and has to beat the server's "you've probably got it" guess — otherwise the sheet
    // promises "Add 2 items" and quietly delivers one.
    const res = await call('POST', `/api/lists/grocery/from-recipe/${rid}`, kevin, {
      ingredientIds: ings.map((i) => i.id),
    })
    expect(res.statusCode).toBe(201)
    expect(JSON.parse(res.body).added).toBe(2)

    const names = JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).items.map((i: { name: string }) => i.name)
    expect(names).toContain('Zaatar blend')
    expect(names).toContain('Semolina')
  })

  it('surfaces recipes added off-plan as "unscheduled" on the board', async () => {
    // Chorizo Tacos was added via from-recipe but never planned this week — the
    // board should return it under `unscheduled` so the by-meal view can give its
    // items their own section instead of dumping them into "Other items".
    const board = JSON.parse((await call('GET', '/api/lists/grocery/board', kevin)).body)
    const un = board.unscheduled as Array<{ recipeId: string; title: string; emoji: string | null; color: string }>
    expect(un).toBeDefined()
    const tacos = un.find((u) => u.recipeId === recipeId)
    expect(tacos).toMatchObject({ title: 'Chorizo Tacos', emoji: '🌮' })
    expect(tacos!.color).toMatch(/^#/)
    // recipes never referenced by a list item stay out of it
    const r = await call('POST', '/api/recipes', kevin, { title: 'Never Shopped', emoji: '🫥' })
    const strayId = JSON.parse(r.body).recipe.id
    const again = JSON.parse((await call('GET', '/api/lists/grocery/board', kevin)).body)
    expect((again.unscheduled as Array<{ recipeId: string }>).some((u) => u.recipeId === strayId)).toBe(false)
  })

  it('shops for the substitution, not the original ingredient', async () => {
    const r = await call('POST', '/api/recipes', kevin, { title: 'Turkey Burgers', emoji: '🍔' })
    const rid = JSON.parse(r.body).recipe.id
    await call('POST', `/api/recipes/${rid}/ingredients`, kevin, {
      ingredients: [{ name: 'Ground turkey', amount: 1, unit: 'lb' }],
    })
    await call('PATCH', `/api/recipes/${rid}`, kevin, { overrides: { subs: { 'ground turkey': 'ground chicken' } } })

    const res = await call('POST', `/api/lists/grocery/from-recipe/${rid}`, kevin)
    expect(res.statusCode).toBe(201)
    const names = JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).items.map(
      (i: { name: string }) => i.name
    )
    expect(names).toContain('ground chicken') // the swap
    expect(names).not.toContain('Ground turkey') // not the original
  })
})

describe('remove a recipe from the grocery list', () => {
  const addRecipe = async (title: string, ingredients: Array<{ name: string; amount?: number; unit?: string }>) => {
    const r = await call('POST', '/api/recipes', kevin, { title, emoji: '🍲' })
    const rid = JSON.parse(r.body).recipe.id
    await call('POST', `/api/recipes/${rid}/ingredients`, kevin, { ingredients })
    await call('POST', `/api/lists/grocery/from-recipe/${rid}`, kevin)
    return rid
  }
  const groceryItems = async () => JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).items as Array<{ name: string; sourceRecipeIds: string[] }>
  const unscheduled = async () => JSON.parse((await call('GET', '/api/lists/grocery/board', kevin)).body).unscheduled as Array<{ recipeId: string }>

  it('removes items that belong only to that recipe and drops it from unscheduled', async () => {
    const rid = await addRecipe('Solo Soup', [{ name: 'Miso paste', amount: 1, unit: 'cup' }, { name: 'Silken tofu', amount: 1 }])
    expect((await groceryItems()).some((i) => i.name === 'Miso paste')).toBe(true)
    expect((await unscheduled()).some((u) => u.recipeId === rid)).toBe(true)

    const del = await call('DELETE', `/api/lists/grocery/from-recipe/${rid}`, kevin)
    expect(del.statusCode).toBe(200)
    expect(JSON.parse(del.body).removed).toBe(2)

    const items = await groceryItems()
    expect(items.some((i) => i.name === 'Miso paste')).toBe(false)
    expect(items.some((i) => i.name === 'Silken tofu')).toBe(false)
    expect((await unscheduled()).some((u) => u.recipeId === rid)).toBe(false)
  })

  it('keeps an item shared with another recipe, dropping only the removed recipe’s credit', async () => {
    const a = await addRecipe('Scallion A', [{ name: 'Fresh scallions', amount: 1, unit: 'bunch' }])
    const b = await addRecipe('Scallion B', [{ name: 'Fresh scallions', amount: 1, unit: 'bunch' }])

    await call('DELETE', `/api/lists/grocery/from-recipe/${a}`, kevin)

    const scallions = (await groceryItems()).find((i) => i.name === 'Fresh scallions')
    expect(scallions).toBeDefined() // still on the list — it's also recipe B's
    expect(scallions!.sourceRecipeIds).toContain(b)
    expect(scallions!.sourceRecipeIds).not.toContain(a)
  })

  it('404s an unknown recipe', async () => {
    expect(
      (await call('DELETE', '/api/lists/grocery/from-recipe/00000000-0000-0000-0000-000000000000', kevin)).statusCode
    ).toBe(404)
  })
})

// The household's current week start (Sunday), taken in its zone (America/Chicago), not the
// test machine's: a UTC runner is a day ahead of Chicago every Saturday evening.
function thisSunday(): string {
  const d = new Date(`${localYmd(new Date(), 'America/Chicago')}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - d.getUTCDay())
  return d.toISOString().slice(0, 10)
}

// Runs last so its auto-built items don't pollute the earlier "empty grocery" test.
describe('grocery auto-build + pantry staples', () => {
  it('builds the grocery list from the week, aggregating + excluding staples', async () => {
    const householdId = (await withClient((c) => c.query<{ id: string }>(`select id from households limit 1`))).rows[0].id
    const recipeId = (
      await withClient((c) =>
        c.query<{ id: string }>(
          `insert into recipes (household_id, title, category, servings) values ($1,'Test Salmon','dinner',4) returning id`,
          [householdId]
        )
      )
    ).rows[0].id
    await withClient((c) =>
      c.query(
        `insert into recipe_ingredients (household_id, recipe_id, name, amount, unit, aisle, is_staple) values
           ($1,$2,'Salmon fillets',1.5,'lb','Meat & Seafood',false),
           ($1,$2,'Olive oil',2,'Tbsp','Pantry',true)`,
        [householdId, recipeId]
      )
    )

    const ws = thisSunday()
    const planDate = (() => {
      const d = new Date(ws + 'T00:00:00Z')
      d.setUTCDate(d.getUTCDate() + 1)
      return d.toISOString().slice(0, 10)
    })()
    expect((await call('POST', '/api/meals/plan', kevin, { date: planDate, mealType: 'dinner', recipeId })).statusCode).toBeLessThan(300)

    const rebuilt = await call('POST', `/api/lists/grocery/rebuild?weekStart=${ws}`, kevin)
    expect(rebuilt.statusCode).toBe(200)
    const board = JSON.parse(rebuilt.body).board
    const names = board.items.map((i: { name: string }) => i.name)
    expect(names).toContain('Salmon fillets')
    expect(names).not.toContain('Olive oil')
    const salmon = board.items.find((i: { name: string }) => i.name === 'Salmon fillets')
    expect(salmon).toMatchObject({ aisle: 'Meat & Seafood', quantity: '1½ lb', source: 'auto' })
    expect(salmon.sourceRecipeIds).toContain(recipeId)
    expect(board.meals.some((d: { recipeId: string; mealType: string }) => d.recipeId === recipeId && d.mealType === 'dinner')).toBe(true)

    // planned this week → its items group under the meal, not "unscheduled"
    expect(board.unscheduled.some((u: { recipeId: string }) => u.recipeId === recipeId)).toBe(false)
    // ...while the off-plan Chorizo Tacos from the earlier describe stays unscheduled
    expect(board.unscheduled.some((u: { title: string }) => u.title === 'Chorizo Tacos')).toBe(true)
  })

  // Refresh deletes the derived rows and re-inserts them, which is why it goes to the
  // trouble of carrying `checked` across the wipe. The store a shopper assigned is the
  // same kind of hand-entered value and has to survive too — otherwise every Refresh
  // silently empties the By-store view of everything the week built.
  it('keeps a store assigned to an auto item through a rebuild', async () => {
    const ws = thisSunday()
    const board = JSON.parse((await call('GET', `/api/lists/grocery/board?weekStart=${ws}`, kevin)).body)
    const salmon = board.items.find((i: { name: string }) => i.name === 'Salmon fillets')
    expect(salmon.source).toBe('auto')

    expect((await call('PATCH', `/api/list-items/${salmon.id}`, kevin, { store: 'Costco' })).statusCode).toBe(200)

    const after = JSON.parse((await call('POST', `/api/lists/grocery/rebuild?weekStart=${ws}`, kevin)).body).board
    const salmonAgain = after.items.find((i: { name: string }) => i.name === 'Salmon fillets')
    expect(salmonAgain).toBeDefined()
    expect(salmonAgain.store).toBe('Costco')
  })

  it('manages pantry staples (defaults, add, delete)', async () => {
    const staples = JSON.parse((await call('GET', '/api/pantry-staples', kevin)).body).staples
    expect(staples.map((s: { name: string }) => s.name)).toContain('Olive oil')
    const add = await call('POST', '/api/pantry-staples', kevin, { name: 'Quinoa' })
    expect(add.statusCode).toBe(201)
    const id = JSON.parse(add.body).staple.id
    expect((await call('DELETE', `/api/pantry-staples/${id}`, kevin)).statusCode).toBe(204)
    expect((await call('POST', '/api/pantry-staples', kevin, {})).statusCode).toBe(400)
  })
})

// Runs after the rebuild describe — exercises how explicit off-plan adds
// (source='recipe') coexist with the derived weekly build (source='auto').
describe('off-plan grocery items vs the weekly rebuild', () => {
  const week = thisSunday()
  const nextWeek = (() => {
    const d = new Date(week + 'T00:00:00Z')
    d.setUTCDate(d.getUTCDate() + 7)
    return d.toISOString().slice(0, 10)
  })()

  async function makeRecipe(title: string, ingredients: Array<{ name: string; amount?: number; unit?: string }>) {
    const r = await call('POST', '/api/recipes', kevin, { title, emoji: '🍛' })
    const rid = JSON.parse(r.body).recipe.id
    await call('POST', `/api/recipes/${rid}/ingredients`, kevin, { ingredients })
    return rid as string
  }
  const groceryItems = async () => JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).items
  const board = async () => JSON.parse((await call('GET', `/api/lists/grocery/board?weekStart=${week}`, kevin)).body)

  it('keeps off-plan items (and their deletions) through a rebuild', async () => {
    // Every assertion below reads the current list against `week`; they must be one week.
    expect(JSON.parse((await call('GET', '/api/lists/grocery/board', kevin)).body).weekStart).toBe(week)
    const curry = await makeRecipe('Weeknight Curry', [
      { name: 'Coconut milk', amount: 1, unit: 'can' },
      { name: 'Curry paste', amount: 2, unit: 'Tbsp' },
    ])
    await call('POST', `/api/lists/grocery/from-recipe/${curry}`, kevin)

    // refresh the week — the derived rows recompute, the off-plan rows survive
    expect((await call('POST', `/api/lists/grocery/rebuild?weekStart=${week}`, kevin)).statusCode).toBe(200)
    let names = (await groceryItems()).map((i: { name: string }) => i.name)
    expect(names).toContain('Coconut milk')
    expect(names).toContain('Curry paste')
    expect((await board()).unscheduled.some((u: { recipeId: string }) => u.recipeId === curry)).toBe(true)

    // deleting an off-plan item sticks — refresh must not resurrect it
    const coconut = (await groceryItems()).find((i: { name: string }) => i.name === 'Coconut milk')
    expect((await call('DELETE', `/api/list-items/${coconut.id}`, kevin)).statusCode).toBe(204)
    await call('POST', `/api/lists/grocery/rebuild?weekStart=${week}`, kevin)
    names = (await groceryItems()).map((i: { name: string }) => i.name)
    expect(names).not.toContain('Coconut milk')
    expect(names).toContain('Curry paste')
  })

  it("doesn't label recipes planned in a different week as unscheduled", async () => {
    const roast = await makeRecipe('Next Week Roast', [{ name: 'Pork shoulder', amount: 3, unit: 'lb' }])
    await call('POST', '/api/meals/plan', kevin, { date: nextWeek, mealType: 'dinner', recipeId: roast })
    // plan-ahead: build next week's list, then look at the current week's board
    await call('POST', `/api/lists/grocery/rebuild?weekStart=${nextWeek}`, kevin)
    expect((await groceryItems()).some((i: { name: string }) => i.name === 'Pork shoulder')).toBe(true)
    expect((await board()).unscheduled.some((u: { title: string }) => u.title === 'Next Week Roast')).toBe(false)
  })

  it('merges a shared ingredient into one surviving row instead of duplicating or double-counting', async () => {
    // restore this week's derived rows (Test Salmon planned earlier → 'Salmon fillets' 1.5 lb)
    await call('POST', `/api/lists/grocery/rebuild?weekStart=${week}`, kevin)
    const bowls = await makeRecipe('Salmon Bowls', [{ name: 'Salmon fillets', amount: 1, unit: 'lb' }])
    await call('POST', `/api/lists/grocery/from-recipe/${bowls}`, kevin)

    // merged into the existing auto row, promoted so the rebuild can't wipe the off-plan stake
    let salmon = (await groceryItems()).filter((i: { name: string }) => i.name === 'Salmon fillets')
    expect(salmon).toHaveLength(1)
    expect(salmon[0].quantity).toBe('2½ lb')
    expect(salmon[0].source).toBe('recipe')

    // rebuild again: still one row, same quantity (no duplicate, no double-count)
    await call('POST', `/api/lists/grocery/rebuild?weekStart=${week}`, kevin)
    salmon = (await groceryItems()).filter((i: { name: string }) => i.name === 'Salmon fillets')
    expect(salmon).toHaveLength(1)
    expect(salmon[0].quantity).toBe('2½ lb')
    expect(salmon[0].sourceRecipeIds).toContain(bowls)
    // both its recipes surface correctly: planned meal on the board, off-plan under unscheduled
    const b = await board()
    expect(b.unscheduled.some((u: { title: string }) => u.title === 'Salmon Bowls')).toBe(true)
    expect(b.unscheduled.some((u: { title: string }) => u.title === 'Test Salmon')).toBe(false)
  })

  it('re-adding the same recipe is idempotent (no unbounded quantity doubling)', async () => {
    // Salmon Bowls is already credited on the Salmon fillets row at 2.5 lb —
    // a double-tap / repeat POST must not turn it into 3.5 lb
    const bowls = (await board()).unscheduled.find((u: { title: string }) => u.title === 'Salmon Bowls')
    await call('POST', `/api/lists/grocery/from-recipe/${bowls.recipeId}`, kevin)
    const salmon = (await groceryItems()).filter((i: { name: string }) => i.name === 'Salmon fillets')
    expect(salmon).toHaveLength(1)
    expect(salmon[0].quantity).toBe('2½ lb')
  })

  it('adds the planned portion onto an off-plan row when the plan comes second', async () => {
    // reverse ordering of the promote case: off-plan add exists FIRST, then a
    // planned recipe needs the same ingredient — rebuild must add its amount
    const herb = await makeRecipe('Herb Chicken', [{ name: 'Chicken thighs', amount: 1, unit: 'lb' }])
    await call('POST', `/api/lists/grocery/from-recipe/${herb}`, kevin)
    const roast = await makeRecipe('Roast Chicken Dinner', [{ name: 'Chicken thighs', amount: 1.5, unit: 'lb' }])
    const planDate = (() => {
      const d = new Date(week + 'T00:00:00Z')
      d.setUTCDate(d.getUTCDate() + 3)
      return d.toISOString().slice(0, 10)
    })()
    await call('POST', '/api/meals/plan', kevin, { date: planDate, mealType: 'dinner', recipeId: roast })

    await call('POST', `/api/lists/grocery/rebuild?weekStart=${week}`, kevin)
    let thighs = (await groceryItems()).filter((i: { name: string }) => i.name === 'Chicken thighs')
    expect(thighs).toHaveLength(1)
    expect(thighs[0].quantity).toBe('2½ lb') // 1 (off-plan) + 1.5 (planned)
    expect(thighs[0].sourceRecipeIds).toEqual(expect.arrayContaining([herb, roast]))

    // rebuilding again must not re-add the planned portion
    await call('POST', `/api/lists/grocery/rebuild?weekStart=${week}`, kevin)
    thighs = (await groceryItems()).filter((i: { name: string }) => i.name === 'Chicken thighs')
    expect(thighs[0].quantity).toBe('2½ lb')
  })

  it('merges duplicate ingredient names within one recipe instead of erroring', async () => {
    // two rows normalizing to the same name (e.g. an ingredient used in two steps)
    const steak = await makeRecipe('Scallion Steak', [
      { name: 'Scallions', amount: 2, unit: 'count' },
      { name: 'Scallions', amount: 3, unit: 'count' },
    ])
    const res = await call('POST', `/api/lists/grocery/from-recipe/${steak}`, kevin)
    expect(res.statusCode).toBe(201)
    const scallions = (await groceryItems()).filter((i: { name: string }) => i.name === 'Scallions')
    expect(scallions).toHaveLength(1)
    expect(scallions[0].quantity).toBe('5 count')
  })

  it('surfaces a recipe as unscheduled even when all its items merged into hand-added rows', async () => {
    await call('POST', '/api/lists/grocery/items', kevin, { name: 'Mint' })
    const mojitos = await makeRecipe('Mojitos', [{ name: 'Mint', amount: 1, unit: 'bunch' }])
    await call('POST', `/api/lists/grocery/from-recipe/${mojitos}`, kevin)
    const mint = (await groceryItems()).filter((i: { name: string }) => i.name === 'Mint')
    expect(mint).toHaveLength(1) // merged, not duplicated
    expect((await board()).unscheduled.some((u: { title: string }) => u.title === 'Mojitos')).toBe(true)
  })
})

describe('list templates (mark-as-template converts in place, apply, unmark)', () => {
  // A fresh "Beach Day" list (2 items, one checked). Conversion is one-way per
  // list, so each test that converts needs its own list.
  async function makeBeachList(name = 'Beach Day'): Promise<string> {
    const id = JSON.parse((await call('POST', '/api/lists', kevin, { name, emoji: '🏖️' })).body).list.id
    await call('POST', `/api/lists/${id}/items`, kevin, { name: 'Sunscreen', category: 'Gear' })
    const towel = JSON.parse((await call('POST', `/api/lists/${id}/items`, kevin, { name: 'Towels', quantity: '×4', category: 'Gear' })).body).item
    // check one item — converting must un-check it
    await call('PATCH', `/api/list-items/${towel.id}`, kevin, { checked: true })
    return id
  }

  it('converts a list into a template in place (same row), unchecking its items', async () => {
    const listId = await makeBeachList()
    const res = await call('POST', `/api/lists/${listId}/save-as-template`, kevin)
    expect(res.statusCode).toBe(201)
    // SAME row — id unchanged — now a template
    expect(JSON.parse(res.body).template).toMatchObject({ id: listId, name: 'Beach Day', listType: 'template' })

    // gone from the rail, present under templates
    const rail = JSON.parse((await call('GET', '/api/lists', kevin)).body).lists as Array<{ id: string }>
    expect(rail.some((l) => l.id === listId)).toBe(false)
    const templates = JSON.parse((await call('GET', '/api/lists/templates', kevin)).body).templates as Array<{ id: string; listType: string }>
    expect(templates.find((t) => t.id === listId)?.listType).toBe('template')

    // its items are ALL unchecked now (even the one that was checked)
    const detail = JSON.parse((await call('GET', `/api/lists/templates/${listId}`, kevin)).body)
    const items = detail.items as Array<{ name: string; checked: boolean; checkedAt: string | null }>
    expect(items.map((i) => i.name).sort()).toEqual(['Sunscreen', 'Towels'])
    expect(items.every((i) => i.checked === false && i.checkedAt === null)).toBe(true)
  })

  it('a template stays editable and apply reflects its CURRENT items', async () => {
    const listId = await makeBeachList()
    await call('POST', `/api/lists/${listId}/save-as-template`, kevin)
    // edit the template AFTER converting — add an item
    await call('POST', `/api/lists/${listId}/items`, kevin, { name: 'Cooler', category: 'Gear' })

    const res = await call('POST', `/api/lists/templates/${listId}/apply`, kevin, { name: 'Beach Day — July 4' })
    expect(res.statusCode).toBe(201)
    const list = JSON.parse(res.body).list
    expect(list).toMatchObject({ name: 'Beach Day — July 4', listType: 'custom' })

    // fresh list in the rail, carrying the LATEST template items, unchecked
    const rail = JSON.parse((await call('GET', '/api/lists', kevin)).body).lists as Array<{ id: string; listType: string }>
    expect(rail.find((l) => l.id === list.id)?.listType).toBe('custom')
    const detail = JSON.parse((await call('GET', `/api/lists/${list.id}`, kevin)).body)
    const items = detail.items as Array<{ name: string; checked: boolean }>
    expect(items.map((i) => i.name).sort()).toEqual(['Cooler', 'Sunscreen', 'Towels'])
    expect(items.every((i) => i.checked === false)).toBe(true)

    // provenance recorded; the template itself is untouched
    const row = await withClient((c) =>
      c.query<{ source_template_id: string | null }>(`select source_template_id from lists where id=$1`, [list.id])
    )
    expect(row.rows[0].source_template_id).toBe(listId)
  })

  it('defaults the applied list name from the template when none is given', async () => {
    const listId = await makeBeachList('Camping kit')
    await call('POST', `/api/lists/${listId}/save-as-template`, kevin)
    const res = await call('POST', `/api/lists/templates/${listId}/apply`, kevin)
    expect(res.statusCode).toBe(201)
    expect(JSON.parse(res.body).list.name).toBe('Camping kit')
  })

  it('only a plain custom list converts — grocery and already-templates 404', async () => {
    // the auto grocery list can't be templated
    const grocery = JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).list
    expect((await call('POST', `/api/lists/${grocery.id}/save-as-template`, kevin)).statusCode).toBe(404)
    // converting twice: the second call sees a template, not a custom list
    const listId = await makeBeachList()
    expect((await call('POST', `/api/lists/${listId}/save-as-template`, kevin)).statusCode).toBe(201)
    expect((await call('POST', `/api/lists/${listId}/save-as-template`, kevin)).statusCode).toBe(404)
  })

  it('unmark-template moves a template back into the rail', async () => {
    const listId = await makeBeachList()
    await call('POST', `/api/lists/${listId}/save-as-template`, kevin)
    const res = await call('POST', `/api/lists/${listId}/unmark-template`, kevin)
    expect(res.statusCode).toBe(201)
    expect(JSON.parse(res.body).list).toMatchObject({ id: listId, listType: 'custom' })

    // back in the rail, gone from templates
    const rail = JSON.parse((await call('GET', '/api/lists', kevin)).body).lists as Array<{ id: string }>
    expect(rail.some((l) => l.id === listId)).toBe(true)
    const templates = JSON.parse((await call('GET', '/api/lists/templates', kevin)).body).templates as Array<{ id: string }>
    expect(templates.some((t) => t.id === listId)).toBe(false)
    // unmark on a non-template 404s
    expect((await call('POST', `/api/lists/${listId}/unmark-template`, kevin)).statusCode).toBe(404)
  })

  it('404s convert / apply / unmark for bad ids and another household', async () => {
    const listId = await makeBeachList()
    expect((await call('POST', '/api/lists/not-a-uuid/save-as-template', kevin)).statusCode).toBe(404)
    expect((await call('POST', '/api/lists/00000000-0000-0000-0000-000000000000/save-as-template', kevin)).statusCode).toBe(404)
    expect((await call('POST', '/api/lists/00000000-0000-0000-0000-000000000000/unmark-template', kevin)).statusCode).toBe(404)
    expect((await call('POST', '/api/lists/templates/00000000-0000-0000-0000-000000000000/apply', kevin)).statusCode).toBe(404)
    const kelly = mint('dev|kelly')
    expect((await call('POST', `/api/lists/${listId}/save-as-template`, kelly)).statusCode).toBe(404)
  })
})

// The grocery board can be viewed/built one week at a time. Meal-derived ('auto') rows
// and off-plan recipe adds ('recipe') belong to a week; manually-typed rows are global.
// Building or checking one week must never touch another week's rows.
describe('grocery week switching — never clobber', () => {
  // Use weeks well ahead of thisSunday() so earlier suites' current/next-week data
  // doesn't bleed in.
  const addDays = (iso: string, n: number) => {
    const d = new Date(iso + 'T00:00:00Z')
    d.setUTCDate(d.getUTCDate() + n)
    return d.toISOString().slice(0, 10)
  }
  const weekA = addDays(thisSunday(), 14)
  const weekB = addDays(thisSunday(), 21)

  async function recipe(title: string, ingredients: Array<{ name: string; amount?: number; unit?: string }>) {
    const r = await call('POST', '/api/recipes', kevin, { title, emoji: '🥦' })
    const rid = JSON.parse(r.body).recipe.id as string
    await call('POST', `/api/recipes/${rid}/ingredients`, kevin, { ingredients })
    return rid
  }
  const planOn = (week: string, recipeId: string) =>
    call('POST', '/api/meals/plan', kevin, { date: addDays(week, 2), mealType: 'dinner', recipeId })
  const board = async (week: string) =>
    JSON.parse((await call('GET', `/api/lists/grocery/board?weekStart=${week}`, kevin)).body)
  const rebuild = (week: string) => call('POST', `/api/lists/grocery/rebuild?weekStart=${week}`, kevin)
  const names = (b: { items: Array<{ name: string }> }) => b.items.map((i) => i.name)

  let alpha = ''
  let bravo = ''
  it('builds each week from its own meals and never clobbers the other', async () => {
    alpha = await recipe('WK Alpha', [{ name: 'Alpha Beef', amount: 2, unit: 'lb' }])
    bravo = await recipe('WK Bravo', [{ name: 'Bravo Fish', amount: 1, unit: 'lb' }])
    await planOn(weekA, alpha)
    await planOn(weekB, bravo)

    expect(rebuild(weekA)).resolves // build week A first
    await rebuild(weekA)
    let a = await board(weekA)
    expect(names(a)).toContain('Alpha Beef')
    expect(names(a)).not.toContain('Bravo Fish')
    const alphaRow = a.items.find((i: { name: string }) => i.name === 'Alpha Beef')
    expect(alphaRow.source).toBe('auto')
    expect(alphaRow.weekStart).toBe(weekA)

    // building week B must leave week A's auto rows untouched
    await rebuild(weekB)
    const b = await board(weekB)
    expect(names(b)).toContain('Bravo Fish')
    expect(names(b)).not.toContain('Alpha Beef')
    a = await board(weekA)
    expect(names(a)).toContain('Alpha Beef') // still here — not clobbered
    expect(names(a)).not.toContain('Bravo Fish')

    // rebuilding week A again doesn't disturb week B
    await rebuild(weekA)
    expect(names(await board(weekB))).toContain('Bravo Fish')
  })

  it('shows a manually-typed item on every week (global)', async () => {
    await call('POST', '/api/lists/grocery/items', kevin, { name: 'Paper towels' })
    expect(names(await board(weekA))).toContain('Paper towels')
    expect(names(await board(weekB))).toContain('Paper towels')
  })

  it('checking a week’s auto item does not affect another week', async () => {
    const a = await board(weekA)
    const alphaRow = a.items.find((i: { name: string }) => i.name === 'Alpha Beef')
    expect((await call('PATCH', `/api/list-items/${alphaRow.id}`, kevin, { checked: true })).statusCode).toBe(200)
    const b = await board(weekB)
    const bravoRow = b.items.find((i: { name: string }) => i.name === 'Bravo Fish')
    expect(bravoRow.checked).toBe(false)
  })

  it('scopes an off-plan recipe add to the week it is added to', async () => {
    const charlie = await recipe('WK Charlie', [{ name: 'Charlie Corn', amount: 1, unit: 'can' }])
    expect((await call('POST', `/api/lists/grocery/from-recipe/${charlie}?weekStart=${weekA}`, kevin)).statusCode).toBe(201)
    expect(names(await board(weekA))).toContain('Charlie Corn')
    expect(names(await board(weekB))).not.toContain('Charlie Corn')
  })

  it('keeps an off-plan row’s quantity coherent — no cross-week accumulation', async () => {
    // Off-plan "Shared Kale" on week A, plus a planned recipe needing it in EACH week.
    const offplan = await recipe('WK Kale Salad', [{ name: 'Shared Kale', amount: 1, unit: 'bunch' }])
    const plannedA = await recipe('WK Kale A', [{ name: 'Shared Kale', amount: 1, unit: 'bunch' }])
    const plannedB = await recipe('WK Kale B', [{ name: 'Shared Kale', amount: 1, unit: 'bunch' }])
    await call('POST', `/api/lists/grocery/from-recipe/${offplan}?weekStart=${weekA}`, kevin)
    await planOn(weekA, plannedA)
    await planOn(weekB, plannedB)

    await rebuild(weekA) // credits week A's planned portion onto the off-plan row: 1 + 1 = 2
    let kaleA = (await board(weekA)).items.filter((i: { name: string }) => i.name === 'Shared Kale')
    expect(kaleA).toHaveLength(1)
    const qtyAfterA = kaleA[0].quantity

    // rebuilding week B must NOT touch week A's off-plan Shared Kale row
    await rebuild(weekB)
    kaleA = (await board(weekA)).items.filter((i: { name: string }) => i.name === 'Shared Kale')
    expect(kaleA).toHaveLength(1)
    expect(kaleA[0].quantity).toBe(qtyAfterA) // unchanged by week B's rebuild
    // week B has its own Shared Kale (from plannedB), independent of week A's
    expect(names(await board(weekB))).toContain('Shared Kale')
  })

  it('"start over" clears this week’s checks without touching another week OR the global list', async () => {
    // check a week-A item (Charlie Corn @ weekA), a week-B item (Shared Kale @ weekB),
    // and a global manual item (the running list, shown on every week)
    const wa = (await board(weekA)).items.find((i: { name: string }) => i.name === 'Charlie Corn')
    await call('PATCH', `/api/list-items/${wa.id}`, kevin, { checked: true })
    const wb = (await board(weekB)).items.find((i: { name: string }) => i.name === 'Shared Kale')
    await call('PATCH', `/api/list-items/${wb.id}`, kevin, { checked: true })
    await call('POST', '/api/lists/grocery/items', kevin, { name: 'Global Napkins' })
    const napkin = (await board(weekA)).items.find((i: { name: string }) => i.name === 'Global Napkins')
    await call('PATCH', `/api/list-items/${napkin.id}`, kevin, { checked: true })

    // start over on week A
    const res = await call('POST', `/api/lists/grocery/clear-checks?weekStart=${weekA}`, kevin)
    expect(res.statusCode).toBe(200)

    // week A's own item is now unchecked...
    expect((await board(weekA)).items.find((i: { name: string }) => i.name === 'Charlie Corn').checked).toBe(false)
    // ...but week B's item is untouched, and the global item keeps its check (it's the
    // running list — clearing it from one week would un-check it everywhere)
    expect((await board(weekB)).items.find((i: { name: string }) => i.name === 'Shared Kale').checked).toBe(true)
    expect((await board(weekA)).items.find((i: { name: string }) => i.name === 'Global Napkins').checked).toBe(true)
  })

  it('removing an off-plan recipe from one week keeps its credit on another week (no cross-week strip)', async () => {
    const r = await recipe('WK Cross', [{ name: 'Cross Beef', amount: 1, unit: 'lb' }])
    // off-plan add to week A, and plan the SAME recipe as a meal in week B (a free slot), built
    await call('POST', `/api/lists/grocery/from-recipe/${r}?weekStart=${weekA}`, kevin)
    await call('POST', '/api/meals/plan', kevin, { date: addDays(weekB, 4), mealType: 'dinner', recipeId: r })
    await rebuild(weekB)
    expect((await board(weekB)).items.find((i: { name: string }) => i.name === 'Cross Beef').sourceRecipeIds).toContain(r)

    // remove the off-plan add from week A
    await call('DELETE', `/api/lists/grocery/from-recipe/${r}?weekStart=${weekA}`, kevin)

    // week B's planned-meal row must STILL credit r (its color dot survives)
    const wbAfter = (await board(weekB)).items.find((i: { name: string }) => i.name === 'Cross Beef')
    expect(wbAfter).toBeTruthy()
    expect(wbAfter.sourceRecipeIds).toContain(r)
    // ...and week A's off-plan Cross Beef is gone
    expect((await board(weekA)).items.some((i: { name: string }) => i.name === 'Cross Beef')).toBe(false)
  })

  it('falls back to the current week for an impossible weekStart (no 500)', async () => {
    const res = await call('GET', '/api/lists/grocery/board?weekStart=2026-13-45', kevin)
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body).weekStart).not.toBe('2026-13-45')
  })
})

// The 0088 backfill must stamp legacy (pre-0087) weekless rows to the SAME date the board
// shows for "this week" — for BOTH first-day-of-week prefs — or those rows would vanish on
// deploy (the Sunday-vs-Monday trap). This runs the REAL migration SQL, so a drift between
// the SQL date math and the server's `householdWeekStart` fails the test.
describe('grocery week backfill (0088) — legacy rows land on the board default week', () => {
  const backfillUpSql = readFileSync(new URL('../migrations/0088_backfill_list_item_week.sql', import.meta.url), 'utf8').split('-- Down Migration')[0]

  for (const pref of ['sunday', 'monday'] as const) {
    it(`stamps a weekless auto row onto this week for a ${pref}-start household`, async () => {
      // Derive kevin's grocery list + household from HIS board (deterministic — a bare
      // `households limit 1` can return a different/foreign household across calls).
      const listId = JSON.parse((await call('GET', '/api/lists/grocery/board', kevin)).body).list.id as string
      const householdId = (await withClient((c) => c.query<{ household_id: string }>(`select household_id from lists where id=$1`, [listId]))).rows[0].household_id
      // a non-UTC timezone exercises the tz path in both the SQL and householdWeekStart
      await withClient((c) => c.query(`update households set week_start=$1, timezone='America/Chicago' where id=$2`, [pref, householdId]))
      const name = `Legacy ${pref} kale`
      // a legacy row: meal-derived but weekless (as it would be right after 0087)
      await withClient((c) => c.query(
        `insert into list_items (household_id, list_id, name, source, week_start) values ($1,$2,$3,'auto',null)`,
        [householdId, listId, name]
      ))

      await withClient((c) => c.query(backfillUpSql)) // run the real 0088 UPDATE

      // The board's DEFAULT week (no ?weekStart=) must now include it — proving the SQL
      // stamp equals what householdWeekStart returns for this pref/timezone. If they
      // disagreed, the row's week wouldn't match board.weekStart and it wouldn't appear.
      const b = JSON.parse((await call('GET', '/api/lists/grocery/board', kevin)).body)
      const row = b.items.find((i: { name: string }) => i.name === name)
      expect(row).toBeTruthy()
      expect(row.weekStart).toBe(b.weekStart)
    })
  }

  afterAll(async () => {
    await withClient((c) => c.query(`update households set week_start='sunday' where id in (select id from households)`))
  })
})

// ---- #4 bulk edit + #5 completed-item lifecycle -----------------------------
describe('list-item bulk edit + completed-item lifecycle', () => {
  async function newList(name: string): Promise<string> {
    return JSON.parse((await call('POST', '/api/lists', kevin, { name })).body).list.id
  }
  async function addItem(listId: string, name: string, extra: Record<string, unknown> = {}): Promise<string> {
    return JSON.parse((await call('POST', `/api/lists/${listId}/items`, kevin, { name, ...extra })).body).item.id
  }
  async function getItems(listId: string): Promise<Array<Record<string, any>>> {
    return JSON.parse((await call('GET', `/api/lists/${listId}`, kevin)).body).items
  }
  async function railCount(listId: string): Promise<number> {
    const lists = JSON.parse((await call('GET', '/api/lists', kevin)).body).lists as Array<{ id: string; itemCount: number }>
    return lists.find((l) => l.id === listId)!.itemCount
  }

  it('list total (itemCount) counts only unchecked items', async () => {
    const list = await newList('Count list')
    const a = await addItem(list, 'A')
    await addItem(list, 'B')
    expect(await railCount(list)).toBe(2)
    await call('PATCH', `/api/list-items/${a}`, kevin, { checked: true })
    expect(await railCount(list)).toBe(1)
  })

  it('grocery total ticks down as items are checked into the cart', async () => {
    const groceryId = JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).list.id
    const before = await railCount(groceryId)
    const gi = JSON.parse((await call('POST', '/api/lists/grocery/items', kevin, { name: 'Count-grocery' })).body).item.id
    expect(await railCount(groceryId)).toBe(before + 1)
    // checking it into the cart drops the count (the badge shows what's left to get)
    await call('PATCH', `/api/list-items/${gi}`, kevin, { checked: true })
    expect(await railCount(groceryId)).toBe(before)
  })

  it('auto-clears checked custom-list items older than the window, keeps recent + unchecked', async () => {
    const list = await newList('Auto clear')
    const old = await addItem(list, 'Old checked')
    const fresh = await addItem(list, 'Fresh checked')
    await addItem(list, 'Still active')
    await call('PATCH', `/api/list-items/${old}`, kevin, { checked: true })
    await call('PATCH', `/api/list-items/${fresh}`, kevin, { checked: true })
    // backdate the old one past the 24h default window
    await withClient((c) => c.query(`update list_items set checked_at = now() - interval '25 hours' where id=$1`, [old]))
    const names = (await getItems(list)).map((i) => i.name)
    expect(names).not.toContain('Old checked')
    expect(names).toContain('Fresh checked')
    expect(names).toContain('Still active')
  })

  it('never auto-clears a custom list whose auto_clear_checked is NULL (the "never" sentinel)', async () => {
    const list = await newList('No auto clear')
    const old = await addItem(list, 'Old checked forever')
    await call('PATCH', `/api/list-items/${old}`, kevin, { checked: true })
    // Opt this list out of auto-clear (null = never), overriding the 24h default,
    // and backdate the checked item well past any window.
    await withClient((c) => c.query(`update lists set auto_clear_checked = null where id=$1`, [list]))
    await withClient((c) => c.query(`update list_items set checked_at = now() - interval '100 hours' where id=$1`, [old]))
    const names = (await getItems(list)).map((i) => i.name)
    expect(names).toContain('Old checked forever')
  })

  it('keeps a grocery item checked this week (checked = in-cart)', async () => {
    const gi = JSON.parse((await call('POST', '/api/lists/grocery/items', kevin, { name: 'Milk-autoclear' })).body).item.id
    await call('PATCH', `/api/list-items/${gi}`, kevin, { checked: true })
    const items = JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).items as Array<{ name: string }>
    expect(items.find((i) => i.name === 'Milk-autoclear')).toBeTruthy()
    const board = JSON.parse((await call('GET', '/api/lists/grocery/board', kevin)).body)
    expect(board.items.find((i: { name: string }) => i.name === 'Milk-autoclear')).toMatchObject({ checked: true })
  })

  it('clears a hand-added grocery item checked before this household week began', async () => {
    const board = JSON.parse((await call('GET', '/api/lists/grocery/board', kevin)).body)
    const lastWeek = isoAdd(board.weekStart, -7)
    const old = JSON.parse((await call('POST', '/api/lists/grocery/items', kevin, { name: 'Bought-last-week' })).body).item.id
    await call('PATCH', `/api/list-items/${old}`, kevin, { checked: true })
    // A legacy check with no checked_at falls back to updated_at.
    const legacy = JSON.parse((await call('POST', '/api/lists/grocery/items', kevin, { name: 'Legacy-check' })).body).item.id
    // A meal-plan row keyed to last week is that week's record, never swept.
    const [planned] = (
      await withClient((c) =>
        c.query<{ id: string }>(
          `insert into list_items (household_id, list_id, name, source, checked, checked_at, week_start)
           select household_id, id, 'Planned-last-week', 'auto', true, now() - interval '8 days', $1 from lists where id = $2
           returning id`,
          [lastWeek, board.list.id]
        )
      )
    ).rows
    // A legacy meal-plan row with no week: the rebuild absorbs it and keeps its check.
    const [legacyAuto] = (
      await withClient((c) =>
        c.query<{ id: string }>(
          `insert into list_items (household_id, list_id, name, source, checked, checked_at)
           select household_id, id, 'Legacy-auto', 'auto', true, now() - interval '8 days' from lists where id = $1
           returning id`,
          [board.list.id]
        )
      )
    ).rows
    await withClient(async (c) => {
      await c.query(`update list_items set checked_at = now() - interval '8 days' where id = $1`, [old])
      await c.query(`alter table list_items disable trigger trg_list_items_updated`)
      await c.query(`update list_items set checked = true, checked_at = null, updated_at = now() - interval '8 days' where id = $1`, [legacy])
      await c.query(`alter table list_items enable trigger trg_list_items_updated`)
    })

    const names = (JSON.parse((await call('GET', '/api/lists/grocery/board', kevin)).body).items as Array<{ name: string }>).map((i) => i.name)
    expect(names).not.toContain('Bought-last-week')
    expect(names).not.toContain('Legacy-check')
    const deleted = await withClient((c) =>
      c.query<{ id: string; deleted: boolean }>(`select id, deleted_at is not null as deleted from list_items where id = any($1)`, [[old, legacy, planned.id, legacyAuto.id]])
    )
    expect(Object.fromEntries(deleted.rows.map((r) => [r.id, r.deleted]))).toEqual({ [old]: true, [legacy]: true, [planned.id]: false, [legacyAuto.id]: false })
  })

  it('sweeps on the plain grocery list read too', async () => {
    const gi = JSON.parse((await call('POST', '/api/lists/grocery/items', kevin, { name: 'Swept-on-read' })).body).item.id
    await call('PATCH', `/api/list-items/${gi}`, kevin, { checked: true })
    await withClient((c) => c.query(`update list_items set checked_at = now() - interval '8 days' where id=$1`, [gi]))
    const items = JSON.parse((await call('GET', '/api/lists/grocery', kevin)).body).items as Array<{ name: string }>
    expect(items.find((i) => i.name === 'Swept-on-read')).toBeUndefined()
  })

  it('manual clear-completed removes checked items, keeps unchecked', async () => {
    const list = await newList('Clear done')
    const a = await addItem(list, 'Done 1')
    const b = await addItem(list, 'Done 2')
    await addItem(list, 'Not done')
    await call('PATCH', `/api/list-items/${a}`, kevin, { checked: true })
    await call('PATCH', `/api/list-items/${b}`, kevin, { checked: true })
    const res = await call('POST', `/api/lists/${list}/clear-completed`, kevin)
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body).cleared).toBe(2)
    expect((await getItems(list)).map((i) => i.name)).toEqual(['Not done'])
  })

  it('bulk-edits section, priority and assignee across many items', async () => {
    const list = await newList('Bulk')
    const a = await addItem(list, 'A')
    const b = await addItem(list, 'B')
    const res = await call('PATCH', '/api/list-items/bulk', kevin, {
      ids: [a, b],
      patch: { section: 'GEAR', priority: 5 },
    })
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body).updated).toBe(2)
    for (const it of await getItems(list)) {
      expect(it.section).toBe('GEAR')
      expect(it.priority).toBe(5)
    }
  })

  it('bulk-edit prefers `section` over the legacy `category` alias when both are sent', async () => {
    const list = await newList('Bulk precedence')
    const a = await addItem(list, 'A')
    const res = await call('PATCH', '/api/list-items/bulk', kevin, {
      ids: [a],
      patch: { section: 'FROM_SECTION', category: 'FROM_CATEGORY' },
    })
    expect(res.statusCode).toBe(200)
    expect((await getItems(list))[0].section).toBe('FROM_SECTION')
  })

  it('bulk edit is tenant-scoped — cannot touch another household\'s items (IDOR)', async () => {
    // seed a foreign list+item directly in Kelly's household
    const foreignItem = await withClient(async (c) => {
      const hid = (await c.query<{ household_id: string }>(`select household_id from persons where id=$1`, [foreignPersonId])).rows[0].household_id
      const l = (await c.query<{ id: string }>(`insert into lists (household_id, name, list_type, created_by) values ($1,'KL','custom',$2) returning id`, [hid, foreignPersonId])).rows[0].id
      return (await c.query<{ id: string }>(`insert into list_items (household_id, list_id, name, priority, created_by) values ($1,$2,'Secret',3,$3) returning id`, [hid, l, foreignPersonId])).rows[0].id
    })
    const res = await call('PATCH', '/api/list-items/bulk', kevin, { ids: [foreignItem], patch: { priority: 1 } })
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body).updated).toBe(0)
    const still = await withClient((c) => c.query<{ priority: number; deleted_at: string | null }>(`select priority, deleted_at from list_items where id=$1`, [foreignItem]))
    expect(still.rows[0].priority).toBe(3)
    expect(still.rows[0].deleted_at).toBeNull()
  })

  it('bulk edit rejects an assignee outside the household', async () => {
    const list = await newList('Bulk validate')
    const a = await addItem(list, 'A')
    const res = await call('PATCH', '/api/list-items/bulk', kevin, { ids: [a], patch: { assignedTo: foreignPersonId } })
    expect(res.statusCode).toBe(404)
  })

  it('bulk edit rejects an empty id list', async () => {
    const res = await call('PATCH', '/api/list-items/bulk', kevin, { ids: [], patch: { priority: 2 } })
    expect(res.statusCode).toBe(400)
  })
})
