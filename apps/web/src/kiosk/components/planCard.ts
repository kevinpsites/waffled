import { api, mealBuilderApi, type PlanCard } from '../../lib/api'
import type { PickedDish, Placeholder } from '../Cookbook'
import { NON_COOKING } from './planEntry'

// One write rule for every planner: a plate goes through the schedule endpoint, which copies a
// SAVED plate so editing this night later never rewrites the library one (an already-scheduled
// copy is unsaved and is scheduled as itself). Everything else is a recipe or a title.
export function applyPlanCard(c: PlanCard) {
  if (c.mealId) return mealBuilderApi.schedule(c.mealId, { date: c.date, mealType: c.mealType })
  if (c.recipeId) return api.planSlot({ date: c.date, mealType: c.mealType, recipeId: c.recipeId })
  // A hand-picked no-recipe night names its kind, so a typed "Takeout Tuesday" stays a note.
  const typed = c.kind ? { kind: c.kind, detail: c.detail ?? null } : {}
  return api.planSlot({ date: c.date, mealType: c.mealType, title: c.title, ...typed })
}

// What the planner's "choose it yourself" picker (the Plan's Cookbook picker) handed back.
export type PlannerPick =
  | { type: 'recipe'; id: string; dish: PickedDish }
  | { type: 'meal'; id: string; dish: PickedDish }
  | { type: 'placeholder'; kind: Placeholder; detail: string | null }
  | { type: 'typed'; title: string }

// The drafted night, replaced by what was picked. A no-recipe night shows its line as the note.
export function pickedCard<T extends PlanCard>(c: T, p: PlannerPick): T {
  const none = { recipeId: null, mealId: null, kind: null, detail: null, note: 'Your pick' }
  switch (p.type) {
    case 'recipe':
      return { ...c, ...none, title: p.dish.title, recipeId: p.id, emoji: p.dish.emoji, minutes: p.dish.minutes }
    case 'meal':
      return { ...c, ...none, title: p.dish.title, mealId: p.id, emoji: '🍽️', minutes: p.dish.minutes, servings: p.dish.servings ?? c.servings }
    case 'placeholder':
      return { ...c, ...none, title: NON_COOKING[p.kind].title, emoji: NON_COOKING[p.kind].emoji, minutes: null, kind: p.kind, detail: p.detail, note: p.detail ?? 'Your pick' }
    case 'typed':
      return { ...c, ...none, title: p.title, emoji: NON_COOKING.note.emoji, minutes: null, kind: 'note' }
  }
}

// The picked-card form of a planner night, so changing a placeholder card starts from its line.
export function pickCurrent(c: PlanCard | undefined) {
  return c?.kind ? { kind: c.kind, detail: c.detail ?? null } : null
}
