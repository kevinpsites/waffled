// The list tools past add/edit/check: delete a list, clear checks, rebuild and trim the
// grocery list, templates, pantry staples and bulk edits. Each goes through the service
// its route uses; another household's id reads as not found.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startMcpHarness, bearer, keyed, json, type McpHarness } from './helpers/mcp'
import { localYmd } from '../src/modules/capture/tz'

const TZ = 'America/Chicago'
const UNKNOWN = '11111111-2222-4333-8444-555555555555'
let h: McpHarness
let kevin = ''
let wally = { id: '', token: '' }
let otherHousehold = ''
let theirList = ''
let today = ''

const lastAudit = async () =>
  (await h.sql<{ tool: string; outcome: string; target_ids: Record<string, unknown> }>(
    `select tool, outcome, target_ids from mcp_audit where household_id = $1 order by created_at desc limit 1`,
    [h.householdId]
  ))[0]
const ok = (res: { isError?: boolean; content: unknown }) => expect(res.isError, JSON.stringify(res.content)).toBeFalsy()
const refused = (res: { isError?: boolean; content: Array<{ text: string }> }, re: RegExp) => {
  expect(res.isError, JSON.stringify(res.content)).toBe(true)
  expect(res.content[0].text).toMatch(re)
}
const newList = async (name: string) => json(await h.call('POST', '/api/lists', kevin, { name })).list.id as string
const addItem = async (listId: string, name: string) =>
  json(await h.call('POST', `/api/lists/${listId}/items`, kevin, { name })).item.id as string
const groceryId = async () =>
  (await h.sql<{ id: string }>(`select id from lists where household_id = $1 and list_type = 'grocery' and deleted_at is null`, [h.householdId]))[0].id
const setModules = (mods: Record<string, boolean>) => h.call('PATCH', '/api/household/modules', kevin, mods)

beforeAll(async () => {
  h = await startMcpHarness()
  kevin = h.owner
  wally = await h.addMember('Wally', 'kid')
  today = localYmd(new Date(), TZ)
  otherHousehold = (await h.sql<{ id: string }>(`insert into households (name, timezone) values ('Other','UTC') returning id`))[0].id
  theirList = (await h.sql<{ id: string }>(
    `insert into lists (household_id, name, list_type, is_auto_built) values ($1, 'Their list', 'custom', false) returning id`,
    [otherHousehold]
  ))[0].id
  await h.call('GET', '/api/lists', kevin)
})

afterAll(async () => {
  await h?.close()
})

describe('module and scope gates', () => {
  it('every new list tool needs lists scopes and hides when lists is off', async () => {
    const names = [
      'delete_list', 'clear_checked_items', 'clear_grocery_checks', 'rebuild_grocery_list', 'remove_recipe_from_grocery_list',
      'list_list_templates', 'apply_list_template', 'save_list_as_template', 'unmark_list_template',
      'list_pantry_staples', 'add_pantry_staple', 'remove_pantry_staple', 'bulk_update_list_items',
    ]
    const listed = () => h.rpc(bearer(kevin), 'tools/list').then((r) => json(r).result.tools.map((t: { name: string }) => t.name))
    expect(await listed()).toEqual(expect.arrayContaining(names))
    await setModules({ lists: false })
    try {
      const off = await listed()
      for (const n of names) expect(off).not.toContain(n)
      refused(await h.tool(bearer(kevin), 'delete_list', { listId: UNKNOWN }), /lists module is not enabled/)
    } finally {
      await setModules({ lists: true })
    }
    const readKey = await h.mintKey(kevin, 'lists-read', ['lists:read'])
    refused(await h.tool(keyed(readKey), 'delete_list', { listId: UNKNOWN }), /lists:write/)
    ok(await h.tool(keyed(readKey), 'list_list_templates', {}))
  })
})

describe('delete_list', () => {
  it('deletes a custom list and its items, and audits it', async () => {
    const id = await newList('Camping')
    const item = await addItem(id, 'Tent')
    const res = await h.tool(bearer(wally.token), 'delete_list', { listId: id })
    ok(res)
    expect(res.structuredContent).toMatchObject({ deleted: true, listId: id })
    const [row] = await h.sql<{ deleted: boolean }>(`select deleted_at is not null as deleted from lists where id = $1`, [id])
    expect(row.deleted).toBe(true)
    const [it] = await h.sql<{ deleted: boolean }>(`select deleted_at is not null as deleted from list_items where id = $1`, [item])
    expect(it.deleted).toBe(true)
    expect(await lastAudit()).toMatchObject({ tool: 'delete_list', outcome: 'ok', target_ids: { listId: id } })
  })

  it('refuses the grocery list, another household list and bad ids', async () => {
    refused(await h.tool(bearer(kevin), 'delete_list', { listId: await groceryId() }), /grocery list/i)
    refused(await h.tool(bearer(kevin), 'delete_list', { listId: theirList }), /not found/)
    refused(await h.tool(bearer(kevin), 'delete_list', { listId: UNKNOWN }), /not found/)
    refused(await h.tool(bearer(kevin), 'delete_list', { listId: 'nope' }), /id/)
    expect((await h.sql(`select 1 from lists where id = $1 and deleted_at is null`, [theirList])).length).toBe(1)
  })

  it('says it is destructive', async () => {
    const tools = json(await h.rpc(bearer(kevin), 'tools/list')).result.tools
    const t = tools.find((x: { name: string }) => x.name === 'delete_list')
    expect(t.annotations.destructiveHint).toBe(true)
    expect(t.description).toMatch(/permanently|cannot be undone/i)
  })
})

describe('clear_checked_items', () => {
  it('removes only the checked items from a custom list', async () => {
    const id = await newList('Errands')
    const done = await addItem(id, 'Post office')
    const open = await addItem(id, 'Bank')
    await h.call('PATCH', `/api/list-items/${done}`, kevin, { checked: true })
    const res = await h.tool(bearer(kevin), 'clear_checked_items', { listId: id })
    ok(res)
    expect(res.structuredContent.cleared).toBe(1)
    const rows = await h.sql<{ id: string }>(`select id from list_items where list_id = $1 and deleted_at is null`, [id])
    expect(rows.map((r) => r.id)).toEqual([open])
  })

  it('points the grocery list at clear_grocery_checks and refuses foreign ids', async () => {
    refused(await h.tool(bearer(kevin), 'clear_checked_items', { listId: await groceryId() }), /clear_grocery_checks/)
    refused(await h.tool(bearer(kevin), 'clear_checked_items', { listId: theirList }), /not found/)
    refused(await h.tool(bearer(kevin), 'clear_checked_items', {}), /listId/)
  })
})

describe('clear_grocery_checks and rebuild_grocery_list', () => {
  it('un-checks the week and rebuilds from the meal plan', async () => {
    const recipe = json(await h.call('POST', '/api/recipes', kevin, { title: 'Chili', ingredients: [{ name: 'Kidney beans' }] })).recipe.id
    expect((await h.call('POST', '/api/meals/plan', kevin, { date: today, mealType: 'dinner', recipeId: recipe })).statusCode).toBe(200)
    const rebuilt = await h.tool(bearer(kevin), 'rebuild_grocery_list', {})
    ok(rebuilt)
    expect(rebuilt.structuredContent.items.map((i: { name: string }) => i.name)).toContain('Kidney beans')
    const beans = rebuilt.structuredContent.items.find((i: { name: string }) => i.name === 'Kidney beans')
    await h.call('PATCH', `/api/list-items/${beans.id}`, kevin, { checked: true })
    const cleared = await h.tool(bearer(kevin), 'clear_grocery_checks', { week: today })
    ok(cleared)
    expect(cleared.structuredContent.cleared).toBeGreaterThanOrEqual(1)
    const [row] = await h.sql<{ checked: boolean }>(`select checked from list_items where id = $1`, [beans.id])
    expect(row.checked).toBe(false)
  })

  it('rebuild needs meals:read too', async () => {
    const key = await h.mintKey(kevin, 'lists-only', ['lists:read', 'lists:write'])
    refused(await h.tool(keyed(key), 'rebuild_grocery_list', {}), /meals:read/)
    refused(await h.tool(bearer(kevin), 'clear_grocery_checks', { week: 'soon' }), /YYYY-MM-DD/)
  })
})

describe('remove_recipe_from_grocery_list', () => {
  it("takes a recipe's off-plan ingredients back off", async () => {
    const recipe = json(await h.call('POST', '/api/recipes', kevin, { title: 'Pesto', ingredients: [{ name: 'Basil' }] })).recipe.id
    ok(await h.tool(bearer(kevin), 'add_recipe_to_grocery_list', { recipeId: recipe }))
    const res = await h.tool(bearer(kevin), 'remove_recipe_from_grocery_list', { recipeId: recipe })
    ok(res)
    expect(res.structuredContent.removed).toBe(1)
    const live = await h.sql(`select 1 from list_items where household_id = $1 and name = 'Basil' and deleted_at is null`, [h.householdId])
    expect(live).toHaveLength(0)
  })

  it('needs exactly one of recipeId or mealId and refuses unknown ones', async () => {
    refused(await h.tool(bearer(kevin), 'remove_recipe_from_grocery_list', {}), /exactly one/)
    refused(await h.tool(bearer(kevin), 'remove_recipe_from_grocery_list', { recipeId: UNKNOWN }), /not found/)
    refused(await h.tool(bearer(kevin), 'remove_recipe_from_grocery_list', { mealId: UNKNOWN }), /not found/)
  })
})

describe('templates', () => {
  it('save as template, list, apply, then unmark', async () => {
    const id = await newList('Beach packing')
    await addItem(id, 'Towels')
    const saved = await h.tool(bearer(kevin), 'save_list_as_template', { listId: id })
    ok(saved)
    expect(saved.structuredContent.template).toMatchObject({ id, listType: 'template' })
    const listed = await h.tool(bearer(kevin), 'list_list_templates', {})
    ok(listed)
    expect(listed.structuredContent.items).toContainEqual(expect.objectContaining({ id, name: 'Beach packing', itemCount: 1 }))
    const one = await h.tool(bearer(kevin), 'list_list_templates', { templateId: id })
    expect(one.structuredContent.template.items.map((i: { name: string }) => i.name)).toEqual(['Towels'])
    const applied = await h.tool(bearer(kevin), 'apply_list_template', { templateId: id, name: 'Beach — July' })
    ok(applied)
    const newId = applied.structuredContent.list.id
    expect(applied.structuredContent.list).toMatchObject({ name: 'Beach — July', listType: 'custom' })
    expect(await lastAudit()).toMatchObject({ tool: 'apply_list_template', target_ids: { templateId: id, created: newId } })
    const items = await h.sql<{ name: string }>(`select name from list_items where list_id = $1 and deleted_at is null`, [newId])
    expect(items.map((i) => i.name)).toEqual(['Towels'])
    ok(await h.tool(bearer(kevin), 'unmark_list_template', { templateId: id }))
    const [row] = await h.sql<{ list_type: string }>(`select list_type from lists where id = $1`, [id])
    expect(row.list_type).toBe('custom')
  })

  it('refuses the grocery list, foreign ids and a non-template', async () => {
    refused(await h.tool(bearer(kevin), 'save_list_as_template', { listId: await groceryId() }), /not found|custom/)
    refused(await h.tool(bearer(kevin), 'save_list_as_template', { listId: theirList }), /not found/)
    refused(await h.tool(bearer(kevin), 'apply_list_template', { templateId: theirList }), /not found/)
    refused(await h.tool(bearer(kevin), 'unmark_list_template', { templateId: await newList('Plain') }), /not found/)
    refused(await h.tool(bearer(kevin), 'list_list_templates', { templateId: theirList }), /not found/)
    refused(await h.tool(bearer(kevin), 'apply_list_template', { templateId: UNKNOWN, name: 'x'.repeat(201) }), /longer/)
  })
})

describe('pantry staples', () => {
  it('lists the defaults, adds one and removes it', async () => {
    const listed = await h.tool(bearer(kevin), 'list_pantry_staples', {})
    ok(listed)
    expect(listed.structuredContent.items.map((s: { name: string }) => s.name)).toContain('Olive oil')
    const added = await h.tool(bearer(kevin), 'add_pantry_staple', { name: 'Soy sauce' })
    ok(added)
    const id = added.structuredContent.staple.id
    expect(await lastAudit()).toMatchObject({ tool: 'add_pantry_staple', target_ids: { created: id } })
    ok(await h.tool(bearer(kevin), 'remove_pantry_staple', { stapleId: id }))
    const live = await h.sql(`select 1 from pantry_staples where id = $1 and deleted_at is null`, [id])
    expect(live).toHaveLength(0)
  })

  it('validates and refuses foreign ids', async () => {
    refused(await h.tool(bearer(kevin), 'add_pantry_staple', { name: '  ' }), /name/)
    refused(await h.tool(bearer(kevin), 'add_pantry_staple', { name: 'x'.repeat(101) }), /longer/)
    const [theirs] = await h.sql<{ id: string }>(`insert into pantry_staples (household_id, name) values ($1, 'Flour') returning id`, [otherHousehold])
    refused(await h.tool(bearer(kevin), 'remove_pantry_staple', { stapleId: theirs.id }), /not found/)
  })
})

describe('bulk_update_list_items', () => {
  it('sets section, store, assignee and priority across items', async () => {
    const id = await newList('Hardware')
    const a = await addItem(id, 'Nails')
    const b = await addItem(id, 'Screws')
    const res = await h.tool(bearer(kevin), 'bulk_update_list_items', { itemIds: [a, b], section: 'Fasteners', store: 'Home Depot', assignedTo: wally.id, priority: 4 })
    ok(res)
    expect(res.structuredContent.updated).toBe(2)
    const rows = await h.sql<{ category: string; store: string; assigned_to: string; priority: number }>(
      `select category, store, assigned_to, priority from list_items where id = any($1::uuid[])`, [[a, b]]
    )
    for (const r of rows) expect(r).toMatchObject({ category: 'Fasteners', store: 'Home Depot', assigned_to: wally.id, priority: 4 })
    ok(await h.tool(bearer(kevin), 'bulk_update_list_items', { itemIds: [a], assignedTo: null }))
    expect((await h.sql<{ assigned_to: string | null }>(`select assigned_to from list_items where id = $1`, [a]))[0].assigned_to).toBeNull()
  })

  it("never touches another household's items and validates", async () => {
    const [theirs] = await h.sql<{ id: string }>(
      `insert into list_items (household_id, list_id, name) values ($1, $2, 'Theirs') returning id`, [otherHousehold, theirList]
    )
    const res = await h.tool(bearer(kevin), 'bulk_update_list_items', { itemIds: [theirs.id], priority: 5 })
    ok(res)
    expect(res.structuredContent.updated).toBe(0)
    refused(await h.tool(bearer(kevin), 'bulk_update_list_items', { itemIds: [theirs.id] }), /at least one/)
    refused(await h.tool(bearer(kevin), 'bulk_update_list_items', { itemIds: [], priority: 2 }), /itemIds/)
    refused(await h.tool(bearer(kevin), 'bulk_update_list_items', { itemIds: Array(101).fill(UNKNOWN), priority: 2 }), /itemIds/)
    refused(await h.tool(bearer(kevin), 'bulk_update_list_items', { itemIds: [theirs.id], priority: 9 }), /priority/)
    refused(await h.tool(bearer(kevin), 'bulk_update_list_items', { itemIds: [theirs.id], assignedTo: UNKNOWN }), /not|member|person/i)
  })
})
