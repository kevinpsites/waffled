// Cookbook redesign, recipe side (docs/product/cookbook-redesign-plan.md): course,
// To try, the cook log with ratings, pairings and collections.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startHarness, json, isoDay, type Harness } from './helpers/app'

let h: Harness
let foreignRecipeId = ''

async function recipe(title: string, extra: Record<string, unknown> = {}) {
  const res = await h.call('POST', '/api/recipes', { title, ...extra })
  expect(res.statusCode).toBe(201)
  return json(res).recipe as { id: string; course: string | null; toTry: boolean }
}

beforeAll(async () => {
  h = await startHarness()
  const other = await h.sql<{ id: string }>(`insert into households (name, timezone) values ('Other','UTC') returning id`)
  foreignRecipeId = (await h.sql<{ id: string }>(`insert into recipes (household_id, title) values ($1,'Theirs') returning id`, [other[0].id]))[0].id
}, 120_000)

afterAll(async () => {
  await h?.stop()
})

describe('course', () => {
  it('stores and edits a course', async () => {
    const r = await recipe('Garlic broccoli', { course: 'side' })
    expect(r.course).toBe('side')
    const res = await h.call('PATCH', `/api/recipes/${r.id}`, { course: 'main' })
    expect(res.statusCode).toBe(200)
    expect(json(res).recipe.course).toBe('main')
  })

  it('rejects an unknown course', async () => {
    const res = await h.call('POST', '/api/recipes', { title: 'Mystery', course: 'appetizer' })
    expect(res.statusCode).toBe(400)
  })

  it('defaults a new recipe to main when no course is given', async () => {
    const r = await recipe('Plain')
    expect(r.course).toBe('main')
  })
})

describe('To try', () => {
  it('is off by default and settable on create', async () => {
    expect((await recipe('Kept')).toTry).toBe(false)
    expect((await recipe('Captured', { toTry: true })).toTry).toBe(true)
  })

  it('Keep clears the flag', async () => {
    const r = await recipe('Miso salmon', { toTry: true })
    const res = await h.call('PATCH', `/api/recipes/${r.id}`, { toTry: false })
    expect(json(res).recipe.toTry).toBe(false)
  })
})

describe('cook log', () => {
  let shrimp = ''

  it('Mark cooked with no body still works and logs a bare cook', async () => {
    shrimp = (await recipe('Honey walnut shrimp')).id
    const res = await h.call('POST', `/api/recipes/${shrimp}/cooked`)
    expect(res.statusCode).toBe(200)
    const body = json(res)
    expect(body.recipe.cookedCount).toBe(1)
    expect(body.cook).toMatchObject({ note: null, taste: null, filling: null, cost: null })
  })

  it('logs a date, note and ratings, and the recipe shows the latest ratings', async () => {
    const res = await h.call('POST', `/api/recipes/${shrimp}/cooked`, {
      date: isoDay(-3),
      note: 'Doubled the sauce, good call.',
      taste: 5,
      filling: 3,
      cost: 2,
    })
    expect(res.statusCode).toBe(200)
    const body = json(res)
    expect(body.cook).toMatchObject({ cookedOn: isoDay(-3), note: 'Doubled the sauce, good call.', taste: 5, filling: 3, cost: 2 })
    expect(body.recipe.cookedCount).toBe(2)
    expect(body.recipe.ratings).toEqual({ taste: 5, filling: 3, cost: 2 })
  })

  it('a later cook that rates only taste keeps the other ratings', async () => {
    await h.call('POST', `/api/recipes/${shrimp}/cooked`, { taste: 4 })
    const r = json(await h.call('GET', `/api/recipes/${shrimp}`)).recipe
    expect(r.ratings).toEqual({ taste: 4, filling: 3, cost: 2 })
  })

  it('rejects ratings outside 1–5', async () => {
    const res = await h.call('POST', `/api/recipes/${shrimp}/cooked`, { taste: 7 })
    expect(res.statusCode).toBe(400)
  })

  it('lists the log newest first, and a cook can be edited', async () => {
    const res = await h.call('GET', `/api/recipes/${shrimp}/cooks`)
    expect(res.statusCode).toBe(200)
    const cooks = json(res).cooks as Array<{ id: string; cookedOn: string; note: string | null }>
    expect(cooks).toHaveLength(3)
    expect(cooks[cooks.length - 1].cookedOn).toBe(isoDay(-3))
    const patched = await h.call('PATCH', `/api/recipes/${shrimp}/cooks/${cooks[0].id}`, { note: 'Fried too long', filling: 4 })
    expect(patched.statusCode).toBe(200)
    expect(json(patched).cook).toMatchObject({ note: 'Fried too long', filling: 4 })
  })

  it('deleting a mistaken cook removes it and takes one off the count', async () => {
    const cooks = json(await h.call('GET', `/api/recipes/${shrimp}/cooks`)).cooks as Array<{ id: string }>
    const del = await h.call('DELETE', `/api/recipes/${shrimp}/cooks/${cooks[0].id}`)
    expect(del.statusCode).toBe(204)
    const r = json(await h.call('GET', `/api/recipes/${shrimp}`)).recipe
    expect(r.cookedCount).toBe(2)
    expect(json(await h.call('GET', `/api/recipes/${shrimp}/cooks`)).cooks).toHaveLength(2)
  })

  it('deleting the latest cook rolls last-cooked back to the newest remaining cook', async () => {
    const r = (await recipe('Rollback stew')).id
    await h.call('POST', `/api/recipes/${r}/cooked`, { date: isoDay(-10) })
    const mistake = json(await h.call('POST', `/api/recipes/${r}/cooked`)).cook
    await h.call('DELETE', `/api/recipes/${r}/cooks/${mistake.id}`)
    const after = json(await h.call('GET', `/api/recipes/${r}`)).recipe
    expect(after.lastCookedAt.slice(0, 10)).toBe(isoDay(-10))
  })

  it("a cook with no date lands on the household's today", async () => {
    const tz = 'Pacific/Kiritimati'
    await h.sql(`update households set timezone = $1 where id = $2`, [tz, h.householdId])
    try {
      const r = (await recipe('Timezone toast')).id
      const cook = json(await h.call('POST', `/api/recipes/${r}/cooked`)).cook
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
      expect(cook.cookedOn).toBe(today)
    } finally {
      await h.sql(`update households set timezone = 'UTC' where id = $1`, [h.householdId])
    }
  })

  it("another household's recipe is not found", async () => {
    expect((await h.call('POST', `/api/recipes/${foreignRecipeId}/cooked`)).statusCode).toBe(404)
    expect((await h.call('GET', `/api/recipes/${foreignRecipeId}/cooks`)).statusCode).toBe(404)
  })
})

describe('pairings', () => {
  let main = ''
  let rice = ''
  let bokChoy = ''

  it('saves recipes and tags in order and reads them back as cards', async () => {
    main = (await recipe('Pairing shrimp')).id
    rice = (await recipe('Pairing rice', { course: 'side', tags: ['Base'] })).id
    bokChoy = (await recipe('Pairing bok choy', { course: 'side', tags: ['Green veg'] })).id
    const put = await h.call('PUT', `/api/recipes/${main}/pairings`, { items: [{ recipeId: rice }, { tag: 'Green veg' }] })
    expect(put.statusCode).toBe(200)
    const body = json(await h.call('GET', `/api/recipes/${main}/pairings`))
    expect(body.pairings).toHaveLength(2)
    expect(body.pairings[0]).toMatchObject({ recipe: { id: rice, title: 'Pairing rice', course: 'side' }, tag: null })
    expect(body.pairings[1]).toMatchObject({ recipe: null, tag: 'Green veg' })
  })

  it('PUT replaces the whole list', async () => {
    await h.call('PUT', `/api/recipes/${main}/pairings`, { items: [{ tag: 'Green veg' }] })
    const body = json(await h.call('GET', `/api/recipes/${main}/pairings`))
    expect(body.pairings.map((p: { tag: string | null }) => p.tag)).toEqual(['Green veg'])
  })

  it('a repeated recipe or tag is saved once', async () => {
    await h.call('PUT', `/api/recipes/${main}/pairings`, { items: [{ recipeId: rice }, { recipeId: rice }, { tag: 'Green veg' }, { tag: 'green veg' }] })
    const body = json(await h.call('GET', `/api/recipes/${main}/pairings`))
    expect(body.pairings).toHaveLength(2)
  })

  it('refuses pairing a recipe with itself or with a foreign recipe', async () => {
    expect((await h.call('PUT', `/api/recipes/${main}/pairings`, { items: [{ recipeId: main }] })).statusCode).toBe(400)
    expect((await h.call('PUT', `/api/recipes/${main}/pairings`, { items: [{ recipeId: foreignRecipeId }] })).statusCode).toBe(404)
    expect((await h.call('PUT', `/api/recipes/${main}/pairings`, { items: [{}] })).statusCode).toBe(400)
  })

  it('suggests recipes it was actually cooked with that are not paired yet', async () => {
    const meal = json(
      await h.call('POST', '/api/meals', {
        name: 'Shrimp night',
        recipes: [{ recipeId: main, role: 'main' }, { recipeId: bokChoy, role: 'side' }],
      })
    ).meal
    const plan = await h.call('POST', '/api/meals/plan', { date: isoDay(-2), mealType: 'dinner', mealId: meal.id })
    expect(plan.statusCode).toBe(200)
    const body = json(await h.call('GET', `/api/recipes/${main}/pairings`))
    expect(body.suggestions.map((s: { id: string }) => s.id)).toContain(bokChoy)
    await h.call('PUT', `/api/recipes/${main}/pairings`, { items: [{ recipeId: bokChoy }] })
    const after = json(await h.call('GET', `/api/recipes/${main}/pairings`))
    expect(after.suggestions.map((s: { id: string }) => s.id)).not.toContain(bokChoy)
  })
})

describe('meals that include a recipe', () => {
  it('lists saved meals with it as a dish or in a hand-picked pool, not one-off plates or nights', async () => {
    const main = (await recipe('Include me')).id
    const side = (await recipe('Its side', { course: 'side' })).id
    const saved = json(await h.call('POST', '/api/meals', { name: 'Fixed night', isSaved: true, recipes: [{ recipeId: main, role: 'main' }] })).meal
    const pooled = json(await h.call('POST', '/api/meals', { name: 'Pool night', isSaved: true, recipes: [{ recipeId: side, role: 'side' }] })).meal
    await h.call('POST', `/api/meals/${pooled.id}/pool-slots`, { role: 'main', pool: { kind: 'recipes', recipeIds: [main] } })
    await h.call('POST', '/api/meals', { name: 'One-off plate', recipes: [{ recipeId: main, role: 'main' }] })
    await h.call('POST', `/api/meals/${saved.id}/schedule`, { date: isoDay(9), mealType: 'dinner' })
    const body = json(await h.call('GET', `/api/recipes/${main}`)).recipe
    expect(body.meals.map((m: { title: string }) => m.title).sort()).toEqual(['Fixed night', 'Pool night'])
    expect(body.meals[0]).toMatchObject({ type: 'meal', dishes: expect.any(Array) })
  })
})

describe('collections', () => {
  let rice = ''
  let fried = ''
  let collectionId = ''

  it('creates a collection and adds recipes and meals', async () => {
    rice = (await recipe('Coll rice', { course: 'side' })).id
    fried = (await recipe('Coll fried rice')).id
    const created = await h.call('POST', '/api/collections', { name: 'Rice dishes', emoji: '🍚' })
    expect(created.statusCode).toBe(201)
    collectionId = json(created).collection.id
    const meal = json(await h.call('POST', '/api/meals', { name: 'Direct meal', isSaved: true, recipes: [{ recipeId: fried, role: 'main' }] })).meal
    const add = await h.call('POST', `/api/collections/${collectionId}/items`, { recipeIds: [rice, fried], mealIds: [meal.id] })
    expect(add.statusCode).toBe(200)
    const list = json(await h.call('GET', '/api/collections')).collections
    expect(list.find((c: { id: string }) => c.id === collectionId)).toMatchObject({ name: 'Rice dishes', emoji: '🍚', recipeCount: 2 })
  })

  it('a saved meal containing a member recipe appears in the collection as inherited', async () => {
    const meal = json(
      await h.call('POST', '/api/meals', { name: 'Inherits rice', isSaved: true, recipes: [{ recipeId: rice, role: 'side' }] })
    ).meal
    const detail = json(await h.call('GET', `/api/collections/${collectionId}`))
    const m = detail.meals.find((x: { id: string }) => x.id === meal.id)
    expect(m).toMatchObject({ inherited: true })
    const direct = detail.meals.find((x: { title: string }) => x.title === 'Direct meal')
    expect(direct).toMatchObject({ inherited: false })
    expect(detail.recipes.map((r: { id: string }) => r.id).sort()).toEqual([rice, fried].sort())
  })

  it('a recipe lists the collections it is in', async () => {
    const r = json(await h.call('GET', `/api/recipes/${rice}`)).recipe
    expect(r.collectionIds).toEqual([collectionId])
  })

  it('removes items, renames and deletes', async () => {
    const rm = await h.call('DELETE', `/api/collections/${collectionId}/items`, { recipeIds: [fried] })
    expect(rm.statusCode).toBe(200)
    expect(json(await h.call('GET', `/api/collections/${collectionId}`)).recipes).toHaveLength(1)
    const ren = await h.call('PATCH', `/api/collections/${collectionId}`, { name: 'Rice' })
    expect(json(ren).collection.name).toBe('Rice')
    expect((await h.call('DELETE', `/api/collections/${collectionId}`)).statusCode).toBe(204)
    expect((await h.call('GET', `/api/collections/${collectionId}`)).statusCode).toBe(404)
  })

  it('refuses foreign recipes and empty names', async () => {
    const c = json(await h.call('POST', '/api/collections', { name: 'Seafood' })).collection
    expect((await h.call('POST', `/api/collections/${c.id}/items`, { recipeIds: [foreignRecipeId] })).statusCode).toBe(404)
    expect((await h.call('POST', '/api/collections', { name: '  ' })).statusCode).toBe(400)
  })

  it('an edit that repeats the same collection string does not undo a removal', async () => {
    const r = await recipe('Folder soup', { collection: 'Soups' })
    const soups = (json(await h.call('GET', '/api/collections')).collections as Array<{ id: string; name: string }>).find((c) => c.name === 'Soups')!
    await h.call('DELETE', `/api/collections/${soups.id}/items`, { recipeIds: [r.id] })
    await h.call('PATCH', `/api/recipes/${r.id}`, { title: 'Folder soup II', collection: 'Soups' })
    expect(json(await h.call('GET', `/api/collections/${soups.id}`)).recipes).toHaveLength(0)
  })

  it('a new recipe carrying a collection string joins that collection', async () => {
    const c = json(await h.call('POST', '/api/collections', { name: 'Noodle dishes' })).collection
    const r = await recipe('Dan dan noodles', { collection: 'noodle dishes' })
    const detail = json(await h.call('GET', `/api/collections/${c.id}`))
    expect(detail.recipes.map((x: { id: string }) => x.id)).toContain(r.id)
  })
})
