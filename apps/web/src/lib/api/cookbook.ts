// Cookbook domain — the home (tonight's hero + shelves), the browse grid, row prefs and
// collections. Card shapes mirror apps/api/src/modules/cookbook/cards.ts.
import { useCallback, useEffect, useState } from 'react'
import { apiGet, apiSend } from './client'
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

export interface CookbookHome {
  today: string
  hero: CookbookHero | null
  rows: CookbookRow[]
  rowOptions: CookbookRowOption[]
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
}

export interface CookbookCollection {
  id: string
  name: string
  emoji: string | null
  createdAt: string
  recipeCount: number
  mealCount: number
}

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
  rerollEntry: (entryId: string) =>
    apiSend<{ entry: WeekEntry | null }>('POST', `/api/meals/entries/${entryId}/reroll`, {}).then(tap('meals')),
}

interface Loaded<T> {
  data: T | null
  loading: boolean
  error: boolean
  refetch: () => void
}

function useLoad<T>(load: () => Promise<T>, key: string): Loaded<T> {
  const [state, setState] = useState<{ data: T | null; loading: boolean; error: boolean }>({ data: null, loading: true, error: false })
  const [nonce, setNonce] = useState(0)
  const refetch = useCallback(() => setNonce((n) => n + 1), [])
  useEffect(() => {
    let alive = true
    setState((s) => ({ ...s, loading: true }))
    load()
      .then((data) => alive && setState({ data, loading: false, error: false }))
      .catch(() => alive && setState((s) => ({ data: s.data, loading: false, error: true })))
    return () => {
      alive = false
    }
    // `key` is the serialized request; `load` is rebuilt every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, nonce])
  useRefetchOn(['cookbook', 'recipes', 'meals'], refetch)
  return { ...state, refetch }
}

export function useCookbookHome(f: CookbookFilters): Loaded<CookbookHome> {
  return useLoad(() => cookbookApi.home(f), JSON.stringify(f))
}

export function useCookbookBrowse(p: CookbookBrowseParams): Loaded<CookbookBrowse> {
  return useLoad(() => cookbookApi.browse(p), JSON.stringify(p))
}
