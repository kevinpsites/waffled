// The card shapes every Cookbook surface draws: home rows, the browse grid, collection
// detail, pairings. One presenter per kind so web and iOS see the same fields everywhere.
import { query } from '../../platform/db'
import { mediaUrl } from '../../platform/storage'
import { presentRecipe } from '../meals/meals.service'
import type { RecipeRow } from '../meals/meals.types'
import { ratingsFor, type Ratings } from './cook-log'

export interface RecipeCard {
  type: 'recipe'
  id: string
  title: string
  emoji: string | null
  imageUrl: string | null
  course: string
  cuisine: string | null
  tags: string[]
  totalMinutes: number | null
  cookedCount: number
  lastCookedAt: string | null
  toTry: boolean
  isFavorite: boolean
  ratings: Ratings | null
  // To-try decorations: 'keep' once cooked (awaiting Keep / Discard), 'planned' when on the plan.
  badge: 'keep' | 'planned' | null
  plannedOn: string | null
}

export interface MealCard {
  type: 'meal'
  id: string
  title: string
  dishes: Array<{ recipeId: string; title: string | null; emoji: string | null; imageUrl: string | null; role: string }>
  pools: Array<{ role: string; label: string }>
  tags: string[]
  cuisines: string[]
  totalMinutes: number | null
  cookedCount: number
  lastCookedOn: string | null
}

export type Card = RecipeCard | MealCard

export function recipeCard(r: RecipeRow, ratings: Ratings | null, plannedOn: string | null = null): RecipeCard {
  const p = presentRecipe(r)
  const mins = (r.prep_time_minutes ?? 0) + (r.cook_time_minutes ?? 0)
  const toTry = !!(r as { to_try?: boolean }).to_try
  return {
    type: 'recipe',
    id: r.id,
    title: r.title,
    emoji: r.emoji,
    imageUrl: p.imageUrl,
    course: (r as { course?: string }).course ?? 'main',
    cuisine: p.cuisine,
    tags: p.tags,
    totalMinutes: r.prep_time_minutes == null && r.cook_time_minutes == null ? null : mins,
    cookedCount: r.cooked_count ?? 0,
    // pg hands timestamptz back as a Date; cards sort and compare on the ISO string.
    lastCookedAt: p.lastCookedAt == null ? null : new Date(p.lastCookedAt).toISOString(),
    toTry,
    isFavorite: !!r.is_favorite,
    ratings,
    badge: !toTry ? null : (r.cooked_count ?? 0) > 0 ? 'keep' : plannedOn ? 'planned' : null,
    plannedOn: toTry ? plannedOn : null,
  }
}

// The next planned date (today or later) of each To-try recipe, for the "Planned Fri" badge.
export async function plannedDatesFor(householdId: string, recipeIds: string[], today: string): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (!recipeIds.length) return out
  const { rows } = await query<{ recipe_id: string; date: string }>(
    `select recipe_id, to_char(min(date), 'YYYY-MM-DD') as date from meal_plan_entry_dishes
      where household_id = $1 and recipe_id = any($2::uuid[]) and date >= $3::date
      group by recipe_id`,
    [householdId, recipeIds, today]
  )
  for (const r of rows) out.set(r.recipe_id, r.date)
  return out
}

export async function recipeCards(householdId: string, rows: RecipeRow[], today: string): Promise<RecipeCard[]> {
  const ids = rows.map((r) => r.id)
  const ratings = await ratingsFor(householdId, ids)
  const tryIds = rows.filter((r) => (r as { to_try?: boolean }).to_try).map((r) => r.id)
  const planned = await plannedDatesFor(householdId, tryIds, today)
  return rows.map((r) => recipeCard(r, ratings.get(r.id) ?? null, planned.get(r.id) ?? null))
}

export async function recipeCardsByIds(householdId: string, ids: string[], today: string): Promise<RecipeCard[]> {
  if (!ids.length) return []
  const { rows } = await query<RecipeRow>(
    `select * from recipes where household_id = $1 and id = any($2::uuid[]) and deleted_at is null`,
    [householdId, ids]
  )
  const byId = new Map(rows.map((r) => [r.id, r]))
  return recipeCards(householdId, ids.map((id) => byId.get(id)).filter((r): r is RecipeRow => !!r), today)
}

interface MealCardRow {
  id: string
  name: string
  [k: string]: unknown
}

// Meal cards for saved meals (templates). A meal's tags and cuisines are inherited from
// its fixed recipes; its cook count is the nights planned from it that were cooked.
export async function mealCards(householdId: string, meals: MealCardRow[]): Promise<MealCard[]> {
  const ids = meals.map((m) => m.id)
  if (!ids.length) return []
  const { rows: dishes } = await query<{
    meal_id: string
    recipe_id: string
    role: string
    title: string | null
    emoji: string | null
    image_url: string | null
    storage_key: string | null
    tags: string[] | null
    cuisine: string | null
    minutes: number | null
  }>(
    `select mr.meal_id, mr.recipe_id, mr.role, r.title, r.emoji, r.image_url, r.storage_key,
            recipe_effective_tags(r.tags, r.overrides) as tags,
            coalesce(r.overrides->'meta'->>'cuisine', r.cuisine) as cuisine,
            case when r.prep_time_minutes is null and r.cook_time_minutes is null then null
                 else coalesce(r.prep_time_minutes, 0) + coalesce(r.cook_time_minutes, 0) end as minutes
       from meal_recipes mr
       join recipes r on r.id = mr.recipe_id and r.deleted_at is null
      where mr.meal_id = any($1::uuid[])
      order by mr.meal_id, mr.sort_order, r.title`,
    [ids]
  )
  const { rows: pools } = await query<{ meal_id: string; role: string; label: string }>(
    `select s.meal_id, s.role,
            case s.pool_kind when 'tag' then s.pool_tag
                             when 'collection' then coalesce(c.name, 'a collection')
                             else 'hand-picked' end as label
       from meal_pool_slots s
       left join collections c on c.id = s.pool_collection_id and c.deleted_at is null
      where s.meal_id = any($1::uuid[])
      order by s.meal_id, s.sort_order`,
    [ids]
  )
  const stats = await mealCookStats(ids)
  return meals.map((m) => {
    const ds = dishes.filter((d) => d.meal_id === m.id)
    const mins = ds.map((d) => d.minutes).filter((x): x is number => x != null)
    const s = stats.get(m.id)
    return {
      type: 'meal' as const,
      id: m.id,
      title: m.name,
      dishes: ds.map((d) => ({
        recipeId: d.recipe_id,
        title: d.title,
        emoji: d.emoji,
        imageUrl: mediaUrl(d.storage_key) ?? d.image_url,
        role: d.role,
      })),
      pools: pools.filter((p) => p.meal_id === m.id).map((p) => ({ role: p.role, label: p.label })),
      tags: [...new Set(ds.flatMap((d) => d.tags ?? []))],
      cuisines: [...new Set(ds.map((d) => d.cuisine).filter((c): c is string => !!c))],
      totalMinutes: mins.length ? Math.max(...mins) : null,
      cookedCount: s?.count ?? 0,
      lastCookedOn: s?.last ?? null,
    }
  })
}

// Nights cooked from each meal: entries on the meal itself (a one-off plate) or on a
// copy scheduled from it.
export async function mealCookStats(mealIds: string[]): Promise<Map<string, { count: number; last: string | null }>> {
  const out = new Map<string, { count: number; last: string | null }>()
  if (!mealIds.length) return out
  const { rows } = await query<{ meal_id: string; n: number; last: string | null }>(
    `select coalesce(m.template_id, m.id) as meal_id, count(*)::int as n,
            to_char(max(e.date), 'YYYY-MM-DD') as last
       from meal_plan_entries e
       join meals m on m.id = e.meal_id
      where e.deleted_at is null and e.status = 'cooked'
        and coalesce(m.template_id, m.id) = any($1::uuid[])
      group by 1`,
    [mealIds]
  )
  for (const r of rows) out.set(r.meal_id, { count: r.n, last: r.last })
  return out
}
