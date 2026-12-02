import { useMemo, type ReactNode } from 'react'
import { useRecipes, type CookbookFilters, type CookbookType } from '../../lib/api'
import { PillMenu } from './PopMenu'

// The Cookbook filters live in the URL (type, course, cuisine, tag, minTaste) so the home,
// the browse grid and a pasted link all agree on what is being narrowed.
const FILTER_KEYS = ['type', 'course', 'cuisine', 'tag', 'minTaste'] as const

export function filtersFrom(p: URLSearchParams): CookbookFilters {
  const type = p.get('type')
  const minTaste = Number(p.get('minTaste'))
  return {
    type: type === 'recipes' || type === 'meals' ? type : undefined,
    course: p.get('course') || undefined,
    cuisine: p.get('cuisine') || undefined,
    tag: p.get('tag') || undefined,
    minTaste: minTaste > 0 ? minTaste : undefined,
  }
}

export function hasFilters(f: CookbookFilters): boolean {
  return !!(f.type || f.course || f.cuisine || f.tag || f.minTaste)
}

// A copy of `p` with the filter keys replaced by `f` (other keys, such as set or q, kept).
export function withFilters(p: URLSearchParams, f: CookbookFilters): URLSearchParams {
  const next = new URLSearchParams(p)
  for (const k of FILTER_KEYS) next.delete(k)
  for (const k of FILTER_KEYS) {
    const v = f[k]
    if (v !== undefined && v !== '' && v !== 'everything') next.set(k, String(v))
  }
  return next
}

export function filterQuery(f: CookbookFilters): string {
  const s = withFilters(new URLSearchParams(), f).toString()
  return s ? `?${s}` : ''
}

const COURSES = [
  { value: 'main', label: 'Main' },
  { value: 'side', label: 'Side' },
  { value: 'dessert', label: 'Dessert' },
  { value: 'snack', label: 'Snack' },
]
const RATINGS = [
  { value: '3', label: '★ 3+' },
  { value: '4', label: '★ 4+' },
  { value: '5', label: '★ 5' },
]

function distinctSorted(values: Array<string | null | undefined>): Array<{ value: string; label: string }> {
  const byKey = new Map<string, string>()
  for (const v of values) if (v && !byKey.has(v.toLowerCase())) byKey.set(v.toLowerCase(), v)
  return [...byKey.values()].sort((a, b) => a.localeCompare(b)).map((v) => ({ value: v, label: v }))
}

// The household's own cuisines and tags, read off the recipe library.
function useFilterOptions() {
  const { recipes } = useRecipes()
  return useMemo(
    () => ({
      cuisines: distinctSorted(recipes.map((r) => r.cuisine)),
      tags: distinctSorted(recipes.flatMap((r) => r.tags ?? [])),
    }),
    [recipes],
  )
}

export function CookbookFilterRow({
  filters,
  onChange,
  showType = true,
  children,
}: {
  filters: CookbookFilters
  onChange: (f: CookbookFilters) => void
  showType?: boolean
  children?: ReactNode
}) {
  const { cuisines, tags } = useFilterOptions()
  const set = (patch: Partial<CookbookFilters>) => onChange({ ...filters, ...patch })
  const type: CookbookType = filters.type ?? 'everything'
  const TYPES: Array<[CookbookType, string]> = [['everything', 'Everything'], ['recipes', 'Recipes'], ['meals', 'Meals']]
  return (
    <div className="cb-filters">
      {showType && (
        <div className="seg" role="group" aria-label="Show">
          {TYPES.map(([v, l]) => (
            <button key={v} type="button" className={type === v ? 'on' : ''} aria-pressed={type === v} onClick={() => set({ type: v === 'everything' ? undefined : v })}>
              {l}
            </button>
          ))}
        </div>
      )}
      <PillMenu label="Course" value={filters.course} options={COURSES} anyLabel="Any course" onChange={(v) => set({ course: v })} />
      <PillMenu label="Cuisine" value={filters.cuisine} options={cuisines} anyLabel="Any cuisine" onChange={(v) => set({ cuisine: v })} />
      <PillMenu label="Tag" value={filters.tag} options={tags} anyLabel="Any tag" onChange={(v) => set({ tag: v })} />
      <PillMenu
        label="Rating"
        value={filters.minTaste ? String(filters.minTaste) : undefined}
        options={RATINGS}
        anyLabel="Any rating"
        onChange={(v) => set({ minTaste: v ? Number(v) : undefined })}
      />
      {children && <span className="cb-filters-end">{children}</span>}
    </div>
  )
}
