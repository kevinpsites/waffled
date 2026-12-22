import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { rowSet, useCookbookBrowse, useCookbookHome, type CookbookBrowse as Browse, type CookbookFilters, type CookbookSort } from '../lib/api'
import { CookbookFilterRow, filterQuery, filtersFrom, hasFilters, withFilters } from './components/CookbookFilters'
import { AddTile, CookbookCardTile, FreeTextPick, type PickCard } from './components/CookbookCards'
import { NewCollectionModal } from './components/CookbookModals'
import { CookbookCollectPicker } from './Cookbook'
import { CHEVRON_DOWN, MenuGroup, MenuItem, PillMenu, PopMenu, usePopover } from './components/PopMenu'
import '../styles/cookbook.css'

const SORTS: Array<{ value: CookbookSort; label: string }> = [
  { value: 'az', label: 'A to Z' },
  { value: 'cooked', label: 'Most cooked' },
  { value: 'recent', label: 'Recently cooked' },
  { value: 'quick', label: 'Quickest' },
]

function countLine(b: Browse): string {
  const noun = b.set === 'meals' ? 'meal' : b.set === 'all' || b.set.startsWith('collection:') ? 'item' : 'recipe'
  return `${b.count} ${noun}${b.count === 1 ? '' : 's'}`
}

// The title doubles as a menu of every set: all recipes, all meals, each smart shelf and
// each collection (hidden rows included), plus New collection (not while picking).
function SetMenu({ title, set, onPick, onNew, recipesOnly, hide }: { title: string; set: string; onPick: (set: string) => void; onNew?: () => void; recipesOnly?: boolean; hide?: string }) {
  const { open, setOpen, ref } = usePopover()
  const home = useCookbookHome({})
  const options = home.data?.rowOptions ?? []
  const counts = new Map((home.data?.rows ?? []).map((r) => [rowSet(r.key), r.count]))
  const pick = (s: string) => {
    setOpen(false)
    onPick(s)
  }
  const shelves = options.filter((o) => o.kind === 'shelf')
  const collections = options.filter((o) => o.kind === 'collection' && o.key !== hide)
  return (
    <div className="pop-wrap" ref={ref}>
      <h1 className="wf-serif">
        <button type="button" className="cb-title-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {title}
          {CHEVRON_DOWN}
        </button>
      </h1>
      {open && (
        <PopMenu label="Choose a set">
          {!recipesOnly && <MenuItem checked={set === 'all'} onSelect={() => pick('all')}>Recipes and meals</MenuItem>}
          <MenuItem checked={set === 'recipes'} onSelect={() => pick('recipes')}>All recipes</MenuItem>
          {!recipesOnly && <MenuItem checked={set === 'meals'} count={counts.get('meals')} onSelect={() => pick('meals')}>All meals</MenuItem>}
          {shelves.length > 0 && <MenuGroup label="Smart shelves" />}
          {shelves.map((o) => (
            <MenuItem key={o.key} checked={set === rowSet(o.key)} count={counts.get(rowSet(o.key))} onSelect={() => pick(rowSet(o.key))}>
              {o.title}
            </MenuItem>
          ))}
          {collections.length > 0 && <MenuGroup label="Your collections" />}
          {collections.map((o) => (
            <MenuItem key={o.key} checked={set === o.key} count={counts.get(o.key)} onSelect={() => pick(o.key)}>
              {o.title}
            </MenuItem>
          ))}
          {onNew && (
            <MenuItem
              onSelect={() => {
                setOpen(false)
                onNew()
              }}
            >
              ＋ New collection
            </MenuItem>
          )}
        </PopMenu>
      )}
    </div>
  )
}

// One set as a grid: All recipes, All meals, a smart shelf or a collection. The set, the
// search, the sort and the filters are all URL params, so the back button and links work.
export function CookbookBrowse() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  return (
    <CookbookBrowseView
      params={params}
      setParams={(p) => setParams(p, { replace: true })}
      onSet={(p) => navigate(`/meals/cookbook/browse?${p.toString()}`)}
      onBack={(f) => navigate(`/meals/cookbook${filterQuery(f)}`)}
    />
  )
}

// The grid's body, wired by its caller: the routed page keeps its state in the URL, the
// Plan's picker in its own state (with `onPick`, cards pick instead of opening).
export function CookbookBrowseView({
  params,
  setParams,
  onSet,
  onBack,
  backLabel = 'Cookbook',
  onPick,
  onFreeText,
  only,
  bar,
  hideSet,
}: {
  params: URLSearchParams
  setParams: (p: URLSearchParams) => void
  onSet: (p: URLSearchParams) => void
  onBack: (filters: CookbookFilters) => void
  backLabel?: string
  onPick?: PickCard
  onFreeText?: (title: string) => void
  // A recipe-only picker: every set is read as recipes, and All meals is not offered.
  only?: 'recipes'
  // A picker's own line under the header (Add to collection: what just happened, Done).
  bar?: ReactNode
  // A set the menu leaves out: the collection being filled.
  hideSet?: string
}) {
  const asked = params.get('set') || 'recipes'
  const set = only && (asked === 'meals' || asked === 'all') ? 'recipes' : asked
  const q = params.get('q') ?? ''
  const sortParam = params.get('sort') as CookbookSort | null
  const sort = SORTS.some((s) => s.value === sortParam) ? sortParam! : undefined
  const filters = only ? { ...filtersFrom(params), type: only } : filtersFrom(params)
  const { data, loading, error, stale } = useCookbookBrowse({ set, q: q || undefined, sort, ...filters })
  const [creating, setCreating] = useState(false)
  const [adding, setAdding] = useState(false)

  const [text, setText] = useState(q)
  // The debounce timer reads the params as they are when it fires, so a sort or filter
  // picked while typing isn't overwritten.
  const latest = useRef(params)
  latest.current = params
  useEffect(() => setText(q), [set]) // eslint-disable-line react-hooks/exhaustive-deps -- resync the box only when the URL params object changes
  useEffect(() => {
    if (text.trim() === q) return
    const t = setTimeout(() => {
      const next = new URLSearchParams(latest.current)
      if (text.trim()) next.set('q', text.trim())
      else next.delete('q')
      setParams(next)
    }, 250)
    return () => clearTimeout(t)
  }, [text]) // eslint-disable-line react-hooks/exhaustive-deps -- debounce on typing; params are read from latest.current

  const update = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next)
  }
  const setFilters = (f: CookbookFilters) => setParams(withFilters(params, f))
  const goSet = (s: string) => {
    setText('')
    onSet(withFilters(new URLSearchParams({ set: s }), filters))
  }

  const title = data?.title ?? (set === 'meals' ? 'All meals' : set === 'recipes' ? 'All recipes' : set === 'all' ? 'Recipes and meals' : '')
  const isCollection = set.startsWith('collection:')
  const collectionId = data?.collectionId ?? (isCollection ? set.slice(11) : null)
  const defaultSort = set === 'recipes' || set === 'meals' || set === 'all' ? 'az' : undefined
  const narrowed = !!q || hasFilters(filters)
  if (adding && collectionId) return <CookbookCollectPicker collectionId={collectionId} name={data?.title ?? 'collection'} onClose={() => setAdding(false)} />

  return (
    <div className={`cb-page${stale ? ' is-stale' : ''}`} aria-busy={stale}>
      <header className="cb-browse-top">
        <button type="button" className="cb-back" aria-label={`Back to ${backLabel}`} onClick={() => onBack(filters)}>
          <span className="icon-btn" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </span>
          {backLabel}
        </button>
        <input
          type="search"
          className="cb-search"
          aria-label={`Search ${title || 'this set'}`}
          placeholder={`Search ${title ? title.toLowerCase() : 'this set'}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </header>
      {bar}

      <div className="cb-browse-head">
        <div className="cb-browse-title">
          <span className="eyebrow">{data?.label ?? 'Browse'}</span>
          <SetMenu title={title} set={set} onPick={goSet} onNew={onPick ? undefined : () => setCreating(true)} recipesOnly={!!only} hide={hideSet} />
          {data && (
            <span className="cb-browse-sub tiny muted">
              <span>{countLine(data)}</span>
              {data.rule && <span>· {data.rule}</span>}
            </span>
          )}
        </div>
        <CookbookFilterRow filters={filters} options={data?.filterOptions} onChange={setFilters} showType={(isCollection || set === 'all') && !only}>
          <PillMenu
            label="Sort"
            value={sort ?? defaultSort}
            options={SORTS}
            align="right"
            anyLabel={defaultSort ? undefined : 'Shelf order'}
            onChange={(v) => update({ sort: v })}
          />
        </CookbookFilterRow>
      </div>

      {onFreeText && text.trim() && (
        <div className="cb-pick-extras">
          <FreeTextPick text={text.trim()} onPick={onFreeText} />
        </div>
      )}

      {error && <p className="muted cb-note">{data ? 'Couldn’t refresh this set. Showing what loaded last.' : 'Couldn’t load this set. It may have been deleted.'}</p>}
      {loading && !data && <p className="muted cb-note">Loading…</p>}

      {data && data.count === 0 && (
        <div className="cb-empty-filter">
          <p className="muted">{narrowed ? 'Nothing matches.' : isCollection ? `Nothing in ${data.title} yet.` : 'Nothing on this shelf yet.'}</p>
          {narrowed && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setText('')
                setParams(new URLSearchParams({ set }))
              }}
            >
              Clear search and filters
            </button>
          )}
        </div>
      )}

      {data && (data.count > 0 || isCollection) && (
        <div className="cb-grid">
          {data.items.map((c) => (
            <CookbookCardTile key={`${c.type}:${c.id}`} card={c} onPick={onPick} />
          ))}
          {!onPick && isCollection && collectionId && !narrowed && <AddTile label="Add to collection" onClick={() => setAdding(true)} />}
        </div>
      )}

      {creating && <NewCollectionModal onClose={() => setCreating(false)} onCreated={(c) => goSet(`collection:${c.id}`)} />}
    </div>
  )
}
