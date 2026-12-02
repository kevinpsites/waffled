import { api, mealBuilderApi, type Meal, type PlanCard } from '../../lib/api'

// A drafted night that is a saved plate rather than a recipe. The AI never proposes one; the
// family picks it by hand in the planner's "choose it yourself" browser.
export function plateCard(date: string, mealType: string, meal: Meal, fallbackServings: number): PlanCard {
  return {
    date,
    mealType,
    title: meal.name,
    recipeId: null,
    mealId: meal.id,
    emoji: '🍽️',
    minutes: meal.totalMinutes ?? null,
    servings: meal.servings ?? fallbackServings,
    note: 'Your pick',
  }
}

// One write rule for every planner: a plate goes through the schedule endpoint, which copies a
// SAVED plate so editing this night later never rewrites the library one (an already-scheduled
// copy is unsaved and is scheduled as itself). Everything else is a recipe or a bare title.
export function applyPlanCard(c: PlanCard) {
  if (c.mealId) return mealBuilderApi.schedule(c.mealId, { date: c.date, mealType: c.mealType })
  return api.planSlot(c.recipeId ? { date: c.date, mealType: c.mealType, recipeId: c.recipeId } : { date: c.date, mealType: c.mealType, title: c.title })
}
