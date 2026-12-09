import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { cookbookApi, rowSet, useCookbookHome, type CookbookCard, type CookbookFilters, type CookbookRow, type PlanEntryKind } from '../lib/api'
import { MealsSwitch } from './components/MealsSwitch'
import { CookbookFilterRow, filtersFrom, hasFilters, withFilters } from './components/CookbookFilters'
import { CookbookHero } from './components/CookbookHero'
import { ShelfRow } from './components/ShelfRow'
import { AddTile, FreeTextPick, PickMarks, type PickCard } from './components/CookbookCards'
import { EditRowsModal, NewCollectionModal, Sheet, serverMessage } from './components/CookbookModals'
import { MenuItem, PopMenu, usePopover } from './components/PopMenu'
import { NewMealModal, NewRecipeModal } from './components/PickModals'
import { NON_COOKING } from './components/planEntry'
import { CookbookBrowseView } from './CookbookBrowse'
import '../styles/cookbook.css'

const CHEVRON_RIGHT = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 6l6 6-6 6" />
  </svg>
)

const BACK_ICON = (
  <span className="icon-btn" aria-hidden="true">
    <svg viewBox="0 0 24 24">
      <path d="M15 6l-6 6 6 6" />
    </svg>
  </span>
)

function AddMenu() {
  const navigate = useNavigate()
  const { open, setOpen, ref } = usePopover()
  return (
    <div className="pop-wrap" ref={ref}>
      <button type="button" className="icon-btn cb-add" aria-label="Add a recipe or meal" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
      {open && (
        <PopMenu label="Add" align="right">
          <MenuItem onSelect={() => navigate('/meals/recipe/new')}>New recipe</MenuItem>
          <MenuItem onSelect={() => navigate('/meals/build')}>New meal</MenuItem>
        </PopMenu>
      )}
    </div>
  )
}

// Pick mode: the same shelves with no hero and no editing; cards hand themselves back.
// `only: 'recipes'` holds every row, search and filter to recipes (a recipe slot can't take a meal).
interface HomePick {
  title: string
  onBack: () => void
  onPick: PickCard
  extras: ReactNode
  onFreeText?: (title: string) => void
  backLabel: string
  only?: 'recipes'
  hideRow?: (r: CookbookRow) => boolean
}

// The Cookbook home: tonight's hero, then a shelf per row in the household's order.
// Filters live in the URL and narrow every row server-side.
export function Cookbook() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  return (
    <CookbookHomeView
      params={params}
      setParams={(p) => setParams(p, { replace: true })}
      onBrowse={(p) => navigate(`/meals/cookbook/browse?${p.toString()}`)}
      onToTry={() => navigate('/meals/cookbook/to-try')}
    />
  )
}

// The home's body, wired by its caller: the routed page keeps filters in the URL, the Plan's
// picker keeps them in its own state.
function CookbookHomeView({
  params,
  setParams,
  onBrowse,
  onToTry,
  pick,
}: {
  params: URLSearchParams
  setParams: (p: URLSearchParams) => void
  onBrowse: (p: URLSearchParams) => void
  onToTry: () => void
  pick?: HomePick
}) {
  const navigate = useNavigate()
  const filters = pick?.only ? { ...filtersFrom(params), type: pick.only } : filtersFrom(params)
  const { data, loading, error, stale } = useCookbookHome(filters)
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState(false)
  const [creating, setCreating] = useState(false)
  const [adding, setAdding] = useState<{ id: string; name: string } | null>(null)

  const setFilters = (f: CookbookFilters) => setParams(withFilters(params, f))
  const browse = (set: string, extra?: Record<string, string>) => onBrowse(withFilters(new URLSearchParams({ set, ...extra }), filters))
  if (adding) return <CookbookCollectPicker collectionId={adding.id} name={adding.name} onClose={() => setAdding(null)} />
  const allSet = pick?.only ?? (filters.type === 'meals' ? 'meals' : filters.type === 'recipes' ? 'recipes' : 'all')
  const searchOf = allSet === 'all' ? 'recipes and meals' : allSet

  const filtered = hasFilters(pick?.only ? { ...filters, type: undefined } : filters)
  const rows = (data?.rows ?? []).filter((r) => !pick?.hideRow?.(r) && !(pick?.only && r.kind === 'meals'))
  const hidden = (data?.rowOptions ?? []).filter((r) => r.hidden)
  const emptyBook = !!data && rows.length === 0 && (!!pick || !data.hero) && !filtered

  const rowView = (r: CookbookRow) => (
    <ShelfRow
      key={r.key}
      kind={r.kind}
      title={r.title}
      count={r.count}
      items={r.items}
      onPick={pick?.onPick}
      // The To try page plans and keeps; a picker only needs the shelf as a grid.
      onSeeAll={() => (r.key === 'to_try' && !pick ? onToTry() : browse(rowSet(r.key)))}
      empty={r.kind === 'collection' ? <p className="muted tiny shelf-empty">Nothing in here yet.</p> : null}
      end={!pick && r.kind === 'collection' && r.collectionId ? <AddTile label="Add to collection" onClick={() => setAdding({ id: r.collectionId!, name: r.title })} /> : null}
    />
  )

  const searchForm = (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault()
        if (search.trim()) browse(allSet, { q: search.trim() })
      }}
    >
      <input
        type="search"
        className="cb-search"
        aria-label={`Search ${searchOf}`}
        placeholder={allSet === 'all' ? 'Search recipes and meals' : allSet === 'meals' ? 'Search meals by name or dish' : 'Search recipes by name or tag'}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
    </form>
  )

  return (
    <div className={`cb-page${pick ? ' cb-picking' : ''}${stale ? ' is-stale' : ''}`} aria-busy={stale}>
      {pick ? (
        <header className="cb-browse-top">
          <div className="cb-pick-title">
            <button type="button" className="cb-back" aria-label={`Back to ${pick.backLabel}`} onClick={pick.onBack}>
              {BACK_ICON}
            </button>
            <h1 className="wf-serif cb-pick-h">{pick.title}</h1>
          </div>
          {searchForm}
        </header>
      ) : (
        <header className="cb-top">
          <h1 className="wf-serif cb-top-t">Cookbook</h1>
          <MealsSwitch current="cookbook" />
          <div className="cb-top-end">
            {searchForm}
            <AddMenu />
          </div>
        </header>
      )}

      {pick?.extras}
      {pick?.onFreeText && search.trim() && (
        <div className="cb-pick-extras">
          <FreeTextPick text={search.trim()} onPick={pick.onFreeText} />
        </div>
      )}

      {!emptyBook && (
        <CookbookFilterRow filters={filters} options={data?.filterOptions} onChange={setFilters} showType={!pick?.only}>
          <button type="button" className="pill" onClick={() => browse(allSet)}>
            Browse all
            {CHEVRON_RIGHT}
          </button>
          {!pick && (
            <button type="button" className="pill" disabled={!data} onClick={() => setEditing(true)}>
              Edit rows
            </button>
          )}
        </CookbookFilterRow>
      )}

      {error && <p className="muted cb-note">{data ? 'Couldn’t refresh the Cookbook. Showing what loaded last.' : 'Couldn’t load the Cookbook. Try again in a moment.'}</p>}
      {loading && !data && <p className="muted cb-note">Loading…</p>}

      {!pick && data && (data.hero || !!data.week?.length) && <CookbookHero hero={data.hero} week={data.week} today={data.today} />}

      {emptyBook && (
        <div className="card cb-empty">
          <div className="cb-empty-e" aria-hidden="true">🍳</div>
          <h2 className="wf-serif">Your cookbook is empty</h2>
          <p className="muted">Add a recipe and it shows up here, in the planner, on the grocery list and in Cook mode.</p>
          {!pick && (
            <button type="button" className="btn btn-primary" onClick={() => navigate('/meals/recipe/new')}>
              ＋ New recipe
            </button>
          )}
        </div>
      )}

      {data && rows.length === 0 && filtered && (
        <div className="cb-empty-filter">
          <p className="muted">Nothing matches these filters.</p>
          <button type="button" className="btn btn-ghost" onClick={() => setFilters({})}>
            Clear filters
          </button>
        </div>
      )}

      {rows.map(rowView)}

      {!pick && data && !emptyBook && (
        <div className="cb-foot">
          <p className="tiny muted">{hidden.length > 0 ? `Hidden rows: ${hidden.map((r) => r.title).join(' · ')}` : ''}</p>
          <button type="button" className="pill" onClick={() => setCreating(true)}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            New collection
          </button>
        </div>
      )}

      {editing && data && <EditRowsModal rows={data.rowOptions} onClose={() => setEditing(false)} />}
      {creating && <NewCollectionModal onClose={() => setCreating(false)} />}
    </div>
  )
}

export type Placeholder = 'eating_out' | 'leftovers' | 'try_new'

const PLACEHOLDERS: Array<{ kind: Placeholder; sub: string }> = [
  { kind: 'eating_out', sub: 'No cooking tonight' },
  { kind: 'leftovers', sub: 'Finish up a previous meal' },
  { kind: 'try_new', sub: 'Cook a brand-new dish' },
]

// The one optional line each placeholder night asks for; it shows on the night's card.
const ASK: Record<Placeholder, { label: string; hint: string }> = {
  eating_out: { label: 'Where are you eating?', hint: 'Monk’s Café' },
  leftovers: { label: 'What’s left over?', hint: 'Sunday’s chili' },
  try_new: { label: 'What do you want to try?', hint: 'Shakshuka' },
}

function PlaceholderSheet({
  kind,
  night,
  initial,
  onAdd,
  onClose,
}: {
  kind: Placeholder
  night: string
  initial: string
  onAdd: (detail: string | null) => Promise<void> | void
  onClose: () => void
}) {
  const ask = ASK[kind]
  const [value, setValue] = useState(initial)
  const [saving, setSaving] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    try {
      await onAdd(value.trim() || null)
    } finally {
      setSaving(false)
    }
  }
  return (
    <Sheet title={`${NON_COOKING[kind].title} · ${night}`} onClose={onClose}>
      <form onSubmit={submit}>
        <label className="field">
          <span>{ask.label}</span>
          <input value={value} onChange={(e) => setValue(e.target.value)} placeholder={ask.hint} autoFocus maxLength={200} />
        </label>
        <p className="tiny muted">Optional. It shows on the night’s card.</p>
        <div className="cb-sheet-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>Add to plan</button>
        </div>
      </form>
    </Sheet>
  )
}

// What a picked card or a recipe / meal made in the picker carries back, for a caller (the
// planners) that builds a card rather than writing the night.
export interface PickedDish {
  title: string
  emoji: string | null
  minutes: number | null
  servings?: number | null
}

// The Cookbook in pick mode, as one screen: its home, or the browse grid a shelf or search opens.
// Nothing here navigates; a picked card comes back through `onPick` and the caller closes it.
function PickFrame({
  title,
  backLabel,
  initialFilters,
  only,
  onPick,
  extras,
  onFreeText,
  hideRow,
  marks = null,
  browseBar,
  hideSet,
  onClose,
}: {
  title: string
  backLabel: string
  initialFilters?: CookbookFilters
  only?: 'recipes'
  onPick: PickCard
  extras: ReactNode
  onFreeText?: (title: string) => void
  hideRow?: (r: CookbookRow) => boolean
  marks?: ((card: CookbookCard) => string | null) | null
  browseBar?: ReactNode
  hideSet?: string
  onClose: () => void
}) {
  const [homeParams, setHomeParams] = useState(() => withFilters(new URLSearchParams(), initialFilters ?? {}))
  const [browseParams, setBrowseParams] = useState<URLSearchParams | null>(null)
  return <PickMarks.Provider value={marks}>{browseParams ? (
    <CookbookBrowseView
      params={browseParams}
      setParams={setBrowseParams}
      onSet={setBrowseParams}
      onBack={(f) => {
        setHomeParams(withFilters(homeParams, f))
        setBrowseParams(null)
      }}
      backLabel={title}
      onPick={onPick}
      onFreeText={onFreeText}
      only={only}
      bar={browseBar}
      hideSet={hideSet}
    />
  ) : (
    <CookbookHomeView
      params={homeParams}
      setParams={setHomeParams}
      onBrowse={setBrowseParams}
      onToTry={() => setBrowseParams(new URLSearchParams({ set: 'shelf:to_try' }))}
      pick={{ title, onBack: onClose, onPick, extras, onFreeText, backLabel, only, hideRow }}
    />
  )}</PickMarks.Provider>
}

// Filling a collection: the Cookbook, so another collection, a shelf or a search is one tap away.
// Each tap adds at once (no selection to carry between views); what's in is marked ✓ Added.
export function CookbookCollectPicker({ collectionId, name, onClose }: { collectionId: string; name: string; onClose: () => void }) {
  const key = (c: { type: string; id: string }) => `${c.type}:${c.id}`
  const [inside, setInside] = useState<Set<string>>(new Set())
  const [lookupFailed, setLookupFailed] = useState(false)
  const [adding, setAdding] = useState<Set<string>>(new Set())
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null)
  useEffect(() => {
    let alive = true
    cookbookApi
      .collection(collectionId)
      .then((d) => alive && setInside(new Set([...d.recipes.map(key), ...d.meals.map(key)])))
      .catch(() => alive && setLookupFailed(true))
    return () => {
      alive = false
    }
  }, [collectionId])

  async function add(card: CookbookCard) {
    const k = key(card)
    if (inside.has(k) || adding.has(k)) return
    setAdding((s) => new Set(s).add(k))
    try {
      await cookbookApi.addToCollection(collectionId, card.type === 'meal' ? { mealIds: [card.id] } : { recipeIds: [card.id] })
      setInside((s) => new Set(s).add(k))
      setNote({ text: `Added ${card.title}`, error: false })
    } catch (err) {
      setNote({ text: serverMessage(err, `Couldn’t add ${card.title} to ${name}.`), error: true })
    } finally {
      setAdding((s) => {
        const next = new Set(s)
        next.delete(k)
        return next
      })
    }
  }

  const extras = (
    <div className="cb-pick-extras cb-collect-bar">
      <span className="tiny muted" role={note?.error ? 'alert' : 'status'}>
        {note?.text ?? (lookupFailed ? `Couldn’t check what’s already in ${name}, so nothing is shown as added.` : `Tap a recipe or meal to add it to ${name}.`)}
      </span>
      <span className="cb-pick-new">
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Done
        </button>
      </span>
    </div>
  )
  const title = `Add to ${name}`
  return (
    <div className="cb-collect" role="dialog" aria-label={title}>
      <PickFrame
        title={title}
        backLabel={name}
        onPick={(card) => void add(card)}
        extras={extras}
        hideRow={(r) => r.collectionId === collectionId}
        hideSet={`collection:${collectionId}`}
        browseBar={extras}
        marks={(card) => (inside.has(key(card)) ? '✓ Added' : adding.has(key(card)) ? 'Adding…' : null)}
        onClose={onClose}
      />
    </div>
  )
}

// A recipe for one slot (Swap once, a Meal Builder dish): the Cookbook held to recipes, with
// New recipe. No meals and none of a night's placeholders: the slot takes a recipe.
export function CookbookRecipePicker({
  title,
  backLabel = 'the meal',
  onPick,
  onClose,
}: {
  title: string
  backLabel?: string
  onPick: (recipeId: string) => void
  onClose: () => void
}) {
  const [creating, setCreating] = useState(false)
  const extras = (
    <div className="cb-pick-extras">
      <span className="cb-pick-new">
        <button type="button" className="pill" onClick={() => setCreating(true)}>
          ＋ New recipe
        </button>
      </span>
    </div>
  )
  return (
    <>
      <PickFrame
        title={title}
        backLabel={backLabel}
        only="recipes"
        initialFilters={{ type: 'recipes' }}
        onPick={(card) => card.type === 'recipe' && onPick(card.id)}
        extras={extras}
        onClose={onClose}
      />
      {creating && <NewRecipeModal onClose={() => setCreating(false)} onSaved={(r) => onPick(r.id)} />}
    </>
  )
}

// The Plan's day picker: the Cookbook home and its browse grid in pick mode, plus the
// nights that need no recipe and New recipe / New meal for this night. Nothing here
// navigates; every choice comes back through a callback and the caller closes it.
// `current` is the night being changed, so a placeholder of the same kind starts from its line.
// The Plan and Weekly Planning both open this, so a night is planned the same way from either.
export function CookbookPicker({
  title,
  night,
  current,
  initialFilters,
  onPickRecipe,
  onPickMeal,
  onPlaceholder,
  onFreeText,
  onClear,
  onClose,
  backLabel = 'Plan',
}: {
  title: string
  night: string
  current?: { kind: PlanEntryKind; detail: string | null } | null
  initialFilters?: CookbookFilters
  onPickRecipe: (recipeId: string, dish: PickedDish) => void
  onPickMeal: (mealId: string, dish: PickedDish) => void
  onPlaceholder: (kind: Placeholder, detail: string | null) => Promise<void> | void
  // What was typed in the search, planned as a night with no recipe.
  onFreeText: (title: string) => void
  // Shown only when the night already has something.
  onClear?: () => void
  onClose: () => void
  backLabel?: string
}) {
  const [creating, setCreating] = useState<'recipe' | 'meal' | null>(null)
  const [asking, setAsking] = useState<Placeholder | null>(null)
  const onPick: PickCard = (card) =>
    card.type === 'meal'
      ? onPickMeal(card.id, { title: card.title, emoji: null, minutes: card.totalMinutes })
      : onPickRecipe(card.id, { title: card.title, emoji: card.emoji, minutes: card.totalMinutes })

  const extras = (
    <div className="cb-pick-extras" role="group" aria-label="Other ways to fill this night">
      {PLACEHOLDERS.map(({ kind, sub }) => (
        <button key={kind} type="button" className="cb-pick-extra" onClick={() => setAsking(kind)}>
          <span className="cb-pick-extra-e" aria-hidden="true">
            {NON_COOKING[kind].emoji}
          </span>
          <span className="cb-pick-extra-t">
            <strong>{NON_COOKING[kind].title}</strong>
            <span className="tiny muted">{sub}</span>
          </span>
        </button>
      ))}
      <span className="cb-pick-new">
        <button type="button" className="pill" onClick={() => setCreating('recipe')}>
          ＋ New recipe
        </button>
        <button type="button" className="pill" onClick={() => setCreating('meal')}>
          ＋ New meal
        </button>
        {onClear && (
          <button type="button" className="btn btn-ghost" onClick={onClear}>
            Clear this night
          </button>
        )}
      </span>
    </div>
  )

  return (
    <>
      <PickFrame title={title} backLabel={backLabel} initialFilters={initialFilters} onPick={onPick} extras={extras} onFreeText={onFreeText} onClose={onClose} />
      {creating === 'recipe' && <NewRecipeModal onClose={() => setCreating(null)} onSaved={(r) => onPickRecipe(r.id, { title: r.title, emoji: r.emoji, minutes: r.cookTimeMinutes ?? null })} />}
      {creating === 'meal' && <NewMealModal useLabel="Use this meal" onClose={() => setCreating(null)} onUse={(m) => onPickMeal(m.id, { title: m.name, emoji: null, minutes: m.totalMinutes ?? null, servings: m.servings })} />}
      {asking && (
        <PlaceholderSheet
          kind={asking}
          night={night}
          initial={current?.kind === asking ? (current.detail ?? '') : ''}
          onAdd={(detail) => onPlaceholder(asking, detail)}
          onClose={() => setAsking(null)}
        />
      )}
    </>
  )
}
