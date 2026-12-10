import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { mealsApi, useCookbookBrowse, type CookbookRecipeCard } from '../lib/api'
import { cardGradient, formatMinutes, weekdayOf } from './components/CookbookCards'
import { ConfirmDialog } from './components/ConfirmDialog'
import { ScheduleModal } from './components/ScheduleModal'
import '../styles/cookbook.css'

// The To try shelf as its own screen (the Cookbook row's See all): capture a recipe, decide
// on the ones you've cooked, plan the ones you haven't. Nothing here is in the cookbook
// until it's kept; new captures land here unless switched off in the editor.

// A YYYY-MM-DD is a local day; a timestamp is read in the viewer's zone.
function shortDay(when: string): string {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(when) ? new Date(`${when}T00:00:00`) : new Date(when)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function cookedLine(c: CookbookRecipeCard): string {
  const parts = [c.lastCookedAt ? `Cooked ${shortDay(c.lastCookedAt)}` : `Cooked ${c.cookedCount}×`]
  if (c.ratings?.taste) parts.push(`Taste ${c.ratings.taste}`)
  return parts.join(' · ')
}

function Thumb({ c }: { c: CookbookRecipeCard }) {
  return (
    <span className={`cb-pick-img tt-thumb ${cardGradient(c.id, c.course)}`} aria-hidden="true">
      {c.imageUrl ? <img src={c.imageUrl} alt="" /> : (c.emoji ?? '🍽️')}
    </span>
  )
}

function CaptureRow() {
  const navigate = useNavigate()
  const [cfg, setCfg] = useState<{ text: boolean; vision: boolean }>({ text: false, vision: false })
  useEffect(() => {
    let alive = true
    mealsApi.ingestConfig().then((c) => alive && setCfg(c)).catch(() => {}) // no config → no AI capture buttons
    return () => {
      alive = false
    }
  }, [])
  return (
    <section className="card tt-capture" aria-label="Quick capture">
      <span className="eyebrow">Quick capture</span>
      <div className="tt-capture-row">
        {cfg.vision && (
          <button type="button" className="pill" onClick={() => navigate('/meals/recipe/new?capture=photo')}>
            <span aria-hidden>📷</span> Photo
          </button>
        )}
        {cfg.text && (
          <button type="button" className="pill" onClick={() => navigate('/meals/recipe/new?capture=describe')}>
            <span aria-hidden>🎤</span> Describe
          </button>
        )}
        <button type="button" className="pill" onClick={() => navigate('/meals/recipe/new')}>
          <span aria-hidden>✍️</span> Type it in
        </button>
      </div>
    </section>
  )
}

export function ToTry() {
  const navigate = useNavigate()
  const { data, loading, error, refetch } = useCookbookBrowse({ set: 'shelf:to_try' })
  // Kept or discarded this visit: off the screen at once, before the refetch lands.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const [discarding, setDiscarding] = useState<CookbookRecipeCard | null>(null)
  const [planning, setPlanning] = useState<CookbookRecipeCard | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const cards = (data?.items ?? []).filter((c): c is CookbookRecipeCard => c.type === 'recipe' && !gone.has(c.id))
  const decide = cards.filter((c) => c.badge === 'keep' || c.cookedCount > 0)
  const later = cards.filter((c) => !decide.includes(c))
  const hide = (id: string, on: boolean) =>
    setGone((g) => {
      const next = new Set(g)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  async function keep(c: CookbookRecipeCard) {
    hide(c.id, true)
    setNote(null)
    try {
      await mealsApi.updateRecipe(c.id, { toTry: false })
      setNote(`${c.title} is in your cookbook now.`)
      refetch()
    } catch {
      hide(c.id, false)
      setNote(`Couldn’t keep ${c.title}. Try again.`)
    }
  }

  async function discard(c: CookbookRecipeCard) {
    setDiscarding(null)
    hide(c.id, true)
    try {
      await mealsApi.deleteRecipe(c.id)
    } catch {
      hide(c.id, false)
      setNote(`Couldn’t discard ${c.title}. Try again.`)
    }
  }

  return (
    <div className="cb-page tt-page">
      <header className="tt-head">
        <button type="button" className="pill" onClick={() => navigate('/meals/cookbook')}>
          ‹ Cookbook
        </button>
        <div>
          <span className="eyebrow">Smart shelf</span>
          <h1 className="wf-serif cb-top-t">To try</h1>
          <p className="tiny muted tt-sub">Recipes you’ve captured. Nothing here is in your cookbook until you keep it.</p>
        </div>
      </header>

      <CaptureRow />

      {error && !data && <p className="muted cb-note">Couldn’t load To try. Try again in a moment.</p>}
      {loading && !data && <p className="muted cb-note">Loading…</p>}
      {note && (
        <p className="tiny muted tt-note" role="status">
          {note}
        </p>
      )}

      {data && cards.length === 0 && (
        <p className="muted tt-empty">Nothing to try yet. Capture a recipe above and it waits here until you’ve cooked it.</p>
      )}

      {decide.length > 0 && (
        <section className="tt-section" aria-label={`Cooked · decide · ${decide.length}`}>
          <h2 className="eyebrow">Cooked · decide</h2>
          <div className="card tt-list">
            {decide.map((c) => (
              <div key={c.id} className="tt-row">
                <Thumb c={c} />
                <span className="tt-row-b">
                  <Link to={`/meals/recipe/${c.id}`} className="cb-pick-t tt-title">
                    {c.title}
                  </Link>
                  <span className="tiny muted">{cookedLine(c)}</span>
                </span>
                <span className="tt-actions">
                  <button type="button" className="btn btn-ghost" aria-label={`Keep ${c.title}`} onClick={() => void keep(c)}>
                    Keep
                  </button>
                  <button type="button" className="btn btn-ghost" aria-label={`Edit, then keep ${c.title}`} onClick={() => navigate(`/meals/recipe/${c.id}/edit?keep=1`)}>
                    Edit, then keep
                  </button>
                  <button type="button" className="btn btn-ghost rd-danger" aria-label={`Discard ${c.title}`} onClick={() => setDiscarding(c)}>
                    Discard
                  </button>
                </span>
              </div>
            ))}
          </div>
          <p className="tiny muted">Editing replaces the imported version. The source is kept.</p>
        </section>
      )}

      {later.length > 0 && (
        <section className="tt-section" aria-label={`Not cooked yet · ${later.length}`}>
          <h2 className="eyebrow">{`Not cooked yet · ${later.length}`}</h2>
          <div className="card tt-list">
            {later.map((c) => (
              <div key={c.id} className="tt-row">
                <Thumb c={c} />
                <span className="tt-row-b">
                  <Link to={`/meals/recipe/${c.id}`} className="cb-pick-t tt-title">
                    {c.title}
                  </Link>
                  <span className="tiny muted">{formatMinutes(c.totalMinutes) ?? 'Not cooked yet'}</span>
                </span>
                <span className="tt-actions">
                  {c.plannedOn ? (
                    <span className="tag">{`Planned ${weekdayOf(c.plannedOn)}`}</span>
                  ) : (
                    <button type="button" className="btn btn-ghost" aria-label={`Plan ${c.title}`} onClick={() => setPlanning(c)}>
                      Plan
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {discarding && (
        <ConfirmDialog
          title={`Discard ${discarding.title}?`}
          message="It comes off your To try shelf and out of the cookbook."
          confirmLabel="Discard recipe"
          danger
          onConfirm={() => discard(discarding)}
          onClose={() => setDiscarding(null)}
        />
      )}
      {planning && (
        <ScheduleModal
          recipe={planning}
          onClose={() => setPlanning(null)}
          onScheduled={(label) => {
            setNote(`${planning.title} is planned for ${label}.`)
            refetch()
          }}
        />
      )}
    </div>
  )
}
