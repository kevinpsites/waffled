import { useState } from 'react'
import { useNavigate } from 'react-router'
import { cookbookApi, dishTitle, type CookbookHero as Hero, type EntryDish, type WeekEntry } from '../../lib/api'
import { cardGradient, formatMinutes, MealCollage, recipeMeta, type CollageTile } from './CookbookCards'

// Tonight on the Cookbook home: the planned dinner (cook it, reroll its shuffled picks,
// open it), or a suggestion when nothing is planned. A night with nothing to cook
// (leftovers, eating out, a note) shows what the plan says and no cooking actions.

const PLAY = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 5l12 7-12 7z" />
  </svg>
)

const NON_COOKING: Record<string, { title: string; emoji: string }> = {
  leftovers: { title: 'Leftovers', emoji: '🥡' },
  eating_out: { title: 'Eating out', emoji: '🍴' },
  try_new: { title: 'Try something new', emoji: '✨' },
  note: { title: 'Note', emoji: '📝' },
}

function entryKind(e: WeekEntry): string {
  if (e.kind) return e.kind
  return e.mealId ? 'meal' : e.recipeId ? 'recipe' : 'note'
}

function dishTiles(dishes: EntryDish[]): CollageTile[] {
  const sorted = [...dishes].sort((a, b) => Number(b.role === 'main') - Number(a.role === 'main'))
  return sorted.map((d, i) => ({
    key: `${d.recipeId}-${i}`,
    emoji: d.emoji ?? '🍽️',
    imageUrl: d.imageUrl,
    gradient: cardGradient(d.recipeId, d.role === 'main' ? null : d.course),
  }))
}

function rerollLabel(picks: EntryDish[]): string {
  const roles = new Set(picks.map((p) => p.role))
  return roles.size === 1 ? `Reroll ${[...roles][0]}` : 'Reroll picks'
}

function TonightHero({ entry }: { entry: WeekEntry }) {
  const navigate = useNavigate()
  const [rerolling, setRerolling] = useState(false)
  const [rerollFailed, setRerollFailed] = useState(false)
  const kind = entryKind(entry)
  const dishes = entry.dishes ?? []
  // A meal or recipe night whose dish is gone has nothing to cook; show it like a note.
  const other = NON_COOKING[kind] ?? (entry.mealId || entry.recipeId ? undefined : NON_COOKING.note)

  if (other) {
    const title = NON_COOKING[kind] && kind !== 'note' ? other.title : (dishTitle(entry) ?? other.title)
    return (
      <section className="card cb-hero" aria-label="Tonight">
        <div className="cb-hero-text">
          <span className="eyebrow">Tonight · from your plan</span>
          <h2 className="wf-serif cb-hero-t">{title}</h2>
          {entry.detail && <p className="muted">{entry.detail}</p>}
          <div className="cb-hero-actions">
            {kind === 'try_new' && (
              <button type="button" className="btn btn-ghost" onClick={() => navigate('/meals/cookbook/browse?set=shelf:to_try')}>
                Pick from To try
              </button>
            )}
            <button type="button" className="btn btn-ghost" onClick={() => navigate('/meals')}>
              Open plan
            </button>
          </div>
        </div>
        <MealCollage className="cb-hero-art" label={title} tiles={[{ key: kind, emoji: other.emoji, imageUrl: null, gradient: 'g-pan' }]} />
      </section>
    )
  }

  const isMeal = kind === 'meal' && !!entry.mealId
  const title = (isMeal ? entry.meal?.name : entry.recipe?.title) ?? dishTitle(entry) ?? 'Tonight'
  const picks = dishes.filter((d) => d.source === 'pick')
  const unlocked = picks.filter((d) => !d.locked)
  const r = entry.recipe
  const mins = r ? formatMinutes((r.prepTimeMinutes ?? 0) + (r.cookTimeMinutes ?? 0)) : null
  const serves = entry.meal?.servings ?? r?.servings ?? null
  const meta = [picks.length ? 'Bold is this week’s shuffle.' : null, serves ? `Serves ${serves}` : null, mins ? `about ${mins}` : null].filter(Boolean)
  const tiles = dishes.length ? dishTiles(dishes) : [{ key: 'r', emoji: r?.emoji ?? '🍽️', imageUrl: r?.imageUrl ?? null, gradient: cardGradient(entry.recipeId ?? entry.id) }]

  async function reroll() {
    setRerolling(true)
    setRerollFailed(false)
    try {
      await cookbookApi.rerollEntry(entry.id)
    } catch {
      setRerollFailed(true)
    } finally {
      setRerolling(false)
    }
  }

  return (
    <section className="card cb-hero" aria-label="Tonight">
      <div className="cb-hero-text">
        <span className="eyebrow">Tonight · from your plan</span>
        <h2 className="wf-serif cb-hero-t">{title}</h2>
        {isMeal && dishes.length > 0 && (
          <p className="muted cb-hero-dishes">
            {dishes.map((d, i) => (
              <span key={`${d.recipeId}-${i}`}>
                {i > 0 && ' · '}
                {d.source === 'pick' ? <strong>{d.title}</strong> : d.title}
              </span>
            ))}
          </p>
        )}
        {meta.length > 0 && <p className="tiny muted">{meta.join(' · ')}</p>}
        <div className="cb-hero-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => navigate(isMeal ? `/meals/meal/${entry.mealId}/cook` : `/meals/recipe/${entry.recipeId}/cook`)}
          >
            {PLAY}
            Start cooking
          </button>
          {unlocked.length > 0 && (
            <button type="button" className="btn btn-ghost" disabled={rerolling} onClick={reroll}>
              {rerollLabel(unlocked)}
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => navigate(isMeal ? `/meals/build/${entry.mealId}` : `/meals/recipe/${entry.recipeId}`)}
          >
            {isMeal ? 'Open meal' : 'Open recipe'}
          </button>
        </div>
        {rerollFailed && <p className="tiny cb-sheet-error" role="alert">Couldn’t reroll tonight’s picks.</p>}
      </div>
      <MealCollage className="cb-hero-art" label={title} tiles={tiles} />
    </section>
  )
}

export function CookbookHero({ hero }: { hero: Hero }) {
  const navigate = useNavigate()
  if (hero.kind === 'tonight') return <TonightHero entry={hero.entry} />
  const r = hero.recipe
  return (
    <section className="card cb-hero" aria-label="Tonight">
      <div className="cb-hero-text">
        <span className="eyebrow">Nothing planned tonight · how about</span>
        <h2 className="wf-serif cb-hero-t">{r.title}</h2>
        <p className="tiny muted">{recipeMeta(r)}</p>
        <div className="cb-hero-actions">
          <button type="button" className="btn btn-primary" onClick={() => navigate(`/meals/recipe/${r.id}/cook`)}>
            {PLAY}
            Start cooking
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => navigate(`/meals/recipe/${r.id}`)}>
            Open recipe
          </button>
        </div>
      </div>
      <MealCollage className="cb-hero-art" label={r.title} tiles={[{ key: r.id, emoji: r.emoji ?? '🍽️', imageUrl: r.imageUrl, gradient: cardGradient(r.id, r.course) }]} />
    </section>
  )
}
