// Reading a planned night: what kind it is, what it cooks, and where Start cooking goes.
// Shared by the Cookbook's tonight hero and the Plan week / month grids.
import type { EntryDish, PlanEntryKind, WeekEntry } from '../../lib/api'
import { cardGradient, type CollageTile } from './CookbookCards'
import { isEatingOut, isLeftovers, isTryNew } from './MealsColumn'

export const NON_COOKING: Record<string, { title: string; emoji: string }> = {
  leftovers: { title: 'Leftovers', emoji: '🥡' },
  eating_out: { title: 'Eating out', emoji: '🍴' },
  try_new: { title: 'Try something new', emoji: '✨' },
  note: { title: 'Note', emoji: '📝' },
}

// The typed `kind`, else read from the row the way older servers wrote it.
export function entryKind(e: Pick<WeekEntry, 'kind' | 'mealId' | 'recipeId' | 'title'>): PlanEntryKind {
  if (e.kind) return e.kind
  if (e.mealId) return 'meal'
  if (e.recipeId) return 'recipe'
  if (isEatingOut(e)) return 'eating_out'
  if (isLeftovers(e)) return 'leftovers'
  if (isTryNew(e)) return 'try_new'
  return 'note'
}

// A recipe or meal night whose dish still exists: something to cook.
export function isCookingNight(e: WeekEntry): boolean {
  const k = entryKind(e)
  return (k === 'meal' && !!e.mealId) || (k === 'recipe' && !!e.recipeId)
}

export function cookPath(e: WeekEntry): string | null {
  if (!isCookingNight(e)) return null
  return `${e.mealId ? `/meals/meal/${e.mealId}/cook` : `/meals/recipe/${e.recipeId}/cook`}?entry=${e.id}`
}

export function dishTiles(dishes: EntryDish[]): CollageTile[] {
  const sorted = [...dishes].sort((a, b) => Number(b.role === 'main') - Number(a.role === 'main'))
  return sorted.map((d, i) => ({
    key: `${d.recipeId}-${i}`,
    emoji: d.emoji ?? '🍽️',
    imageUrl: d.imageUrl,
    gradient: cardGradient(d.recipeId, d.role === 'main' ? null : d.course),
  }))
}

// The night's collage: its dishes, else the recipe it points at.
export function entryTiles(e: WeekEntry): CollageTile[] {
  if (e.dishes?.length) return dishTiles(e.dishes)
  const r = e.recipe
  return [{ key: e.id, emoji: r?.emoji ?? '🍽️', imageUrl: r?.imageUrl ?? null, gradient: cardGradient(e.recipeId ?? e.mealId ?? e.id) }]
}

// The Grocery list row's subtitle; the count belongs to the viewed week, so name it the way
// iOS PlanText.grocerySub does. Both dates are household week starts (YYYY-MM-DD).
export function grocerySub(toBuy: number, viewedStart: string, thisWeekStart: string): string {
  const weeks = Math.round((Date.parse(viewedStart) - Date.parse(thisWeekStart)) / (7 * 86_400_000))
  const week = weeks === 0 ? 'this week' : weeks === 1 ? 'next week' : weeks === -1 ? 'last week' : 'that week'
  return toBuy === 0 ? `Nothing to buy for ${week}` : `${toBuy} to buy for ${week}`
}
