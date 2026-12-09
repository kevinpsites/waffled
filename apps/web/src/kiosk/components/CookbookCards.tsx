import { createContext, useContext, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { CookbookCard, CookbookMealCard, CookbookRecipeCard } from '../../lib/api'

// The Cookbook's cards: a recipe card, a wider meal card drawn as a three-tile collage,
// and the dashed add tile that ends a collection. Nothing depends on a photo — every
// tile falls back to a gradient plus the dish's emoji.

const MAIN_GRADIENTS = ['g-pasta', 'g-taco', 'g-pork', 'g-wing', 'g-lentil', 'g-salmon', 'g-pizza']
const COURSE_GRADIENT: Record<string, string> = { side: 'g-veg', dessert: 'g-cookie', snack: 'g-pan' }

// Stable per dish, so a card keeps its colour between visits.
export function cardGradient(id: string, course?: string | null): string {
  if (course && COURSE_GRADIENT[course]) return COURSE_GRADIENT[course]
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return MAIN_GRADIENTS[h % MAIN_GRADIENTS.length]
}

export function formatMinutes(mins: number | null): string | null {
  if (mins == null || mins <= 0) return null
  if (mins < 60) return `${mins} min`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m ? `${h} hr ${m}` : `${h} hr`
}

// A YYYY-MM-DD read as a local date: new Date('2026-12-04') is UTC midnight, the day
// before in the Americas.
export function weekdayOf(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short' })
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

export function recipeMeta(c: Pick<CookbookRecipeCard, 'totalMinutes' | 'cookedCount'>): string {
  const cooked = c.cookedCount > 0 ? `Cooked ${c.cookedCount}×` : 'Not cooked yet'
  return [formatMinutes(c.totalMinutes), cooked].filter(Boolean).join(' · ')
}

export interface CollageTile {
  key: string
  emoji: string | null
  imageUrl: string | null
  gradient: string
}

function Tile({ t, className }: { t: CollageTile; className?: string }) {
  return (
    <span className={`rc-img ${t.gradient} ${className ?? ''}`}>
      {t.imageUrl ? <img src={t.imageUrl} alt="" /> : <span aria-hidden="true">{t.emoji ?? ''}</span>}
    </span>
  )
}

// Main dish at two thirds, two sides stacked. One tile fills the whole frame.
export function MealCollage({ tiles, label, className }: { tiles: CollageTile[]; label: string; className?: string }) {
  if (tiles.length <= 1) {
    const t = tiles[0] ?? { key: 'x', emoji: '🍽️', imageUrl: null, gradient: 'g-pasta' }
    return (
      <span className={`meal-collage one ${className ?? ''}`} role="img" aria-label={label}>
        <Tile t={t} />
      </span>
    )
  }
  const three = [...tiles.slice(0, 3)]
  while (three.length < 3) three.push({ key: `pad${three.length}`, emoji: null, imageUrl: null, gradient: 'g-pan' })
  return (
    <span className={`meal-collage ${className ?? ''}`} role="img" aria-label={label}>
      {three.map((t, i) => (
        <Tile key={t.key} t={t} className={i === 0 ? 'main' : ''} />
      ))}
    </span>
  )
}

function mealTiles(m: CookbookMealCard): CollageTile[] {
  const dishes = [...m.dishes].sort((a, b) => Number(b.role === 'main') - Number(a.role === 'main'))
  const tiles: CollageTile[] = dishes.map((d, i) => ({
    key: `${d.recipeId}-${i}`,
    emoji: d.emoji ?? '🍽️',
    imageUrl: d.imageUrl,
    gradient: cardGradient(d.recipeId, d.role === 'main' ? null : 'side'),
  }))
  m.pools.forEach((_p, i) => tiles.push({ key: `pool${i}`, emoji: '🔀', imageUrl: null, gradient: 'g-veg' }))
  return tiles
}

// "+ Green veg", or "+ 2 Green veg" when two slots draw from the same pool.
export function poolLines(pools: Array<{ label: string }>): string[] {
  const counts = new Map<string, number>()
  for (const p of pools) counts.set(p.label, (counts.get(p.label) ?? 0) + 1)
  return [...counts].map(([label, n]) => (n > 1 ? `+ ${n} ${label}` : `+ ${label}`))
}

// A card opens its recipe or meal, or, in a picker (`onPick`), hands the card back instead.
export type PickCard = (card: CookbookCard) => void

// A picker that keeps cards it has already taken (Add to collection) marks them, and a marked
// card can't be picked again. Context, so every shelf and grid a picker shows gets it.
export const PickMarks = createContext<((card: CookbookCard) => string | null) | null>(null)

function CardShell({ to, card, onPick, className, children }: { to: string; card: CookbookCard; onPick?: PickCard; className: string; children: ReactNode }) {
  const mark = useContext(PickMarks)?.(card) ?? null
  if (onPick) {
    return (
      <button type="button" className={`${className} cb-card-pick${mark ? ' cb-card-marked' : ''}`} disabled={!!mark} onClick={() => onPick(card)}>
        {children}
        {mark && <span className="cb-card-mark">{mark}</span>}
      </button>
    )
  }
  return (
    <Link to={to} className={className}>
      {children}
    </Link>
  )
}

export function RecipeCardTile({ card, className, onPick }: { card: CookbookRecipeCard; className?: string; onPick?: PickCard }) {
  const tags = [cap(card.course), card.tags[0] ?? card.cuisine].filter((t): t is string => !!t).slice(0, 2)
  const badge = card.badge === 'keep' ? 'Keep it?' : card.badge === 'planned' && card.plannedOn ? `Planned ${weekdayOf(card.plannedOn)}` : null
  return (
    <CardShell to={`/meals/recipe/${card.id}`} card={card} onPick={onPick} className={`rc cb-card ${className ?? ''}`}>
      <span className={`rc-img ${cardGradient(card.id, card.course)}`}>
        {card.imageUrl ? <img src={card.imageUrl} alt="" /> : <span aria-hidden="true">{card.emoji ?? '🍽️'}</span>}
        {badge && <span className="rc-when">{badge}</span>}
      </span>
      <span className="rc-b">
        <span className="rc-t">{card.title}</span>
        <span className="tiny muted">{recipeMeta(card)}</span>
        {tags.length > 0 && (
          <span className="rc-tags">
            {tags.map((t) => (
              <span key={t} className="tag">{t}</span>
            ))}
          </span>
        )}
      </span>
    </CardShell>
  )
}

export function MealCardTile({ card, className, onPick }: { card: CookbookMealCard; className?: string; onPick?: PickCard }) {
  const dishes = card.dishes.map((d) => d.title).filter(Boolean).slice(0, 3).join(' · ')
  return (
    <CardShell to={`/meals/build/${card.id}`} card={card} onPick={onPick} className={`rc cb-card cb-card-meal ${className ?? ''}`}>
      <MealCollage tiles={mealTiles(card)} label={card.title} />
      <span className="rc-b">
        <span className="rc-t">{card.title}</span>
        <span className="tiny muted cb-meal-dishes">
          {dishes}
          {poolLines(card.pools).map((l) => (
            <span key={l} className="cb-pool">{l}</span>
          ))}
        </span>
        <span className="rc-tags">
          <span className="tag">Meal</span>
        </span>
      </span>
    </CardShell>
  )
}

export function CookbookCardTile({ card, className, onPick }: { card: CookbookCard; className?: string; onPick?: PickCard }) {
  return card.type === 'meal' ? <MealCardTile card={card} className={className} onPick={onPick} /> : <RecipeCardTile card={card} className={className} onPick={onPick} />
}

// The picker's way to plan a dish that's in no recipe: what was typed in the search, as is.
export function FreeTextPick({ text, onPick }: { text: string; onPick: (title: string) => void }) {
  return (
    <button type="button" className="cb-pick-extra cb-pick-free" onClick={() => onPick(text)}>
      <span className="cb-pick-extra-e" aria-hidden="true">
        ✍️
      </span>
      <span className="cb-pick-extra-t">
        <strong>{`Plan “${text}” without a recipe`}</strong>
        <span className="tiny muted">It shows on the plan as typed</span>
      </span>
    </button>
  )
}

export function AddTile({ label, onClick, className }: { label: string; onClick: () => void; className?: string }) {
  return (
    <button type="button" className={`add-tile ${className ?? ''}`} onClick={onClick}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 5v14M5 12h14" />
      </svg>
      {label}
    </button>
  )
}
