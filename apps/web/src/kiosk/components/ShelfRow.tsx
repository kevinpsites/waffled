import { useId, useRef, type ReactNode } from 'react'
import type { CookbookCard, CookbookRowKind } from '../../lib/api'
import { CookbookCardTile, type PickCard } from './CookbookCards'

// One horizontal shelf: an eyebrow naming the kind of row, a serif title, "See all N",
// and cards that scroll sideways (trackpad, touch, or the arrow buttons on pointer devices).
const EYEBROW: Record<CookbookRowKind, string> = {
  shelf: 'Smart shelf',
  meals: 'Meal templates',
  collection: 'Your collection',
}

const ARROW = (d: string) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} />
  </svg>
)

// Without a kind there is no eyebrow; `action` replaces See all, and `children` are
// extra tiles (the recipe page's tag pairings) drawn after the cards.
export function ShelfRow({
  kind,
  title,
  count = 0,
  items = [],
  onSeeAll,
  action,
  empty,
  end,
  onPick,
  children,
}: {
  kind?: CookbookRowKind
  title: string
  count?: number
  items?: CookbookCard[]
  onSeeAll?: () => void
  action?: ReactNode
  empty?: ReactNode
  end?: ReactNode
  onPick?: PickCard
  children?: ReactNode
}) {
  const id = useId()
  const track = useRef<HTMLDivElement>(null)
  const scroll = (dir: 1 | -1) => {
    const el = track.current
    if (!el) return
    el.scrollBy({ left: dir * Math.max(el.clientWidth * 0.85, 400), behavior: 'smooth' })
  }
  return (
    <section className="shelf-row" aria-labelledby={id}>
      <div className="shelf-h">
        <div className="shelf-h-t">
          {kind && <span className="eyebrow">{EYEBROW[kind]}</span>}
          <h2 id={id} className="wf-serif">{title}</h2>
        </div>
        <div className="shelf-h-actions">
          {(items.length > 0 || !!children) && (
            <>
              <button type="button" className="icon-btn shelf-arrow" aria-label={`Scroll ${title} left`} onClick={() => scroll(-1)}>
                {ARROW('M15 6l-6 6 6 6')}
              </button>
              <button type="button" className="icon-btn shelf-arrow" aria-label={`Scroll ${title} right`} onClick={() => scroll(1)}>
                {ARROW('M9 6l6 6-6 6')}
              </button>
            </>
          )}
          {action}
          {count > 0 && onSeeAll && (
            <button type="button" className="shelf-see-all" onClick={onSeeAll}>
              See all {count}
              {ARROW('M9 6l6 6-6 6')}
            </button>
          )}
        </div>
      </div>
      <div className="shelf-track" ref={track}>
        {items.map((c) => (
          <CookbookCardTile key={`${c.type}:${c.id}`} card={c} onPick={onPick} />
        ))}
        {children}
        {items.length === 0 && !children && empty}
        {end}
      </div>
    </section>
  )
}
