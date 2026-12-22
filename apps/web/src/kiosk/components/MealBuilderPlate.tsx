// The plate — the left column of the Meal Builder. Dishes are grouped by `role`; each group
// ends in a drop zone that doubles as a tap target. See docs/product/meal-builder-plan.md.
import { useState, type ReactNode } from 'react'
import type { MealDish, MealPoolSlot, Person } from '../../lib/api'
import { FixedShuffle, PoolSlotCard } from './MealTemplate'

// Roles are free text server-side (soft scaffolding, not an enum) — these are the slot roles
// the builder scaffolds, in plate order. "Extra" is a sauce, dressing or bread.
export const PLATE_ROLES = [
  { key: 'main', label: 'Main', slot: 'Add a main', noun: 'main' },
  { key: 'side', label: 'Sides', slot: 'Add a side', noun: 'side' },
  { key: 'extra', label: 'Extras', slot: 'Add an extra', noun: 'extra' },
  { key: 'dessert', label: 'Dessert', slot: 'Add a dessert', noun: 'dessert' },
] as const

const NAMED_ROLES: ReadonlySet<string> = new Set(['main', 'extra', 'dessert'])
// Any role the builder doesn't scaffold files under Sides.
const inGroup = (role: string, group: PlateRole) => (group === 'side' ? !NAMED_ROLES.has(role) : role === group)

// What a template slot does to one plate row: Fixed ↔ Shuffle, a pool slot's own controls.
export interface PoolSlotHandlers {
  onToShuffle: (recipeId: string) => void
  onChangeDish: (recipeId: string) => void
  onPickCount: (slot: MealPoolSlot, n: number) => void
  onAvoidLast: (slot: MealPoolSlot, on: boolean) => void
  onEditPool: (slot: MealPoolSlot) => void
  onToFixed: (slot: MealPoolSlot) => void
  onRemovePool: (slot: MealPoolSlot) => void
  onAddShuffle: (role: PlateRole) => void
}

export type PlateRole = (typeof PLATE_ROLES)[number]['key']

export function roleLabel(role: string): string {
  return PLATE_ROLES.find((r) => r.key === role)?.label ?? 'Sides'
}

// What a drag hands to a drop zone. A saved meal FLATTENS on drop — its dishes come in as
// individual rows keeping their own roles. A `dish` is already ON the plate: dropping it
// re-roles it in place rather than adding it again, because meal_recipes is keyed on
// (meal_id, recipe_id) so a recipe can only appear once per plate.
export type DragPayload =
  | { kind: 'recipe'; id: string }
  | { kind: 'meal'; id: string }
  | { kind: 'dish'; id: string; from: PlateRole }

export function dishMinutes(d: { prepTimeMinutes: number | null; cookTimeMinutes: number | null }): number {
  return (d.prepTimeMinutes ?? 0) + (d.cookTimeMinutes ?? 0)
}

// The one rule that is easy to get wrong: `onHand` is null when the pantry module is off, and
// that means "we can't say" — render no on-hand claim at all. It is NOT `have: 0`, and we never
// render "0 of N".
function OnHand({ dish, open, onToggle }: { dish: MealDish; open: boolean; onToggle: () => void }) {
  if (dish.toBuy === 0) {
    // Only a pantry that actually reported can claim everything is on hand.
    return dish.onHand ? <span className="mb-onhand-ok">✓ all on hand</span> : null
  }
  return (
    <button
      type="button"
      className="mb-onhand-buy mb-onhand-btn"
      aria-expanded={open}
        // The row around this opens the recipe; expanding the count must not.
      onClick={(e) => {
        e.stopPropagation()
        onToggle()
      }}
    >
      {dish.toBuy} to buy
      <span className="mb-onhand-caret">{open ? '▾' : '▸'}</span>
    </button>
  )
}

function DishRow({
  dish,
  persons,
  onOpen,
  onRemove,
  onAssignCook,
  onDragDish,
  onToShuffle,
  onChange,
}: {
  dish: MealDish
  persons: Person[]
  onToShuffle?: () => void
  onChange?: () => void
  // Absent when there is nowhere to open a dish TO — a row that looks tappable and does
  // nothing is worse than one that doesn't invite the tap.
  onOpen?: () => void
  onRemove: () => void
  onAssignCook: (personId: string | null) => void
  onDragDish: (e: React.DragEvent) => void
}) {
  const mins = dishMinutes(dish)
  const title = dish.title ?? 'Untitled recipe'
  const [open, setOpen] = useState(false)
  return (
    <div className="mb-dish" draggable onDragStart={onDragDish}>
      {/* A div, not a <button>: the to-buy count inside it is itself a button, and interactive
          content may not nest inside a button. */}
      <div
        {...(onOpen
          ? {
              role: 'button',
              tabIndex: 0,
              // Named explicitly, else the accessible name is the row's whole text — which
              // swallows the nested to-buy control and makes both unaddressable.
              'aria-label': `Open ${title}`,
              onClick: onOpen,
              onKeyDown: (e: React.KeyboardEvent) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onOpen()
                }
              },
            }
          : {})}
        className="mb-dish-open"
      >
        <span className="mb-thumb">{dish.emoji ?? '🍽️'}</span>
        <span className="mb-dish-b">
          <span className="mb-dish-t">{title}</span>
          <span className="mb-dish-m">
            {mins > 0 ? <span>{`🕐 ${mins} min`}</span> : null}
            <OnHand
              dish={dish}
              open={open}
              onToggle={() => setOpen((v) => !v)}
            />
            {dish.cook ? (
              <span
                className="mb-cook-badge"
                style={{ background: dish.cook.colorHex ? `${dish.cook.colorHex}22` : undefined }}
              >
                👩‍🍳 {dish.cook.avatarEmoji ?? '🧑‍🍳'} {dish.cook.name ?? 'Cook'}
              </span>
            ) : null}
          </span>
        </span>
      </div>

      <select
        className="sel mb-cook-sel"
        aria-label={`Who cooks ${title}?`}
        value={dish.cook?.personId ?? ''}
        onChange={(e) => onAssignCook(e.target.value || null)}
      >
        <option value="">— whoever —</option>
        {persons.map((p) => (
          <option key={p.id} value={p.id}>
            {p.avatarEmoji ? `${p.avatarEmoji} ` : ''}
            {p.name}
          </option>
        ))}
      </select>

      {onToShuffle && <FixedShuffle value="fixed" label={title} onFixed={() => {}} onShuffle={onToShuffle} />}
      {onChange && (
        <button type="button" className="mb-x mb-change" aria-label={`Change ${title}`} title="Change recipe" onClick={onChange}>
          ⇄
        </button>
      )}
      <button type="button" className="mb-x" aria-label={`Remove ${title}`} onClick={onRemove}>
        ×
      </button>

      {open && dish.toBuyNames.length > 0 ? (
        <ul className="mb-tobuy">
          {dish.toBuyNames.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

export function MealBuilderPlate({
  dishes,
  persons,
  addingRole,
  onOpenDish,
  onRemoveDish,
  onAssignCook,
  onPickRole,
  onDropOnRole,
  onDragItem,
  poolSlots = [],
  collections,
  template,
  children,
}: {
  dishes: MealDish[]
  persons: Person[]
  // Shuffle slots, drawn in their role group by slot order. `template` is absent before the
  // meal exists (nothing to convert yet).
  poolSlots?: MealPoolSlot[]
  collections?: Map<string, string>
  template?: PoolSlotHandlers
  // Panels under the groups (suggestions, this night, past nights).
  children?: ReactNode
  addingRole: PlateRole | null
  onOpenDish?: (recipeId: string) => void
  onRemoveDish: (recipeId: string) => void
  onAssignCook: (recipeId: string, personId: string | null) => void
  onPickRole: (role: PlateRole) => void
  onDropOnRole: (role: PlateRole) => void
  onDragItem: (payload: DragPayload | null) => void
}) {
  // Which drop zone the pointer is currently over — HTML5 drag has no :hover.
  const [hover, setHover] = useState<PlateRole | null>(null)

  return (
    <div className="mb-plate">
      {PLATE_ROLES.map((role) => {
        const rows = dishes.filter((d) => inGroup(d.role, role.key))
        const pools = poolSlots.filter((p) => inGroup(p.role, role.key))
        const ordered = [
          ...rows.map((d) => ({ sortOrder: d.sortOrder, dish: d, pool: null })),
          ...pools.map((p) => ({ sortOrder: p.sortOrder, dish: null, pool: p })),
        ].sort((a, b) => a.sortOrder - b.sortOrder)
        return (
              // The whole group is the drop target, not just its trailing slot — a populated
              // group's slot sits below its rows, so requiring a hit on it would make
              // Sides → Main a game of pixel-hunting.
          <section
            className="mb-group"
            key={role.key}
            data-role={role.key}
            onDragOver={(e) => {
              e.preventDefault()
              // Answer the drag in its own terms: a browser refuses a drop whose dropEffect
              // contradicts the source's effectAllowed, and refuses it silently by never
              // firing `drop`. Library rows drag as 'copy', plate rows as 'move', so
              // hardcoding either one kills the other.
              e.dataTransfer.dropEffect = e.dataTransfer.effectAllowed === 'move' ? 'move' : 'copy'
              setHover(role.key)
            }}
            onDragEnter={(e) => {
              e.preventDefault()
              setHover(role.key)
            }}
            onDragLeave={(e) => {
              // Moving between children fires dragleave on the parent; ignore it unless the
              // pointer actually left the group.
              if (e.currentTarget.contains(e.relatedTarget as Node)) return
              setHover((h) => (h === role.key ? null : h))
            }}
            onDrop={(e) => {
              e.preventDefault()
              setHover(null)
              onDropOnRole(role.key)
            }}
          >
            <div className="mb-group-head">
              <span className={`mb-dot mb-dot-${role.key}`} />
              <span className="mb-group-label">{role.label}</span>
              {ordered.length > 0 ? <span className="mb-group-count">{ordered.length}</span> : null}
            </div>

            {ordered.map(({ dish: d, pool }) =>
              pool ? (
                <PoolSlotCard
                  key={pool.id}
                  slot={pool}
                  collections={collections ?? new Map()}
                  onPickCount={(n) => template?.onPickCount(pool, n)}
                  onAvoidLast={(on) => template?.onAvoidLast(pool, on)}
                  onEditPool={() => template?.onEditPool(pool)}
                  onToFixed={() => template?.onToFixed(pool)}
                  onRemove={() => template?.onRemovePool(pool)}
                />
              ) : d ? (
              <DishRow
                key={d.recipeId}
                dish={d}
                persons={persons}
                onOpen={onOpenDish ? () => onOpenDish(d.recipeId) : undefined}
                onRemove={() => onRemoveDish(d.recipeId)}
                onAssignCook={(personId) => onAssignCook(d.recipeId, personId)}
                onDragDish={(e) => {
                  // A bespoke mime type, never text/plain — a text payload gets pasted into
                  // whatever input the drag happens to end over.
                  e.dataTransfer.setData('application/x-waffled-dish', d.recipeId)
                  e.dataTransfer.effectAllowed = 'move'
                  onDragItem({ kind: 'dish', id: d.recipeId, from: role.key })
                }}
                onToShuffle={template ? () => template.onToShuffle(d.recipeId) : undefined}
                onChange={template ? () => template.onChangeDish(d.recipeId) : undefined}
              />
              ) : null,
            )}

            <button
              type="button"
              aria-label={role.slot}
              className={`mb-slot${hover === role.key ? ' is-over' : ''}${addingRole === role.key ? ' is-adding' : ''}`}
              onClick={() => onPickRole(role.key)}
            >
              <span className="mb-slot-plus">＋</span>
              <span className="mb-slot-label">{role.slot}</span>
            </button>
            {template && (
              <button type="button" className="pill mb-shuffle-add" onClick={() => template.onAddShuffle(role.key)}>
                <span aria-hidden="true">🔀</span>
                {role.noun === 'extra' ? 'Shuffle an extra' : `Shuffle a ${role.noun}`}
              </button>
            )}
          </section>
        )
      })}
      {children}
    </div>
  )
}
