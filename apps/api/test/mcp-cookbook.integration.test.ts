// The meal and recipe tools past create/plan: edit and delete recipes and saved meals, log
// a cook, mark a planned night cooked, collections, a library-shuffle plan draft, reroll and
// swap pool picks. Each runs the route's service; another household's id reads as not found.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startMcpHarness, bearer, keyed, json, type McpHarness } from './helpers/mcp'
import { localYmd } from '../src/modules/capture/tz'

const TZ = 'America/Chicago'
const UNKNOWN = '11111111-2222-4333-8444-555555555555'
let h: McpHarness
let kevin = ''
let wally = { id: '', token: '' }
let other = ''
let theirRecipe = ''
let theirMeal = ''
let today = ''

const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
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
const recipe = async (title: string, extra: Record<string, unknown> = {}) =>
  json(await h.call('POST', '/api/recipes', kevin, { title, ...extra })).recipe.id as string
const meal = async (name: string, recipeIds: string[]) =>
  json(await h.call('POST', '/api/meals', kevin, { name, isSaved: true, recipes: recipeIds.map((recipeId) => ({ recipeId })) })).meal.id as string
const entryOn = async (date: string, mealType = 'dinner') =>
  json(await h.call('GET', `/api/meals/week?start=${date}&days=1`, kevin)).entries.find((e: { mealType: string }) => e.mealType === mealType)
const setModules = (mods: Record<string, boolean>) => h.call('PATCH', '/api/household/modules', kevin, mods)

beforeAll(async () => {
  h = await startMcpHarness()
  kevin = h.owner
  wally = await h.addMember('Wally', 'kid')
  today = localYmd(new Date(), TZ)
  other = (await h.sql<{ id: string }>(`insert into households (name, timezone) values ('Other','UTC') returning id`))[0].id
  theirRecipe = (await h.sql<{ id: string }>(`insert into recipes (household_id, title) values ($1, 'Their stew') returning id`, [other]))[0].id
  theirMeal = (await h.sql<{ id: string }>(`insert into meals (household_id, name, is_saved) values ($1, 'Their feast', true) returning id`, [other]))[0].id
})

afterAll(async () => {
  await h?.close()
})

describe('gates', () => {
  const NAMES = [
    'update_recipe', 'delete_recipe', 'update_meal', 'delete_meal', 'log_cook', 'mark_meal_cooked',
    'list_collections', 'create_collection', 'update_collection', 'delete_collection',
    'suggest_meal_plan', 'reroll_meal', 'set_meal_pick',
  ]

  it('hides every tool when meals is off, and writes need meals:write', async () => {
    await setModules({ meals: false })
    try {
      const listed = json(await h.rpc(bearer(kevin), 'tools/list')).result.tools.map((t: { name: string }) => t.name)
      for (const n of NAMES) expect(listed).not.toContain(n)
      refused(await h.tool(bearer(kevin), 'delete_recipe', { recipeId: UNKNOWN }), /meals module is not enabled/)
    } finally {
      await setModules({ meals: true })
    }
    const readKey = await h.mintKey(kevin, 'meals-read', ['meals:read'])
    ok(await h.tool(keyed(readKey), 'list_collections', {}))
    refused(await h.tool(keyed(readKey), 'update_recipe', { recipeId: UNKNOWN, title: 'x' }), /meals:write/)
  })

  it('the deletes are flagged destructive and say what goes with them', async () => {
    const tools = json(await h.rpc(bearer(kevin), 'tools/list')).result.tools
    for (const n of ['delete_recipe', 'delete_meal', 'delete_collection']) {
      const t = tools.find((x: { name: string }) => x.name === n)
      expect(t.annotations.destructiveHint, n).toBe(true)
      expect(t.description, n).toMatch(/permanently|cannot be undone/i)
    }
  })
})

describe('update_recipe and delete_recipe', () => {
  it('edits only the fields given and replaces ingredients and steps when sent', async () => {
    const id = await recipe('Tacos', { servings: 4, ingredients: [{ name: 'Tortillas' }], steps: [{ instruction: 'Warm' }] })
    const res = await h.tool(bearer(wally.token), 'update_recipe', { recipeId: id, title: 'Fish tacos', isFavorite: true })
    ok(res)
    expect(res.structuredContent.recipe).toMatchObject({ id, title: 'Fish tacos', servings: 4, isFavorite: true })
    expect(await lastAudit()).toMatchObject({ tool: 'update_recipe', target_ids: { recipeId: id } })
    ok(await h.tool(bearer(kevin), 'update_recipe', { recipeId: id, ingredients: [{ name: 'Cod', amount: 1, unit: 'lb' }, { name: 'Cabbage' }], steps: ['Fry the cod', 'Assemble'] }))
    const full = await h.tool(bearer(kevin), 'get_recipe', { recipeId: id })
    expect(full.structuredContent.recipe.ingredients.map((i: { name: string }) => i.name)).toEqual(['Cod', 'Cabbage'])
    expect(full.structuredContent.recipe.steps.map((s: { instruction: string }) => s.instruction)).toEqual(['Fry the cod', 'Assemble'])
  })

  it('keeps step timers, step ingredient links and display text when the lists come back edited', async () => {
    const id = await recipe('Risotto', {
      ingredients: [{ name: 'Arborio rice', amount: 1, unit: 'cup' }, { name: 'Salt', display: 'salt to taste' }],
      steps: [{ instruction: 'Toast the rice', timerSeconds: 120, ingredients: ['Arborio rice'] }, { instruction: 'Add stock slowy', timerSeconds: 1080 }],
    })
    const read = (await h.tool(bearer(kevin), 'get_recipe', { recipeId: id })).structuredContent.recipe
    expect(read.steps[0]).toMatchObject({ timerSeconds: 120, ingredients: ['Arborio rice'] })
    ok(await h.tool(bearer(kevin), 'update_recipe', {
      recipeId: id,
      steps: ['Toast the rice', 'Add stock slowly'],
      ingredients: [{ name: 'Arborio rice', amount: 1, unit: 'cup' }, { name: 'Salt' }],
    }))
    const after = (await h.tool(bearer(kevin), 'get_recipe', { recipeId: id })).structuredContent.recipe
    expect(after.steps).toEqual([
      expect.objectContaining({ instruction: 'Toast the rice', timerSeconds: 120, ingredients: ['Arborio rice'] }),
      expect.objectContaining({ instruction: 'Add stock slowly', timerSeconds: 1080 }),
    ])
    expect(after.ingredients.find((i: { name: string }) => i.name === 'Salt').display).toBe('salt to taste')
    ok(await h.tool(bearer(kevin), 'update_recipe', { recipeId: id, steps: [{ instruction: 'Toast the rice', timerSeconds: null }, 'Stir in stock', 'Rest'] }))
    const third = (await h.tool(bearer(kevin), 'get_recipe', { recipeId: id })).structuredContent.recipe
    expect(third.steps.map((s: { timerSeconds: number | null }) => s.timerSeconds)).toEqual([null, null, null])
  })

  it('validates and refuses foreign recipes', async () => {
    const id = await recipe('Soup')
    refused(await h.tool(bearer(kevin), 'update_recipe', { recipeId: id }), /at least one/)
    refused(await h.tool(bearer(kevin), 'update_recipe', { recipeId: id, title: 'x'.repeat(201) }), /longer/)
    refused(await h.tool(bearer(kevin), 'update_recipe', { recipeId: id, servings: 0 }), /servings/)
    refused(await h.tool(bearer(kevin), 'update_recipe', { recipeId: id, ingredients: [{ amount: 2 }] }), /name/)
    refused(await h.tool(bearer(kevin), 'update_recipe', { recipeId: theirRecipe, title: 'Mine now' }), /not found/)
    expect((await h.sql<{ title: string }>(`select title from recipes where id = $1`, [theirRecipe]))[0].title).toBe('Their stew')
  })

  it('deletes a recipe', async () => {
    const id = await recipe('Gone')
    ok(await h.tool(bearer(kevin), 'delete_recipe', { recipeId: id }))
    expect((await h.sql(`select 1 from recipes where id = $1 and deleted_at is null`, [id])).length).toBe(0)
    refused(await h.tool(bearer(kevin), 'delete_recipe', { recipeId: id }), /not found/)
    refused(await h.tool(bearer(kevin), 'delete_recipe', { recipeId: theirRecipe }), /not found/)
  })
})

describe('update_meal and delete_meal', () => {
  it('renames, sets servings and unsaves; then deletes', async () => {
    const id = await meal('Taco night', [await recipe('Rice')])
    const res = await h.tool(bearer(kevin), 'update_meal', { mealId: id, name: 'Taco Tuesday', servings: 6 })
    ok(res)
    expect(res.structuredContent.meal).toMatchObject({ id, name: 'Taco Tuesday', servings: 6, isSaved: true })
    ok(await h.tool(bearer(kevin), 'delete_meal', { mealId: id }))
    expect((await h.sql(`select 1 from meals where id = $1 and deleted_at is null`, [id])).length).toBe(0)
    expect(await lastAudit()).toMatchObject({ tool: 'delete_meal', target_ids: { mealId: id } })
  })

  it('validates and refuses foreign meals', async () => {
    const id = await meal('Plain', [await recipe('Toast')])
    refused(await h.tool(bearer(kevin), 'update_meal', { mealId: id }), /at least one/)
    refused(await h.tool(bearer(kevin), 'update_meal', { mealId: id, name: '  ' }), /name/)
    refused(await h.tool(bearer(kevin), 'update_meal', { mealId: id, servings: 1.5 }), /servings/)
    refused(await h.tool(bearer(kevin), 'update_meal', { mealId: theirMeal, name: 'x' }), /not found/)
    refused(await h.tool(bearer(kevin), 'delete_meal', { mealId: theirMeal }), /not found/)
  })

  it("refuses a night's own copy, which unplan_meal clears instead", async () => {
    const id = await meal('One-off', [await recipe('Soup')])
    ok(await h.tool(bearer(kevin), 'update_meal', { mealId: id, save: false }))
    refused(await h.tool(bearer(kevin), 'delete_meal', { mealId: id }), /unplan_meal/)
    expect((await h.sql(`select 1 from meals where id = $1 and deleted_at is null`, [id])).length).toBe(1)
  })
})

describe('log_cook and mark_meal_cooked', () => {
  it("logs a cook with a note and ratings, and ticks today's planned slot", async () => {
    const id = await recipe('Pancakes')
    await h.call('POST', '/api/meals/plan', kevin, { date: today, mealType: 'breakfast', recipeId: id })
    const res = await h.tool(bearer(kevin), 'log_cook', { recipeId: id, note: 'Fluffy', taste: 5 })
    ok(res)
    expect(res.structuredContent.cook).toMatchObject({ recipeId: id, cookedOn: today, note: 'Fluffy', taste: 5 })
    expect((await entryOn(today, 'breakfast')).status).toBe('cooked')
    const back = await h.tool(bearer(kevin), 'log_cook', { recipeId: id, date: addDays(today, -3) })
    expect(back.structuredContent.cook.cookedOn).toBe(addDays(today, -3))
  })

  it('log_cook validates and refuses foreign recipes', async () => {
    const id = await recipe('Waffles')
    refused(await h.tool(bearer(kevin), 'log_cook', { recipeId: id, taste: 9 }), /taste/)
    refused(await h.tool(bearer(kevin), 'log_cook', { recipeId: id, date: 'yesterday' }), /YYYY-MM-DD/)
    refused(await h.tool(bearer(kevin), 'log_cook', { recipeId: theirRecipe }), /not found/)
  })

  it('marks a planned night cooked, logging each dish once', async () => {
    const a = await recipe('Burgers')
    const b = await recipe('Fries')
    const m = await meal('Burger night', [a, b])
    const date = addDays(today, -1)
    await h.call('POST', `/api/meals/${m}/schedule`, kevin, { date, mealType: 'dinner' })
    const entry = await entryOn(date)
    const res = await h.tool(bearer(kevin), 'mark_meal_cooked', { entryId: entry.id, note: 'Grill was great' })
    ok(res)
    expect(res.structuredContent.cooks).toHaveLength(2)
    ok(await h.tool(bearer(kevin), 'mark_meal_cooked', { entryId: entry.id }))
    expect((await h.sql(`select 1 from recipe_cooks where entry_id = $1`, [entry.id])).length).toBe(2)
    expect((await entryOn(date)).status).toBe('cooked')
  })

  it("mark_meal_cooked refuses another household's planned night", async () => {
    const date = addDays(today, -1)
    const [plan] = await h.sql<{ id: string }>(
      `insert into meal_plans (household_id, start_date, end_date) values ($1, current_date, current_date + 6) returning id`, [other]
    )
    const [theirEntry] = await h.sql<{ id: string }>(
      `insert into meal_plan_entries (household_id, meal_plan_id, date, meal_type, title) values ($1, $2, $3, 'dinner', 'Theirs') returning id`, [other, plan.id, date]
    )
    refused(await h.tool(bearer(kevin), 'mark_meal_cooked', { entryId: theirEntry.id }), /not found/)
  })
})

describe('collections', () => {
  it('create with recipes, list, add and remove, rename, delete', async () => {
    const shrimp = await recipe('Shrimp scampi')
    const salmon = await recipe('Salmon')
    const created = await h.tool(bearer(kevin), 'create_collection', { name: 'Seafood', emoji: '🐟', recipeIds: [shrimp] })
    ok(created)
    const id = created.structuredContent.collection.id
    expect(await lastAudit()).toMatchObject({ tool: 'create_collection', target_ids: { created: id } })
    const updated = await h.tool(bearer(kevin), 'update_collection', { collectionId: id, addRecipeIds: [salmon], removeRecipeIds: [shrimp], name: 'Fish' })
    ok(updated)
    expect(updated.structuredContent.collection).toMatchObject({ name: 'Fish', recipeCount: 1, mealCount: 0 })
    const one = await h.tool(bearer(kevin), 'list_collections', { collectionId: id })
    ok(one)
    expect(one.structuredContent.collection).toMatchObject({ id, name: 'Fish', emoji: '🐟' })
    expect(one.structuredContent.collection.recipes.map((r: { id: string }) => r.id)).toEqual([salmon])
    const all = await h.tool(bearer(kevin), 'list_collections', {})
    expect(all.structuredContent.items).toContainEqual(expect.objectContaining({ id, name: 'Fish', recipeCount: 1 }))
    ok(await h.tool(bearer(kevin), 'delete_collection', { collectionId: id }))
    expect((await h.sql(`select 1 from collections where id = $1 and deleted_at is null`, [id])).length).toBe(0)
    expect((await h.sql(`select 1 from recipes where id = $1 and deleted_at is null`, [salmon])).length).toBe(1)
  })

  it('validates and refuses foreign ids', async () => {
    refused(await h.tool(bearer(kevin), 'create_collection', { name: ' ' }), /name/)
    refused(await h.tool(bearer(kevin), 'create_collection', { name: 'Theirs', recipeIds: [theirRecipe] }), /not found|recipe/i)
    expect((await h.sql(`select 1 from collections where household_id = $1 and name = 'Theirs'`, [h.householdId])).length).toBe(0)
    const id = (await h.tool(bearer(kevin), 'create_collection', { name: 'Mine' })).structuredContent.collection.id
    ok(await h.tool(bearer(kevin), 'create_collection', { name: 'Taken' }))
    const extra = await recipe('Extra')
    refused(await h.tool(bearer(kevin), 'update_collection', { collectionId: id, name: 'Taken', addRecipeIds: [extra] }), /already exists/)
    refused(await h.tool(bearer(kevin), 'update_collection', { collectionId: id, name: 'Renamed', addMealIds: [theirMeal] }), /not found|meal/i)
    const after = (await h.tool(bearer(kevin), 'list_collections', { collectionId: id })).structuredContent
    expect(JSON.stringify(after)).not.toContain('Renamed')
    expect(JSON.stringify(after)).not.toContain(extra)
    refused(await h.tool(bearer(kevin), 'update_collection', { collectionId: id }), /at least one/)
    refused(await h.tool(bearer(kevin), 'update_collection', { collectionId: id, addMealIds: [theirMeal] }), /not found|meal/i)
    refused(await h.tool(bearer(kevin), 'update_collection', { collectionId: id, addRecipeIds: Array(101).fill(UNKNOWN) }), /addRecipeIds/)
    refused(await h.tool(bearer(kevin), 'create_collection', { name: 'Mine' }), /already exists/)
    const [theirs] = await h.sql<{ id: string }>(`insert into collections (household_id, name) values ($1, 'Theirs') returning id`, [other])
    for (const tool of ['update_collection', 'delete_collection', 'list_collections']) {
      refused(await h.tool(bearer(kevin), tool, { collectionId: theirs.id, ...(tool === 'update_collection' ? { name: 'x' } : {}) }), /not found/)
    }
  })
})

describe('suggest_meal_plan', () => {
  it('drafts empty dinners from the library and writes nothing', async () => {
    await recipe('Lasagna')
    const start = addDays(today, 14)
    const before = (await h.sql(`select 1 from meal_plan_entries where household_id = $1 and deleted_at is null`, [h.householdId])).length
    const res = await h.tool(bearer(kevin), 'suggest_meal_plan', { range: 'week', start })
    ok(res)
    expect(res.structuredContent.suggestions.length).toBeGreaterThan(0)
    for (const s of res.structuredContent.suggestions) expect(s).toMatchObject({ mealType: 'dinner', recipeId: expect.any(String) })
    expect((await h.sql(`select 1 from meal_plan_entries where household_id = $1 and deleted_at is null`, [h.householdId])).length).toBe(before)
    const month = await h.tool(bearer(kevin), 'suggest_meal_plan', { range: 'month', start, weekdays: [5] })
    ok(month)
    for (const s of month.structuredContent.suggestions) expect(new Date(`${s.date}T00:00:00Z`).getUTCDay()).toBe(5)
  })

  it('validates its arguments', async () => {
    refused(await h.tool(bearer(kevin), 'suggest_meal_plan', { range: 'year' }), /range/)
    refused(await h.tool(bearer(kevin), 'suggest_meal_plan', { range: 'week', start: 'monday' }), /YYYY-MM-DD/)
    refused(await h.tool(bearer(kevin), 'suggest_meal_plan', { range: 'month', weekdays: [7] }), /weekdays/)
  })
})

describe('reroll_meal and set_meal_pick', () => {
  let template = ''
  let greens: string[] = []

  beforeAll(async () => {
    greens = [await recipe('Bok choy', { tags: ['Greens'] }), await recipe('Broccoli', { tags: ['Greens'] }), await recipe('Kale', { tags: ['Greens'] }), await recipe('Spinach', { tags: ['Greens'] })]
    template = await meal('Stir fry', [await recipe('Chicken stir fry')])
    expect((await h.call('POST', `/api/meals/${template}/pool-slots`, kevin, { role: 'side', pickCount: 1, pool: { kind: 'tag', tag: 'Greens' } })).statusCode).toBe(201)
  })

  it('get_meal_plan names the picks, reroll changes an unlocked one, a locked one stays', async () => {
    const date = addDays(today, 30)
    await h.call('POST', `/api/meals/${template}/schedule`, kevin, { date, mealType: 'dinner' })
    const plan = await h.tool(bearer(kevin), 'get_meal_plan', { week: date })
    const night = plan.structuredContent.entries.find((e: { date: string }) => e.date === date)
    expect(night.picks).toHaveLength(1)
    const pick = night.picks[0]
    expect(pick).toMatchObject({ slotId: expect.any(String), pickIndex: 0, locked: false })
    let changed = false
    for (let i = 0; i < 8 && !changed; i++) {
      const res = await h.tool(bearer(kevin), 'reroll_meal', { entryId: night.id })
      ok(res)
      changed = res.structuredContent.entry.picks[0].recipeId !== pick.recipeId
    }
    expect(changed).toBe(true)
    const swapped = await h.tool(bearer(kevin), 'set_meal_pick', { entryId: night.id, slotId: pick.slotId, index: 0, recipeId: greens[0], locked: true })
    ok(swapped)
    expect(swapped.structuredContent.entry.picks[0]).toMatchObject({ recipeId: greens[0], locked: true })
    const again = await h.tool(bearer(kevin), 'reroll_meal', { entryId: night.id })
    expect(again.structuredContent.entry.picks[0].recipeId).toBe(greens[0])
  })

  it('rerolls every unlocked night in a window', async () => {
    const date = addDays(today, 40)
    await h.call('POST', `/api/meals/${template}/schedule`, kevin, { date, mealType: 'dinner' })
    const res = await h.tool(bearer(kevin), 'reroll_meal', { start: date, days: 1 })
    ok(res)
    expect(res.structuredContent.rerolled).toBe(1)
  })

  it('validates and refuses foreign ids', async () => {
    const date = addDays(today, 30)
    const night = await entryOn(date)
    refused(await h.tool(bearer(kevin), 'reroll_meal', {}), /entryId or start/)
    refused(await h.tool(bearer(kevin), 'reroll_meal', { start: date, days: 99 }), /days/)
    refused(await h.tool(bearer(kevin), 'reroll_meal', { entryId: UNKNOWN }), /not found/)
    refused(await h.tool(bearer(kevin), 'set_meal_pick', { entryId: night.id, slotId: UNKNOWN, index: 0, locked: true }), /slot not found/)
    refused(await h.tool(bearer(kevin), 'set_meal_pick', { entryId: night.id, slotId: night.dishes.find((d: { source: string }) => d.source === 'pick').slotId, index: 0, recipeId: theirRecipe }), /not found|recipe/i)
    refused(await h.tool(bearer(kevin), 'set_meal_pick', { entryId: night.id, slotId: UNKNOWN, index: 0 }), /recipeId or locked/)
  })
})
