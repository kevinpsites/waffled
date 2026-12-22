// Loading the dishes of a Meal Builder plate for Cook Mode. A plate ("BBQ Sunday")
// is several recipes cooked side by side, so cook mode needs every dish's steps and
// ingredients up front — the tab strip shows each dish's own "Step 2 of 4" whether
// or not you've opened that tab yet.
//
// See docs/product/meal-builder-plan.md → Cook Mode.
import { useEffect, useState } from 'react'
import { mealBuilderApi, mealsApi, type Meal, type RecipeIngredient, type RecipeStep } from '../../lib/api'

// One dish on the plate, flattened into just what cook mode renders.
export interface CookDish {
  recipeId: string
  title: string
  emoji: string | null
  ingredients: RecipeIngredient[]
  steps: RecipeStep[]
}

export interface CookPlateState {
  name: string | null
  dishes: CookDish[]
  loading: boolean
  error: boolean
}

type PlateDish = { recipeId: string; title: string | null; emoji: string | null }

// What a plate cooks, in plate order: its fixed dishes plus, on a planned night, each pool
// slot's current picks. A recipe on the plate twice is cooked once.
function plateDishes(meal: Meal): PlateDish[] {
  const out: PlateDish[] = []
  const seen = new Set<string>()
  const add = (d: PlateDish) => {
    if (seen.has(d.recipeId)) return
    seen.add(d.recipeId)
    out.push(d)
  }
  const fixed = new Map(meal.recipes.map((d) => [d.recipeId, d]))
  const slots = [...(meal.slots ?? [])].sort((a, b) => a.sortOrder - b.sortOrder)
  for (const slot of slots) {
    if (slot.kind === 'fixed') {
      const d = fixed.get(slot.recipeId)
      if (d) add(d)
    } else {
      for (const p of [...(slot.picks ?? [])].sort((a, b) => a.index - b.index)) add(p)
    }
  }
  meal.recipes.forEach(add)
  return out
}

// Fetch the plate, then every dish's recipe. `allSettled`, deliberately: one deleted
// or unreadable recipe should cost you that dish, not the whole plate.
export function useCookPlate(mealId: string | null): CookPlateState {
  const [state, setState] = useState<CookPlateState>({
    name: null,
    dishes: [],
    loading: !!mealId,
    error: false,
  })

  useEffect(() => {
    if (!mealId) {
      setState({ name: null, dishes: [], loading: false, error: true })
      return
    }
    let alive = true
    setState({ name: null, dishes: [], loading: true, error: false })
    void (async () => {
      try {
        const meal = await mealBuilderApi.get(mealId)
        const onPlate = plateDishes(meal)
        const loaded = await Promise.allSettled(onPlate.map((d) => mealsApi.recipe(d.recipeId)))
        if (!alive) return
        const dishes: CookDish[] = []
        onPlate.forEach((d, k) => {
          const r = loaded[k]
          if (r.status !== 'fulfilled') return
          dishes.push({
            recipeId: d.recipeId,
            title: d.title ?? r.value.recipe.title,
            emoji: d.emoji ?? r.value.recipe.emoji,
            ingredients: r.value.ingredients ?? [],
            steps: r.value.steps ?? [],
          })
        })
        setState({ name: meal.name, dishes, loading: false, error: false })
      } catch {
        if (alive) setState({ name: null, dishes: [], loading: false, error: true })
      }
    })()
    return () => {
      alive = false
    }
  }, [mealId])

  return state
}
