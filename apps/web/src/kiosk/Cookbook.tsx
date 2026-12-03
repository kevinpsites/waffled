import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { rowSet, useCookbookHome, type CookbookFilters, type CookbookRow } from '../lib/api'
import { MealsSwitch } from './components/MealsSwitch'
import { CookbookFilterRow, filtersFrom, hasFilters, withFilters } from './components/CookbookFilters'
import { CookbookHero } from './components/CookbookHero'
import { ShelfRow } from './components/ShelfRow'
import { AddTile } from './components/CookbookCards'
import { AddToCollectionModal, EditRowsModal, NewCollectionModal } from './components/CookbookModals'
import { MenuItem, PopMenu, usePopover } from './components/PopMenu'
import '../styles/cookbook.css'

const CHEVRON_RIGHT = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 6l6 6-6 6" />
  </svg>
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

// The Cookbook home: tonight's hero, then a shelf per row in the household's order.
// Filters live in the URL and narrow every row server-side.
export function Cookbook() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const filters = filtersFrom(params)
  const { data, loading, error, stale } = useCookbookHome(filters)
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState(false)
  const [creating, setCreating] = useState(false)
  const [adding, setAdding] = useState<{ id: string; name: string } | null>(null)

  const setFilters = (f: CookbookFilters) => setParams(withFilters(params, f), { replace: true })
  const browse = (set: string, extra?: Record<string, string>) => {
    const p = withFilters(new URLSearchParams({ set, ...extra }), filters)
    navigate(`/meals/cookbook/browse?${p.toString()}`)
  }
  const allSet = filters.type === 'meals' ? 'meals' : 'recipes'

  const filtered = hasFilters(filters)
  const rows = data?.rows ?? []
  const hidden = (data?.rowOptions ?? []).filter((r) => r.hidden)
  const emptyBook = !!data && rows.length === 0 && !data.hero && !filtered

  const rowView = (r: CookbookRow) => (
    <ShelfRow
      key={r.key}
      kind={r.kind}
      title={r.title}
      count={r.count}
      items={r.items}
      onSeeAll={() => (r.key === 'to_try' ? navigate('/meals/cookbook/to-try') : browse(rowSet(r.key)))}
      empty={r.kind === 'collection' ? <p className="muted tiny shelf-empty">Nothing in here yet.</p> : null}
      end={r.kind === 'collection' && r.collectionId ? <AddTile label="Add to collection" onClick={() => setAdding({ id: r.collectionId!, name: r.title })} /> : null}
    />
  )

  return (
    <div className={`cb-page${stale ? ' is-stale' : ''}`} aria-busy={stale}>
      <header className="cb-top">
        <h1 className="wf-serif cb-top-t">Cookbook</h1>
        <MealsSwitch current="cookbook" />
        <div className="cb-top-end">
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
          <AddMenu />
        </div>
      </header>

      {!emptyBook && (
        <CookbookFilterRow filters={filters} options={data?.filterOptions} onChange={setFilters}>
          <button type="button" className="pill" onClick={() => browse(allSet)}>
            Browse all
            {CHEVRON_RIGHT}
          </button>
          <button type="button" className="pill" disabled={!data} onClick={() => setEditing(true)}>
            Edit rows
          </button>
        </CookbookFilterRow>
      )}

      {error && <p className="muted cb-note">{data ? 'Couldn’t refresh the Cookbook. Showing what loaded last.' : 'Couldn’t load the Cookbook. Try again in a moment.'}</p>}
      {loading && !data && <p className="muted cb-note">Loading…</p>}

      {data?.hero && <CookbookHero hero={data.hero} />}

      {emptyBook && (
        <div className="card cb-empty">
          <div className="cb-empty-e" aria-hidden="true">🍳</div>
          <h2 className="wf-serif">Your cookbook is empty</h2>
          <p className="muted">Add a recipe and it shows up here, in the planner, on the grocery list and in Cook mode.</p>
          <button type="button" className="btn btn-primary" onClick={() => navigate('/meals/recipe/new')}>
            ＋ New recipe
          </button>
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

      {data && !emptyBook && (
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
