// Shared fixtures for the Cookbook home and browse tests: card builders and a fetch stub
// that records every request so a test can assert on the URL or body it sent.
import type { CookbookHome, CookbookMealCard, CookbookRecipeCard, CookbookRow, WeekEntry } from '../lib/api'

export function recipeCard(over: Partial<CookbookRecipeCard> & { id: string; title: string }): CookbookRecipeCard {
  return {
    type: 'recipe',
    emoji: '🍽️',
    imageUrl: null,
    course: 'main',
    cuisine: null,
    tags: [],
    totalMinutes: 30,
    cookedCount: 0,
    lastCookedAt: null,
    toTry: false,
    isFavorite: false,
    ratings: null,
    badge: null,
    plannedOn: null,
    ...over,
  }
}

export function mealCard(over: Partial<CookbookMealCard> & { id: string; title: string }): CookbookMealCard {
  return {
    type: 'meal',
    dishes: [],
    pools: [],
    tags: [],
    cuisines: [],
    totalMinutes: null,
    cookedCount: 0,
    lastCookedOn: null,
    ...over,
  }
}

export function row(over: Partial<CookbookRow> & { key: string; title: string }): CookbookRow {
  return { kind: 'shelf', rule: null, collectionId: null, count: over.items?.length ?? 0, items: [], ...over }
}

export function home(over: Partial<CookbookHome> = {}): CookbookHome {
  const rows = over.rows ?? []
  return {
    today: '2026-12-02',
    hero: null,
    rows,
    rowOptions: rows.map((r) => ({ key: r.key, title: r.title, kind: r.kind, hidden: false })),
    filterOptions: { courses: ['main', 'side', 'dessert', 'snack'], cuisines: [], tags: [] },
    ...over,
  }
}

export function tonight(over: Partial<WeekEntry> = {}): WeekEntry {
  return {
    id: 'e1',
    date: '2026-12-02',
    mealType: 'dinner',
    title: null,
    kind: 'meal',
    detail: null,
    status: 'planned',
    recipeId: null,
    mealId: 'm-copy',
    cook: null,
    recipe: null,
    meal: { id: 'm-copy', name: 'Honey Walnut Shrimp night', servings: 4, recipes: [] },
    dishes: [
      { recipeId: 'r1', title: 'Honey walnut shrimp', emoji: '🍤', imageUrl: null, course: 'main', role: 'main', source: 'fixed', slotId: null, pickIndex: null, locked: false },
      { recipeId: 'r2', title: 'White rice', emoji: '🍚', imageUrl: null, course: 'side', role: 'side', source: 'fixed', slotId: null, pickIndex: null, locked: false },
      { recipeId: 'r3', title: 'Bok choy with garlic', emoji: '🥬', imageUrl: null, course: 'side', role: 'side', source: 'pick', slotId: 's1', pickIndex: 0, locked: false },
    ],
    ...over,
  }
}

export interface Call {
  url: string
  method: string
  body: unknown
}

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

// A route reply that answers with an HTTP error instead of a 200.
const FAILED = Symbol('failed')
export function failWith(status = 500, body: unknown = {}) {
  return { [FAILED]: true, status, body }
}
const isFailure = (r: unknown): r is ReturnType<typeof failWith> => typeof r === 'object' && r !== null && FAILED in r

// `routes` maps a matcher to a reply; the first match wins. Unmatched GETs 404, unmatched
// writes succeed with an empty body.
export function stubFetch(routes: Array<[(url: string, method: string) => boolean, (url: string, body: unknown) => unknown]>): Call[] {
  const calls: Call[] = []
  globalThis.fetch = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const u = String(url)
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(init.body) : undefined
    calls.push({ url: u, method, body })
    const hit = routes.find(([match]) => match(u, method))
    if (hit) {
      const reply = hit[1](u, body)
      return isFailure(reply) ? { ok: false, status: reply.status, json: async () => reply.body } : ok(reply)
    }
    if (method === 'GET') return { ok: false, status: 404, json: async () => ({}) }
    return ok({})
  }) as unknown as typeof fetch
  return calls
}

export const params = (url: string) => new URL(url, 'http://x').searchParams
