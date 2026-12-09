import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router'
import { cookbookApi, dishTitle, type CookbookHero as Hero, type CookbookRecipeCard, type EntryDish, type WeekEntry } from '../../lib/api'
import { Icon } from '../icons'
import { cardGradient, formatMinutes, MealCollage, recipeMeta } from './CookbookCards'
import { cookPath, dishTiles, entryKind, isCookingNight, NON_COOKING } from './planEntry'

// The Cookbook home's hero: one card per dinner planned this week, swiped through like a
// carousel and starting on tonight. Only tonight cooks; other nights open, and upcoming ones
// reroll. With nothing planned tonight, tonight's place holds the suggestion.

const PLAY = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 5l12 7-12 7z" />
  </svg>
)

type When = 'tonight' | 'upcoming' | 'past'

interface Day {
  label: string
  eyebrow: string
  when: When
}

export interface HeroSlide {
  key: string
  date: string
  entry: WeekEntry | null
  suggestion: CookbookRecipeCard | null
}

const DAY_MS = 86_400_000

// Dates are household-local YYYY-MM-DD; read them at UTC midnight so no timezone shifts the day.
function weekday(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })
}

function dayOf(slide: HeroSlide, today: string): Day {
  const { date, entry } = slide
  if (date === today) return { label: 'Tonight', eyebrow: slide.suggestion ? 'Nothing planned tonight · how about' : 'Tonight · from your plan', when: 'tonight' }
  if (date > today) {
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10)
    if (date === tomorrow) return { label: 'Tomorrow', eyebrow: 'Tomorrow', when: 'upcoming' }
    return { label: weekday(date), eyebrow: `${weekday(date)} · from your plan`, when: 'upcoming' }
  }
  const wd = weekday(date)
  if (!entry || !isCookingNight(entry)) return { label: wd, eyebrow: `${wd} · from your plan`, when: 'past' }
  return { label: wd, eyebrow: entry.status === 'cooked' ? `${wd} · cooked ✓` : `${wd} · not cooked`, when: 'past' }
}

// The week's dinners in date order, with the hero in tonight's place when the week has
// nothing tonight. Starts on tonight, else the next planned night, else the last.
export function heroSlides(hero: Hero | null, week: WeekEntry[], today: string): { slides: HeroSlide[]; start: number } {
  const slides: HeroSlide[] = week.map((e) => ({ key: e.id, date: e.date, entry: e, suggestion: null }))
  if (hero && !slides.some((s) => s.date === today)) {
    const slide: HeroSlide =
      hero.kind === 'tonight'
        ? { key: hero.entry.id, date: today, entry: hero.entry, suggestion: null }
        : { key: 'suggestion', date: today, entry: null, suggestion: hero.recipe }
    const at = slides.findIndex((s) => s.date > today)
    slides.splice(at < 0 ? slides.length : at, 0, slide)
  }
  const tonight = slides.findIndex((s) => s.date === today)
  const next = slides.findIndex((s) => s.date > today)
  return { slides, start: tonight >= 0 ? tonight : next >= 0 ? next : Math.max(0, slides.length - 1) }
}

function rerollLabel(picks: EntryDish[]): string {
  const roles = new Set(picks.map((p) => p.role))
  return roles.size === 1 ? `Reroll ${[...roles][0]}` : 'Reroll picks'
}

function NightHero({ entry, day }: { entry: WeekEntry; day: Day }) {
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
      <section className="card cb-hero" aria-label={day.label}>
        <div className="cb-hero-text">
          <span className="eyebrow">{day.eyebrow}</span>
          <h2 className="wf-serif cb-hero-t">{title}</h2>
          {entry.detail && <p className="muted">{entry.detail}</p>}
          <div className="cb-hero-actions">
            {kind === 'try_new' && day.when !== 'past' && (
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
  const title = (isMeal ? entry.meal?.name : entry.recipe?.title) ?? dishTitle(entry) ?? day.label
  const picks = dishes.filter((d) => d.source === 'pick')
  const unlocked = day.when === 'past' ? [] : picks.filter((d) => !d.locked)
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
    <section className="card cb-hero" aria-label={day.label}>
      <div className="cb-hero-text">
        <span className="eyebrow">{day.eyebrow}</span>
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
          {day.when === 'tonight' && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => navigate(cookPath(entry) ?? `/meals/recipe/${entry.recipeId}/cook`)}
            >
              {PLAY}
              Start cooking
            </button>
          )}
          {unlocked.length > 0 && (
            <button type="button" className="btn btn-ghost" disabled={rerolling} onClick={reroll}>
              {rerollLabel(unlocked)}
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => navigate(isMeal ? `/meals/build/${entry.mealId}?entry=${entry.id}` : `/meals/recipe/${entry.recipeId}`)}
          >
            {isMeal ? 'Open meal' : 'Open recipe'}
          </button>
        </div>
        {rerollFailed && (
          <p className="tiny cb-sheet-error" role="alert">
            {day.when === 'tonight' ? 'Couldn’t reroll tonight’s picks.' : 'Couldn’t reroll these picks.'}
          </p>
        )}
      </div>
      <MealCollage className="cb-hero-art" label={title} tiles={tiles} />
    </section>
  )
}

function SuggestionHero({ recipe: r }: { recipe: CookbookRecipeCard }) {
  const navigate = useNavigate()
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

function SlideCard({ slide, day }: { slide: HeroSlide; day: Day }) {
  if (slide.suggestion) return <SuggestionHero recipe={slide.suggestion} />
  return slide.entry ? <NightHero entry={slide.entry} day={day} /> : null
}

function HeroCarousel({ slides, start, today }: { slides: HeroSlide[]; start: number; today: string }) {
  const track = useRef<HTMLDivElement>(null)
  const keys = slides.map((s) => s.key).join('|')
  const [index, setIndex] = useState(start)
  const [seenKeys, setSeenKeys] = useState(keys)
  const [seenSlides, setSeenSlides] = useState(slides)
  // A refetch (filter, reroll) keeps the card in view; only a changed week moves it, and
  // then to the same night if it is still there.
  if (keys !== seenKeys) {
    const kept = slides.findIndex((s) => s.key === seenSlides[index]?.key)
    setSeenKeys(keys)
    setSeenSlides(slides)
    setIndex(kept >= 0 ? kept : start)
  }
  const at = Math.min(index, slides.length - 1)

  useLayoutEffect(() => {
    const el = track.current
    if (el) el.scrollLeft = at * el.clientWidth
    // Only when the set of nights changes: swipes and buttons scroll the track themselves.
  }, [keys])

  function go(i: number) {
    const next = Math.max(0, Math.min(slides.length - 1, i))
    setIndex(next)
    const el = track.current
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    el?.scrollTo?.({ left: next * el.clientWidth, behavior: still ? 'auto' : 'smooth' })
  }

  function onScroll() {
    const el = track.current
    if (!el || el.clientWidth === 0) return
    const i = Math.round(el.scrollLeft / el.clientWidth)
    if (i !== at) setIndex(i)
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    go(at + (e.key === 'ArrowRight' ? 1 : -1))
  }

  const days = slides.map((s) => dayOf(s, today))
  return (
    <section className="cb-hero-carousel" aria-roledescription="carousel" aria-label="This week’s dinners" onKeyDown={onKeyDown}>
      <div className="cb-hero-track" ref={track} onScroll={onScroll} tabIndex={0}>
        {slides.map((s, i) => (
          <div key={s.key} className="cb-hero-slide" role="group" aria-roledescription="slide" aria-label={`${i + 1} of ${slides.length}`} inert={i !== at}>
            <SlideCard slide={s} day={days[i]} />
          </div>
        ))}
      </div>
      <div className="cb-hero-pager">
        <button type="button" className="icon-btn cb-hero-nav" aria-label="Previous night" disabled={at === 0} onClick={() => go(at - 1)}>
          <Icon name="cl" />
        </button>
        <div className="cb-hero-dots">
          {slides.map((s, i) => (
            <button
              key={s.key}
              type="button"
              className={`cb-hero-dot${i === at ? ' on' : ''}`}
              aria-label={days[i].label}
              aria-current={i === at ? 'true' : undefined}
              onClick={() => go(i)}
            />
          ))}
        </div>
        <button type="button" className="icon-btn cb-hero-nav" aria-label="Next night" disabled={at === slides.length - 1} onClick={() => go(at + 1)}>
          <Icon name="cr" />
        </button>
      </div>
      <p className="sr-only" role="status">
        {at + 1} of {slides.length}
      </p>
    </section>
  )
}

export function CookbookHero({ hero, week = [], today }: { hero: Hero | null; week?: WeekEntry[]; today: string }) {
  const { slides, start } = heroSlides(hero, week, today)
  if (slides.length === 0) return null
  if (slides.length === 1) return <SlideCard slide={slides[0]} day={dayOf(slides[0], today)} />
  return <HeroCarousel slides={slides} start={start} today={today} />
}
