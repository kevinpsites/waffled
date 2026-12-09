// Cookbook redesign, meal side (docs/product/cookbook-redesign-plan.md): pool slots,
// picks made when a meal is planned, reroll/lock, template links, typed plan entries,
// the grocery rebuild and marking a planned night cooked.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startHarness, json, isoDay, type Harness } from './helpers/app'

let h: Harness

async function recipe(title: string, extra: Record<string, unknown> = {}) {
  const res = await h.call('POST', '/api/recipes', { title, ...extra })
  expect(res.statusCode).toBe(201)
  return json(res).recipe.id as string
}

type Dish = { recipeId: string; title: string; role: string; source: 'recipe' | 'fixed' | 'pick'; slotId: string | null; pickIndex: number | null; locked: boolean }
type Entry = { id: string; date: string; mealType: string; kind: string; detail: string | null; mealId: string | null; meal: { id: string; templateId: string | null } | null; dishes: Dish[] }

async function week(start: string): Promise<Entry[]> {
  const res = await h.call('GET', `/api/meals/week?start=${start}`)
  expect(res.statusCode).toBe(200)
  return json(res).entries
}

async function entryOn(date: string, mealType = 'dinner'): Promise<Entry> {
  const e = (await week(date)).find((x) => x.date === date && x.mealType === mealType)
  expect(e).toBeTruthy()
  return e!
}

const picks = (e: Entry) => e.dishes.filter((d) => d.source === 'pick')

let shrimp = ''
let rice = ''
let bokChoy = ''
let broccoli = ''
let greenBeans = ''
let templateId = ''
let vegSlotId = ''

beforeAll(async () => {
  h = await startHarness()
  shrimp = await recipe('Honey walnut shrimp', { ingredients: [{ name: 'Shrimp', amount: 1, unit: 'lb' }] })
  rice = await recipe('White rice', { course: 'side', tags: ['Base'], ingredients: [{ name: 'Jasmine rice', amount: 2, unit: 'cup' }] })
  bokChoy = await recipe('Bok choy with garlic', { course: 'side', tags: ['Green veg'], ingredients: [{ name: 'Bok choy', amount: 1, unit: 'lb' }] })
  broccoli = await recipe('Garlic broccoli', { course: 'side', tags: ['green veg'], ingredients: [{ name: 'Broccoli', amount: 2 }] })
  // In the pool by tag, but still in To try, so never picked.
  greenBeans = await recipe('Green beans', { course: 'side', tags: ['Green veg'], toTry: true })
  const res = await h.call('POST', '/api/meals', {
    name: 'Honey Walnut Shrimp night',
    isSaved: true,
    recipes: [{ recipeId: shrimp, role: 'main' }, { recipeId: rice, role: 'side' }],
  })
  templateId = json(res).meal.id
}, 120_000)

afterAll(async () => {
  await h?.stop()
})

describe('pool slots on a meal', () => {
  it('adds a pick-from-a-tag slot and lists fixed and pool slots in order', async () => {
    const res = await h.call('POST', `/api/meals/${templateId}/pool-slots`, { role: 'side', pickCount: 1, pool: { kind: 'tag', tag: 'Green veg' } })
    expect(res.statusCode).toBe(201)
    vegSlotId = json(res).slot.id
    const meal = json(await h.call('GET', `/api/meals/${templateId}`)).meal
    expect(meal.slots.map((s: { kind: string }) => s.kind)).toEqual(['fixed', 'fixed', 'pool'])
    expect(meal.slots[2]).toMatchObject({ id: vegSlotId, role: 'side', pickCount: 1, pool: { kind: 'tag', tag: 'Green veg' }, avoidLastPick: true })
    // the pool preview leaves out To-try recipes
    expect(meal.slots[2].poolRecipes.map((r: { id: string }) => r.id).sort()).toEqual([bokChoy, broccoli].sort())
  })

  it('a meal inherits the tags of its fixed recipes', async () => {
    const meal = json(await h.call('GET', `/api/meals/${templateId}`)).meal
    expect(meal.tags).toContain('Base')
  })

  it('rejects a malformed pool', async () => {
    expect((await h.call('POST', `/api/meals/${templateId}/pool-slots`, { role: 'side', pool: { kind: 'tag' } })).statusCode).toBe(400)
    expect((await h.call('POST', `/api/meals/${templateId}/pool-slots`, { role: 'side', pool: { kind: 'vibes' } })).statusCode).toBe(400)
    expect((await h.call('POST', `/api/meals/${templateId}/pool-slots`, { role: 'side', pickCount: 0, pool: { kind: 'tag', tag: 'x' } })).statusCode).toBe(400)
  })

  it('supports collection and hand-picked pools', async () => {
    const coll = json(await h.call('POST', '/api/collections', { name: 'Sauces' })).collection
    const sauce = await recipe('Mango salsa', { course: 'side' })
    await h.call('POST', `/api/collections/${coll.id}/items`, { recipeIds: [sauce] })
    const meal = json(await h.call('POST', '/api/meals', { name: 'Pool kinds', recipes: [{ recipeId: shrimp, role: 'main' }] })).meal
    const a = await h.call('POST', `/api/meals/${meal.id}/pool-slots`, { role: 'extra', pool: { kind: 'collection', collectionId: coll.id } })
    expect(a.statusCode).toBe(201)
    const b = await h.call('POST', `/api/meals/${meal.id}/pool-slots`, { role: 'side', pool: { kind: 'recipes', recipeIds: [bokChoy, broccoli] } })
    expect(b.statusCode).toBe(201)
    const detail = json(await h.call('GET', `/api/meals/${meal.id}`)).meal
    expect(detail.slots[1].poolRecipes.map((r: { id: string }) => r.id)).toEqual([sauce])
    expect(detail.slots[2].poolRecipes).toHaveLength(2)
  })
})

describe('planning a meal makes its picks', () => {
  it('scheduling a saved meal plans a copy linked to its template, with one pick from the pool', async () => {
    const res = await h.call('POST', `/api/meals/${templateId}/schedule`, { date: isoDay(1), mealType: 'dinner' })
    expect(res.statusCode).toBe(200)
    const e = await entryOn(isoDay(1))
    expect(e.kind).toBe('meal')
    expect(e.meal?.templateId).toBe(templateId)
    expect(e.dishes.filter((d) => d.source === 'fixed').map((d) => d.recipeId)).toEqual([shrimp, rice])
    expect(picks(e)).toHaveLength(1)
    expect([bokChoy, broccoli]).toContain(picks(e)[0].recipeId)
    expect(picks(e)[0].locked).toBe(false)
  })

  it("the night's meal lists its picks on each pool slot, so Cook mode cooks the whole plate", async () => {
    const e = await entryOn(isoDay(1))
    const meal = json(await h.call('GET', `/api/meals/${e.mealId}`)).meal
    const pool = meal.slots.find((s: { kind: string }) => s.kind === 'pool')
    expect(pool.picks).toEqual([expect.objectContaining({ index: 0, recipeId: picks(e)[0].recipeId, locked: false })])
    expect(pool.picks[0].title).toEqual(expect.any(String))
  })

  it('re-saving the same night (a cook change) does not reroll', async () => {
    const before = await entryOn(isoDay(1))
    await h.call('POST', '/api/meals/plan', { date: isoDay(1), mealType: 'dinner', mealId: before.mealId, cookPersonId: h.personId })
    const after = await entryOn(isoDay(1))
    expect(picks(after)[0].recipeId).toBe(picks(before)[0].recipeId)
  })

  it('the next night avoids the previous night’s pick', async () => {
    for (let i = 0; i < 4; i++) {
      const prev = picks(await entryOn(isoDay(1)))[0].recipeId
      const day = isoDay(2)
      await h.call('DELETE', `/api/meals/plan?date=${day}&mealType=dinner`)
      await h.call('POST', `/api/meals/${templateId}/schedule`, { date: day, mealType: 'dinner' })
      expect(picks(await entryOn(day))[0].recipeId).not.toBe(prev)
    }
  })

  it('a drag moves the meal and its picks together', async () => {
    const src = await entryOn(isoDay(1))
    const pick = picks(src)[0]
    await h.call('PATCH', `/api/meals/entries/${src.id}/picks`, { slotId: pick.slotId, index: pick.pickIndex, locked: true })
    // the two writes a drag makes: target first, then the source gets the other content
    await h.call('POST', '/api/meals/plan', { date: isoDay(3), mealType: 'dinner', mealId: src.mealId, title: 'Honey Walnut Shrimp night' })
    await h.call('POST', '/api/meals/plan', { date: isoDay(1), mealType: 'dinner', title: 'Leftovers' })
    const moved = await entryOn(isoDay(3))
    expect(picks(moved)[0]).toMatchObject({ recipeId: pick.recipeId, locked: true })
  })

  it('an empty pool plans fine with no pick', async () => {
    const meal = json(await h.call('POST', '/api/meals', { name: 'Empty pool', recipes: [{ recipeId: shrimp, role: 'main' }] })).meal
    await h.call('POST', `/api/meals/${meal.id}/pool-slots`, { role: 'side', pool: { kind: 'tag', tag: 'Nothing has this' } })
    const res = await h.call('POST', '/api/meals/plan', { date: isoDay(4), mealType: 'lunch', mealId: meal.id, title: 'Empty pool' })
    expect(res.statusCode).toBe(200)
    expect(picks(await entryOn(isoDay(4), 'lunch'))).toHaveLength(0)
  })
})

describe('reroll and lock', () => {
  let entry: Entry

  it('reroll changes an unlocked pick', async () => {
    await h.call('POST', `/api/meals/${templateId}/schedule`, { date: isoDay(5), mealType: 'dinner' })
    entry = await entryOn(isoDay(5))
    const before = picks(entry)[0].recipeId
    const res = await h.call('POST', `/api/meals/entries/${entry.id}/reroll`, {})
    expect(res.statusCode).toBe(200)
    expect(picks(json(res).entry)[0].recipeId).not.toBe(before)
  })

  it('a locked pick survives reroll', async () => {
    const e = await entryOn(isoDay(5))
    const p = picks(e)[0]
    await h.call('PATCH', `/api/meals/entries/${e.id}/picks`, { slotId: p.slotId, index: p.pickIndex, locked: true })
    const res = await h.call('POST', `/api/meals/entries/${e.id}/reroll`, {})
    expect(picks(json(res).entry)[0]).toMatchObject({ recipeId: p.recipeId, locked: true })
  })

  it('a pick can be swapped for that night to any household recipe, without touching the template', async () => {
    const e = await entryOn(isoDay(5))
    const p = picks(e)[0]
    const res = await h.call('PATCH', `/api/meals/entries/${e.id}/picks`, { slotId: p.slotId, index: p.pickIndex, recipeId: greenBeans })
    expect(res.statusCode).toBe(200)
    expect(picks(json(res).entry)[0].recipeId).toBe(greenBeans)
    const tpl = json(await h.call('GET', `/api/meals/${templateId}`)).meal
    expect(tpl.slots[2].pool).toEqual({ kind: 'tag', tag: 'Green veg' })
  })

  it('Reroll unlocked re-picks every unlocked pick in the window and leaves locked ones', async () => {
    await h.call('POST', `/api/meals/${templateId}/schedule`, { date: isoDay(6), mealType: 'dinner' })
    const unlocked = picks(await entryOn(isoDay(6)))[0].recipeId
    const locked = picks(await entryOn(isoDay(5)))[0].recipeId
    const res = await h.call('POST', '/api/meals/plan/reroll', { start: isoDay(5), days: 2 })
    expect(res.statusCode).toBe(200)
    expect(json(res).rerolled).toBe(1)
    expect(picks(await entryOn(isoDay(6)))[0].recipeId).not.toBe(unlocked)
    expect(picks(await entryOn(isoDay(5)))[0].recipeId).toBe(locked)
  })

  it('rejects an unknown slot and a foreign entry', async () => {
    const e = await entryOn(isoDay(5))
    expect((await h.call('PATCH', `/api/meals/entries/${e.id}/picks`, { slotId: templateId, index: 0, locked: true })).statusCode).toBe(404)
    expect((await h.call('POST', `/api/meals/entries/00000000-0000-4000-8000-000000000000/reroll`, {})).statusCode).toBe(404)
  })
})

describe('typed plan entries', () => {
  it('infers kinds from old-style titles and takes an explicit kind + detail', async () => {
    await h.call('POST', '/api/meals/plan', { date: isoDay(8), mealType: 'lunch', title: 'Leftovers' })
    await h.call('POST', '/api/meals/plan', { date: isoDay(8), mealType: 'dinner', kind: 'eating_out', title: 'Eating out', detail: 'The Thai place downtown' })
    await h.call('POST', '/api/meals/plan', { date: isoDay(8), mealType: 'breakfast', recipeId: shrimp })
    await h.call('POST', '/api/meals/plan', { date: isoDay(8), mealType: 'snack', title: 'Fruit' })
    const entries = (await week(isoDay(8))).filter((e) => e.date === isoDay(8))
    const by = Object.fromEntries(entries.map((e) => [e.mealType, e]))
    expect(by.lunch.kind).toBe('leftovers')
    expect(by.dinner).toMatchObject({ kind: 'eating_out', detail: 'The Thai place downtown' })
    expect(by.breakfast.kind).toBe('recipe')
    expect(by.breakfast.dishes.map((d: Dish) => d.recipeId)).toEqual([shrimp])
    expect(by.snack.kind).toBe('note')
  })

  it('a night’s detail is replaced, cleared, or dropped when the night stops being that kind', async () => {
    const day = isoDay(10)
    const dinner = async () => (await week(day)).find((e) => e.date === day && e.mealType === 'dinner')!
    const plan = (body: Record<string, unknown>) => h.call('POST', '/api/meals/plan', { date: day, mealType: 'dinner', ...body })
    await plan({ kind: 'eating_out', title: 'Eating out', detail: '  Monk’s Café  ' })
    expect((await dinner()).detail).toBe('Monk’s Café')
    await plan({ kind: 'eating_out', title: 'Eating out', detail: 'x'.repeat(250) })
    expect((await dinner()).detail).toHaveLength(200)
    await plan({ kind: 'eating_out', title: 'Eating out', detail: null })
    expect((await dinner()).detail).toBeNull()
    await plan({ kind: 'try_new', title: 'Try something new', detail: 'Shakshuka' })
    await plan({ recipeId: shrimp })
    expect(await dinner()).toMatchObject({ kind: 'recipe', detail: null })
  })

  it('rejects an unknown kind', async () => {
    expect((await h.call('POST', '/api/meals/plan', { date: isoDay(9), mealType: 'dinner', kind: 'potluck', title: 'x' })).statusCode).toBe(400)
  })
})

describe('the rest of the app reads the expanded night', () => {
  it('the entry lookup lists fixed dishes and picks', async () => {
    const e = await entryOn(isoDay(6))
    const body = json(await h.call('GET', `/api/meals/entry/${e.id}`))
    expect(body.recipeIds).toEqual(e.dishes.map((d) => d.recipeId))
    expect(body.recipeIds).toContain(picks(e)[0].recipeId)
  })

  it('the grocery rebuild shops for picks, and a reroll refreshes a generated list', async () => {
    const day = isoDay(20)
    await h.call('POST', `/api/meals/${templateId}/schedule`, { date: day, mealType: 'dinner' })
    const e = await entryOn(day)
    const rebuilt = await h.call('POST', `/api/lists/grocery/rebuild?weekStart=${day}`)
    expect(rebuilt.statusCode).toBe(200)
    const names = async () =>
      (
        await h.sql<{ name: string }>(
          `select li.name from list_items li join lists l on l.id = li.list_id
            where l.household_id = $1 and l.list_type = 'grocery' and li.deleted_at is null`,
          [h.householdId]
        )
      ).map((r) => r.name.toLowerCase())
    const pickedName = picks(e)[0].recipeId === bokChoy ? 'bok choy' : 'broccoli'
    const otherName = pickedName === 'bok choy' ? 'broccoli' : 'bok choy'
    expect(await names()).toContain(pickedName)
    expect(await names()).toContain('shrimp')
    await h.call('POST', `/api/meals/entries/${e.id}/reroll`, {})
    expect(await names()).toContain(otherName)
    expect(await names()).not.toContain(pickedName)
  })

  it('marking a planned night cooked logs every dish and marks the night', async () => {
    const e = await entryOn(isoDay(6))
    const before = json(await h.call('GET', `/api/recipes/${shrimp}`)).recipe.cookedCount
    const res = await h.call('POST', `/api/meals/entries/${e.id}/cooked`, { note: 'Great night' })
    expect(res.statusCode).toBe(200)
    expect(json(res).cooks).toHaveLength(e.dishes.length)
    expect(json(await h.call('GET', `/api/recipes/${shrimp}`)).recipe.cookedCount).toBe(before + 1)
    const pickCooks = json(await h.call('GET', `/api/recipes/${picks(e)[0].recipeId}/cooks`)).cooks
    expect(pickCooks[0]).toMatchObject({ cookedOn: isoDay(6), note: 'Great night', entryId: e.id })
    const status = await h.sql<{ status: string }>(`select status from meal_plan_entries where id = $1`, [e.id])
    expect(status[0].status).toBe('cooked')
  })

  it('marking the same night cooked again changes nothing', async () => {
    const e = await entryOn(isoDay(6))
    const before = json(await h.call('GET', `/api/recipes/${shrimp}`)).recipe.cookedCount
    const res = await h.call('POST', `/api/meals/entries/${e.id}/cooked`, { note: 'double tap' })
    expect(res.statusCode).toBe(200)
    expect(json(res).cooks).toHaveLength(e.dishes.length)
    expect(json(await h.call('GET', `/api/recipes/${shrimp}`)).recipe.cookedCount).toBe(before)
    const notes = json(await h.call('GET', `/api/recipes/${shrimp}/cooks`)).cooks.map((c: { note: string }) => c.note)
    expect(notes).not.toContain('double tap')
  })

  it('the template reports how often its nights were cooked', async () => {
    const meal = json(await h.call('GET', `/api/meals/${templateId}`)).meal
    expect(meal.cookedCount).toBe(1)
    expect(meal.lastCookedOn).toBe(isoDay(6))
  })
})

describe("the Plan's grocery count", () => {
  type Board = { weekStart: string; items: Array<{ id: string; checked: boolean }> }
  const grocery = async (start: string) => json(await h.call('GET', `/api/meals/week?start=${start}&grocery=1`)).grocery

  it('counts what the board for the same (snapped) week still has to buy', async () => {
    const day = isoDay(27)
    await h.call('POST', `/api/meals/${templateId}/schedule`, { date: day, mealType: 'dinner' })
    const board = json(await h.call('POST', `/api/lists/grocery/rebuild?weekStart=${day}`)).board as Board
    expect(board.items.length).toBeGreaterThan(1)
    // `start` is any day of the week; the count is for the week the board snaps it to
    expect(await grocery(day)).toEqual({ weekStart: board.weekStart, toBuy: board.items.filter((i) => !i.checked).length })

    const first = board.items.find((i) => !i.checked)!
    expect((await h.call('PATCH', `/api/list-items/${first.id}`, { checked: true })).statusCode).toBe(200)
    expect((await grocery(day)).toBuy).toBe(board.items.filter((i) => !i.checked).length - 1)
  })

  it('is only sent when asked for', async () => {
    const res = json(await h.call('GET', `/api/meals/week?start=${isoDay(27)}`))
    expect(res).not.toHaveProperty('grocery')
  })

  it('is null with the Lists module off', async () => {
    expect((await h.call('PATCH', '/api/household/modules', { lists: false })).statusCode).toBe(200)
    try {
      expect(await grocery(isoDay(27))).toBeNull()
    } finally {
      await h.call('PATCH', '/api/household/modules', { lists: true })
    }
  })
})

describe('the meal template editor', () => {
  type Slot = { kind: 'fixed' | 'pool'; id: string; role: string; sortOrder: number; recipeId?: string; pool?: unknown }
  const slots = async (id: string): Promise<Slot[]> => json(await h.call('GET', `/api/meals/${id}`)).meal.slots
  const missing = '00000000-0000-4000-8000-000000000000'
  let mealId = ''

  beforeAll(async () => {
    const res = await h.call('POST', '/api/meals', {
      name: 'Editor night',
      isSaved: true,
      recipes: [{ recipeId: shrimp, role: 'main' }, { recipeId: rice, role: 'side' }, { recipeId: broccoli, role: 'side' }],
    })
    mealId = json(res).meal.id
  })

  it('turns a fixed dish into a shuffle slot in place, keeping its role and position', async () => {
    const before = await slots(mealId)
    const res = await h.call('POST', `/api/meals/${mealId}/recipes/${broccoli}/to-pool`, { pool: { kind: 'tag', tag: 'Green veg' } })
    expect(res.statusCode).toBe(200)
    const after: Slot[] = json(res).meal.slots
    expect(after.map((s) => s.kind)).toEqual(['fixed', 'fixed', 'pool'])
    expect(after[2]).toMatchObject({ role: 'side', sortOrder: before[2].sortOrder, pool: { kind: 'tag', tag: 'Green veg' } })
    expect(after.some((s) => s.recipeId === broccoli)).toBe(false)
  })

  it('keeps a main a main when the request names no role', async () => {
    const res = await h.call('POST', '/api/meals', { name: 'Main shuffle', isSaved: true, recipes: [{ recipeId: shrimp, role: 'main' }] })
    const id = json(res).meal.id
    const conv = await h.call('POST', `/api/meals/${id}/recipes/${shrimp}/to-pool`, { pool: { kind: 'tag', tag: 'Seafood' } })
    expect(conv.statusCode).toBe(200)
    expect(json(conv).meal.slots[0]).toMatchObject({ kind: 'pool', role: 'main' })
    expect((await h.call('POST', `/api/meals/${id}/recipes/${shrimp}/to-pool`, {})).statusCode).toBe(400)
  })

  it('a conversion that fails keeps the dish', async () => {
    expect((await h.call('POST', `/api/meals/${mealId}/recipes/${rice}/to-pool`, { pool: { kind: 'collection', collectionId: missing } })).statusCode).toBe(404)
    expect((await h.call('POST', `/api/meals/${mealId}/recipes/${rice}/to-pool`, { pool: { kind: 'vibes' } })).statusCode).toBe(400)
    expect((await h.call('POST', `/api/meals/${mealId}/recipes/${missing}/to-pool`, { pool: { kind: 'tag', tag: 'x' } })).statusCode).toBe(404)
    expect((await slots(mealId)).filter((s) => s.recipeId === rice)).toHaveLength(1)
  })

  it('turns a shuffle slot back into a fixed dish in the same place', async () => {
    const pool = (await slots(mealId)).find((s) => s.kind === 'pool')!
    expect((await h.call('POST', `/api/meals/${mealId}/pool-slots/${pool.id}/to-fixed`, { recipeId: missing })).statusCode).toBe(404)
    expect((await slots(mealId)).some((s) => s.id === pool.id)).toBe(true)

    const res = await h.call('POST', `/api/meals/${mealId}/pool-slots/${pool.id}/to-fixed`, { recipeId: bokChoy })
    expect(res.statusCode).toBe(200)
    const after: Slot[] = json(res).meal.slots
    expect(after.map((s) => s.kind)).toEqual(['fixed', 'fixed', 'fixed'])
    expect(after[2]).toMatchObject({ recipeId: bokChoy, role: 'side', sortOrder: pool.sortOrder })
  })

  it('orders fixed and pool slots together', async () => {
    const add = await h.call('POST', `/api/meals/${mealId}/pool-slots`, { role: 'dessert', pool: { kind: 'recipes', recipeIds: [broccoli] } })
    const poolId = json(add).slot.id
    const ids = (await slots(mealId)).map((s) => s.id)
    const wanted = [poolId, ...ids.filter((id) => id !== poolId)]
    const res = await h.call('PUT', `/api/meals/${mealId}/slots/order`, { slotIds: wanted })
    expect(res.statusCode).toBe(200)
    expect(json(res).meal.slots.map((s: Slot) => s.id)).toEqual(wanted)
    expect(new Set(json(res).meal.slots.map((s: Slot) => s.sortOrder)).size).toBe(wanted.length)
    expect((await h.call('PUT', `/api/meals/${mealId}/slots/order`, { slotIds: 'nope' })).statusCode).toBe(400)
  })

  it('a repeated id in a reorder still leaves one unbroken order', async () => {
    const ids = (await slots(mealId)).map((s) => s.id)
    const res = await h.call('PUT', `/api/meals/${mealId}/slots/order`, { slotIds: [ids[1], ids[0], ids[1]] })
    expect(res.statusCode).toBe(200)
    const after: Slot[] = json(res).meal.slots
    expect(after.map((s) => s.id).slice(0, 2)).toEqual([ids[1], ids[0]])
    expect(after.map((s) => s.sortOrder)).toEqual(after.map((_, i) => i))
  })

  it('lists the nights planned from a template, newest first, with their picks and whether they were cooked', async () => {
    const res = await h.call('GET', `/api/meals/${templateId}/instances`)
    expect(res.statusCode).toBe(200)
    const nights: Array<{ entryId: string; date: string; status: string; picks: Array<{ recipeId: string; title: string }>; note: string | null }> = json(res).instances
    const dates = nights.map((n) => n.date)
    expect(dates).toEqual([...dates].sort().reverse())
    const cooked = nights.find((n) => n.date === isoDay(6))!
    expect(cooked).toMatchObject({ status: 'cooked', note: 'Great night' })
    expect(cooked.picks[0].title).toMatch(/Bok choy|Garlic broccoli/)
    expect((await h.call('GET', `/api/meals/${missing}/instances`)).statusCode).toBe(404)
  })

  it("leaves out a night whose meal copy was deleted", async () => {
    const before: Array<{ entryId: string }> = json(await h.call('GET', `/api/meals/${templateId}/instances`)).instances
    const gone = before[0].entryId
    await h.sql(`update meals set deleted_at = now() where id = (select meal_id from meal_plan_entries where id = $1)`, [gone])
    try {
      const after: Array<{ entryId: string }> = json(await h.call('GET', `/api/meals/${templateId}/instances`)).instances
      expect(after.map((n) => n.entryId)).not.toContain(gone)
    } finally {
      await h.sql(`update meals set deleted_at = null where id = (select meal_id from meal_plan_entries where id = $1)`, [gone])
    }
  })
})

describe('where each grocery item comes from', () => {
  type BoardItem = { name: string; sources: Array<{ recipeId: string; title: string; mealTitle: string | null; pick: boolean }> }
  type BoardMeal = { date: string; mealId: string | null; recipes: Array<{ recipeId: string; source: string }> }

  it("lists a meal night's picks among its dishes, and names each item's recipes", async () => {
    const day = isoDay(20)
    const e = await entryOn(day)
    const board = json(await h.call('POST', `/api/lists/grocery/rebuild?weekStart=${day}`)).board as { meals: BoardMeal[]; items: BoardItem[] }
    const night = board.meals.find((m) => m.date === day && m.mealId === e.mealId)!
    const pick = picks(e)[0]
    expect(night.recipes).toContainEqual(expect.objectContaining({ recipeId: pick.recipeId, source: 'pick' }))
    expect(night.recipes).toContainEqual(expect.objectContaining({ recipeId: shrimp, source: 'fixed' }))

    const shrimpItem = board.items.find((i) => i.name.toLowerCase() === 'shrimp')!
    expect(shrimpItem.sources).toContainEqual({ recipeId: shrimp, title: 'Honey walnut shrimp', mealTitle: 'Honey Walnut Shrimp night', pick: false })
    const pickedName = pick.recipeId === bokChoy ? 'bok choy' : 'broccoli'
    const pickedItem = board.items.find((i) => i.name.toLowerCase() === pickedName)!
    expect(pickedItem.sources).toContainEqual(expect.objectContaining({ recipeId: pick.recipeId, pick: true }))
  })
})
