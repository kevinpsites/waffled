// Meal Builder — a "plate" is a named, multi-recipe meal (`meals` + `meal_recipes`):
// "BBQ Sunday" = BBQ Chicken (main) + Potato Salad + Coleslaw (sides) + Peach Cobbler
// (dessert). A plate can be saved to the library, scheduled into a meal_plan_entries
// slot, or added wholesale to the grocery list without ever being scheduled.
//
// Two rules worth remembering (docs/product/meal-builder-plan.md):
//   • `role` (main/side/dessert/…) is FREE TEXT and is never called meal_type — that
//     already means breakfast/lunch/dinner/snack elsewhere.
//   • Meals never nest: adding a saved meal to a plate FLATTENS it into individual,
//     independently editable dishes (decision 12).
import type { QueryResultRow } from 'pg'
import { MAX_MEAL_DISHES, MAX_MEAL_NAME } from './recipe-limits'
import { query } from '../../platform/db'
import { type Tenant } from '../households/households'
import { mediaUrl } from '../../platform/storage'
import { onHandForRecipes, loadOnHandContext, countOnHand, type OnHandCount, type OnHandContext } from '../pantry/on-hand'
import { badRequest } from '../../platform/http-error'
import { assertPersonInHousehold, assertRecipeInHousehold } from '../../platform/household-refs'
import { MEAL_TYPES, getOrCreateActivePlan, upsertEntry, type EntryRow } from './meals.service'
import { isIsoDate, tooLong, tooMany } from '../../platform/validate'
import { syncMealEventForEntry, syncPrepReminderForEntry } from './meal-events'
import { copyPoolSlots, listPoolSlots, nextSlotOrder, poolOf, poolRecipeIds } from '../cookbook/meal-pools'
import { mealCookStats } from '../cookbook/cards'
import { log } from '../../platform/logger'

export interface MealRow extends QueryResultRow {
  id: string
  household_id: string
  name: string
  servings: number
  is_saved: boolean
  template_id: string | null
  created_by: string | null
  created_at: Date | string
}

interface MealRecipeRow extends QueryResultRow {
  meal_id: string
  recipe_id: string
  role: string
  sort_order: number
  cook_person_id: string | null
  title: string | null
  emoji: string | null
  category: string | null
  prep_time_minutes: number | null
  cook_time_minutes: number | null
  recipe_servings: number | null
  image_url: string | null
  storage_key: string | null
  cook_name: string | null
  cook_avatar: string | null
  cook_color: string | null
}

export interface MealRecipeInput {
  recipeId: string
  role?: string | null
  sortOrder?: number | null
  cookPersonId?: string | null
}

const DEFAULT_ROLE = 'side'

export async function getMeal(householdId: string, id: string): Promise<MealRow | null> {
  const { rows } = await query<MealRow>(
    `select * from meals where household_id = $1 and id = $2 and deleted_at is null`,
    [householdId, id]
  )
  return rows[0] ?? null
}

export async function createMeal(
  tenant: Tenant,
  input: { name: string; servings?: number | null; isSaved?: boolean }
): Promise<MealRow> {
  const { rows } = await query<MealRow>(
    `insert into meals (household_id, name, servings, is_saved, created_by)
     values ($1,$2,coalesce($3,4),coalesce($4,false),$5) returning *`,
    [tenant.householdId, input.name.trim(), input.servings ?? null, input.isSaved ?? null, tenant.personId]
  )
  return rows[0]
}

export async function updateMeal(
  householdId: string,
  id: string,
  patch: { name?: string; servings?: number; isSaved?: boolean }
): Promise<MealRow | null> {
  const sets: string[] = []
  const vals: unknown[] = []
  let i = 1
  if (typeof patch.name === 'string') {
    sets.push(`name = $${i++}`)
    vals.push(patch.name.trim())
  }
  if (typeof patch.servings === 'number') {
    sets.push(`servings = $${i++}`)
    vals.push(patch.servings)
  }
  if (typeof patch.isSaved === 'boolean') {
    sets.push(`is_saved = $${i++}`)
    vals.push(patch.isSaved)
  }
  if (!sets.length) return getMeal(householdId, id)
  vals.push(householdId, id)
  const { rows } = await query<MealRow>(
    `update meals set ${sets.join(', ')}
      where household_id = $${i++} and id = $${i++} and deleted_at is null returning *`,
    vals
  )
  return rows[0] ?? null
}

export async function softDeleteMeal(householdId: string, id: string): Promise<boolean> {
  const { rowCount } = await query(
    `update meals set deleted_at = now() where household_id = $1 and id = $2 and deleted_at is null`,
    [householdId, id]
  )
  if (!rowCount) return false
  // Take the plate's nights with it. The app only ever soft-deletes, so the
  // `on delete set null` on meal_plan_entries.meal_id never fires — leaving a slot
  // that points at a deleted plate. It renders as a nameless ghost on the week grid
  // (the entry query nulls the name but still expands the dishes) and the weekly
  // grocery rebuild goes on shopping for it, indefinitely.
  await query(
    `update meal_plan_entries set deleted_at = now()
      where household_id = $1 and meal_id = $2 and deleted_at is null`,
    [householdId, id]
  )
  return true
}

// The dishes on a plate, in plate order, joined to the recipe + the assigned cook.
export async function listMealRecipes(householdId: string, mealId: string): Promise<MealRecipeRow[]> {
  return (await listMealRecipesFor(householdId, [mealId])).get(mealId) ?? []
}

// The same read for a whole page of plates: one round-trip keyed by meal id, so the
// library doesn't pay a query per saved plate. Returns plate id → dishes in plate
// order; a plate with no dishes is simply absent.
export async function listMealRecipesFor(
  householdId: string,
  mealIds: readonly string[]
): Promise<Map<string, MealRecipeRow[]>> {
  const ids = [...new Set(mealIds)].filter(Boolean)
  const out = new Map<string, MealRecipeRow[]>()
  if (!ids.length) return out
  const { rows } = await query<MealRecipeRow>(
    `select mr.meal_id, mr.recipe_id, mr.role, mr.sort_order, mr.cook_person_id,
            r.title, r.emoji, r.category, r.prep_time_minutes, r.cook_time_minutes,
            r.servings as recipe_servings, r.image_url, r.storage_key,
            p.name as cook_name, p.avatar_emoji as cook_avatar, p.color_hex as cook_color
       from meal_recipes mr
       join meals m on m.id = mr.meal_id and m.household_id = $1 and m.deleted_at is null
       left join recipes r on r.id = mr.recipe_id and r.deleted_at is null
       left join persons p on p.id = mr.cook_person_id and p.deleted_at is null
      where mr.meal_id = any($2::uuid[])
      order by mr.meal_id, mr.sort_order, r.title nulls last`,
    [householdId, ids]
  )
  for (const r of rows) {
    const list = out.get(r.meal_id) ?? out.set(r.meal_id, []).get(r.meal_id)!
    list.push(r)
  }
  return out
}

// Fixed dishes and pool slots share one order, so a new dish lands after both.
const nextSortOrder = nextSlotOrder

// Add a dish (or update it in place — (meal_id, recipe_id) is the primary key, so a
// plate holds a recipe at most once; re-adding just re-roles/re-orders it).
// On conflict, only the fields the caller actually named are overwritten. The update
// branch reads the PARAMETERS, not `excluded`: an excluded row has already been
// through the insert's own `coalesce($3,$6)`, so `coalesce(excluded.role, …)` could
// never fall through — it saw 'side', not null, and a bare re-add silently re-roled
// the dish, dropped its cook and moved it to the end of the plate.
export async function setMealRecipe(mealId: string, input: MealRecipeInput): Promise<void> {
  const sortOrder = input.sortOrder ?? (await nextSortOrder(mealId))
  // `undefined` = not mentioned (keep what's there); `null` for a cook = clear it.
  const cookGiven = input.cookPersonId !== undefined
  await query(
    `insert into meal_recipes (meal_id, recipe_id, role, sort_order, cook_person_id)
     values ($1,$2,coalesce($3::text,$6),$4,$5)
     on conflict (meal_id, recipe_id)
     do update set role = coalesce($3::text, meal_recipes.role),
                   sort_order = coalesce($7::int, meal_recipes.sort_order),
                   cook_person_id = case when $8::boolean then $5::uuid else meal_recipes.cook_person_id end`,
    [
      mealId,
      input.recipeId,
      input.role ?? null,
      sortOrder,
      input.cookPersonId ?? null,
      DEFAULT_ROLE,
      // the sort order the caller ASKED for — not the computed next slot, which
      // would shunt an existing dish to the end of a plate it is already on.
      input.sortOrder ?? null,
      cookGiven,
    ]
  )
}

export async function patchMealRecipe(
  mealId: string,
  recipeId: string,
  patch: { role?: string; sortOrder?: number; cookPersonId?: string | null }
): Promise<boolean> {
  const sets: string[] = []
  const vals: unknown[] = []
  let i = 1
  if (typeof patch.role === 'string') {
    sets.push(`role = $${i++}`)
    vals.push(patch.role.trim() || DEFAULT_ROLE)
  }
  if (typeof patch.sortOrder === 'number') {
    sets.push(`sort_order = $${i++}`)
    vals.push(patch.sortOrder)
  }
  if ('cookPersonId' in patch) {
    sets.push(`cook_person_id = $${i++}`)
    vals.push(patch.cookPersonId ?? null)
  }
  if (!sets.length) return true
  vals.push(mealId, recipeId)
  const { rowCount } = await query(
    `update meal_recipes set ${sets.join(', ')} where meal_id = $${i++} and recipe_id = $${i++}`,
    vals
  )
  return !!rowCount
}

export async function removeMealRecipe(mealId: string, recipeId: string): Promise<boolean> {
  const { rowCount } = await query(`delete from meal_recipes where meal_id = $1 and recipe_id = $2`, [mealId, recipeId])
  return !!rowCount
}

// Reorder the plate. Ids not on the plate are ignored; dishes the caller left out
// keep their relative order and sort after the listed ones.
export async function reorderMealRecipes(householdId: string, mealId: string, recipeIds: string[]): Promise<void> {
  const current = await listMealRecipes(householdId, mealId)
  const wanted = recipeIds.filter((id) => current.some((c) => c.recipe_id === id))
  const rest = current.map((c) => c.recipe_id).filter((id) => !wanted.includes(id))
  const order = [...wanted, ...rest]
  for (const [i, recipeId] of order.entries()) {
    await query(`update meal_recipes set sort_order = $1 where meal_id = $2 and recipe_id = $3`, [i, mealId, recipeId])
  }
}

// Decision 12 — adding a SAVED MEAL to a plate under construction FLATTENS it: its
// recipes come in as individual, editable dishes (roles + cooks preserved), appended
// in the source plate's order. Meals never nest.
export async function flattenMealInto(householdId: string, targetMealId: string, sourceMealId: string): Promise<void> {
  const dishes = await listMealRecipes(householdId, sourceMealId)
  let order = await nextSortOrder(targetMealId)
  for (const d of dishes) {
    await setMealRecipe(targetMealId, {
      recipeId: d.recipe_id,
      role: d.role,
      sortOrder: order++,
      cookPersonId: d.cook_person_id,
    })
  }
}

// Copy a plate (a new unsaved meal with the same dishes). Scheduling a SAVED meal
// copies it, so editing next week's BBQ Sunday doesn't rewrite the plate that already
// went out last week.
export async function copyMeal(tenant: Tenant, sourceMealId: string): Promise<MealRow> {
  const src = await getMeal(tenant.householdId, sourceMealId)
  if (!src) throw new Error('meal not found')
  const copy = await createMeal(tenant, { name: src.name, servings: src.servings, isSaved: false })
  await flattenMealInto(tenant.householdId, copy.id, sourceMealId)
  // The copy is that night's instance of the template: it keeps the pool slots (picks are
  // drawn when it is planned) and remembers where it came from.
  await copyPoolSlots(sourceMealId, copy.id)
  const templateId = src.is_saved ? src.id : (src.template_id ?? null)
  if (templateId) {
    await query(`update meals set template_id = $2 where id = $1`, [copy.id, templateId])
    copy.template_id = templateId
  }
  return copy
}

function minutesFor(r: MealRecipeRow): number | null {
  const p = r.prep_time_minutes
  const c = r.cook_time_minutes
  if (p == null && c == null) return null
  return (p ?? 0) + (c ?? 0)
}

export function presentMealRecipe(r: MealRecipeRow, onHand?: { onHand: OnHandCount | null; toBuy: number; toBuyNames?: string[] }) {
  return {
    recipeId: r.recipe_id,
    title: r.title,
    emoji: r.emoji,
    category: r.category,
    role: r.role,
    sortOrder: r.sort_order,
    prepTimeMinutes: r.prep_time_minutes,
    cookTimeMinutes: r.cook_time_minutes,
    servings: r.recipe_servings,
    imageUrl: mediaUrl(r.storage_key) ?? r.image_url,
    cook: r.cook_person_id
      ? { personId: r.cook_person_id, name: r.cook_name, avatarEmoji: r.cook_avatar, colorHex: r.cook_color }
      : null,
    // Pantry-derived; null when the pantry module is off (see modules gate in
    // pantry/on-hand.ts) — clients render nothing rather than a fake "0 of N".
    onHand: onHand?.onHand ?? null,
    toBuy: onHand?.toBuy ?? 0,
    // The actual ingredients behind that count, so a client can expand it.
    toBuyNames: onHand?.toBuyNames ?? [],
  }
}

// The template view of a meal: fixed and pool slots in one order, the tags inherited
// from its fixed recipes, and how often nights planned from it were cooked.
async function mealTemplateFields(householdId: string, meal: MealRow, rows: MealRecipeRow[]) {
  const pools = await listPoolSlots([meal.id])
  const previews = await Promise.all(pools.map((s) => poolRecipeIds(householdId, s)))
  // A planned night's copy carries its picks; a template has none.
  const { rows: pickRows } = await query<{ slot_id: string; pick_index: number; recipe_id: string; locked: boolean }>(
    `select slot_id, pick_index, recipe_id, locked from meal_pool_picks where slot_id = any($1::uuid[]) order by slot_id, pick_index`,
    [pools.map((s) => s.id)]
  )
  const previewIds = [...new Set([...previews.flat(), ...pickRows.map((p) => p.recipe_id)])]
  const { rows: recipes } = await query<{ id: string; title: string; emoji: string | null; tags: string[] }>(
    `select id, title, emoji, recipe_effective_tags(tags, overrides) as tags from recipes
      where household_id = $1 and id = any($2::uuid[])`,
    [householdId, [...new Set([...previewIds, ...rows.map((r) => r.recipe_id)])]]
  )
  const byId = new Map(recipes.map((r) => [r.id, r]))
  const slots = [
    ...rows.map((r) => ({ kind: 'fixed' as const, id: r.recipe_id, role: r.role, sortOrder: r.sort_order, recipeId: r.recipe_id, title: r.title, emoji: r.emoji })),
    ...pools.map((s, i) => ({
      kind: 'pool' as const,
      id: s.id,
      role: s.role,
      sortOrder: s.sort_order,
      pickCount: s.pick_count,
      pool: poolOf(s),
      avoidLastPick: s.avoid_last_pick,
      poolRecipes: previews[i].map((id) => ({ id, title: byId.get(id)?.title ?? null, emoji: byId.get(id)?.emoji ?? null })),
      picks: pickRows
        .filter((p) => p.slot_id === s.id)
        .map((p) => ({ index: p.pick_index, recipeId: p.recipe_id, title: byId.get(p.recipe_id)?.title ?? null, emoji: byId.get(p.recipe_id)?.emoji ?? null, locked: p.locked })),
    })),
  ].sort((a, b) => a.sortOrder - b.sortOrder)
  const stats = (await mealCookStats([meal.id])).get(meal.id)
  return {
    templateId: meal.template_id ?? null,
    slots,
    tags: [...new Set(rows.flatMap((r) => byId.get(r.recipe_id)?.tags ?? []))],
    cookedCount: stats?.count ?? 0,
    lastCookedOn: stats?.last ?? null,
  }
}

// The full plate DTO — the builder screen, the meal detail and the library card all
// read this shape (the library list just carries fewer dish fields).
export async function presentMeal(householdId: string, meal: MealRow, dishes?: MealRecipeRow[], ctx?: OnHandContext) {
  const rows = dishes ?? (await listMealRecipes(householdId, meal.id))
  const ids = rows.map((r) => r.recipe_id)
  // A library page loads ONE pantry context and reuses it for every plate, so
  // searching the library stays four queries rather than four per plate.
  const counts = ctx ? countOnHand(ctx, ids) : await onHandForRecipes(householdId, ids)
  const mins = rows.map(minutesFor).filter((m): m is number => m != null)
  return {
    id: meal.id,
    name: meal.name,
    servings: meal.servings,
    isSaved: meal.is_saved,
    ...(await mealTemplateFields(householdId, meal, rows)),
    createdBy: meal.created_by,
    createdAt: meal.created_at,
    recipeCount: rows.length,
    emojis: rows.map((r) => r.emoji).filter((e): e is string => !!e),
    totalMinutes: mins.length ? mins.reduce((a, b) => a + b, 0) : null,
    // Plate-level counts dedupe shared ingredients across dishes (two dishes both
    // wanting mayonnaise is ONE thing to buy) — the same rule the grocery build uses.
    onHand: counts.total.onHand,
    toBuy: counts.total.toBuy,
    toBuyNames: counts.total.toBuyNames,
    recipes: rows.map((r) => presentMealRecipe(r, counts.byRecipe.get(r.recipe_id))),
  }
}

// The saved-meal library: list + search. `q` matches the plate name or any dish
// title, so "chicken" finds "BBQ Sunday".
export async function listMeals(householdId: string, opts: { q?: string; limit?: number } = {}) {
  const q = (opts.q ?? '').trim()
  const limit = Math.max(1, Math.min(200, Math.floor(opts.limit ?? 100)))
  const { rows } = await query<MealRow>(
    `select m.* from meals m
      where m.household_id = $1 and m.deleted_at is null and m.is_saved
        and ($2::text is null or m.name ilike '%' || $2 || '%'
             or exists (select 1 from meal_recipes mr
                          join recipes r on r.id = mr.recipe_id and r.deleted_at is null
                         where mr.meal_id = m.id and r.title ilike '%' || $2 || '%'))
      order by m.created_at desc
      limit $3`,
    [householdId, q || null, limit]
  )
  if (!rows.length) return []
  const dishesByMeal = await listMealRecipesFor(householdId, rows.map((m) => m.id))
  const ctx = await loadOnHandContext(householdId, [...dishesByMeal.values()].flat().map((d) => d.recipe_id))
  return Promise.all(rows.map((m) => presentMeal(householdId, m, dishesByMeal.get(m.id), ctx)))
}

// How many saved meals the household has: listMeals' library, uncapped and unfiltered.
export async function countSavedMeals(householdId: string): Promise<number> {
  const { rows } = await query<{ n: number }>(
    `select count(*)::int as n from meals where household_id = $1 and deleted_at is null and is_saved`,
    [householdId]
  )
  return rows[0]?.n ?? 0
}

// Validate + normalise one dish from a request body.
export async function readDish(householdId: string, raw: unknown): Promise<MealRecipeInput> {
  const d = (raw ?? {}) as { recipeId?: string; role?: unknown; sortOrder?: unknown; cookPersonId?: unknown }
  const recipeId = typeof d.recipeId === 'string' ? d.recipeId : ''
  await assertRecipeInHousehold(householdId, recipeId)
  // `undefined` means "the caller didn't mention this", `null` means "clear it".
  // Collapsing the two made a bare re-add of an existing dish reset everything it
  // didn't name — see setMealRecipe.
  let cookPersonId: string | null | undefined
  if ('cookPersonId' in d) {
    if (typeof d.cookPersonId === 'string' && d.cookPersonId) {
      await assertPersonInHousehold(householdId, d.cookPersonId)
      cookPersonId = d.cookPersonId
    } else {
      cookPersonId = null
    }
  }
  const role = typeof d.role === 'string' && d.role.trim() ? d.role.trim().slice(0, 40) : undefined
  return {
    recipeId,
    role,
    sortOrder: typeof d.sortOrder === 'number' ? Math.trunc(d.sortOrder) : undefined,
    cookPersonId,
  }
}

export interface CreateMealBody {
  name?: unknown
  servings?: unknown
  isSaved?: unknown
  recipes?: unknown
}

// Create a plate; `recipes` seeds the dishes in the given order. Every dish is checked
// before the plate exists, so a bad id leaves nothing half-built.
export async function createMealFromInput(tenant: Tenant, b: CreateMealBody): Promise<MealRow> {
  if (typeof b.name !== 'string' || !b.name.trim()) throw badRequest('name is required')
  if (tooLong(b.name, MAX_MEAL_NAME)) throw badRequest(`name must be at most ${MAX_MEAL_NAME} characters`)
  if (tooMany(b.recipes, MAX_MEAL_DISHES)) throw badRequest(`a meal has at most ${MAX_MEAL_DISHES} dishes`)
  const dishes: MealRecipeInput[] = []
  if (Array.isArray(b.recipes)) {
    for (const raw of b.recipes) dishes.push(await readDish(tenant.householdId, raw))
  }
  const meal = await createMeal(tenant, {
    name: b.name,
    servings: typeof b.servings === 'number' && b.servings > 0 ? Math.trunc(b.servings) : null,
    isSaved: typeof b.isSaved === 'boolean' ? b.isSaved : false,
  })
  for (const [i, d] of dishes.entries()) await setMealRecipe(meal.id, { ...d, sortOrder: d.sortOrder ?? i })
  return meal
}

// Schedule a plate into a (date, meal_type) slot, replacing whatever was there. A SAVED
// plate is COPIED first: editing next week's BBQ Sunday must not rewrite the plate that
// already went out last week. A one-off (unsaved) plate is scheduled as itself.
export async function scheduleMeal(
  tenant: Tenant,
  meal: MealRow,
  slot: { date?: unknown; mealType?: unknown; cookPersonId?: unknown }
): Promise<{ entry: EntryRow; scheduled: MealRow }> {
  const { date, mealType } = slot
  if (typeof date !== 'string' || !isIsoDate(date) || typeof mealType !== 'string' || !MEAL_TYPES.has(mealType)) {
    throw badRequest('date (YYYY-MM-DD) and mealType are required')
  }
  let cookPersonId: string | null = null
  if (typeof slot.cookPersonId === 'string' && slot.cookPersonId) {
    await assertPersonInHousehold(tenant.householdId, slot.cookPersonId)
    cookPersonId = slot.cookPersonId
  }
  const scheduled = meal.is_saved ? await copyMeal(tenant, meal.id) : meal
  const plan = await getOrCreateActivePlan(tenant)
  const entry = await upsertEntry(plan.id, tenant, {
    date,
    mealType,
    recipeId: null,
    mealId: scheduled.id,
    title: scheduled.name,
    cookPersonId,
  })
  await syncMealEventForEntry(tenant, entry.id).catch((err) => log.warn('meal event sync failed', { err }))
  await syncPrepReminderForEntry(tenant, entry.id).catch((err) => log.warn('prep reminder sync failed', { err }))
  return { entry, scheduled }
}
