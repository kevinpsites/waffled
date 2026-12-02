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
