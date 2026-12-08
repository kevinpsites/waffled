import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { cookbookApi, dishTitle, type EntryDish, type WeekEntry } from '../../lib/api'
import { Icon } from '../icons'
import { formatMinutes, MealCollage } from './CookbookCards'
import { MEAL_LABEL, type MealType } from './RecipeBrowser'
import { MenuItem, PopMenu, usePopover } from './PopMenu'
import { cookPath, entryKind, entryTiles, NON_COOKING } from './planEntry'

// The Plan grids' cells. Every saved night is a white photo card (violet stays reserved for
// unaccepted AI proposals in the Plan my week sheet); nights with nothing to cook are tinted
// panel cells. Cells carry data-slot / data-planned so Meals' drag-to-swap can find them.

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

export const REROLL_ICON = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 11a8 8 0 0 1 14-4l2 2M20 5v4h-4M20 13a8 8 0 0 1-14 4l-2-2M4 19v-4h4" />
  </svg>
)
const LOCK_PATH = (
  <>
    <rect x="6" y="11" width="12" height="9" rx="2" />
    <path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
  </>
)
const LOCK_ICON = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    {LOCK_PATH}
  </svg>
)
const UNLOCK_ICON = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="6" y="11" width="12" height="9" rx="2" />
    <path d="M8.5 11V8a3.5 3.5 0 0 1 6.8-1.2" />
  </svg>
)
const CHECK_ICON = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 12.5l4.5 4.5L19 6.5" />
  </svg>
)
const MORE_ICON = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="5" cy="12" r="1.4" />
    <circle cx="12" cy="12" r="1.4" />
    <circle cx="19" cy="12" r="1.4" />
  </svg>
)
const PLAY_ICON = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 5l12 7-12 7z" />
  </svg>
)

// What a cell is called (and its aria-label): the placeholder's own name, else the dish.
export function entryLabel(e: WeekEntry): string {
  const k = entryKind(e)
  if (k === 'leftovers' || k === 'eating_out' || k === 'try_new') return NON_COOKING[k].title
  return dishTitle(e) ?? 'Planned'
}

export function entryEmoji(e: WeekEntry): string {
  const k = entryKind(e)
  return e.recipe?.emoji ?? e.dishes?.[0]?.emoji ?? NON_COOKING[k]?.emoji ?? '🍽️'
}

function fixedLine(e: WeekEntry): string | null {
  const fixed = (e.dishes ?? []).filter((d) => d.source === 'fixed').map((d) => d.title)
  const names = fixed.length ? fixed : !e.dishes?.length ? (e.meal?.recipes ?? []).map((r) => r.title) : []
  const line = names.filter(Boolean).join(' · ')
  return line || null
}

// Picks grouped by the pool slot they were drawn from, in plate order.
function pickSlots(e: WeekEntry): EntryDish[][] {
  const by = new Map<string, EntryDish[]>()
  for (const d of e.dishes ?? []) {
    if (d.source !== 'pick' || !d.slotId) continue
    const list = by.get(d.slotId) ?? by.set(d.slotId, []).get(d.slotId)!
    list.push(d)
  }
  return [...by.values()].map((l) => l.sort((a, b) => (a.pickIndex ?? 0) - (b.pickIndex ?? 0)))
}

const stop = (fn: () => void) => (e: React.MouseEvent) => {
  e.stopPropagation()
  fn()
}

// The shuffled-slot box: eyebrow, each pick, and reroll + lock. A past night only reads.
// Exported for the Meal Builder's night panel, which adds Swap once and repaints itself
// through `onChanged` (it doesn't refetch on the bus).
export function PickBox({
  entryId,
  picks,
  readOnly,
  onSwap,
  onChanged,
}: {
  entryId: string
  picks: EntryDish[]
  readOnly: boolean
  onSwap?: (pick: EntryDish) => void
  onChanged?: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const label = `This week’s ${picks[0].role}`

  async function run(work: () => Promise<unknown>) {
    setBusy(true)
    setFailed(false)
    try {
      await work()
      onChanged?.()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="pg-picks" role="group" aria-label={label}>
      <span className="eyebrow">{label}</span>
      {picks.map((p) => {
        const at = { slotId: p.slotId!, index: p.pickIndex ?? 0 }
        const name = p.title ?? 'This pick'
        return (
          <div key={`${p.slotId}-${p.pickIndex}`} className="pg-pick">
            <span className="pg-pick-t">{name}</span>
            {p.locked && (
              <span className="pg-locked tiny muted">
                {LOCK_ICON}
                Locked
              </span>
            )}
            {!readOnly && (
              <span className="pg-pick-actions">
                {!p.locked && (
                  <button type="button" className="icon-btn" aria-label={`Reroll ${name}`} disabled={busy} onClick={stop(() => void run(() => cookbookApi.rerollEntry(entryId, at)))}>
                    {REROLL_ICON}
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`${p.locked ? 'Unlock' : 'Lock'} ${name}`}
                  aria-pressed={p.locked}
                  disabled={busy}
                  onClick={stop(() => void run(() => cookbookApi.setPickLocked(entryId, at, !p.locked)))}
                >
                  {p.locked ? UNLOCK_ICON : LOCK_ICON}
                </button>
                {onSwap && (
                  <button type="button" className="pill pg-swap" aria-label={`Swap ${name} once`} disabled={busy} onClick={stop(() => onSwap(p))}>
                    Swap once
                  </button>
                )}
              </span>
            )}
          </div>
        )
      })}
      {failed && (
        <span className="tiny cb-sheet-error" role="alert">
          Couldn’t change this pick.
        </span>
      )}
    </div>
  )
}

// A planned night's ⋯ menu: Open (when there is something to open), Change, Remove. The
// wrapper keeps a choice from also clicking the card under it, and data-no-drag keeps a
// press on it from starting Meals' drag-to-swap.
export function NightMenu({
  title,
  align = 'right',
  className,
  onOpen,
  onChange,
  onRemove,
}: {
  title: string
  align?: 'left' | 'right'
  className?: string
  onOpen?: () => void
  onChange: () => void
  onRemove: () => void
}) {
  const { open, setOpen, ref } = usePopover()
  const choose = (fn: () => void) => () => {
    setOpen(false)
    fn()
  }
  return (
    <div ref={ref} className={`pop-wrap night-menu${open ? ' is-open' : ''} ${className ?? ''}`} data-no-drag="1" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="night-more" aria-label={`More for ${title}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {MORE_ICON}
      </button>
      {open && (
        <PopMenu label={title} align={align}>
          {onOpen && <MenuItem onSelect={choose(onOpen)}>Open</MenuItem>}
          <MenuItem onSelect={choose(onChange)}>Change</MenuItem>
          <MenuItem onSelect={choose(onRemove)}>Remove</MenuItem>
        </PopMenu>
      )}
    </div>
  )
}

// A day header's ＋: the breakfast, lunch or snack that day doesn't have yet. Rows for
// those meals only show once the week uses them, so this is how the first one gets added.
export function DayAddMenu({
  dayLabel,
  slots,
  align = 'left',
  onAdd,
}: {
  dayLabel: string
  slots: MealType[]
  align?: 'left' | 'right'
  onAdd: (mealType: MealType) => void
}) {
  const { open, setOpen, ref } = usePopover()
  if (!slots.length) return null
  const label = `Add a meal on ${dayLabel}`
  const names = slots.map((m) => MEAL_LABEL[m].toLowerCase())
  const hint = `Add ${names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0]}`
  return (
    <div ref={ref} className={`pop-wrap pg-dayadd${open ? ' is-open' : ''}`} data-no-drag="1">
      <button
        type="button"
        className="pg-dayadd-btn"
        aria-label={label}
        title={hint}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="plus" />
      </button>
      {open && (
        <PopMenu label={label} align={align}>
          {slots.map((m) => (
            <MenuItem
              key={m}
              onSelect={() => {
                setOpen(false)
                onAdd(m)
              }}
            >
              {`Add ${MEAL_LABEL[m].toLowerCase()}`}
            </MenuItem>
          ))}
        </PopMenu>
      )}
    </div>
  )
}

const openable = (e: WeekEntry) => !!(e.mealId || e.recipeId)

export interface CellProps {
  entry: WeekEntry
  mealType: MealType
  slotKey: string
  today: string
  menuAlign?: 'left' | 'right'
  onOpen: () => void
  onChange: () => void
  onRemove: () => void
  onCook: (path: string) => void
  onMarkCooked: () => void
  onSwap?: (pick: EntryDish) => void
}

function CellFrame({
  className,
  entry,
  mealType,
  slotKey,
  menuAlign,
  onOpen,
  onChange,
  onRemove,
  children,
}: Pick<CellProps, 'entry' | 'mealType' | 'slotKey' | 'menuAlign' | 'onOpen' | 'onChange' | 'onRemove'> & { className: string; children: ReactNode }) {
  const title = entryLabel(entry)
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
    e.preventDefault()
    onOpen()
  }
  return (
    <div
      className={`meals-cell ${mealType} ${className}`}
      data-slot={slotKey}
      data-planned="1"
      onClick={onOpen}
      onKeyDown={onKeyDown}
      role="button"
      tabIndex={0}
      aria-label={`${MEAL_LABEL[mealType]}: ${title}`}
    >
      {entry.cook && (
        <div
          className="meal-cook"
          style={{ background: entry.cook.colorHex ? `${entry.cook.colorHex}22` : undefined }}
          title={entry.cook.name ? `Cooking: ${entry.cook.name}` : 'Cooking'}
        >
          {entry.cook.avatarEmoji ?? '🧑‍🍳'}
        </div>
      )}
      <NightMenu title={title} align={menuAlign} onOpen={openable(entry) ? onOpen : undefined} onChange={onChange} onRemove={onRemove} />
      {children}
    </div>
  )
}

// Cooked, Mark cooked on a past night, or Start cooking tonight.
function NightStatus({ entry, today, onCook, onMarkCooked }: Pick<CellProps, 'entry' | 'today' | 'onCook' | 'onMarkCooked'>) {
  if (entry.status === 'cooked') {
    return (
      <span className="pg-cooked tiny">
        {CHECK_ICON}
        Cooked
      </span>
    )
  }
  const path = cookPath(entry)
  if (!path) return null
  if (entry.date < today) {
    return (
      <button type="button" className="pill pg-mark" onClick={stop(onMarkCooked)}>
        {CHECK_ICON}
        Mark cooked
      </button>
    )
  }
  if (entry.date === today) {
    return (
      <button type="button" className="btn btn-primary pg-start" onClick={stop(() => onCook(path))}>
        {PLAY_ICON}
        Start cooking
      </button>
    )
  }
  return null
}

function recipeMetaLine(e: WeekEntry): string {
  const r = e.recipe
  const mins = r ? formatMinutes((r.prepTimeMinutes ?? 0) + (r.cookTimeMinutes ?? 0)) : null
  return ['Recipe', mins].filter(Boolean).join(' · ')
}

// Dinner: collage, title, fixed dishes, each shuffled slot, and the night's status.
function DinnerCard(props: CellProps) {
  const { entry, today } = props
  const kind = entryKind(entry)
  const title = entryLabel(entry)
  const line = kind === 'meal' ? fixedLine(entry) : kind === 'recipe' ? recipeMetaLine(entry) : null
  const isToday = entry.date === today
  return (
    <CellFrame {...props} className={`pg-card pg-dinner${isToday ? ' is-today' : ''}`}>
      <MealCollage className="pg-collage" label={title} tiles={entryTiles(entry)} />
      <div className="pg-body">
        <span className="rc-t pg-t">{title}</span>
        {line && <span className="tiny muted">{line}</span>}
      </div>
      <div className="pg-extra">
        {pickSlots(entry).map((picks) => (
          <PickBox
            key={picks[0].slotId}
            entryId={entry.id}
            picks={picks}
            readOnly={entry.date < today || entry.status === 'cooked'}
            onSwap={props.onSwap}
          />
        ))}
        <NightStatus {...props} />
      </div>
    </CellFrame>
  )
}

// Breakfast, lunch, snack: a thumbnail and the name.
function CompactCard(props: CellProps) {
  const { entry } = props
  const kind = entryKind(entry)
  const t = entryTiles(entry)[0]
  return (
    <CellFrame {...props} className="pg-card pg-compact">
      <span className="pg-compact-row">
        <span className={`rc-img pg-thumb ${t.gradient}`} aria-hidden="true">
          {t.imageUrl ? <img src={t.imageUrl} alt="" /> : t.emoji}
        </span>
        <span className="pg-compact-t">{entryLabel(entry)}</span>
      </span>
      <span className="tiny muted">{kind === 'meal' ? 'Meal' : 'Recipe'}</span>
      {/* Start cooking and Mark cooked are dinner's; a smaller meal only reads as Cooked. */}
      {entry.status === 'cooked' && (
        <span className="pg-cooked tiny">
          {CHECK_ICON}
          Cooked
        </span>
      )}
    </CellFrame>
  )
}

// Leftovers, eating out, try something new, a note: a tinted panel cell, one muted line.
function KindCell(props: CellProps) {
  const { entry } = props
  const kind = entryKind(entry)
  const title = entryLabel(entry)
  const detail = entry.detail ?? (kind === 'leftovers' ? 'No cooking tonight' : null)
  return (
    <CellFrame {...props} className="pg-kind">
      <span className="pg-kind-e" aria-hidden="true">
        {NON_COOKING[kind]?.emoji ?? '📝'}
      </span>
      <span className="pg-kind-t">{title}</span>
      {detail && detail !== title && <span className="tiny muted">{detail}</span>}
    </CellFrame>
  )
}

export function PlannedCell(props: CellProps) {
  const kind = entryKind(props.entry)
  if (kind !== 'meal' && kind !== 'recipe') return <KindCell {...props} />
  return props.mealType === 'dinner' ? <DinnerCard {...props} /> : <CompactCard {...props} />
}

export function AddCell({ onAdd, label, slotKey, text }: { onAdd: () => void; label: string; slotKey: string; text?: string }) {
  return (
    <button type="button" className="meals-cell meals-add" data-slot={slotKey} onClick={onAdd} aria-label={label}>
      <Icon name="plus" />
      {text && <span>{text}</span>}
    </button>
  )
}

// One night in the month (dinners only): a thumbnail and the name, then Cooked or the picks.
export function MonthCell({
  date,
  slotKey,
  inMonth,
  isToday,
  today,
  entry,
  menuAlign,
  onOpen,
  onAdd,
  onChange,
  onRemove,
}: {
  date: Date
  slotKey: string
  inMonth: boolean
  isToday: boolean
  today: string
  entry: WeekEntry | undefined
  menuAlign?: 'left' | 'right'
  onOpen: () => void
  onAdd: () => void
  onChange: () => void
  onRemove: () => void
}) {
  const kind = entry ? entryKind(entry) : null
  const cooking = kind === 'meal' || kind === 'recipe'
  const title = entry ? entryLabel(entry) : null
  const tile = entry && cooking ? entryTiles(entry)[0] : null
  const picks = entry && cooking && entry.status !== 'cooked' ? (entry.dishes ?? []).filter((d) => d.source === 'pick') : []
  return (
    <div
      className={`mm-cell ${inMonth ? '' : 'mm-out'} ${isToday ? 'mm-today' : ''} ${entry && entry.date < today ? 'mm-past' : ''}`}
      data-slot={slotKey}
      data-planned={entry ? '1' : undefined}
      onClick={entry ? onOpen : onAdd}
      role="button"
      tabIndex={0}
      aria-label={entry ? `Dinner: ${title}` : `Add dinner for ${date.toLocaleDateString('en-US', { weekday: 'short' })} ${date.getDate()}`}
    >
      <div className="mm-date">{date.getDate()}</div>
      {entry ? (
        <>
          <div className={`mm-meal${cooking ? '' : ' mm-kind'}`} title={title ?? undefined}>
            {tile ? (
              <span className={`rc-img mm-thumb ${tile.gradient}`} aria-hidden="true">
                {tile.imageUrl ? <img src={tile.imageUrl} alt="" /> : tile.emoji}
              </span>
            ) : (
              <span className="mm-emoji" aria-hidden="true">
                {NON_COOKING[kind!]?.emoji ?? '📝'}
              </span>
            )}
            <span className="mm-title">{title}</span>
          </div>
          {entry.status === 'cooked' && (
            <span className="mm-sub">
              {CHECK_ICON}
              Cooked
            </span>
          )}
          {picks.map((p) => (
            <span key={`${p.slotId}-${p.pickIndex}`} className="mm-sub">
              {p.locked ? (
                <svg viewBox="0 0 24 24" role="img" aria-label="Locked">
                  {LOCK_PATH}
                </svg>
              ) : (
                REROLL_ICON
              )}
              {`${cap(p.role)}: ${p.title ?? ''}`}
            </span>
          ))}
          <NightMenu className="mm-more" title={title ?? 'Dinner'} align={menuAlign} onOpen={openable(entry) ? onOpen : undefined} onChange={onChange} onRemove={onRemove} />
        </>
      ) : (
        inMonth && (
          <div className="mm-add">
            <Icon name="plus" />
          </div>
        )
      )}
    </div>
  )
}
