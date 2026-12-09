// Collections: user-made groupings of recipes and meals ("Seafood", "Rice dishes"). A
// recipe can be in many. A saved meal is in a collection directly, or inherits it from
// any of its fixed recipes (a meal with White rice shows under "Rice dishes").
import type { QueryResultRow } from 'pg'
import { query } from '../../platform/db'
import { badRequest } from '../../platform/http-error'
import { assertMealInHousehold, assertRecipeInHousehold } from '../../platform/household-refs'
import type { Tenant } from '../households/households'
import type { RecipeRow } from '../meals/meals.types'
import { mealCards, recipeCards } from './cards'

export interface CollectionRow extends QueryResultRow {
  id: string
  household_id: string
  name: string
  emoji: string | null
  created_at: string
}

export function presentCollection(c: CollectionRow, counts?: { recipes: number; meals: number }) {
  return {
    id: c.id,
    name: c.name,
    emoji: c.emoji,
    createdAt: c.created_at,
    recipeCount: counts?.recipes ?? 0,
    mealCount: counts?.meals ?? 0,
  }
}

export function readCollectionInput(raw: unknown, partial: boolean): { name?: string; emoji?: string | null } {
  const b = (raw ?? {}) as { name?: unknown; emoji?: unknown }
  const out: { name?: string; emoji?: string | null } = {}
  if (b.name !== undefined || !partial) {
    const name = typeof b.name === 'string' ? b.name.trim() : ''
    if (!name) throw badRequest('name is required')
    out.name = name.slice(0, 80)
  }
  if (b.emoji !== undefined) out.emoji = typeof b.emoji === 'string' && b.emoji.trim() ? b.emoji.trim().slice(0, 16) : null
  return out
}

function duplicateName(err: unknown): boolean {
  return (err as { code?: string }).code === '23505'
}

export async function createCollection(tenant: Tenant, input: { name?: string; emoji?: string | null }): Promise<CollectionRow> {
  try {
    const { rows } = await query<CollectionRow>(
      `insert into collections (household_id, name, emoji, created_by) values ($1, $2, $3, $4) returning *`,
      [tenant.householdId, input.name, input.emoji ?? null, tenant.personId]
    )
    return rows[0]
  } catch (err) {
    if (duplicateName(err)) throw badRequest('a collection with that name already exists')
    throw err
  }
}

export async function getCollection(householdId: string, id: string): Promise<CollectionRow | null> {
  const { rows } = await query<CollectionRow>(
    `select * from collections where household_id = $1 and id = $2 and deleted_at is null`,
    [householdId, id]
  )
  return rows[0] ?? null
}

export async function updateCollection(householdId: string, id: string, patch: { name?: string; emoji?: string | null }): Promise<CollectionRow | null> {
  try {
    const { rows } = await query<CollectionRow>(
      `update collections set name = coalesce($3, name), emoji = case when $4::boolean then $5 else emoji end
        where household_id = $1 and id = $2 and deleted_at is null returning *`,
      [householdId, id, patch.name ?? null, patch.emoji !== undefined, patch.emoji ?? null]
    )
    return rows[0] ?? null
  } catch (err) {
    if (duplicateName(err)) throw badRequest('a collection with that name already exists')
    throw err
  }
}

export async function deleteCollection(householdId: string, id: string): Promise<boolean> {
  const { rowCount } = await query(
    `update collections set deleted_at = now() where household_id = $1 and id = $2 and deleted_at is null`,
    [householdId, id]
  )
  return !!rowCount
}

export async function listCollections(householdId: string) {
  const { rows } = await query<CollectionRow & { recipes: number; meals: number }>(
    `select c.*,
            (select count(*)::int from collection_items ci join recipes r on r.id = ci.recipe_id and r.deleted_at is null
              where ci.collection_id = c.id) as recipes,
            (select count(*)::int from collection_items ci join meals m on m.id = ci.meal_id and m.deleted_at is null
              where ci.collection_id = c.id) as meals
       from collections c
      where c.household_id = $1 and c.deleted_at is null
      order by lower(c.name)`,
    [householdId]
  )
  return rows.map((r) => presentCollection(r, { recipes: r.recipes, meals: r.meals }))
}

export function readItemIds(raw: unknown): { recipeIds: string[]; mealIds: string[] } {
  const b = (raw ?? {}) as { recipeIds?: unknown; mealIds?: unknown }
  const list = (v: unknown, name: string) => {
    if (v === undefined) return []
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw badRequest(`${name} must be a list of ids`)
    return [...new Set(v as string[])]
  }
  const out = { recipeIds: list(b.recipeIds, 'recipeIds'), mealIds: list(b.mealIds, 'mealIds') }
  if (!out.recipeIds.length && !out.mealIds.length) throw badRequest('recipeIds or mealIds is required')
  return out
}

export async function addItems(householdId: string, collectionId: string, items: { recipeIds: string[]; mealIds: string[] }) {
  for (const id of items.recipeIds) await assertRecipeInHousehold(householdId, id)
  for (const id of items.mealIds) await assertMealInHousehold(householdId, id)
  for (const id of items.recipeIds) {
    await query(`insert into collection_items (collection_id, recipe_id) values ($1, $2) on conflict do nothing`, [collectionId, id])
  }
  for (const id of items.mealIds) {
    await query(`insert into collection_items (collection_id, meal_id) values ($1, $2) on conflict do nothing`, [collectionId, id])
  }
}

export async function removeItems(collectionId: string, items: { recipeIds: string[]; mealIds: string[] }) {
  await query(
    `delete from collection_items where collection_id = $1 and (recipe_id = any($2::uuid[]) or meal_id = any($3::uuid[]))`,
    [collectionId, items.recipeIds, items.mealIds]
  )
}

// A collection's recipes and its meals (direct + inherited), as cards.
export async function collectionContents(householdId: string, collectionId: string, today: string) {
  const { rows: recipes } = await query<RecipeRow>(
    `select r.* from collection_items ci
       join recipes r on r.id = ci.recipe_id and r.deleted_at is null
      where ci.collection_id = $1
      order by ci.added_at desc, r.title`,
    [collectionId]
  )
  const { rows: meals } = await query<{ id: string; name: string; inherited: boolean }>(
    `select m.id, m.name, bool_and(src.inherited) as inherited
       from (
         select ci.meal_id as meal_id, false as inherited from collection_items ci
          where ci.collection_id = $2 and ci.meal_id is not null
         union all
         select mr.meal_id, true from collection_items ci
           join meal_recipes mr on mr.recipe_id = ci.recipe_id
          where ci.collection_id = $2 and ci.recipe_id is not null
       ) src
       join meals m on m.id = src.meal_id and m.household_id = $1 and m.deleted_at is null and m.is_saved
      group by m.id, m.name
      order by m.name`,
    [householdId, collectionId]
  )
  const cards = await mealCards(householdId, meals)
  const inherited = new Map(meals.map((m) => [m.id, m.inherited]))
  return {
    recipes: await recipeCards(householdId, recipes, today),
    meals: cards.map((c) => ({ ...c, inherited: inherited.get(c.id) ?? false })),
  }
}

export async function collectionIdsForRecipe(householdId: string, recipeId: string): Promise<string[]> {
  const { rows } = await query<{ id: string }>(
    `select c.id from collection_items ci
       join collections c on c.id = ci.collection_id and c.household_id = $1 and c.deleted_at is null
      where ci.recipe_id = $2 order by lower(c.name)`,
    [householdId, recipeId]
  )
  return rows.map((r) => r.id)
}
