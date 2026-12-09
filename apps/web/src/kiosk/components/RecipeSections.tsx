import { Link } from 'react-router'
import type { CookbookMealCard, CookbookRatings, RecipeCook, RecipePairings } from '../../lib/api'
import { AddTile, RecipeCardTile } from './CookbookCards'
import { ShelfRow } from './ShelfRow'

// The recipe page's lower sections: the cook log, Pairs well with, Meals that include
// this, and the To-try decision band.

// "Nov 18" from a YYYY-MM-DD (read as a local date, not UTC midnight) or a full timestamp.
export function shortDay(when: string): string {
  const opts = { month: 'short', day: 'numeric' } as const
  if (when.length > 10) return new Date(when).toLocaleDateString('en-US', opts)
  const [y, m, d] = when.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', opts)
}

export function ratingParts(r: Partial<CookbookRatings> | null | undefined): string[] {
  if (!r) return []
  return [
    r.taste != null ? `Taste ${r.taste}` : null,
    r.filling != null ? `Filling ${r.filling}` : null,
    r.cost != null ? `Cost ${r.cost}` : null,
  ].filter((x): x is string => !!x)
}

export function CookLog({ cooks, onEdit }: { cooks: RecipeCook[]; onEdit: (c: RecipeCook) => void }) {
  return (
    <div className="rd-cooklog">
      <span className="eyebrow">Cook log</span>
      {cooks.length === 0 ? (
        <p className="tiny muted">Nothing logged yet. Mark cooked to start the log, with a note and ratings if you like.</p>
      ) : (
        <ul>
          {cooks.map((c) => {
            const day = shortDay(c.cookedOn)
            const ratings = ratingParts(c)
            return (
              <li key={c.id} className="rd-cook">
                <span className="rd-cook-t tiny">
                  <span className="rd-cook-line">
                    <b>{day}</b>
                    {c.note ? ` · ${c.note}` : ''}
                  </span>
                  {ratings.length > 0 && <span className="muted">{ratings.join(' · ')}</span>}
                </span>
                <button type="button" className="rd-cook-edit" aria-label={`Edit cook from ${day}`} onClick={() => onEdit(c)}>
                  Edit
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

const CHEVRON = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 6l6 6-6 6" />
  </svg>
)

const tagHref = (tag: string) => `/meals/cookbook/browse?${new URLSearchParams({ set: 'recipes', tag }).toString()}`

export function PairsWellWith({ data, onEdit }: { data: RecipePairings; onEdit: () => void }) {
  const shown = data.pairings.filter((p) => p.recipe || p.tag)
  return (
    <ShelfRow
      title="Pairs well with"
      end={shown.length === 0 ? <AddTile label="Add a pairing" onClick={onEdit} /> : undefined}
      action={
        <button type="button" className="shelf-see-all" onClick={onEdit}>
          Edit pairings
          {CHEVRON}
        </button>
      }
    >
      {shown.length > 0 && shown.map((p) =>
        p.recipe ? (
          <RecipeCardTile key={p.id} card={p.recipe} />
        ) : (
          <Link key={p.id} to={tagHref(p.tag!)} className="rc cb-card rd-tag-tile">
            <span className="rc-img rd-tag-tile-img" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M3 12V4h8l10 10-8 8L3 12z" />
                <circle cx="7.5" cy="8.5" r="1.3" />
              </svg>
            </span>
            <span className="rc-b">
              <span className="rc-t">{p.tag}</span>
              <span className="tiny muted">Any recipe tagged {p.tag}</span>
            </span>
          </Link>
        ),
      )}
    </ShelfRow>
  )
}

export function MealsIncluding({ meals, isSide, busy, onBuild }: { meals: CookbookMealCard[]; isSide: boolean; busy: boolean; onBuild: () => void }) {
  const label = isSide ? 'Add to a meal' : 'Build a meal around this'
  return (
    <ShelfRow
      title="Meals that include this"
      items={meals}
      end={<AddTile label={busy ? 'Starting a meal…' : label} onClick={onBuild} className="rd-build-tile" />}
    />
  )
}

export function ToTryBand({ cooked, onKeep, onDiscard }: { cooked: boolean; onKeep: () => void; onDiscard?: () => void }) {
  return (
    <section className="rd-totry" aria-label="To try">
      <div className="rd-totry-t">
        <span className="eyebrow">On your To try shelf</span>
        {cooked ? (
          <>
            <b>Keep it?</b>
            <span className="tiny muted">You’ve cooked it. Keep it in the cookbook, or discard it.</span>
          </>
        ) : (
          <span className="tiny muted">Cook it once, then decide whether it stays.</span>
        )}
      </div>
      <div className="rd-totry-actions">
        <button type="button" className="btn btn-ghost" onClick={onKeep}>Keep</button>
        {onDiscard && (
          <button type="button" className="btn btn-ghost rd-danger" onClick={onDiscard}>Discard</button>
        )}
      </div>
    </section>
  )
}
