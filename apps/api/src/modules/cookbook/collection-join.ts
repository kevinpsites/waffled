// Kept import-free: meals.service calls it on every recipe write.
import type { PoolClient } from 'pg'

// A recipe written with a `collection` (the ingest source folder) joins the collection of
// that name, creating it when needed, so the seeded collections don't drift from new ingests.
export async function joinNamedCollection(client: Pick<PoolClient, 'query'>, householdId: string, recipeId: string, name: string | null | undefined) {
  const n = (name ?? '').trim()
  if (!n) return
  await client.query(
    `insert into collections (household_id, name) values ($1, $2) on conflict do nothing`,
    [householdId, n.slice(0, 80)]
  )
  await client.query(
    `insert into collection_items (collection_id, recipe_id)
     select id, $3 from collections where household_id = $1 and lower(name) = lower($2) and deleted_at is null
     on conflict do nothing`,
    [householdId, n.slice(0, 80), recipeId]
  )
}

// Sets a recipe's collections to exactly `ids` (the editor's Collections field). Returns
// false, writing nothing, when any id is not one of this household's live collections.
export async function replaceRecipeCollections(
  client: Pick<PoolClient, 'query'>,
  householdId: string,
  recipeId: string,
  ids: string[]
): Promise<boolean> {
  const unique = [...new Set(ids)]
  const { rows } = await client.query<{ id: string }>(
    `select id from collections where household_id = $1 and id = any($2::uuid[]) and deleted_at is null`,
    [householdId, unique]
  )
  if (rows.length !== unique.length) return false
  await client.query(
    `delete from collection_items ci using collections c
      where ci.collection_id = c.id and c.household_id = $1 and ci.recipe_id = $2
        and not (ci.collection_id = any($3::uuid[]))`,
    [householdId, recipeId, unique]
  )
  await client.query(
    `insert into collection_items (collection_id, recipe_id)
     select unnest($2::uuid[]), $1 on conflict do nothing`,
    [recipeId, unique]
  )
  return true
}
