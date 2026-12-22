// The /mcp meal-authoring tools: create a recipe, combine recipes into a meal, find and
// schedule saved meals, and put a recipe's or a meal's shopping on the grocery list.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startMcpHarness, bearer, keyed, json, type McpHarness } from './helpers/mcp'
import { localYmd } from '../src/modules/capture/tz'

const TZ = 'America/Chicago'
let h: McpHarness
let kevin = ''
let kelly = { id: '', token: '' }
let today = ''
let tacos = ''
let rice = ''

const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const lastAudit = async () =>
  (await h.sql<{ tool: string; outcome: string; target_ids: Record<string, unknown> }>(
    `select tool, outcome, target_ids from mcp_audit where household_id = $1 order by created_at desc limit 1`,
    [h.householdId]
  ))[0]
const mealCount = async () =>
  Number((await h.sql<{ n: string }>(`select count(*) n from meals where household_id = $1`, [h.householdId]))[0].n)
const setModule = (module: string, on: boolean) =>
  h.sql(
    `update households set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{modules}', coalesce(settings->'modules', '{}'::jsonb) || jsonb_build_object($2::text, $3::boolean)) where id = $1`,
    [h.householdId, module, on]
  )

beforeAll(async () => {
  h = await startMcpHarness()
  kevin = h.owner
  kelly = await h.addMember('Kelly', 'adult')
  today = localYmd(new Date(), TZ)
  tacos = json(await h.call('POST', '/api/recipes', kevin, { title: 'Carnitas tacos', ingredients: [{ name: 'Pork shoulder' }, { name: 'Corn tortillas' }] })).recipe.id
  // Rice itself is a pantry staple, which grocery adds skip; the cilantro is not.
  rice = json(await h.call('POST', '/api/recipes', kevin, { title: 'Cilantro lime rice', ingredients: [{ name: 'Jasmine rice' }, { name: 'Cilantro' }] })).recipe.id
})

afterAll(async () => {
  await h?.close()
})

describe('create_recipe', () => {
  it('creates a recipe with ingredients and steps that search_recipes then finds, and is audited', async () => {
    const res = await h.tool(bearer(kevin), 'create_recipe', {
      title: '  Elote salad ',
      description: 'Street corn, off the cob',
      servings: 4,
      prepTimeMinutes: 10,
      cookTimeMinutes: 15,
      tags: ['side', 'mexican'],
      ingredients: [
        { name: 'Sweet corn', amount: 4, unit: 'ears' },
        { name: 'Cotija', amount: 0.5, unit: 'cup', prepNote: 'crumbled' },
      ],
      steps: ['Char the corn.', 'Cut it off the cob and toss with the cotija.'],
    })
    expect(res.isError, JSON.stringify(res.content)).toBeFalsy()
    const recipe = res.structuredContent.recipe
    expect(recipe).toMatchObject({ title: 'Elote salad', servings: 4 })
    expect(await lastAudit()).toMatchObject({ tool: 'create_recipe', outcome: 'ok', target_ids: { created: recipe.id } })

    const found = await h.tool(bearer(kevin), 'search_recipes', { query: 'elote' })
    expect(found.structuredContent.items[0]).toMatchObject({ id: recipe.id, title: 'Elote salad' })
    const full = json(await h.call('GET', `/api/recipes/${recipe.id}`, kevin))
    expect(full.ingredients.map((i: { name: string }) => i.name)).toEqual(['Sweet corn', 'Cotija'])
    expect(full.steps.map((s: { instruction: string }) => s.instruction)).toEqual(['Char the corn.', 'Cut it off the cob and toss with the cotija.'])
  })

  it('refuses a blank title, a nameless ingredient and a bad servings count, creating nothing', async () => {
    const before = (await h.sql(`select id from recipes where household_id = $1`, [h.householdId])).length
    for (const args of [
      { title: '   ' },
      { title: 'Mystery', ingredients: [{ name: ' ' }] },
      { title: 'Mystery', servings: 0 },
      { title: 'Mystery', servings: 2.5 },
    ]) {
      expect((await h.tool(bearer(kevin), 'create_recipe', args)).isError, JSON.stringify(args)).toBe(true)
    }
    expect((await h.sql(`select id from recipes where household_id = $1`, [h.householdId])).length).toBe(before)
  })

  it('needs meals:write', async () => {
    const key = await h.mintKey(kevin, 'reader', ['meals:read'])
    const res = await h.tool(keyed(key), 'create_recipe', { title: 'Nope' })
    expect(res.isError).toBe(true)
    expect(res.content[0].text).toMatch(/meals:write/)
  })
})

describe('create_meal + search_meals', () => {
  it('combines existing recipes, in order, into a saved meal that search_meals finds', async () => {
    const res = await h.tool(bearer(kevin), 'create_meal', { name: 'Taco Tuesday', recipeIds: [tacos, rice], servings: 6 })
    expect(res.isError, JSON.stringify(res.content)).toBeFalsy()
    const meal = res.structuredContent.meal
    expect(meal).toMatchObject({ name: 'Taco Tuesday', isSaved: true, servings: 6 })
    expect(meal.dishes.map((d: { recipeId: string }) => d.recipeId)).toEqual([tacos, rice])
    expect(await lastAudit()).toMatchObject({ tool: 'create_meal', outcome: 'ok', target_ids: { recipeIds: [tacos, rice], created: meal.id } })

    const found = await h.tool(bearer(kevin), 'search_meals', { query: 'taco' })
    expect(found.isError, JSON.stringify(found.content)).toBeFalsy()
    expect(found.structuredContent.items[0]).toMatchObject({
      id: meal.id,
      name: 'Taco Tuesday',
      dishes: [
        { recipeId: tacos, title: 'Carnitas tacos' },
        { recipeId: rice, title: 'Cilantro lime rice' },
      ],
    })
    // A dish's title matches too.
    expect((await h.tool(bearer(kevin), 'search_meals', { query: 'lime rice' })).structuredContent.items.map((m: { id: string }) => m.id)).toContain(meal.id)
  })

  it('says how many saved meals there are, with or without a query', async () => {
    const [{ n }] = await h.sql<{ n: number }>(`select count(*)::int n from meals where household_id = $1 and is_saved and deleted_at is null`, [h.householdId])
    const all = await h.tool(bearer(kevin), 'search_meals', {})
    expect(all.structuredContent.librarySize).toBe(n)
    expect(all.content[0].text).toMatch(new RegExp(`^${n} saved meal\\(s\\)`))
    expect((await h.tool(bearer(kevin), 'search_meals', { query: 'taco' })).structuredContent.librarySize).toBe(n)
  })

  it('an unknown or foreign recipe id is an error and leaves no half-built meal behind', async () => {
    const before = await mealCount()
    const res = await h.tool(bearer(kevin), 'create_meal', { name: 'Broken', recipeIds: [tacos, rice, '11111111-2222-4333-8444-555555555555'] })
    expect(res.isError).toBe(true)
    expect(await mealCount()).toBe(before)
  })

  it('needs a name and at least one recipe', async () => {
    expect((await h.tool(bearer(kevin), 'create_meal', { name: 'Empty', recipeIds: [] })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'create_meal', { name: ' ', recipeIds: [tacos] })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'create_meal', { name: 'Dup', recipeIds: [tacos, tacos] })).isError).toBe(true)
    const malformed = await h.tool(bearer(kevin), 'create_meal', { name: 'Typo', recipeIds: [tacos, 'tacos-recipe'] })
    expect(malformed.isError).toBe(true)
    expect(malformed.content[0].text).toMatch(/recipeIds\[1\].*tacos-recipe/)
  })
})

describe('plan_meal with a saved meal', () => {
  it('schedules a copy, so the slot shows the dishes and the library meal is untouched', async () => {
    const meal = (await h.tool(bearer(kevin), 'create_meal', { name: 'Fiesta', recipeIds: [tacos, rice] })).structuredContent.meal
    const day = addDays(today, 3)
    const res = await h.tool(bearer(kevin), 'plan_meal', { date: day, mealType: 'dinner', mealId: meal.id, cookPersonId: kelly.id })
    expect(res.isError, JSON.stringify(res.content)).toBeFalsy()
    expect(await lastAudit()).toMatchObject({ tool: 'plan_meal', outcome: 'ok', target_ids: { mealId: meal.id, cookPersonId: kelly.id } })

    const plan = await h.tool(bearer(kevin), 'get_meal_plan', { week: day })
    const entry = plan.structuredContent.entries.find((e: { date: string; mealType: string }) => e.date === day && e.mealType === 'dinner')
    expect(entry).toMatchObject({ title: 'Fiesta', cook: { id: kelly.id, name: 'Kelly' } })
    expect(entry.dishes.map((d: { recipeId: string }) => d.recipeId)).toEqual([tacos, rice])
    expect(entry.mealId).not.toBe(meal.id)

    const library = await h.tool(bearer(kevin), 'search_meals', { query: 'fiesta' })
    expect(library.structuredContent.items.map((m: { id: string }) => m.id)).toEqual([meal.id])
  })

  it('takes exactly one of recipeId, mealId or title', async () => {
    const meal = (await h.tool(bearer(kevin), 'search_meals', { query: 'taco tuesday' })).structuredContent.items[0].id
    const day = addDays(today, 4)
    expect((await h.tool(bearer(kevin), 'plan_meal', { date: day, mealType: 'dinner', recipeId: tacos, mealId: meal })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'plan_meal', { date: day, mealType: 'dinner', mealId: meal, title: 'Also this' })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'plan_meal', { date: day, mealType: 'dinner', mealId: '11111111-2222-4333-8444-555555555555' })).isError).toBe(true)
  })
})

describe('add_recipe_to_grocery_list', () => {
  const groceryNames = async (week?: string) =>
    (await h.tool(bearer(kevin), 'get_grocery_list', week ? { week } : {})).structuredContent.items.map((i: { name: string }) => i.name)

  it("adds a recipe's ingredients to this week's list", async () => {
    const res = await h.tool(bearer(kevin), 'add_recipe_to_grocery_list', { recipeId: tacos })
    expect(res.isError, JSON.stringify(res.content)).toBeFalsy()
    expect(res.structuredContent.added).toBe(2)
    expect(await groceryNames()).toEqual(expect.arrayContaining(['Pork shoulder', 'Corn tortillas']))
    expect(await lastAudit()).toMatchObject({ tool: 'add_recipe_to_grocery_list', outcome: 'ok', target_ids: { recipeId: tacos } })
  })

  it("adds a whole meal's shopping to the week holding a mid-week date", async () => {
    const meal = (await h.tool(bearer(kevin), 'search_meals', { query: 'taco tuesday' })).structuredContent.items[0].id
    const nextWeek = addDays(today, 10)
    const res = await h.tool(bearer(kevin), 'add_recipe_to_grocery_list', { mealId: meal, week: nextWeek })
    expect(res.isError, JSON.stringify(res.content)).toBeFalsy()
    const weekStart = (await h.tool(bearer(kevin), 'get_grocery_list', { week: nextWeek })).structuredContent.weekStart
    expect(res.structuredContent.weekStart).toBe(weekStart)
    expect(await groceryNames(nextWeek)).toEqual(expect.arrayContaining(['Pork shoulder', 'Corn tortillas', 'Cilantro']))
  })

  it('takes exactly one of recipeId or mealId', async () => {
    expect((await h.tool(bearer(kevin), 'add_recipe_to_grocery_list', {})).isError).toBe(true)
    const meal = (await h.tool(bearer(kevin), 'search_meals', { query: 'taco tuesday' })).structuredContent.items[0].id
    expect((await h.tool(bearer(kevin), 'add_recipe_to_grocery_list', { recipeId: tacos, mealId: meal })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'add_recipe_to_grocery_list', { recipeId: '11111111-2222-4333-8444-555555555555' })).isError).toBe(true)
  })

  it('reads recipes, so a grant with lists:write but not meals:read neither sees nor can call it', async () => {
    const key = await h.mintKey(kevin, 'lists-only', ['lists:read', 'lists:write'])
    const listed = (json(await h.rpc(keyed(key), 'tools/list')).result.tools as Array<{ name: string }>).map((t) => t.name)
    expect(listed).toContain('add_list_item')
    expect(listed).not.toContain('add_recipe_to_grocery_list')
    const res = await h.tool(keyed(key), 'add_recipe_to_grocery_list', { recipeId: rice })
    expect(res.isError).toBe(true)
    expect(res.content[0].text).toMatch(/meals:read/)
  })

  it('is hidden with either the lists or the meals module off', async () => {
    const names = async () => (json(await h.rpc(bearer(kevin), 'tools/list')).result.tools as Array<{ name: string }>).map((t) => t.name)
    await setModule('lists', false)
    try {
      expect(await names()).not.toContain('add_recipe_to_grocery_list')
    } finally {
      await setModule('lists', true)
    }
    await setModule('meals', false)
    try {
      const res = await h.tool(bearer(kevin), 'add_recipe_to_grocery_list', { recipeId: rice })
      expect(res.isError).toBe(true)
      expect(res.content[0].text).toMatch(/meals/)
      const visible = await names()
      expect(visible).not.toContain('create_meal')
      expect(visible).not.toContain('add_recipe_to_grocery_list')
      expect(visible).toContain('add_list_item')
    } finally {
      await setModule('meals', true)
    }
  })
})

describe('unplan_meal', () => {
  const slot = async (date: string, mealType: string) =>
    (await h.sql<{ id: string }>(
      `select id from meal_plan_entries where household_id = $1 and date = $2 and meal_type = $3 and deleted_at is null`,
      [h.householdId, date, mealType]
    ))[0]

  it('clears a planned slot with its calendar event, as the planner does, and is audited', async () => {
    const date = addDays(today, 4)
    const planned = await h.tool(bearer(kevin), 'plan_meal', { date, mealType: 'dinner', recipeId: tacos })
    expect(planned.isError, JSON.stringify(planned.content)).toBeFalsy()
    const entryId = planned.structuredContent.entry.id
    const mirror = () => h.sql(`select id from events where origin = 'meal_plan' and origin_ref_id = $1 and deleted_at is null`, [entryId])
    expect(await mirror()).toHaveLength(1)
    const res = await h.tool(bearer(kevin), 'unplan_meal', { date, mealType: 'dinner' })
    expect(res.isError, JSON.stringify(res.content)).toBeFalsy()
    expect(res.structuredContent).toMatchObject({ date, mealType: 'dinner', cleared: true })
    expect(await slot(date, 'dinner')).toBeUndefined()
    expect(await mirror()).toEqual([])
    expect(await lastAudit()).toMatchObject({ tool: 'unplan_meal', outcome: 'ok' })
    const plan = await h.tool(bearer(kevin), 'get_meal_plan', { week: date })
    expect(JSON.stringify(plan.structuredContent)).not.toContain(entryId)
  })

  it('answers not found for an empty slot', async () => {
    const res = await h.tool(bearer(kevin), 'unplan_meal', { date: addDays(today, 20), mealType: 'lunch' })
    expect(res.isError).toBe(true)
    expect(res.content[0].text).toMatch(/nothing planned/)
  })

  it('validates its arguments', async () => {
    for (const args of [{}, { date: 'friday', mealType: 'dinner' }, { date: today }, { date: today, mealType: 'brunch' }]) {
      expect((await h.tool(bearer(kevin), 'unplan_meal', args)).isError, JSON.stringify(args)).toBe(true)
    }
  })

  it('needs meals:write on a key, is destructive, and is hidden with meals off', async () => {
    const date = addDays(today, 5)
    expect((await h.tool(bearer(kevin), 'plan_meal', { date, mealType: 'dinner', title: 'Leftovers' })).isError).toBeFalsy()
    const key = await h.mintKey(kevin, 'meals read', ['meals:read'])
    const res = await h.tool(keyed(key), 'unplan_meal', { date, mealType: 'dinner' })
    expect(res.isError).toBe(true)
    expect(res.content[0].text).toMatch(/meals:write/)
    expect(await slot(date, 'dinner')).toBeDefined()
    const tools = json(await h.rpc(bearer(kevin), 'tools/list')).result.tools as Array<{ name: string; annotations?: { destructiveHint?: boolean } }>
    expect(tools.find((t) => t.name === 'unplan_meal')?.annotations?.destructiveHint).toBe(true)
    await setModule('meals', false)
    try {
      const names = (json(await h.rpc(bearer(kevin), 'tools/list')).result.tools as Array<{ name: string }>).map((t) => t.name)
      expect(names).not.toContain('unplan_meal')
    } finally {
      await setModule('meals', true)
    }
  })
})
