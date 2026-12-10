import { Suspense, lazy, useRef } from 'react'
import { mealBuilderApi, type Meal, type Recipe } from '../../lib/api'

// The windows a picker opens to make a dish for its pick: New recipe and New meal.

// The full editor, opened in a modal over the picker. Lazy so picking a recipe
// doesn't pay for the editor's weight until you decide to write one.
const RecipeEditorBody = lazy(() =>
  import('../RecipeEditor').then((m) => ({ default: m.RecipeEditorBody }))
)

// The Meal Builder's own body, so "＋ New meal" builds a plate with the real plate
// editor rather than a second, lesser one. Lazy for the same reason as above.
const MealBuilderBody = lazy(() =>
  import('../MealBuilder').then((m) => ({ default: m.MealBuilderBody }))
)

// Shared meal-type vocabulary.
export const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'] as const
export type MealType = (typeof MEALS)[number]
export const MEAL_LABEL: Record<string, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
}
// Writing a recipe for a pick: saving hands the new recipe straight back, so there is no
// second "now select it". Shared by every picker that can create one.
export function NewRecipeModal({ onSaved, onClose }: { onSaved: (recipe: Recipe) => void; onClose: () => void }) {
  return (
    <div className="modal-overlay">
      <div className="modal-card picker-new-card" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="modal-close" aria-label="Close" onClick={onClose}>×</button>
        <div className="wf-serif picker-new-h">New recipe</div>
        <Suspense fallback={<div className="muted" style={{ padding: 30 }}>Loading…</div>}>
          <RecipeEditorBody mode="create" onSaved={onSaved} onCancel={onClose} />
        </Suspense>
      </div>
    </div>
  )
}

// Building a plate for a pick with the real plate editor. The builder creates lazily (on
// the first dish), so closing without using it deletes that half-built plate: cancel
// means cancel, or every abandoned "New meal" stays in the library.
export function NewMealModal({ useLabel, onUse, onClose }: { useLabel: string; onUse: (meal: Meal) => void; onClose: () => void }) {
  const abandonedPlate = useRef<string | null>(null)
  const close = () => {
    const id = abandonedPlate.current
    abandonedPlate.current = null
    onClose()
    // Cleanup of an abandoned draft; a leftover plate is harmless and deletable later.
    if (id) void mealBuilderApi.remove(id).catch(() => {})
  }
  return (
    <div className="modal-overlay picker-plate-overlay">
      <div className="modal-card picker-new-card picker-plate-card" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="modal-close" aria-label="Close" onClick={close}>×</button>
        {/* No heading: the builder's first line is the plate's editable name. */}
        <Suspense fallback={<div className="muted" style={{ padding: 30 }}>Loading…</div>}>
          <MealBuilderBody
            startSaved
            onIdChange={(id) => {
              abandonedPlate.current = id
            }}
            onUse={(meal) => {
              abandonedPlate.current = null
              onUse(meal)
            }}
            useLabel={useLabel}
          />
        </Suspense>
      </div>
    </div>
  )
}
