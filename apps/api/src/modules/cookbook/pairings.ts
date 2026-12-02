// "Pairs well with": notes on what goes with a recipe — another recipe or a tag. They
// are suggestions for building a meal, never a meal themselves. Which slot a paired
// recipe fills is inferred from its course (no role menu, plan decision 12).
import { getPool, query } from '../../platform/db'
import { badRequest } from '../../platform/http-error'
import { assertRecipeInHousehold } from '../../platform/household-refs'
import { recipeCardsByIds, type RecipeCard } from './cards'

export type PairingInput = { recipeId: string; tag?: undefined } | { tag: string; recipeId?: undefined }

export function readPairingItems(raw: unknown, selfId: string): PairingInput[] {
  const items = (raw as { items?: unknown })?.items
  if (!Array.isArray(items)) throw badRequest('items must be a list')
  const seen = new Set<string>()
  const out: PairingInput[] = []
  for (const it of items) {
    const i = (it ?? {}) as { recipeId?: unknown; tag?: unknown }
    const hasRecipe = typeof i.recipeId === 'string' && i.recipeId !== ''
    const tag = typeof i.tag === 'string' ? i.tag.trim() : ''
    if (hasRecipe === !!tag) throw badRequest('each pairing is a recipeId or a tag')
    if (hasRecipe && i.recipeId === selfId) throw badRequest('a recipe cannot pair with itself')
    const item: PairingInput = hasRecipe ? { recipeId: i.recipeId as string } : { tag: tag.slice(0, 60) }
    const key = item.recipeId ? `r:${item.recipeId}` : `t:${item.tag!.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

export async function setPairings(householdId: string, recipeId: string, items: PairingInput[]): Promise<void> {
  for (const it of items) if (it.recipeId) await assertRecipeInHousehold(householdId, it.recipeId)
  const client = await getPool().connect()
  try {
    await client.query('begin')
    await client.query(`delete from recipe_pairings where household_id = $1 and recipe_id = $2`, [householdId, recipeId])
    for (const [i, it] of items.entries()) {
      await client.query(
        `insert into recipe_pairings (household_id, recipe_id, paired_recipe_id, paired_tag, sort_order)
         values ($1, $2, $3, $4, $5)`,
        [householdId, recipeId, it.recipeId ?? null, it.tag ?? null, i]
      )
    }
    await client.query('commit')
  } catch (err) {
    await client.query('rollback')
    throw err
  } finally {
    client.release()
  }
}

export async function getPairings(householdId: string, recipeId: string, today: string) {
  const { rows } = await query<{ id: string; paired_recipe_id: string | null; paired_tag: string | null }>(
    `select p.id, p.paired_recipe_id, p.paired_tag
       from recipe_pairings p
       left join recipes r on r.id = p.paired_recipe_id
      where p.household_id = $1 and p.recipe_id = $2
        and (p.paired_recipe_id is null or r.deleted_at is null)
      order by p.sort_order`,
    [householdId, recipeId]
  )
  const cards = await recipeCardsByIds(householdId, rows.map((r) => r.paired_recipe_id).filter((x): x is string => !!x), today)
  const byId = new Map(cards.map((c) => [c.id, c]))
  const pairings = rows.map((r) => ({
    id: r.id,
    recipe: r.paired_recipe_id ? (byId.get(r.paired_recipe_id) ?? null) : null,
    tag: r.paired_tag,
  }))

  // "Cooked with it before": recipes that shared a past (or cooked) night with this one.
  const { rows: together } = await query<{ recipe_id: string }>(
    `select o.recipe_id
       from meal_plan_entry_dishes d
       join meal_plan_entry_dishes o on o.entry_id = d.entry_id and o.recipe_id <> d.recipe_id
       join meal_plan_entries e on e.id = d.entry_id
       join recipes r on r.id = o.recipe_id and r.deleted_at is null
      where d.household_id = $1 and d.recipe_id = $2
        and (e.date < $3::date or e.status = 'cooked')
        and not exists (select 1 from recipe_pairings p where p.recipe_id = $2 and p.paired_recipe_id = o.recipe_id)
      group by o.recipe_id
      order by count(*) desc, max(e.date) desc
      limit 8`,
    [householdId, recipeId, today]
  )
  const suggestions: RecipeCard[] = await recipeCardsByIds(householdId, together.map((t) => t.recipe_id), today)
  return { pairings, suggestions }
}
