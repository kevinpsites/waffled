// Cookbook domain — the home (tonight's hero + shelves), the browse grid, row prefs and
// collections. Card shapes mirror apps/api/src/modules/cookbook/cards.ts.
import { useCallback, useEffect, useState } from 'react'
import { apiDelete, apiGet, apiSend } from './client'
import { tap, useRefetchOn } from './bus'
import type { WeekEntry } from './meals'

export interface CookbookRatings {
  taste: number | null
  filling: number | null
  cost: number | null
}

export interface CookbookRecipeCard {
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
  ratings: CookbookRatings | null
  badge: 'keep' | 'planned' | null
  plannedOn: string | null
}

export interface CookbookMealDish {
  recipeId: string
  title: string | null
  emoji: string | null
  imageUrl: string | null
  role: string
}

export interface CookbookMealCard {
  type: 'meal'
  id: string
  title: string
  dishes: CookbookMealDish[]
  pools: Array<{ role: string; label: string }>
  tags: string[]
  cuisines: string[]
  totalMinutes: number | null
  cookedCount: number
  lastCookedOn: string | null
}

export type CookbookCard = CookbookRecipeCard | CookbookMealCard

export type CookbookRowKind = 'shelf' | 'meals' | 'collection'

export interface CookbookRow {
  key: string
  kind: CookbookRowKind
  title: string
  rule: string | null
  collectionId: string | null
  count: number
  items: CookbookCard[]
}

export interface CookbookRowOption {
  key: string
  title: string
  kind: CookbookRowKind
  hidden: boolean
}

export type CookbookHero =
  | { kind: 'tonight'; entry: WeekEntry }
  | { kind: 'suggestion'; recipe: CookbookRecipeCard }

// Every course, cuisine and tag in the household's whole library, for the filter pills.
export interface CookbookFilterOptions {
  courses: string[]
  cuisines: string[]
  tags: string[]
}

export interface CookbookHome {
  today: string
  hero: CookbookHero | null
  // This household week's planned dinners in date order, for the hero carousel. Optional:
  // an older server omits it, and the hero is then the single card.
  week?: WeekEntry[]
  rows: CookbookRow[]
  rowOptions: CookbookRowOption[]
  filterOptions: CookbookFilterOptions
}

export type CookbookType = 'everything' | 'recipes' | 'meals'
export type CookbookSort = 'az' | 'cooked' | 'recent' | 'quick'

export interface CookbookFilters {
  type?: CookbookType
  course?: string
  cuisine?: string
  tag?: string
  minTaste?: number
}

export interface CookbookBrowseParams extends CookbookFilters {
  set: string
  q?: string
  sort?: CookbookSort
}

export interface CookbookBrowse {
  set: string
  label: string
  title: string
  rule: string | null
  collectionId: string | null
  count: number
  items: CookbookCard[]
  filterOptions: CookbookFilterOptions
}

export interface CookbookCollection {
  id: string
  name: string
  emoji: string | null
  createdAt: string
  recipeCount: number
  mealCount: number
}

// One "Mark cooked" in a recipe's cook log. Ratings are 1–5, each optional.
export interface RecipeCook {
  id: string
  recipeId: string
  cookedOn: string
  note: string | null
  taste: number | null
  filling: number | null
  cost: number | null
  entryId: string | null
  createdBy: string | null
  createdAt: string
}

export interface RecipeCookInput {
  date?: string
  note?: string | null
  taste?: number | null
  filling?: number | null
  cost?: number | null
}

// "Pairs well with": a recipe (null once it is deleted) or a tag.
export interface RecipePairing {
  id: string
  recipe: CookbookRecipeCard | null
  tag: string | null
}

export interface RecipePairings {
  pairings: RecipePairing[]
  suggestions: CookbookRecipeCard[]
}

export type RecipePairingInput = { recipeId: string } | { tag: string }

// The browse set behind a home row: shelves are namespaced, meals and collections are their own key.
export function rowSet(key: string): string {
  if (key === 'meals' || key.startsWith('collection:')) return key
  return `shelf:${key}`
}

function query(params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === '' || (k === 'type' && v === 'everything')) continue
    q.set(k, String(v))
  }
  const s = q.toString()
  return s ? `?${s}` : ''
}

export const cookbookApi = {
  home: (f: CookbookFilters = {}) => apiGet<CookbookHome>(`/api/cookbook/home${query({ ...f })}`),
  browse: (p: CookbookBrowseParams) => apiGet<CookbookBrowse>(`/api/cookbook/browse${query({ ...p })}`),
  saveRows: (rows: Array<{ key: string; hidden: boolean }>) =>
    apiSend<{ rows: Array<{ key: string; hidden: boolean }> }>('PUT', '/api/cookbook/rows', { rows }).then(tap('cookbook')),
  collections: () => apiGet<{ collections: CookbookCollection[] }>('/api/collections').then((r) => r.collections),
  collection: (id: string) =>
    apiGet<{ collection: CookbookCollection; recipes: CookbookRecipeCard[]; meals: CookbookMealCard[] }>(`/api/collections/${id}`),
  createCollection: (input: { name: string; emoji?: string | null }) =>
    apiSend<{ collection: CookbookCollection }>('POST', '/api/collections', input).then(tap('cookbook')).then((r) => r.collection),
  addToCollection: (id: string, items: { recipeIds?: string[]; mealIds?: string[] }) =>
    apiSend<{ ok: true }>('POST', `/api/collections/${id}/items`, items).then(tap('cookbook')),
  removeFromCollection: (id: string, items: { recipeIds?: string[]; mealIds?: string[] }) =>
    apiSend<{ ok: true }>('DELETE', `/api/collections/${id}/items`, items).then(tap('cookbook')),
  cooks: (recipeId: string) => apiGet<{ cooks: RecipeCook[] }>(`/api/recipes/${recipeId}/cooks`).then((r) => r.cooks ?? []),
  updateCook: (recipeId: string, cookId: string, patch: RecipeCookInput) =>
    apiSend<{ cook: RecipeCook }>('PATCH', `/api/recipes/${recipeId}/cooks/${cookId}`, patch).then(tap('cookbook')).then((r) => r.cook),
  deleteCook: (recipeId: string, cookId: string) => apiDelete(`/api/recipes/${recipeId}/cooks/${cookId}`).then(tap('cookbook')),
  pairings: (recipeId: string) => apiGet<RecipePairings>(`/api/recipes/${recipeId}/pairings`),
  savePairings: (recipeId: string, items: RecipePairingInput[]) =>
    apiSend<RecipePairings>('PUT', `/api/recipes/${recipeId}/pairings`, { items }),
  // No pick named rerolls every unlocked pick on the night.
  rerollEntry: (entryId: string, pick?: { slotId: string; index: number }) =>
    apiSend<{ entry: WeekEntry | null }>('POST', `/api/meals/entries/${entryId}/reroll`, pick ?? {}).then(tap('meals')),
  setPickLocked: (entryId: string, pick: { slotId: string; index: number }, locked: boolean) =>
    apiSend<{ entry: WeekEntry | null }>('PATCH', `/api/meals/entries/${entryId}/picks`, { ...pick, locked }).then(tap('meals')),
  // "Swap once": this night's pick becomes another recipe; the template is untouched.
  swapPick: (entryId: string, pick: { slotId: string; index: number }, recipeId: string) =>
    apiSend<{ entry: WeekEntry | null }>('PATCH', `/api/meals/entries/${entryId}/picks`, { ...pick, recipeId }).then(tap('meals')),
  // Logs every dish on a planned night (on the night's date unless one is given) and marks it cooked.
  cookEntry: (entryId: string, input: RecipeCookInput = {}) =>
    apiSend<{ cooks: RecipeCook[]; entry: WeekEntry | null }>('POST', `/api/meals/entries/${entryId}/cooked`, input)
      .then(tap('meals'))
      .then(tap('cookbook')),
  // "Reroll unlocked" for a window of nights.
  rerollPlan: (start: string, days: number) =>
    apiSend<{ rerolled: number }>('POST', '/api/meals/plan/reroll', { start, days }).then(tap('meals')),
}

interface Loaded<T> {
  data: T | null
  loading: boolean
  error: boolean
  // data belongs to an earlier request (a filter or set change still loading)
  stale: boolean
  refetch: () => void
}

// Data is kept across a refetch of the same request but never shown for a different one:
// state remembers which key it holds, so a new key reads as empty from its first render.
function useLoad<T>(load: () => Promise<T>, key: string): Loaded<T> {
  // `dataKey` is the request `data` answered. A new request keeps showing the old data
  // (marked stale) so filter taps don't blank the page; if it fails, the old data goes
  // and the error shows, so a failed switch never passes off another set as this one.
  const [state, setState] = useState<{ dataKey: string | null; data: T | null; errorKey: string | null }>({ dataKey: null, data: null, errorKey: null })
  const [nonce, setNonce] = useState(0)
  const refetch = useCallback(() => setNonce((n) => n + 1), [])
  useEffect(() => {
    let alive = true
    load()
      .then((data) => alive && setState({ dataKey: key, data, errorKey: null }))
      .catch(() => alive && setState((s) => (s.dataKey === key ? { ...s, errorKey: key } : { dataKey: null, data: null, errorKey: key })))
    return () => {
      alive = false
    }
    // `key` is the serialized request; `load` is rebuilt every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key serializes the request; load is rebuilt each render
  }, [key, nonce])
  useRefetchOn(['cookbook', 'recipes', 'meals'], refetch)
  const error = state.errorKey === key
  const fresh = state.dataKey === key
  return { data: state.data, loading: !fresh && !error, error, stale: !!state.data && !fresh, refetch }
}

export function useCookbookHome(f: CookbookFilters): Loaded<CookbookHome> {
  return useLoad(() => cookbookApi.home(f), JSON.stringify(f))
}

export function useCookbookBrowse(p: CookbookBrowseParams): Loaded<CookbookBrowse> {
  return useLoad(() => cookbookApi.browse(p), JSON.stringify(p))
}
