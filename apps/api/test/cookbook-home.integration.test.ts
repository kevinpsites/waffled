// Cookbook home + browse (docs/product/cookbook-redesign-plan.md): tonight's hero in
// the household's timezone, the shelf and collection rows with filters, per-household
// row order, and the See-all / Browse-all grid.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startHarness, json, isoDay, type Harness } from './helpers/app'

let h: Harness
const id: Record<string, string> = {}

type Card = { type: 'recipe' | 'meal'; id: string; title: string; badge?: string | null; plannedOn?: string | null }
type Row = { key: string; kind: string; title: string; count: number; items: Card[] }

async function recipe(title: string, extra: Record<string, unknown> = {}) {
  const res = await h.call('POST', '/api/recipes', { title, ...extra })
  expect(res.statusCode).toBe(201)
  return json(res).recipe.id as string
}

async function home(qs = ''): Promise<{ today: string; hero: any; rows: Row[]; rowOptions: Array<{ key: string; hidden: boolean }> }> {
  const res = await h.call('GET', `/api/cookbook/home${qs}`)
  expect(res.statusCode).toBe(200)
  return json(res)
}

const row = (rows: Row[], key: string) => rows.find((r) => r.key === key)
const ids = (r?: Row) => (r?.items ?? []).map((c) => c.id)

function todayIn(tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

beforeAll(async () => {
  h = await startHarness()
  id.viewed = await recipe('Spaghetti and meatballs', { cuisine: 'Italian', tags: ['Pasta'] })
  id.lately = await recipe('Chicken curry', { cuisine: 'Indian' })
  id.longAgo = await recipe('Pot roast', { cuisine: 'American' })
  id.recent = await recipe('Taco meat', { cuisine: 'Mexican' })
  id.never = await recipe('Roasted squash', { course: 'side' })
  id.keepIt = await recipe('Miso glazed salmon', { toTry: true })
  id.planned = await recipe('Birria tacos', { toTry: true })
  await h.call('POST', `/api/recipes/${id.viewed}/view`)
  await h.call('POST', `/api/recipes/${id.lately}/cooked`)
  await h.call('POST', `/api/recipes/${id.recent}/cooked`)
  await h.call('POST', `/api/recipes/${id.keepIt}/cooked`)
  await h.call('POST', `/api/recipes/${id.longAgo}/cooked`)
  await h.sql(`update recipes set last_cooked_at = now() - interval '70 days' where id = $1`, [id.lately])
  await h.sql(`update recipes set last_cooked_at = now() - interval '200 days' where id = $1`, [id.longAgo])
  await h.call('POST', '/api/meals/plan', { date: isoDay(4), mealType: 'dinner', recipeId: id.planned })
  id.meal = json(await h.call('POST', '/api/meals', { name: 'Taco night', isSaved: true, recipes: [{ recipeId: id.recent, role: 'main' }] })).meal.id
  id.coll = json(await h.call('POST', '/api/collections', { name: 'Weeknight' })).collection.id
  await h.call('POST', `/api/collections/${id.coll}/items`, { recipeIds: [id.recent, id.never] })
}, 120_000)

afterAll(async () => {
  await h?.stop()
})

describe('rows', () => {
  it('lists shelves, meals and collections in the default order', async () => {
    const { rows } = await home()
    expect(rows.map((r) => r.key)).toEqual(['recently_viewed', 'meals', 'to_try', `collection:${id.coll}`, 'not_lately', 'never_cooked'])
    expect(row(rows, 'recently_viewed')).toMatchObject({ kind: 'shelf', title: 'Recently viewed' })
    // two recipes, plus Taco night, which inherits the collection from Taco meat
    expect(row(rows, `collection:${id.coll}`)).toMatchObject({ kind: 'collection', title: 'Weeknight', count: 3 })
  })

  it('each shelf follows its rule', async () => {
    const { rows } = await home()
    expect(ids(row(rows, 'recently_viewed'))).toEqual([id.viewed])
    expect(ids(row(rows, 'meals'))).toEqual([id.meal])
    // longest-ago first
    expect(ids(row(rows, 'not_lately'))).toEqual([id.longAgo, id.lately])
    expect(ids(row(rows, 'never_cooked'))).toEqual(expect.arrayContaining([id.viewed, id.never]))
    expect(ids(row(rows, 'never_cooked'))).not.toContain(id.planned)
  })

  it('To try cards say "Keep it?" once cooked and when they are planned', async () => {
    const { rows } = await home()
    const items = row(rows, 'to_try')!.items
    expect(items.find((c) => c.id === id.keepIt)).toMatchObject({ badge: 'keep' })
    expect(items.find((c) => c.id === id.planned)).toMatchObject({ badge: 'planned', plannedOn: isoDay(4) })
  })

  it('filters narrow every row at once and drop rows left empty', async () => {
    const meals = await home('?type=meals')
    expect(meals.rows.map((r) => r.key)).toEqual(['meals', `collection:${id.coll}`])
    const sides = await home('?course=side')
    for (const r of sides.rows) for (const c of r.items) expect(c.type).toBe('recipe')
    expect(ids(row(sides.rows, 'never_cooked'))).toEqual([id.never])
    const italian = await home('?cuisine=italian')
    expect(italian.rows.map((r) => r.key)).toEqual(['recently_viewed', 'never_cooked'])
    const pasta = await home('?tag=pasta')
    expect(ids(row(pasta.rows, 'recently_viewed'))).toEqual([id.viewed])
  })

  it('row order and hidden rows are saved per household', async () => {
    const put = await h.call('PUT', '/api/cookbook/rows', {
      rows: [{ key: 'meals', hidden: false }, { key: 'to_try', hidden: true }, { key: 'recently_viewed', hidden: false }],
    })
    expect(put.statusCode).toBe(200)
    const { rows, rowOptions } = await home()
    expect(rows.map((r) => r.key).slice(0, 2)).toEqual(['meals', 'recently_viewed'])
    expect(rows.map((r) => r.key)).not.toContain('to_try')
    expect(rowOptions.find((o) => o.key === 'to_try')).toMatchObject({ hidden: true })
    // a row the saved order never mentioned (a new collection) still shows, at the end
    const fresh = json(await h.call('POST', '/api/collections', { name: 'Holiday baking' })).collection.id
    await h.call('POST', `/api/collections/${fresh}/items`, { recipeIds: [id.never] })
    const again = await home()
    expect(again.rows.map((r) => r.key)).toContain(`collection:${fresh}`)
    await h.call('PUT', '/api/cookbook/rows', { rows: [] })
  })

  it('rejects an unknown row key', async () => {
    expect((await h.call('PUT', '/api/cookbook/rows', { rows: [{ key: 'bogus', hidden: false }] })).statusCode).toBe(400)
  })
})

describe('hero', () => {
  it('suggests a recipe when nothing is planned tonight', async () => {
    const { hero } = await home()
    expect(hero).toMatchObject({ kind: 'suggestion' })
    expect(hero.recipe.id).toBe(id.viewed)
  })

  it("shows tonight's planned dinner, using the household's timezone", async () => {
    const tz = 'Pacific/Kiritimati'
    await h.sql(`update households set timezone = $1 where id = $2`, [tz, h.householdId])
    const today = todayIn(tz)
    await h.call('POST', `/api/meals/${id.meal}/schedule`, { date: today, mealType: 'dinner' })
    const body = await home()
    expect(body.today).toBe(today)
    expect(body.hero).toMatchObject({ kind: 'tonight', entry: { date: today, mealType: 'dinner', kind: 'meal' } })
    expect(body.hero.entry.dishes.map((d: { recipeId: string }) => d.recipeId)).toEqual([id.recent])
  })

  it("lists this week's planned dinners in date order for the hero carousel", async () => {
    const { today } = await home()
    const dow = new Date(`${today}T00:00:00Z`).getUTCDay()
    const day = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
    const weekStart = day(-dow) // the household default week starts on Sunday
    const lastDay = day(6 - dow)
    await h.call('POST', `/api/meals/plan`, { date: lastDay, mealType: 'dinner', recipeId: id.lately })
    await h.call('POST', `/api/meals/plan`, { date: weekStart, mealType: 'lunch', recipeId: id.longAgo })
    await h.call('POST', `/api/meals/plan`, { date: day(7 - dow), mealType: 'dinner', recipeId: id.longAgo })
    const { week } = (await home()) as unknown as { week: Array<{ date: string; mealType: string; recipeId: string | null }> }
    expect(week.every((e) => e.mealType === 'dinner')).toBe(true)
    const dates = week.map((e) => e.date)
    expect(dates).toEqual([...dates].sort())
    expect(dates).toContain(today)
    expect(dates).toContain(lastDay)
    expect(dates.every((d) => d >= weekStart && d <= lastDay)).toBe(true)
    expect(week.find((e) => e.date === lastDay)?.recipeId).toBe(id.lately)
  })
})

describe('filter options', () => {
  it('lists every course, cuisine and tag in the library, not just what the rows show', async () => {
    const gone = await recipe('Gagh stew', { cuisine: 'Klingon', tags: ['Live'] })
    await h.call('DELETE', `/api/recipes/${gone}`)
    await h.sql(`update recipes set overrides = jsonb_build_object('meta', jsonb_build_object('cuisine', 'Thai')) where id = $1`, [id.never])
    const { filterOptions } = json(await h.call('GET', '/api/cookbook/home?type=meals')) as { filterOptions: { courses: string[]; cuisines: string[]; tags: string[] } }
    expect(filterOptions.courses).toEqual(['main', 'side'])
    expect(filterOptions.cuisines).toEqual(['American', 'Indian', 'Italian', 'Mexican', 'Thai'])
    expect(filterOptions.tags).toContain('Pasta')
    expect(filterOptions.tags).not.toContain('Live')
    const browse = json(await h.call('GET', '/api/cookbook/browse?set=shelf:to_try'))
    expect(browse.filterOptions).toEqual(filterOptions)
  })
})

describe('browse', () => {
  it('all recipes, A to Z, with search', async () => {
    const res = await h.call('GET', '/api/cookbook/browse?set=recipes')
    expect(res.statusCode).toBe(200)
    const body = json(res)
    expect(body).toMatchObject({ label: 'Browse', title: 'All recipes' })
    const titles = body.items.map((c: Card) => c.title)
    expect(titles).toEqual([...titles].sort((a: string, b: string) => a.localeCompare(b)))
    expect(body.count).toBe(body.items.length)
    const q = json(await h.call('GET', '/api/cookbook/browse?set=recipes&q=taco'))
    expect(q.items.map((c: Card) => c.id).sort()).toEqual([id.recent, id.planned].sort())
  })

  it('a smart shelf shows its rule', async () => {
    const body = json(await h.call('GET', '/api/cookbook/browse?set=shelf:not_lately'))
    expect(body).toMatchObject({ label: 'Smart shelf', title: "Haven't made lately" })
    expect(body.rule).toMatch(/60 days/)
    expect(body.items.map((c: Card) => c.id)).toEqual([id.longAgo, id.lately])
  })

  it('a collection and all meals', async () => {
    const c = json(await h.call('GET', `/api/cookbook/browse?set=collection:${id.coll}`))
    expect(c).toMatchObject({ label: 'Your collection', title: 'Weeknight', count: 3 })
    const m = json(await h.call('GET', '/api/cookbook/browse?set=meals'))
    expect(m.items.map((x: Card) => x.id)).toEqual([id.meal])
  })

  // "Everything" searches as one: a meal is found by its name or a dish, a recipe by its name.
  it('recipes and meals together, A to Z, with search', async () => {
    const all = json(await h.call('GET', '/api/cookbook/browse?set=all'))
    expect(all).toMatchObject({ label: 'Browse', title: 'Recipes and meals' })
    const recipes = json(await h.call('GET', '/api/cookbook/browse?set=recipes'))
    expect(all.count).toBe(recipes.count + 1)
    expect(all.items.some((c: Card) => c.id === id.meal && c.type === 'meal')).toBe(true)
    const titles = all.items.map((c: Card) => c.title.toLowerCase())
    expect(titles).toEqual([...titles].sort((a: string, b: string) => a.localeCompare(b)))
    const meal = all.items.find((c: Card) => c.id === id.meal)
    const q = json(await h.call('GET', `/api/cookbook/browse?set=all&q=${encodeURIComponent(meal.title.slice(0, 5))}`))
    expect(q.items.some((c: Card) => c.id === id.meal)).toBe(true)
  })

  it('an unknown set is a 404', async () => {
    expect((await h.call('GET', '/api/cookbook/browse?set=shelf:nope')).statusCode).toBe(404)
    expect((await h.call('GET', '/api/cookbook/browse?set=collection:00000000-0000-4000-8000-000000000000')).statusCode).toBe(404)
  })
})
