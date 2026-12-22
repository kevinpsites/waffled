// The Cookbook home (tonight's hero + rows of cards) and the browse grid behind every
// "See all". Shelf rules live here, once, so web and iOS can't drift apart on them.
import { query } from '../../platform/db'
import { badRequest, httpError } from '../../platform/http-error'
import { householdTz, todayDate } from '../chores/chores.service'
import { getRecipe, listRecentlyViewedRecipes, presentRecipe, weekEntries } from '../meals/meals.service'
import type { RecipeRow } from '../meals/meals.types'
import type { Tenant } from '../households/households'
import { mealCards, recipeCards, type Card, type MealCard, type RecipeCard } from './cards'
import { collectionContents, collectionIdsForRecipe, getCollection } from './collections'
import { logCook, presentCook, ratingsFor, readCookInput } from './cook-log'
import { householdWeekStartFor } from '../lists/lists.service'
import { isIsoDate } from '../../platform/validate'

export const NOT_LATELY_DAYS = 60
const ROW_ITEMS = 20

type ShelfKey = 'recently_viewed' | 'to_try' | 'not_lately' | 'never_cooked'
const SHELVES: Record<ShelfKey, { title: string; rule: string }> = {
  recently_viewed: { title: 'Recently viewed', rule: 'Recipes you opened most recently' },
  to_try: { title: 'To try', rule: "Captured recipes you haven't kept yet" },
  not_lately: { title: "Haven't made lately", rule: `Cooked before, but not in the last ${NOT_LATELY_DAYS} days` },
  never_cooked: { title: 'Never cooked', rule: "Recipes you kept but haven't cooked yet" },
}
const DEFAULT_ORDER = ['recently_viewed', 'meals', 'to_try', '@collections', 'not_lately', 'never_cooked']

export interface Filters {
  type: 'everything' | 'recipes' | 'meals'
  course?: string
  cuisine?: string
  tag?: string
  minTaste?: number
}

export function readFilters(q: Record<string, unknown> | undefined): Filters {
  const s = (k: string) => (typeof q?.[k] === 'string' && (q[k] as string).trim() ? (q[k] as string).trim().toLowerCase() : undefined)
  const type = s('type')
  const minTaste = s('minTaste') ? Number(s('minTaste')) : undefined
  return {
    type: type === 'recipes' || type === 'meals' ? type : 'everything',
    course: s('course'),
    cuisine: s('cuisine'),
    tag: s('tag'),
    minTaste: Number.isFinite(minTaste) ? minTaste : undefined,
  }
}

const filtering = (f: Filters) => !!(f.type !== 'everything' || f.course || f.cuisine || f.tag || f.minTaste)

function matches(c: Card, f: Filters): boolean {
  const lc = (xs: string[]) => xs.map((x) => x.toLowerCase())
  if (c.type === 'recipe') {
    if (f.type === 'meals') return false
    if (f.course && c.course !== f.course) return false
    if (f.cuisine && (c.cuisine ?? '').toLowerCase() !== f.cuisine) return false
    if (f.tag && !lc(c.tags).includes(f.tag)) return false
    if (f.minTaste && (c.ratings?.taste ?? 0) < f.minTaste) return false
    return true
  }
  if (f.type === 'recipes' || f.course || f.minTaste) return false
  if (f.cuisine && !lc(c.cuisines).includes(f.cuisine)) return false
  if (f.tag && !lc(c.tags).includes(f.tag)) return false
  return true
}

export async function householdToday(householdId: string, override?: unknown): Promise<string> {
  if (typeof override === 'string' && isIsoDate(override)) return override
  return todayDate(await householdTz(householdId))
}

async function allRecipes(householdId: string): Promise<RecipeRow[]> {
  const { rows } = await query<RecipeRow>(`select * from recipes where household_id = $1 and deleted_at is null order by title`, [householdId])
  return rows
}

async function savedMeals(householdId: string): Promise<MealCard[]> {
  const { rows } = await query<{ id: string; name: string }>(
    `select id, name from meals where household_id = $1 and deleted_at is null and is_saved order by created_at desc`,
    [householdId]
  )
  return mealCards(householdId, rows)
}

function shelfItems(key: ShelfKey, cards: RecipeCard[], recent: string[], today: string): RecipeCard[] {
  const cutoff = new Date(`${today}T00:00:00Z`)
  cutoff.setUTCDate(cutoff.getUTCDate() - NOT_LATELY_DAYS)
  const kept = cards.filter((c) => !c.toTry)
  switch (key) {
    case 'recently_viewed': {
      const byId = new Map(cards.map((c) => [c.id, c]))
      return recent.map((id) => byId.get(id)).filter((c): c is RecipeCard => !!c)
    }
    case 'to_try': {
      const rank = (c: RecipeCard) => (c.badge === 'keep' ? 0 : c.badge === 'planned' ? 1 : 2)
      return cards.filter((c) => c.toTry).sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title))
    }
    case 'not_lately':
      return kept
        .filter((c) => c.cookedCount > 0 && c.lastCookedAt && new Date(c.lastCookedAt) < cutoff)
        .sort((a, b) => (a.lastCookedAt ?? '').localeCompare(b.lastCookedAt ?? ''))
    case 'never_cooked':
      return kept.filter((c) => c.cookedCount === 0)
  }
}

interface RowSource {
  key: string
  kind: 'shelf' | 'meals' | 'collection'
  title: string
  rule: string | null
  collectionId?: string
  items: Card[]
}

async function rowSources(tenant: Tenant, today: string): Promise<{ sources: RowSource[]; cards: RecipeCard[]; meals: MealCard[]; recent: string[] }> {
  const cards = await recipeCards(tenant.householdId, await allRecipes(tenant.householdId), today)
  const meals = await savedMeals(tenant.householdId)
  const recent = (await listRecentlyViewedRecipes(tenant.householdId, tenant.personId, 40)).map((r) => r.id)
  const { rows: colls } = await query<{ id: string; name: string }>(
    `select id, name from collections where household_id = $1 and deleted_at is null order by lower(name)`,
    [tenant.householdId]
  )
  const sources: RowSource[] = []
  for (const key of DEFAULT_ORDER) {
    if (key === '@collections') {
      for (const c of colls) {
        const contents = await collectionContents(tenant.householdId, c.id, today)
        sources.push({ key: `collection:${c.id}`, kind: 'collection', title: c.name, rule: null, collectionId: c.id, items: [...contents.recipes, ...contents.meals] })
      }
    } else if (key === 'meals') {
      sources.push({ key, kind: 'meals', title: 'Your meals', rule: null, items: meals })
    } else {
      const k = key as ShelfKey
      sources.push({ key, kind: 'shelf', title: SHELVES[k].title, rule: SHELVES[k].rule, items: shelfItems(k, cards, recent, today) })
    }
  }
  return { sources, cards, meals, recent }
}

export interface RowPref {
  key: string
  hidden: boolean
}

async function rowPrefs(householdId: string): Promise<RowPref[]> {
  const { rows } = await query<{ rows: RowPref[] | null }>(
    `select settings->'cookbook'->'rows' as rows from households where id = $1`,
    [householdId]
  )
  return Array.isArray(rows[0]?.rows) ? rows[0].rows! : []
}

// Saved order first; any row it never mentions (a new collection) keeps its default place at the end.
function applyPrefs<T extends { key: string }>(sources: T[], prefs: RowPref[]): Array<T & { hidden: boolean }> {
  const pos = new Map(prefs.map((p, i) => [p.key, i]))
  const hidden = new Set(prefs.filter((p) => p.hidden).map((p) => p.key))
  return sources
    .map((s, i) => ({ s, i }))
    .sort((a, b) => (pos.get(a.s.key) ?? prefs.length + a.i) - (pos.get(b.s.key) ?? prefs.length + b.i))
    .map(({ s }) => ({ ...s, hidden: hidden.has(s.key) }))
}

const COURSE_ORDER = ['main', 'side', 'dessert', 'snack']

// The values the filter pills offer, across the whole library: clients may not hold every
// recipe, so they can't derive the list themselves.
export async function filterOptions(householdId: string) {
  const { rows } = await query<{ courses: string[] | null; cuisines: string[] | null; tags: string[] | null }>(
    `select array_agg(distinct course) as courses,
            array_agg(distinct cuisine) filter (where cuisine is not null) as cuisines,
            (select array_agg(distinct t) from recipes r2, unnest(recipe_effective_tags(r2.tags, r2.overrides)) t
              where r2.household_id = $1 and r2.deleted_at is null and btrim(t) <> '') as tags
       from (select course, nullif(btrim(coalesce(overrides->'meta'->>'cuisine', cuisine)), '') as cuisine
               from recipes where household_id = $1 and deleted_at is null) r`,
    [householdId]
  )
  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' })
  const r = rows[0]
  return {
    courses: COURSE_ORDER.filter((c) => (r?.courses ?? []).includes(c)),
    cuisines: [...(r?.cuisines ?? [])].sort(byName),
    tags: [...(r?.tags ?? [])].sort(byName),
  }
}

export async function cookbookHome(tenant: Tenant, q: Record<string, unknown> | undefined) {
  const today = await householdToday(tenant.householdId, q?.date)
  const f = readFilters(q)
  const { sources, cards, recent } = await rowSources(tenant, today)
  const ordered = applyPrefs(sources, await rowPrefs(tenant.householdId))
  const rows = ordered
    .filter((r) => !r.hidden)
    .map((r) => {
      const items = r.items.filter((c) => matches(c, f))
      return { key: r.key, kind: r.kind, title: r.title, rule: r.rule, collectionId: r.collectionId ?? null, count: items.length, items: items.slice(0, ROW_ITEMS) }
    })
    .filter((r) => r.count > 0 || (r.kind === 'collection' && !filtering(f)))

  // The hero carousel swipes through the household week (its own first day) in date order;
  // clients open it on tonight.
  const weekStart = await householdWeekStartFor(tenant.householdId, today)
  const week = (await weekEntries(tenant.householdId, weekStart, 7)).filter((e) => e.mealType === 'dinner')
  const tonight = week.find((e) => e.date === today) ?? null
  let hero: { kind: 'tonight'; entry: unknown } | { kind: 'suggestion'; recipe: RecipeCard } | null = null
  if (tonight) hero = { kind: 'tonight', entry: tonight }
  else {
    const mains = cards.filter((c) => !c.toTry && c.course === 'main')
    const byId = new Map(mains.map((c) => [c.id, c]))
    const pick = recent.map((id) => byId.get(id)).find((c) => !!c) ?? [...mains].sort((a, b) => b.cookedCount - a.cookedCount)[0]
    if (pick) hero = { kind: 'suggestion', recipe: pick }
  }
  return {
    today,
    hero,
    week,
    rows,
    rowOptions: ordered.map((r) => ({ key: r.key, title: r.title, kind: r.kind, hidden: r.hidden })),
    filterOptions: await filterOptions(tenant.householdId),
  }
}

export async function saveRowPrefs(tenant: Tenant, raw: unknown): Promise<RowPref[]> {
  const list = (raw as { rows?: unknown })?.rows
  if (!Array.isArray(list)) throw badRequest('rows must be a list')
  const { rows: colls } = await query<{ id: string }>(`select id from collections where household_id = $1 and deleted_at is null`, [tenant.householdId])
  const valid = new Set<string>(['recently_viewed', 'meals', 'to_try', 'not_lately', 'never_cooked', ...colls.map((c) => `collection:${c.id}`)])
  const prefs: RowPref[] = list.map((r) => {
    const x = (r ?? {}) as { key?: unknown; hidden?: unknown }
    if (typeof x.key !== 'string' || !valid.has(x.key)) throw badRequest(`unknown row: ${String(x.key)}`)
    return { key: x.key, hidden: x.hidden === true }
  })
  await query(
    `update households set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{cookbook}',
        coalesce(settings->'cookbook', '{}'::jsonb) || jsonb_build_object('rows', $2::jsonb))
      where id = $1`,
    [tenant.householdId, JSON.stringify(prefs)]
  )
  return prefs
}

type Sort = 'az' | 'cooked' | 'recent' | 'quick'

function sortCards(items: Card[], sort: Sort): Card[] {
  const minutes = (c: Card) => c.totalMinutes ?? Number.MAX_SAFE_INTEGER
  const cooked = (c: Card) => c.cookedCount
  const last = (c: Card) => (c.type === 'recipe' ? (c.lastCookedAt ?? '') : (c.lastCookedOn ?? ''))
  const out = [...items]
  if (sort === 'az') out.sort((a, b) => a.title.localeCompare(b.title))
  if (sort === 'cooked') out.sort((a, b) => cooked(b) - cooked(a) || a.title.localeCompare(b.title))
  if (sort === 'recent') out.sort((a, b) => last(b).localeCompare(last(a)))
  if (sort === 'quick') out.sort((a, b) => minutes(a) - minutes(b))
  return out
}

// One set as a grid: all recipes, all meals, a smart shelf or a collection.
export async function cookbookBrowse(tenant: Tenant, q: Record<string, unknown> | undefined) {
  const today = await householdToday(tenant.householdId, q?.date)
  const set = typeof q?.set === 'string' ? q.set : 'recipes'
  const f = readFilters(q)
  const search = typeof q?.q === 'string' ? q.q.trim().toLowerCase() : ''
  const sortRaw = typeof q?.sort === 'string' ? q.sort : ''
  let sort: Sort | null = ['az', 'cooked', 'recent', 'quick'].includes(sortRaw) ? (sortRaw as Sort) : null

  let label = 'Browse'
  let title: string
  let rule: string | null = null
  let collectionId: string | null = null
  let items: Card[]
  if (set === 'recipes' || set === 'meals') {
    title = set === 'recipes' ? 'All recipes' : 'All meals'
    items = set === 'recipes'
      ? await recipeCards(tenant.householdId, await allRecipes(tenant.householdId), today)
      :await savedMeals(tenant.householdId)
    sort ??= 'az'
  } else if (set === 'all') {
    // The Cookbook's search under Everything: one list of both, so a meal is found by name too.
    title = 'Recipes and meals'
    items = [...(await recipeCards(tenant.householdId, await allRecipes(tenant.householdId), today)), ...(await savedMeals(tenant.householdId))]
    sort ??= 'az'
  } else if (set.startsWith('shelf:') && set.slice(6) in SHELVES) {
    const key = set.slice(6) as ShelfKey
    label = 'Smart shelf'
    title = SHELVES[key].title
    rule = SHELVES[key].rule
    const cards = await recipeCards(tenant.householdId, await allRecipes(tenant.householdId), today)
    const recent = key === 'recently_viewed' ? (await listRecentlyViewedRecipes(tenant.householdId, tenant.personId, 200)).map((r) => r.id) : []
    items = shelfItems(key, cards, recent, today)
  } else if (set.startsWith('collection:')) {
    const id = set.slice(11)
    const c = /^[0-9a-f-]{36}$/i.test(id) ? await getCollection(tenant.householdId, id) : null
    if (!c) throw httpError(404, 'collection not found', 'NotFound')
    label = 'Your collection'
    title = c.name
    collectionId = c.id
    const contents = await collectionContents(tenant.householdId, c.id, today)
    items = [...contents.recipes, ...contents.meals]
  } else {
    throw httpError(404, 'unknown set', 'NotFound')
  }
  items = items.filter((c) => matches(c, f))
  if (search) {
    items = items.filter((c) =>
      c.title.toLowerCase().includes(search) ||
      (c.type === 'meal' && c.dishes.some((d) => (d.title ?? '').toLowerCase().includes(search))) ||
      (c.type === 'recipe' && c.tags.some((t) => t.toLowerCase().includes(search)))
    )
  }
  if (sort) items = sortCards(items, sort)
  return { set, label, title, rule, collectionId, count: items.length, items, filterOptions: await filterOptions(tenant.householdId) }
}

// Saved meals (templates) that use a recipe as a fixed dish or name it in a hand-picked
// pool: the recipe page's "Meals that include this". Planned nights are copies, so they
// are left out, as are one-off plates.
async function mealsIncluding(householdId: string, recipeId: string) {
  const { rows } = await query<{ id: string; name: string }>(
    `select m.id, m.name from meals m
      where m.household_id = $1 and m.is_saved and m.deleted_at is null
        and (exists (select 1 from meal_recipes mr where mr.meal_id = m.id and mr.recipe_id = $2)
          or exists (select 1 from meal_pool_slots s where s.meal_id = m.id and s.pool_kind = 'recipes' and $2 = any(s.pool_recipe_ids)))
      order by lower(m.name)`,
    [householdId, recipeId]
  )
  return mealCards(householdId, rows)
}

// The recipe detail's extra cookbook fields, for GET /api/recipes/:id and Mark cooked.
export async function recipeExtras(householdId: string, recipeId: string) {
  const ratings = (await ratingsFor(householdId, [recipeId])).get(recipeId) ?? null
  return { ratings, collectionIds: await collectionIdsForRecipe(householdId, recipeId), meals: await mealsIncluding(householdId, recipeId) }
}

// Mark cooked from the recipe page: logs the cook and returns the recipe with its ratings.
export async function markRecipeCooked(tenant: Tenant, recipeId: string, body: unknown) {
  const today = await householdToday(tenant.householdId)
  const cook = await logCook(tenant, recipeId, readCookInput(body), { today })
  if (!cook) return null
  // A cook logged for today also ticks off today's planned slot for this recipe; a
  // back-dated one is history and leaves the plan alone.
  if (cook.cooked_on === today) {
    await query(
      `update meal_plan_entries set status = 'cooked'
         where household_id = $1 and recipe_id = $2 and date = $3::date
           and status = 'planned' and deleted_at is null`,
      [tenant.householdId, recipeId, today]
    )
  }
  const recipe = await getRecipe(tenant.householdId, recipeId)
  return { recipe: { ...presentRecipe(recipe!), ...(await recipeExtras(tenant.householdId, recipeId)) }, cook: presentCook(cook) }
}
