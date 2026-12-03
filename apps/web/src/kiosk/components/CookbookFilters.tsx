import { useState, type ReactNode } from 'react'
import type { CookbookFilterOptions, CookbookFilters, CookbookType } from '../../lib/api'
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

const RATINGS = [
  { value: '3', label: '★ 3+' },
  { value: '4', label: '★ 4+' },
  { value: '5', label: '★ 5' },
]

const asOptions = (values: string[] | undefined, label: (v: string) => string = (v) => v) => (values ?? []).map((v) => ({ value: v, label: label(v) }))
const courseLabel = (c: string) => c.charAt(0).toUpperCase() + c.slice(1)

export function CookbookFilterRow({
  filters,
  options,
  onChange,
  showType = true,
  children,
}: {
  filters: CookbookFilters
  // The server's list for the whole library; undefined while a request is in flight.
  options: CookbookFilterOptions | undefined
  onChange: (f: CookbookFilters) => void
  showType?: boolean
  children?: ReactNode
}) {
  // Held across loads so an open menu keeps its values while the next filter is fetched.
  const [kept, setKept] = useState(options)
  if (options && options !== kept) setKept(options)
  const opts = options ?? kept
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
      <PillMenu label="Course" value={filters.course} options={asOptions(opts?.courses, courseLabel)} anyLabel="Any course" onChange={(v) => set({ course: v })} />
      <PillMenu label="Cuisine" value={filters.cuisine} options={asOptions(opts?.cuisines)} anyLabel="Any cuisine" onChange={(v) => set({ cuisine: v })} />
      <PillMenu label="Tag" value={filters.tag} options={asOptions(opts?.tags)} anyLabel="Any tag" onChange={(v) => set({ tag: v })} />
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
