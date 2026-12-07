import { useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { rowSet, useCookbookHome, type CookbookFilters, type CookbookRow } from '../lib/api'
import { MealsSwitch } from './components/MealsSwitch'
import { CookbookFilterRow, filtersFrom, hasFilters, withFilters } from './components/CookbookFilters'
import { CookbookHero } from './components/CookbookHero'
import { ShelfRow } from './components/ShelfRow'
import { AddTile, type PickCard } from './components/CookbookCards'
import { AddToCollectionModal, EditRowsModal, NewCollectionModal } from './components/CookbookModals'
import { MenuItem, PopMenu, usePopover } from './components/PopMenu'
import { NewMealModal, NewRecipeModal } from './components/RecipeBrowser'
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
interface HomePick {
  title: string
  onBack: () => void
  onPick: PickCard
  extras: ReactNode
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
  const filters = filtersFrom(params)
  const { data, loading, error, stale } = useCookbookHome(filters)
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState(false)
  const [creating, setCreating] = useState(false)
  const [adding, setAdding] = useState<{ id: string; name: string } | null>(null)

  const setFilters = (f: CookbookFilters) => setParams(withFilters(params, f))
  const browse = (set: string, extra?: Record<string, string>) => onBrowse(withFilters(new URLSearchParams({ set, ...extra }), filters))
  const allSet = filters.type === 'meals' ? 'meals' : 'recipes'

  const filtered = hasFilters(filters)
  const rows = data?.rows ?? []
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
        aria-label={`Search ${allSet}`}
        placeholder={allSet === 'meals' ? 'Search meals by name or dish' : 'Search recipes by name or tag'}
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
            <button type="button" className="cb-back" aria-label="Back to Plan" onClick={pick.onBack}>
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

      {!emptyBook && (
        <CookbookFilterRow filters={filters} options={data?.filterOptions} onChange={setFilters}>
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
      {adding && <AddToCollectionModal collectionId={adding.id} name={adding.name} onClose={() => setAdding(null)} />}
    </div>
  )
}

const PLACEHOLDERS: Array<{ kind: keyof typeof NON_COOKING; sub: string }> = [
  { kind: 'eating_out', sub: 'No cooking tonight' },
  { kind: 'leftovers', sub: 'Finish up a previous meal' },
  { kind: 'try_new', sub: 'Cook a brand-new dish' },
]

// The Plan's day picker: the Cookbook home and its browse grid in pick mode, plus the
// nights that need no recipe and New recipe / New meal for this night. Nothing here
// navigates; every choice comes back through a callback and the caller closes it.
export function CookbookPicker({
  title,
  initialFilters,
  onPickRecipe,
  onPickMeal,
  onPlaceholder,
  onClose,
}: {
  title: string
  initialFilters?: CookbookFilters
  onPickRecipe: (recipeId: string) => void
  onPickMeal: (mealId: string) => void
  onPlaceholder: (title: string) => void
  onClose: () => void
}) {
  const [homeParams, setHomeParams] = useState(() => withFilters(new URLSearchParams(), initialFilters ?? {}))
  const [browseParams, setBrowseParams] = useState<URLSearchParams | null>(null)
  const [creating, setCreating] = useState<'recipe' | 'meal' | null>(null)
  const onPick: PickCard = (card) => (card.type === 'meal' ? onPickMeal(card.id) : onPickRecipe(card.id))

  const extras = (
    <div className="cb-pick-extras" role="group" aria-label="Other ways to fill this night">
      {PLACEHOLDERS.map(({ kind, sub }) => (
        <button key={kind} type="button" className="cb-pick-extra" onClick={() => onPlaceholder(NON_COOKING[kind].title)}>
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
      </span>
    </div>
  )

  return (
    <>
      {browseParams ? (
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
        />
      ) : (
        <CookbookHomeView
          params={homeParams}
          setParams={setHomeParams}
          onBrowse={setBrowseParams}
          onToTry={() => setBrowseParams(new URLSearchParams({ set: 'shelf:to_try' }))}
          pick={{ title, onBack: onClose, onPick, extras }}
        />
      )}
      {creating === 'recipe' && <NewRecipeModal onClose={() => setCreating(null)} onSaved={(r) => onPickRecipe(r.id)} />}
      {creating === 'meal' && <NewMealModal useLabel="Use this meal" onClose={() => setCreating(null)} onUse={(m) => onPickMeal(m.id)} />}
    </>
  )
}
