// The pantry tools: see, add, edit, delete and use up on-hand items, and "what can I cook".
// They run the same service as /api/pantry, so the module gate and household scope match.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startMcpHarness, bearer, keyed, json, type McpHarness } from './helpers/mcp'

const UNKNOWN = '11111111-2222-4333-8444-555555555555'
let h: McpHarness
let kevin = ''
let wally = { id: '', token: '' }
let theirItem = ''

const ok = (res: { isError?: boolean; content: unknown }) => expect(res.isError, JSON.stringify(res.content)).toBeFalsy()
const refused = (res: { isError?: boolean; content: Array<{ text: string }> }, re: RegExp) => {
  expect(res.isError, JSON.stringify(res.content)).toBe(true)
  expect(res.content[0].text).toMatch(re)
}
const lastAudit = async () =>
  (await h.sql<{ tool: string; outcome: string; target_ids: Record<string, unknown> }>(
    `select tool, outcome, target_ids from mcp_audit where household_id = $1 order by created_at desc limit 1`,
    [h.householdId]
  ))[0]
const row = async (id: string) =>
  (await h.sql<{ name: string; amount: string | null; unit: string | null; location: string; expires_on: string | null; note: string | null; used_up: boolean; deleted: boolean }>(
    `select name, amount, unit, location, expires_on::text, note, used_up_at is not null as used_up, deleted_at is not null as deleted from pantry_items where id = $1`,
    [id]
  ))[0]
const setModules = (mods: Record<string, boolean>) => h.call('PATCH', '/api/household/modules', kevin, mods)

beforeAll(async () => {
  h = await startMcpHarness()
  kevin = h.owner
  wally = await h.addMember('Wally', 'kid')
  await setModules({ pantry: true })
  const other = (await h.sql<{ id: string }>(`insert into households (name, timezone) values ('Other','UTC') returning id`))[0].id
  theirItem = (await h.sql<{ id: string }>(`insert into pantry_items (household_id, name, location) values ($1, 'Their rice', 'Pantry') returning id`, [other]))[0].id
})

afterAll(async () => {
  await h?.close()
})

describe('gates', () => {
  it('hides every pantry tool when the module is off, and needs pantry scopes', async () => {
    const names = ['list_pantry', 'add_pantry_item', 'update_pantry_item', 'delete_pantry_item', 'use_pantry_items', 'what_can_i_cook']
    await setModules({ pantry: false })
    try {
      const listed = json(await h.rpc(bearer(kevin), 'tools/list')).result.tools.map((t: { name: string }) => t.name)
      for (const n of names) expect(listed).not.toContain(n)
      refused(await h.tool(bearer(kevin), 'list_pantry', {}), /pantry module is not enabled/)
    } finally {
      await setModules({ pantry: true })
    }
    const readKey = await h.mintKey(kevin, 'pantry-read', ['pantry:read'])
    ok(await h.tool(keyed(readKey), 'list_pantry', {}))
    refused(await h.tool(keyed(readKey), 'add_pantry_item', { name: 'Rice' }), /pantry:write/)
    refused(await h.tool(keyed(readKey), 'what_can_i_cook', {}), /meals:read/)
  })
})

describe('add, list, edit, delete', () => {
  it('any member adds an item; list_pantry shows it grouped by location', async () => {
    const res = await h.tool(bearer(wally.token), 'add_pantry_item', { name: ' Black beans ', amount: '3', unit: 'can', location: 'Pantry', expiresOn: '2027-03-01', note: 'Top shelf' })
    ok(res)
    const id = res.structuredContent.item.id
    expect(await row(id)).toMatchObject({ name: 'Black beans', amount: '3', unit: 'can', location: 'Pantry', expires_on: '2027-03-01', note: 'Top shelf', used_up: false })
    expect(await lastAudit()).toMatchObject({ tool: 'add_pantry_item', outcome: 'ok', target_ids: { created: id } })
    const listed = await h.tool(bearer(kevin), 'list_pantry', {})
    ok(listed)
    expect(listed.structuredContent.items).toContainEqual(expect.objectContaining({ id, name: 'Black beans', amount: '3', location: 'Pantry' }))
    expect(listed.structuredContent.locations).toContain('Pantry')
    const found = await h.tool(bearer(kevin), 'list_pantry', { query: 'beans' })
    expect(found.structuredContent.items.map((i: { id: string }) => i.id)).toEqual([id])
  })

  it('edits only what is given; null clears the expiry and note; usedUp toggles', async () => {
    const id = json(await h.call('POST', '/api/pantry', kevin, { name: 'Milk', amount: '1', unit: 'gal', location: 'Fridge', expiresOn: '2027-01-02', note: 'whole' })).item.id
    ok(await h.tool(bearer(kevin), 'update_pantry_item', { itemId: id, amount: '0.5' }))
    expect(await row(id)).toMatchObject({ name: 'Milk', amount: '0.5', unit: 'gal', location: 'Fridge', expires_on: '2027-01-02' })
    ok(await h.tool(bearer(kevin), 'update_pantry_item', { itemId: id, expiresOn: null, note: null, usedUp: true }))
    expect(await row(id)).toMatchObject({ expires_on: null, used_up: true })
    expect(await lastAudit()).toMatchObject({ tool: 'update_pantry_item', target_ids: { itemId: id } })
  })

  it('deletes an item and refuses foreign or unknown ids', async () => {
    const id = json(await h.call('POST', '/api/pantry', kevin, { name: 'Old bread' })).item.id
    const del = await h.tool(bearer(kevin), 'delete_pantry_item', { itemId: id })
    ok(del)
    expect((await row(id)).deleted).toBe(true)
    for (const tool of ['update_pantry_item', 'delete_pantry_item']) {
      refused(await h.tool(bearer(kevin), tool, { itemId: theirItem, ...(tool === 'update_pantry_item' ? { name: 'x' } : {}) }), /not found/)
      refused(await h.tool(bearer(kevin), tool, { itemId: UNKNOWN, ...(tool === 'update_pantry_item' ? { name: 'x' } : {}) }), /not found/)
    }
    expect((await row(theirItem)).name).toBe('Their rice')
  })

  it('validates inputs', async () => {
    for (const args of [{}, { name: '  ' }, { name: 'x'.repeat(201) }, { name: 'Ok', expiresOn: 'soon' }, { name: 'Ok', amount: 3 }]) {
      expect((await h.tool(bearer(kevin), 'add_pantry_item', args)).isError, JSON.stringify(args)).toBe(true)
    }
    const id = json(await h.call('POST', '/api/pantry', kevin, { name: 'Flour' })).item.id
    refused(await h.tool(bearer(kevin), 'update_pantry_item', { itemId: id }), /at least one/)
    refused(await h.tool(bearer(kevin), 'update_pantry_item', { itemId: id, name: '' }), /name/)
    refused(await h.tool(bearer(kevin), 'list_pantry', { query: 'x'.repeat(201) }), /longer/)
  })
})

describe('use_pantry_items', () => {
  it('knocks one off a countable amount, or marks it used up', async () => {
    const eggs = json(await h.call('POST', '/api/pantry', kevin, { name: 'Eggs', amount: '2' })).item.id
    const jam = json(await h.call('POST', '/api/pantry', kevin, { name: 'Jam', amount: 'half a jar' })).item.id
    const res = await h.tool(bearer(kevin), 'use_pantry_items', { items: [{ itemId: eggs, mode: 'decrement' }, { itemId: jam, mode: 'used_up' }, { itemId: theirItem, mode: 'used_up' }] })
    ok(res)
    expect(res.structuredContent.items.map((i: { id: string }) => i.id).sort()).toEqual([eggs, jam].sort())
    expect(await row(eggs)).toMatchObject({ amount: '1', used_up: false })
    expect((await row(jam)).used_up).toBe(true)
    expect((await row(theirItem)).used_up).toBe(false)
    expect(await lastAudit()).toMatchObject({ tool: 'use_pantry_items', outcome: 'ok' })
  })

  it('validates the list', async () => {
    refused(await h.tool(bearer(kevin), 'use_pantry_items', { items: [] }), /items/)
    refused(await h.tool(bearer(kevin), 'use_pantry_items', { items: [{ itemId: UNKNOWN, mode: 'eat' }] }), /mode/)
    refused(await h.tool(bearer(kevin), 'use_pantry_items', { items: Array(51).fill({ itemId: UNKNOWN, mode: 'used_up' }) }), /items/)
  })
})

describe('what_can_i_cook', () => {
  it('lists recipes the pantry covers', async () => {
    const recipe = json(await h.call('POST', '/api/recipes', kevin, { title: 'Cheese toast', ingredients: [{ name: 'Sourdough' }, { name: 'Cheddar' }] })).recipe.id
    await h.call('POST', '/api/pantry', kevin, { name: 'Sourdough' })
    await h.call('POST', '/api/pantry', kevin, { name: 'Cheddar' })
    const res = await h.tool(bearer(kevin), 'what_can_i_cook', {})
    ok(res)
    expect(res.structuredContent.ready.map((r: { recipeId: string }) => r.recipeId)).toContain(recipe)
  })
})
