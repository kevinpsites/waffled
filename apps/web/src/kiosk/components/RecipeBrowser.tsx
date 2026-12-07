import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { RecipeModal } from './RecipeModal'
import { MealCard } from './MealCard'
import { mealBuilderApi, type Meal, type Recipe } from '../../lib/api'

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

// Shared meal-type vocabulary + the category→gradient mapping.
export const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'] as const
export type MealType = (typeof MEALS)[number]
export const MEAL_LABEL: Record<string, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
}
const GRAD_BY_CATEGORY: Record<string, string> = {
  breakfast: 'g-pan',
  lunch: 'g-veg',
  dinner: 'g-pasta',
  snack: 'g-cookie',
  dessert: 'g-cookie',
}
export function gradClass(r: { category: string | null }): string {
  return (r.category && GRAD_BY_CATEGORY[r.category.toLowerCase()]) || 'g-veg'
}

// Saved meals for the picker, searched server-side (`q` matches the plate name OR
// any dish title). Only fetched when the caller can actually put a plate somewhere —
// `enabled` is false for the plan-my-week/month draft overlays, which have nowhere
// to schedule to.
function useBrowserMeals(enabled: boolean, q: string): Meal[] {
  const [meals, setMeals] = useState<Meal[]>([])
  useEffect(() => {
    if (!enabled) {
      setMeals([])
      return
    }
    let alive = true
    const run = () => {
      mealBuilderApi
        .list(q.trim() || undefined)
        .then((m) => alive && setMeals(m ?? []))
        .catch(() => alive && setMeals([]))
    }
    // Debounce only while typing; the first load shouldn't wait.
    const t = setTimeout(run, q.trim() ? 200 : 0)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [enabled, q])
  return meals
}

// The reusable recipe browser body: meal-type filters + a card grid + a View preview
// (RecipeModal). Used full-screen inside MealPicker and inside the plan-my-week
// manual-swap overlay. Without onView, View opens the modal preview.
//
// A saved meal can be picked anywhere a recipe can (decision 11), so the grid also
// lists plates — but only when `onPickMeal` is supplied. The target date lives in
// the caller's `onPick` closure and is never passed down here, so a caller that
// can't schedule a plate simply doesn't advertise meals.
//
// `onFreeText` is a RENDER CONTRACT, not a passive hook: supply it and the grid
// grows one more card, shown whenever the search box has something in it, offering
// to use what was typed verbatim. It exists for the caller that must be able to plan
// a one-off dish that is in neither the library nor the placeholder nights. Callers
// that don't pass it are unchanged.
export function RecipeBrowser({
  recipes,
  loading,
  slot,
  onPick,
  onPickMeal,
  onView,
  onEatingOut,
  onLeftovers,
  onTrySomething,
  onFreeText,
  selectLabel,
}: {
  recipes: Recipe[]
  loading: boolean
  slot?: MealType
  onPick?: (recipe: Recipe) => void
  onPickMeal?: (meal: Meal) => void
  onView?: (recipe: Recipe) => void
  onEatingOut?: () => void
  onLeftovers?: () => void
  onTrySomething?: () => void
  onFreeText?: (title: string) => void
  selectLabel?: string
}) {
  const browse = !onPick
  const [filter, setFilter] = useState<'all' | MealType>(browse ? 'all' : slot ?? 'dinner')
  const [q, setQ] = useState('')
  const [preview, setPreview] = useState<Recipe | null>(null)
  // Writing a recipe from inside the picker. The slot being filled lives in the
  // caller's onPick closure, so the new recipe is handed straight back through it —
  // the picker never navigates.
  const [creating, setCreating] = useState(false)
  // Building a PLATE from inside the picker. Same reason it isn't a trip to the Meal
  // Builder screen: the slot lives in the caller's closure, and navigating away
  // would abandon it (and, in Weekly Planning, the session behind it).
  const [building, setBuilding] = useState(false)
  const query = q.trim().toLowerCase()
  // Free-text search across title + metadata, then the meal-type filter chip.
  const matchesQuery = (r: Recipe) =>
    !query ||
    [r.title, r.cuisine, r.protein, r.base, r.cookMethod, r.category, ...(r.tags ?? []), ...(r.vegetables ?? []), ...(r.dietary ?? []), r.collection]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(query)
  const shown = recipes.filter((r) => (filter === 'all' || !r.category || r.category.toLowerCase() === filter) && matchesQuery(r))
  const FILTERS: Array<'all' | MealType> = ['all', ...MEALS]
  // A plate has no breakfast/lunch/dinner category of its own, so the meal-type
  // chips leave saved meals alone — they show whenever meals are on offer.
  const meals = useBrowserMeals(!!onPickMeal, q)
  // The typed text, exactly as typed — `query` is lower-cased for matching, and
  // planning a dish should keep the capitals somebody wrote.
  const typed = q.trim()
  const freeText = !!onFreeText && !!typed

  return (
    <div className="meals-picker">
      <div className="picker-search">
        <input className="cal-search" placeholder="Search recipes by name, cuisine, ingredient…" value={q} onChange={(e) => setQ(e.target.value)} />
        {/* Browsing the library? It has its own New recipe button in the topbar. */}
        {!browse && (
          <button type="button" className="btn btn-primary picker-new" onClick={() => setCreating(true)}>
            ＋ New recipe
          </button>
        )}
        {/* Gated exactly as the plate CARDS are: a caller with nowhere to schedule a
            plate to doesn't advertise plates, so it must not offer to build one. */}
        {onPickMeal && (
          <button type="button" className="btn btn-ghost picker-new" onClick={() => setBuilding(true)}>
            ＋ New meal
          </button>
        )}
      </div>
      <div className="picker-filters">
        {FILTERS.map((f) => (
          <div key={f} className={`mp-filter tag ${f === filter ? 'on' : ''}`} onClick={() => setFilter(f)} role="button" tabIndex={0}>
            {f === 'all' ? 'All' : MEAL_LABEL[f]}
          </div>
        ))}
        <div className="tiny muted picker-count">
          {shown.length} {filter === 'all' ? 'recipe' : MEAL_LABEL[filter].toLowerCase() + ' idea'}
          {shown.length === 1 ? '' : 's'}
        </div>
      </div>

      <div className="picker-grid">
        {/* First in the grid, because it is the answer to "it isn't in here" and
            that is exactly what somebody typing a dish nobody saved is asking. */}
        {freeText && (
          <div className="rc mp-card" role="button" tabIndex={0} onClick={() => onFreeText!(typed)}>
            <div className="rc-img" style={{ background: 'linear-gradient(135deg,#e8e3d7,#d0c7b3)', fontSize: 34, display: 'grid', placeItems: 'center' }}>✍️</div>
            <div className="rc-b" style={{ padding: '12px 14px 14px' }}>
              <div className="rc-t" style={{ fontSize: 16 }}>“{typed}”</div>
              <div className="rc-m"><span>Plan it as typed — no recipe needed</span></div>
              <div className="mp-actions">
                <button type="button" className="pill btn-primary mp-select" onClick={(e) => { e.stopPropagation(); onFreeText!(typed) }}>Select</button>
              </div>
            </div>
          </div>
        )}
        {onEatingOut && (
          <div className="rc mp-card" role="button" tabIndex={0} onClick={onEatingOut}>
            <div className="rc-img" style={{ background: 'linear-gradient(135deg,#d9e7f6,#bcd0e9)', fontSize: 34, display: 'grid', placeItems: 'center' }}>🍴</div>
            <div className="rc-b" style={{ padding: '12px 14px 14px' }}>
              <div className="rc-t" style={{ fontSize: 16 }}>Eating out</div>
              <div className="rc-m"><span>No cooking tonight</span></div>
              <div className="mp-actions">
                <button type="button" className="pill btn-primary mp-select" onClick={(e) => { e.stopPropagation(); onEatingOut() }}>Select</button>
              </div>
            </div>
          </div>
        )}
        {onLeftovers && (
          <div className="rc mp-card" role="button" tabIndex={0} onClick={onLeftovers}>
            <div className="rc-img" style={{ background: 'linear-gradient(135deg,#f0e6d2,#e0cfa8)', fontSize: 34, display: 'grid', placeItems: 'center' }}>🥡</div>
            <div className="rc-b" style={{ padding: '12px 14px 14px' }}>
              <div className="rc-t" style={{ fontSize: 16 }}>Leftovers</div>
              <div className="rc-m"><span>Finish up a previous meal</span></div>
              <div className="mp-actions">
                <button type="button" className="pill btn-primary mp-select" onClick={(e) => { e.stopPropagation(); onLeftovers() }}>Select</button>
              </div>
            </div>
          </div>
        )}
        {onTrySomething && (
          <div className="rc mp-card" role="button" tabIndex={0} onClick={onTrySomething}>
            <div className="rc-img" style={{ background: 'linear-gradient(135deg,#efdcf3,#d9bce9)', fontSize: 34, display: 'grid', placeItems: 'center' }}>✨</div>
            <div className="rc-b" style={{ padding: '12px 14px 14px' }}>
              <div className="rc-t" style={{ fontSize: 16 }}>Try something new</div>
              <div className="rc-m"><span>Cook a brand-new dish</span></div>
              <div className="mp-actions">
                <button type="button" className="pill btn-primary mp-select" onClick={(e) => { e.stopPropagation(); onTrySomething() }}>Select</button>
              </div>
            </div>
          </div>
        )}
        {/* Saved plates — put a whole meal on the slot without a builder round-trip. */}
        {onPickMeal &&
          meals.map((m) => (
            <MealCard
              key={m.id}
              meal={m}
              className="mp-card"
              onOpen={() => onPickMeal(m)}
              onSelect={() => onPickMeal(m)}
              selectLabel={selectLabel ?? 'Select'}
            />
          ))}
        {loading && <div className="muted picker-empty">Loading recipes…</div>}
        {!loading && shown.length === 0 && meals.length === 0 && !freeText && (
          <div className="muted picker-empty">
            {filter === 'all' ? 'No recipes yet.' : `No ${MEAL_LABEL[filter].toLowerCase()} recipes yet — tag a recipe with this meal to see it here.`}
          </div>
        )}
        {shown.map((r) => (
          <div key={r.id} className="rc mp-card" role="button" tabIndex={0} onClick={() => (onView ? onView(r) : setPreview(r))}>
            <div className={`rc-img ${gradClass(r)}`}>{r.emoji ?? '🍽️'}</div>
            <div className="rc-b" style={{ padding: '12px 14px 14px' }}>
              <div className="rc-t" style={{ fontSize: 16 }}>{r.title}</div>
              <div className="rc-m">
                {r.cookTimeMinutes != null && <span>🕐 {r.cookTimeMinutes} min</span>}
                {r.category && <span>{r.category}</span>}
              </div>
              <div className="mp-actions">
                <button type="button" className="pill" onClick={(e) => { e.stopPropagation(); onView ? onView(r) : setPreview(r) }}>View</button>
                {onPick && (
                  <button type="button" className="pill btn-primary mp-select" onClick={(e) => { e.stopPropagation(); onPick(r) }}>Select</button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      {preview && (
        <RecipeModal
          recipeId={preview.id}
          onClose={() => setPreview(null)}
          onSelect={onPick ? () => onPick(preview) : undefined}
          selectLabel={onPick ? selectLabel ?? 'Select' : undefined}
        />
      )}

      {building && onPickMeal && (
        <NewMealModal
          useLabel={selectLabel ?? 'Use this plate'}
          onClose={() => setBuilding(false)}
          onUse={(meal) => {
            setBuilding(false)
            onPickMeal(meal)
          }}
        />
      )}

      {creating && onPick && (
        <NewRecipeModal
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            setCreating(false)
            onPick(saved)
          }}
        />
      )}
    </div>
  )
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
