import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Icon } from './icons'
import { PlanWeek } from './components/PlanWeek'
import { PlanMonth } from './components/PlanMonth'
import { RecipeBrowser, MEALS, MEAL_LABEL, type MealType } from './components/RecipeBrowser'
import { useTopbarFull } from './topbar-slot'
import { MealsSwitch } from './components/MealsSwitch'
import {
  api,
  cookbookApi,
  mealBuilderApi,
  useHousehold,
  useMealsWeek,
  useRecipes,
  localToday,
  dishTitle,
  type Meal,
  type PlanSlot,
  type Recipe,
  type WeekEntry,
} from '../lib/api'
import { CookSheet } from './components/RecipeSheets'
import { entryEmoji, entryLabel } from './components/MealsPlanCells'
import { MealsDayList, MealsMonthGrid, MealsWeekGrid, ymd } from './components/MealsPlanViews'
import { grocerySub, isCookingNight } from './components/planEntry'
import { useNarrow } from './useNarrow'
import '../styles/meals.css'
import '../styles/cookbook.css'
import '../styles/plan-grid.css'

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
// The weekday headings, read from whichever day the household starts its week on.
function dowFrom(firstDay: number): string[] {
  return Array.from({ length: 7 }, (_, i) => DOW[(firstDay + i) % 7])
}
// The day that starts the week containing `d`, cut on the household's own first day
// (0 = Sunday, 1 = Monday). This isn't only cosmetic: the grocery list is keyed by the
// household's week, so a block cut on the wrong day straddles two of them and a
// rebuild covers only one of the two.
function weekStart(d: Date, firstDay: number): Date {
  const s = new Date(d)
  s.setHours(0, 0, 0, 0)
  s.setDate(s.getDate() - ((s.getDay() - firstDay + 7) % 7))
  return s
}
function addDays(d: Date, n: number): Date {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}

// The full-screen recipe picker shown when tapping "+" on an empty slot
// (mock: meals-picker.png, "Add a dinner · this day"). Replaces the topbar with
// a back / title / search chrome and fills the body with a 4-up recipe grid.
function MealPicker({
  slot,
  dayLabel,
  recipes,
  loading,
  onPick,
  onPickMeal,
  onView,
  onEatingOut,
  onLeftovers,
  onTrySomething,
  onClose,
}: {
  slot: MealType
  dayLabel: string
  recipes: Recipe[]
  loading: boolean
  onPick?: (recipe: Recipe) => void
  // Saved plates only appear when a caller can say WHERE to put one — the target
  // date lives in the caller's closure, not in the browser.
  onPickMeal?: (meal: Meal) => void
  onView?: (recipe: Recipe) => void
  onEatingOut?: () => void
  onLeftovers?: () => void
  onTrySomething?: () => void
  onClose: () => void
}) {
  const browse = !onPick

  useTopbarFull(
    () => (
      <>
        <div className="pill" onClick={onClose} style={{ padding: '9px 14px 9px 11px', cursor: 'pointer' }}>
          <Icon name="cl" />
          Meals
        </div>
        <div className="wf-serif" style={{ fontSize: 20, fontWeight: 600, marginLeft: 14 }}>
          {browse ? 'Explore recipes' : `Add a ${MEAL_LABEL[slot].toLowerCase()} · ${dayLabel}`}
        </div>
        <div className="tb-right" style={{ marginLeft: 'auto' }}>
          <div className="ai-bar" style={{ width: 280, padding: '8px 10px 8px 14px' }}>
            <div className="ai-spark" style={{ width: 26, height: 26 }}>
              <Icon name="spark" />
            </div>
            <div className="ph" style={{ fontSize: 14 }}>
              Search or paste a recipe…
            </div>
          </div>
        </div>
      </>
    ),
    [slot, dayLabel]
  )

  return (
    <RecipeBrowser
      recipes={recipes}
      loading={loading}
      slot={slot}
      onPick={onPick}
      onPickMeal={onPickMeal}
      onView={onView}
      onEatingOut={onEatingOut}
      onLeftovers={onLeftovers}
      onTrySomething={onTrySomething}
      selectLabel={`Select for ${MEAL_LABEL[slot]}`}
    />
  )
}

// First day of the month containing `d`.
function monthStartOf(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1)
}

// The write that puts `entry`'s dish on another slot — the drag-swap's half. A plate moves as
// itself (already a scheduled copy, so no second copy), named so every client can show it.
export function slotFor(date: string, mealType: string, entry: WeekEntry): PlanSlot {
  const cookPersonId = entry.cook?.personId ?? null
  if (entry.recipeId) return { date, mealType, recipeId: entry.recipeId, cookPersonId }
  if (entry.mealId) return { date, mealType, mealId: entry.mealId, title: dishTitle(entry) ?? 'Planned', cookPersonId }
  const slot: PlanSlot = { date, mealType, title: entry.title ?? 'Planned', cookPersonId }
  if (entry.kind) slot.kind = entry.kind
  if (entry.detail) slot.detail = entry.detail
  return slot
}

const CART = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 5h2l2 11h10l2-8H7" />
    <circle cx="10" cy="19" r="1" />
    <circle cx="17" cy="19" r="1" />
  </svg>
)

const MON = (d: Date) => d.toLocaleDateString('en-US', { month: 'short' })

// "Dec 6 to 12", or "Nov 29 to Dec 5" across a month boundary.
function rangeLabel(first: Date, last: Date): string {
  return first.getMonth() === last.getMonth()
    ? `${MON(first)} ${first.getDate()} to ${last.getDate()}`
    : `${MON(first)} ${first.getDate()} to ${MON(last)} ${last.getDate()}`
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// The week's one-line summary, counted from today on: a night already behind us is neither
// left to cook nor open.
function weekSummary(days: Date[], bySlot: Map<string, WeekEntry>, today: string): string {
  let toCook = 0
  let open = 0
  let cooked = 0
  for (const d of days) {
    const date = ymd(d)
    const e = bySlot.get(`${date}|dinner`)
    if (e?.status === 'cooked') cooked++
    if (date < today) continue
    if (!e) open++
    else if (isCookingNight(e) && e.status !== 'cooked') toCook++
  }
  if (!toCook && open === days.length) return 'Nothing planned yet'
  const parts: string[] = []
  if (toCook) parts.push(`${plural(toCook, 'dinner')} to cook`)
  if (open) parts.push(plural(open, 'open night'))
  if (!parts.length) parts.push(cooked ? `${plural(cooked, 'dinner')} cooked` : 'Nothing left to cook')
  return parts.join(' · ')
}

export function Meals() {
  const navigate = useNavigate()
  // Which day the household starts its week on. Sunday until the household resolves —
  // that's what this screen always assumed, so a Sunday household never sees a shift
  // and a Monday one settles into place as soon as the setting arrives.
  const { household } = useHousehold()
  const firstDay = household?.weekStart === 'monday' ? 1 : 0
  const narrow = useNarrow()
  const [view, setView] = useState<'week' | 'month'>('week')
  // One anchor date; the week view reads its week, the month view its month.
  const [anchor, setAnchor] = useState<Date>(() => new Date())
  // Phones open on dinners; a column grid has room for every meal.
  const [filter, setFilter] = useState<'all' | 'dinner'>(() => (narrow ? 'dinner' : 'all'))
  const [picking, setPicking] = useState<{ date: string; mealType: MealType; dayLabel: string } | null>(null)
  const [planning, setPlanning] = useState(false)
  const [planningMonth, setPlanningMonth] = useState(false)
  const [markingCooked, setMarkingCooked] = useState<WeekEntry | null>(null)
  const [rerolling, setRerolling] = useState(false)
  const [rerollFailed, setRerollFailed] = useState(false)
  // "Plan from pantry" (from the Pantry screen) seeds the planner with use-up items.
  const [seedUseUp, setSeedUseUp] = useState<string[]>([])
  useEffect(() => {
    const raw = sessionStorage.getItem('waffled.planUseUp')
    if (raw) {
      sessionStorage.removeItem('waffled.planUseUp')
      try { const items = JSON.parse(raw); if (Array.isArray(items) && items.length) { setSeedUseUp(items); setPlanning(true) } } catch { /* ignore */ }
    }
  }, [])

  const weekStartD = useMemo(() => weekStart(anchor, firstDay), [anchor, firstDay])
  const monthStartD = useMemo(() => monthStartOf(anchor), [anchor])
  // The month grid is a 6-week (42-day) block starting on the household's first day
  // on/before the 1st.
  const gridStartD = useMemo(() => {
    const d = new Date(monthStartD)
    d.setDate(1 - ((d.getDay() - firstDay + 7) % 7))
    return d
  }, [monthStartD, firstDay])
  const dowLabels = useMemo(() => dowFrom(firstDay), [firstDay])

  const startStr = ymd(weekStartD)
  const fetchStart = view === 'month' ? ymd(gridStartD) : startStr
  const fetchDays = view === 'month' ? 42 : 7
  // The month asks for the grocery block too, only to learn whether Lists is on.
  const { entries, grocery, loading, error, refetch, mutate } = useMealsWeek(fetchStart, fetchDays, { grocery: true })
  const { recipes, loading: recipesLoading } = useRecipes()
  const today = localToday()

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStartD, i)), [weekStartD])
  const monthCells = useMemo(() => Array.from({ length: 42 }, (_, i) => addDays(gridStartD, i)), [gridStartD])

  // entries keyed by `${date}|${mealType}`.
  const bySlot = useMemo(() => {
    const m = new Map<string, WeekEntry>()
    for (const e of entries) m.set(`${e.date}|${e.mealType}`, e)
    return m
  }, [entries])

  async function pick(recipe: Recipe) {
    if (!picking) return
    await api.planSlot({ date: picking.date, mealType: picking.mealType, recipeId: recipe.id })
    setPicking(null)
    refetch()
  }

  // A saved plate goes on the slot whole — its own endpoint, not planSlot, because
  // the entry points at the meal rather than a recipe. Scheduling a saved plate
  // copies it server-side, so editing the library plate later won't rewrite this.
  async function pickMeal(meal: Meal) {
    if (!picking) return
    await mealBuilderApi.schedule(meal.id, { date: picking.date, mealType: picking.mealType })
    setPicking(null)
    refetch()
  }

  async function clearMeal(date: string, mealType: MealType) {
    await api.clearSlot(date, mealType)
    refetch()
  }

  async function planTitled(title: string) {
    if (!picking) return
    await api.planSlot({ date: picking.date, mealType: picking.mealType, title })
    setPicking(null)
    refetch()
  }

  function openPicker(d: Date, mealType: MealType) {
    setPicking({ date: ymd(d), mealType, dayLabel: `${DOW[d.getDay()]} ${MON(d)} ${d.getDate()}` })
  }

  // A plate → open the plate; a recipe → open it; neither ("Fish" / eating out) → the slot
  // picker, so you can attach something.
  function openEntry(entry: WeekEntry, d: Date, mealType: MealType) {
    if (entry.mealId) navigate(`/meals/build/${entry.mealId}?entry=${entry.id}`)
    else if (entry.recipeId) navigate(`/meals/recipe/${entry.recipeId}`)
    else openPicker(d, mealType)
  }

  // Reshuffles from today on (the whole window when it is all ahead): the server rerolls
  // whatever nights it is given, and a night already eaten keeps what was eaten.
  const pastDays = days.filter((d) => ymd(d) < today).length
  async function rerollUnlocked() {
    if (pastDays >= 7) return
    setRerolling(true)
    setRerollFailed(false)
    try {
      await cookbookApi.rerollPlan(ymd(days[pastDays]), 7 - pastDays)
    } catch {
      setRerollFailed(true)
    } finally {
      setRerolling(false)
    }
  }

  // Prev/next steps a week or a month depending on the view; "today" recenters.
  function step(delta: number) {
    setAnchor((a) => {
      const d = new Date(a)
      if (view === 'month') d.setMonth(d.getMonth() + delta)
      else d.setDate(d.getDate() + delta * 7)
      return d
    })
  }

  // ── Drag-to-swap on the grids (month + week) ───────────────────────────────
  // Pointer events (mouse + touch). A planned cell can be dragged onto any slot to
  // swap their meals (drop on an empty slot just moves it). Persists immediately.
  // Event-delegated via data-slot/data-planned so cells stay simple; class toggles
  // and ghost position are done in the DOM so a drag doesn't re-render the grid.
  const [dragLabel, setDragLabel] = useState<{ emoji: string; title: string } | null>(null)
  const ghostRef = useRef<HTMLDivElement>(null)
  const pending = useRef<{ key: string; x: number; y: number } | null>(null)
  const dragKeyRef = useRef<string | null>(null)
  const overRef = useRef<string | null>(null)
  const didDrag = useRef(false)
  const pendingLabel = useRef<{ emoji: string; title: string } | null>(null)

  // `quiet` writes don't tap the refetch bus (used for the first of the two swap
  // writes so the half-swapped state never flashes).
  async function putSlot(date: string, mealType: string, entry: WeekEntry | undefined, quiet = false) {
    if (entry) {
      await (quiet ? api.planSlotQuiet : api.planSlot)(slotFor(date, mealType, entry))
    } else {
      await (quiet ? api.clearSlotQuiet : api.clearSlot)(date, mealType)
    }
  }

  function gridPointerDown(e: React.PointerEvent) {
    const target = e.target as Element
    const cell = target.closest('[data-slot][data-planned]')
    if (!cell) return
    // A press on a card's own button (reroll, lock, Start cooking, ×) is a tap, never a drag.
    const btn = target.closest('button')
    if (btn && cell.contains(btn)) return
    const key = cell.getAttribute('data-slot')!
    const entry = bySlot.get(key)
    if (!entry) return
    pending.current = { key, x: e.clientX, y: e.clientY }
    didDrag.current = false
    // Stash the label for the ghost (only shown once a drag actually starts).
    pendingLabel.current = { emoji: entryEmoji(entry), title: entryLabel(entry) }
  }

  // A click right after a drag (pointerup → click) is suppressed so dropping
  // doesn't also open the recipe/picker.
  function gridClickCapture(e: React.MouseEvent) {
    if (didDrag.current) {
      e.stopPropagation()
      didDrag.current = false
    }
  }

  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (pending.current && !dragKeyRef.current) {
        const dx = e.clientX - pending.current.x
        const dy = e.clientY - pending.current.y
        if (dx * dx + dy * dy > 36) {
          didDrag.current = true
          dragKeyRef.current = pending.current.key
          setDragLabel(pendingLabel.current)
          document.body.style.userSelect = 'none'
          document.querySelector(`[data-slot="${CSS.escape(pending.current.key)}"]`)?.classList.add('slot-dragging')
        }
      }
      if (dragKeyRef.current) {
        if (ghostRef.current) {
          ghostRef.current.style.left = `${e.clientX}px`
          ghostRef.current.style.top = `${e.clientY}px`
        }
        const el = document.elementFromPoint(e.clientX, e.clientY)
        const cell = el && (el as Element).closest('[data-slot]')
        const k = cell ? cell.getAttribute('data-slot') : null
        if (k !== overRef.current) {
          document.querySelectorAll('.slot-drop').forEach((n) => n.classList.remove('slot-drop'))
          if (k && k !== dragKeyRef.current && cell) cell.classList.add('slot-drop')
          overRef.current = k
        }
      }
    }
    const up = () => {
      const src = dragKeyRef.current
      const tgt = overRef.current
      if (src && tgt && tgt !== src) {
        const a = bySlot.get(src)
        const b = bySlot.get(tgt)
        const [sd, sm] = src.split('|')
        const [td, tm] = tgt.split('|')
        // Optimistic: swap the two slots' content locally so the grid updates the
        // instant you drop — no round-trip delay, no half-swapped flash.
        mutate((prev) => {
          const rest = prev.filter((e) => `${e.date}|${e.mealType}` !== src && `${e.date}|${e.mealType}` !== tgt)
          const out = [...rest]
          if (a) out.push({ ...a, date: td, mealType: tm })
          if (b) out.push({ ...b, date: sd, mealType: sm })
          return out
        })
        void (async () => {
          // First write quiet (no refetch); second taps → one reconciling refetch
          // that matches the optimistic state, so nothing flickers.
          try {
            await putSlot(td, tm, a, true)
            await putSlot(sd, sm, b, false)
          } catch {
            refetch() // on failure, fall back to server truth
          }
        })()
      }
      document.querySelectorAll('.slot-drop, .slot-dragging').forEach((n) => n.classList.remove('slot-drop', 'slot-dragging'))
      document.body.style.userSelect = ''
      pending.current = null
      dragKeyRef.current = null
      overRef.current = null
      setDragLabel(null)
    }
    const cancel = () => {
      document.querySelectorAll('.slot-drop, .slot-dragging').forEach((n) => n.classList.remove('slot-drop', 'slot-dragging'))
      document.body.style.userSelect = ''
      pending.current = null
      dragKeyRef.current = null
      overRef.current = null
      setDragLabel(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
    }
  }, [bySlot]) // rebind so the swap reads the current slots

  const rows: MealType[] = filter === 'dinner' ? ['dinner'] : [...MEALS]

  if (planning) {
    return <PlanWeek startStr={startStr} days={days} initialUseUp={seedUseUp} onClose={() => { setPlanning(false); setSeedUseUp([]) }} onApplied={refetch} />
  }

  if (planningMonth) {
    return <PlanMonth monthStart={ymd(monthStartD)} onClose={() => setPlanningMonth(false)} onApplied={refetch} />
  }

  if (picking) {
    return (
      <MealPicker
        slot={picking.mealType}
        dayLabel={picking.dayLabel}
        recipes={recipes}
        loading={recipesLoading}
        onPick={pick}
        onPickMeal={pickMeal}
        onEatingOut={() => planTitled('Eating out')}
        onLeftovers={() => planTitled('Leftovers')}
        onTrySomething={() => planTitled('Try something new')}
        onClose={() => setPicking(null)}
      />
    )
  }

  const month = view === 'month'
  const title = month ? monthStartD.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : rangeLabel(days[0], days[6])
  const summary = month ? 'Dinners only' : `${weekSummary(days, bySlot, today)} · ${filter === 'dinner' ? 'dinners only' : 'all meals shown'}`
  const cellActions = {
    onOpen: openEntry,
    onAdd: openPicker,
    onRemove: clearMeal,
    onCook: (path: string) => navigate(path),
    onMarkCooked: setMarkingCooked,
  }

  // The count is the visible week's, so the month shows the button without one.
  const groceryButton = grocery && (
    <button type="button" className={`pill pg-grocery${narrow ? ' wide' : ''}`} onClick={() => navigate('/lists', { state: month ? null : { groceryWeek: grocery.weekStart } })}>
      {CART}
      {narrow ? (
        <span className="pg-grocery-t">
          <strong>Grocery list</strong>
          {!month && <span className="tiny muted">{grocerySub(grocery.toBuy, grocery.weekStart, ymd(weekStart(new Date(), firstDay)))}</span>}
        </span>
      ) : month ? (
        'Grocery list'
      ) : (
        `Grocery list · ${grocery.toBuy}`
      )}
    </button>
  )

  const filterOpts: Array<['all' | 'dinner', string]> = narrow
    ? [['dinner', 'Dinner'], ['all', 'All meals']]
    : [['all', 'All meals'], ['dinner', 'Dinners']]

  return (
    <div className={`meals-screen pg-screen${narrow ? ' is-narrow' : ''}`}>
      <header className="cb-top">
        <h1 className="wf-serif cb-top-t">Plan</h1>
        <MealsSwitch current="plan" />
        <div className="cb-top-end">{!narrow && groceryButton}</div>
      </header>

      <div className="pg-head">
        <div className="pg-nav">
          <button type="button" className="icon-btn meals-nav" aria-label={month ? 'Previous month' : 'Previous week'} onClick={() => step(-1)}>
            <Icon name="cl" />
          </button>
          <div className="pg-title">
            <h2 className="wf-serif">{title}</h2>
            <span className="tiny muted">{summary}</span>
          </div>
          <button type="button" className="pill" onClick={() => setAnchor(new Date())}>
            {month ? 'This month' : 'This week'}
          </button>
          <button type="button" className="icon-btn meals-nav" aria-label={month ? 'Next month' : 'Next week'} onClick={() => step(1)}>
            <Icon name="cr" />
          </button>
        </div>
        <div className="pg-tools">
          {!month && (
            <div className="seg" role="group" aria-label="Dinner or all meals">
              {filterOpts.map(([key, label]) => (
                <button key={key} type="button" className={filter === key ? 'on' : ''} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          <button type="button" className="btn btn-ai pg-ai" onClick={() => (month ? setPlanningMonth(true) : setPlanning(true))}>
            <Icon name="spark" />
            {month ? 'Plan my month' : 'Plan my week'}
          </button>
          {!month && (
            <button type="button" className="pill" disabled={rerolling || pastDays >= 7} onClick={rerollUnlocked}>
              Reroll unlocked
            </button>
          )}
          <div className="seg" role="group" aria-label="Week or month">
            <button type="button" className={!month ? 'on' : ''} aria-pressed={!month} onClick={() => setView('week')}>
              Week
            </button>
            <button type="button" className={month ? 'on' : ''} aria-pressed={month} onClick={() => setView('month')}>
              Month
            </button>
          </div>
        </div>
      </div>
      {narrow && groceryButton}

      {error ? (
        <div className="pg-note" role="alert">
          <span>Couldn’t load the plan.</span>
          <button type="button" className="pill" onClick={refetch}>
            Try again
          </button>
        </div>
      ) : (
        <div className="meals-hint" role={rerollFailed ? 'alert' : undefined}>
          {rerollFailed
            ? 'Couldn’t reroll the unlocked picks. Try again.'
            : month
              ? 'Tap a night to open it or add one · drag a dinner onto another day to swap'
              : 'Tap a meal to open it · tap + to add one · drag a meal to another slot to swap'}
        </div>
      )}

      <div className={`pg-scroll${loading ? ' is-loading' : ''}`} onPointerDown={gridPointerDown} onClickCapture={gridClickCapture}>
        {month ? (
          <MealsMonthGrid
            cells={monthCells}
            month={monthStartD.getMonth()}
            dowLabels={dowLabels}
            bySlot={bySlot}
            today={today}
            onOpen={(entry, d) => openEntry(entry, d, 'dinner')}
            onAdd={(d) => openPicker(d, 'dinner')}
            onRemove={(date) => clearMeal(date, 'dinner')}
          />
        ) : narrow ? (
          <MealsDayList days={days} rows={rows} bySlot={bySlot} today={today} {...cellActions} />
        ) : (
          <MealsWeekGrid days={days} rows={rows} bySlot={bySlot} today={today} {...cellActions} />
        )}
      </div>

      {markingCooked && (
        <CookSheet
          defaultDate={markingCooked.date}
          onClose={() => setMarkingCooked(null)}
          onSave={async (input) => {
            await cookbookApi.cookEntry(markingCooked.id, input)
          }}
        />
      )}

      {dragLabel && (
        <div className="grid-drag-ghost" ref={ghostRef}>
          {dragLabel.emoji ? `${dragLabel.emoji} ` : ''}
          {dragLabel.title}
        </div>
      )}
    </div>
  )
}

