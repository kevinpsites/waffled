// Pick one value from a long list: a search field over an always-open, bounded list, for
// sheets where a native <select> would be a giant unsearchable menu. Inline rather than a
// popover so it never clips inside a modal card and stays easy to tap on the kiosk.
import { useEffect, useId, useState } from 'react'
import { CHECK } from './CheckGlyph'
import '../../styles/search-picker.css'

export interface SearchPickerOption {
  value: string
  label: string
}

// Not searching: the pinned choice first, then the rest as given. Searching: only the
// matches (case-insensitive), the ones that start with the query first.
export function searchPickerOptions(options: SearchPickerOption[], query: string, pinned: string): SearchPickerOption[] {
  const q = query.trim().toLowerCase()
  if (!q) {
    const chosen = options.filter((o) => o.value === pinned)
    return [...chosen, ...options.filter((o) => o.value !== pinned)]
  }
  const matches = options.filter((o) => o.label.toLowerCase().includes(q))
  return [...matches.filter((o) => o.label.toLowerCase().startsWith(q)), ...matches.filter((o) => !o.label.toLowerCase().startsWith(q))]
}

export function SearchPicker({
  label,
  noun,
  options,
  value,
  onChange,
}: {
  label: string
  /** Plural, for the placeholder and empty states: "tags" → "No tags match ‘x’". */
  noun: string
  /** `null` while loading. */
  options: SearchPickerOption[] | null
  value: string
  onChange: (value: string) => void
}) {
  const id = useId()
  const [query, setQuery] = useState('')
  const [hi, setHi] = useState(0)
  // The choice the picker opened on stays first; a tap doesn't jump its row to the top.
  const [pinned] = useState(value)
  const shown = options ? searchPickerOptions(options, query, pinned) : []
  const current = options?.find((o) => o.value === value)?.label ?? value
  const active = Math.min(hi, shown.length - 1)
  const optId = (i: number) => `${id}-o${i}`

  useEffect(() => {
    document.getElementById(`${id}-o${active}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [id, active])

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHi(Math.min(active + 1, shown.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHi(Math.max(active - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (shown[active]) onChange(shown[active].value)
    } else if (e.key === 'Escape' && query) {
      // Only swallow the Esc that clears the search; an empty field lets the sheet close.
      e.stopPropagation()
      setQuery('')
      setHi(0)
    }
  }

  return (
    <div className="sp">
      <div className="sp-head">
        <span className="sp-label">{label}</span>
        {value && <span className="sp-current">{current}</span>}
      </div>
      <input
        type="search"
        className="sp-input"
        role="combobox"
        aria-label={label}
        aria-expanded="true"
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={shown.length ? optId(active) : undefined}
        placeholder={`Search ${noun}`}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setHi(0)
        }}
        onKeyDown={onKeyDown}
      />
      <div className="sp-list" role="listbox" id={`${id}-list`} aria-label={label}>
        {shown.map((o, i) => {
          const on = o.value === value
          return (
            <div
              key={o.value}
              id={optId(i)}
              role="option"
              aria-selected={on}
              className={`sp-opt${i === active ? ' hi' : ''}${on ? ' on' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setHi(i)}
              onClick={() => onChange(o.value)}
            >
              <span className="sp-check" aria-hidden="true">{on && CHECK}</span>
              <span className="sp-opt-t">{o.label}</span>
            </div>
          )
        })}
        {!options && <p className="sp-empty">Loading…</p>}
        {options && shown.length === 0 && <p className="sp-empty">{query.trim() ? `No ${noun} match ‘${query.trim()}’` : `No ${noun} yet`}</p>}
      </div>
    </div>
  )
}
