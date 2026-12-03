// The meal TEMPLATE side of the Meal Builder: shuffle ("pick N from a pool") slots, the
// Fixed / Shuffle switch, the pool editor, and the panels under the plate — suggestions
// from the main's pairings, this night's picks (opened for a planned night) and the nights
// planned from this template. See docs/product/cookbook-redesign-plan.md.
import { useEffect, useMemo, useState } from 'react'
import {
  cookbookApi,
  mealBuilderApi,
  useCookbookBrowse,
  useRecipes,
  type CookbookCard,
  type CookbookCollection,
  type EntryDish,
  type Meal,
  type MealInstance,
  type MealPool,
  type MealPoolSlot,
  type Recipe,
  type RecipePairing,
} from '../../lib/api'
import { PickRow, Sheet } from './CookbookModals'
import { cardGradient } from './CookbookCards'
import { CHECK } from './CheckGlyph'
import { PickBox } from './MealsPlanCells'
import { RecipeBrowser } from './RecipeBrowser'
import { Stepper } from './Stepper'
import { Icon } from '../icons'
import '../../styles/plan-grid.css'
import '../../styles/meals.css'

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

// Slot roles a pairing can fill; anything else (a main, an untyped recipe) suggests a side.
export function roleForCourse(course: string | null | undefined): string {
  return course === 'side' || course === 'dessert' ? course : 'side'
}

export function poolSummary(slot: MealPoolSlot, collections: Map<string, string>): string {
  const n = slot.poolRecipes?.length ?? 0
  const p = slot.pool
  if (p?.kind === 'tag') return `Pool of ${n} · tag ${p.tag}`
  if (p?.kind === 'collection') return `Pool of ${n} · ${collections.get(p.collectionId) ?? 'a collection'}`
  if (p?.kind === 'recipes') return `${n} hand-picked`
  return `Pool of ${n}`
}

function poolNames(slot: MealPoolSlot): string {
  const names = (slot.poolRecipes ?? []).map((r) => r.title ?? 'Untitled')
  if (names.length === 0) return 'Nothing in this pool yet'
  const shown = names.slice(0, 4).join(', ')
  return names.length > 4 ? `${shown}, +${names.length - 4}` : shown
}

// The collections' names, for pool summaries that draw from one. Loaded only when needed.
export function useCollectionNames(enabled: boolean): Map<string, string> {
  const [list, setList] = useState<CookbookCollection[]>([])
  useEffect(() => {
    if (!enabled) return
    let alive = true
    cookbookApi
      .collections()
      .then((c) => alive && Array.isArray(c) && setList(c))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [enabled])
  return useMemo(() => new Map(list.map((c) => [c.id, c.name])), [list])
}

export function FixedShuffle({ value, label, onFixed, onShuffle }: { value: 'fixed' | 'shuffle'; label: string; onFixed: () => void; onShuffle: () => void }) {
  return (
    <div className="seg mb-fs" role="group" aria-label={`Fixed or shuffle: ${label}`} onClick={(e) => e.stopPropagation()}>
      <button type="button" className={value === 'fixed' ? 'on' : ''} aria-pressed={value === 'fixed'} onClick={() => value !== 'fixed' && onFixed()}>
        Fixed
      </button>
      <button type="button" className={value === 'shuffle' ? 'on' : ''} aria-pressed={value === 'shuffle'} onClick={() => value !== 'shuffle' && onShuffle()}>
        Shuffle
      </button>
    </div>
  )
}

// One shuffle slot on the plate: what it draws from, a taste of the pool, how many to pick,
// Avoid last pick, Edit pool and remove.
export function PoolSlotCard({
  slot,
  collections,
  onPickCount,
  onAvoidLast,
  onEditPool,
  onToFixed,
  onRemove,
}: {
  slot: MealPoolSlot
  collections: Map<string, string>
  onPickCount: (n: number) => void
  onAvoidLast: (on: boolean) => void
  onEditPool: () => void
  onToFixed: () => void
  onRemove: () => void
}) {
  const summary = poolSummary(slot, collections)
  const count = slot.pickCount ?? 1
  const avoid = slot.avoidLastPick ?? true
  return (
    <div className="mb-dish mb-pool" role="group" aria-label={`Shuffle: pick ${count} from ${summary}`}>
      <span className="mb-thumb" aria-hidden="true">🔀</span>
      <span className="mb-dish-b">
        <span className="mb-dish-t">{summary}</span>
        <span className="mb-dish-m mb-pool-names">{poolNames(slot)}</span>
      </span>
      <FixedShuffle value="shuffle" label={summary} onFixed={onToFixed} onShuffle={() => {}} />
      <button type="button" className="mb-x" aria-label={`Remove shuffled ${slot.role}`} onClick={onRemove}>
        ×
      </button>
      <div className="mb-pool-controls">
        <Stepper label="Pick" value={count} min={1} max={10} onChange={onPickCount} />
        <span className="mb-pool-avoid">
          <button
            type="button"
            role="switch"
            aria-checked={avoid}
            aria-label="Avoid last pick"
            className={`toggle ${avoid ? 'on' : ''}`}
            onClick={() => onAvoidLast(!avoid)}
          />
          <span className="tiny">Avoid last pick</span>
        </span>
        <button type="button" className="pill" onClick={onEditPool}>
          Edit pool
        </button>
      </div>
    </div>
  )
}

type Source = MealPool['kind']
const SOURCES: Array<{ key: Source; label: string }> = [
  { key: 'tag', label: 'A tag' },
  { key: 'collection', label: 'A collection' },
  { key: 'recipes', label: 'Hand-picked' },
]

// Where a shuffle slot draws from: a tag, a collection, or a hand-picked list. `onSave`
// gets the pool; a new slot also starts at pick 1.
export function PoolSheet({
  title,
  initial,
  onClose,
  onSave,
}: {
  title: string
  initial?: MealPool
  onClose: () => void
  onSave: (pool: MealPool) => void
}) {
  const [source, setSource] = useState<Source>(initial?.kind ?? 'tag')
  const [tag, setTag] = useState(initial?.kind === 'tag' ? initial.tag : '')
  const [collectionId, setCollectionId] = useState(initial?.kind === 'collection' ? initial.collectionId : '')
  const [picked, setPicked] = useState<string[]>(initial?.kind === 'recipes' ? initial.recipeIds : [])
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 200)
    return () => clearTimeout(t)
  }, [q])
  // One browse call serves both the household's tags and the hand-picked checklist.
  const browse = useCookbookBrowse({ set: 'recipes', q: query || undefined })
  const tags = browse.data?.filterOptions?.tags ?? []
  const [collections, setCollections] = useState<CookbookCollection[] | null>(null)
  useEffect(() => {
    if (source !== 'collection' || collections) return
    cookbookApi
      .collections()
      .then((c) => setCollections(Array.isArray(c) ? c : []))
      .catch(() => setCollections([]))
  }, [source, collections])

  const pool: MealPool | null =
    source === 'tag' ? (tag ? { kind: 'tag', tag } : null) : source === 'collection' ? (collectionId ? { kind: 'collection', collectionId } : null) : picked.length ? { kind: 'recipes', recipeIds: picked } : null
  const toggle = (id: string) => setPicked((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]))
  const cards = (browse.data?.items ?? []).filter((c: CookbookCard) => c.type === 'recipe')

  return (
    <Sheet title={title} onClose={onClose} wide>
      <span className="eyebrow">Pool from</span>
      <div className="seg mb-pool-src">
        {SOURCES.map((s) => (
          <button key={s.key} type="button" className={source === s.key ? 'on' : ''} onClick={() => setSource(s.key)}>
            {s.label}
          </button>
        ))}
      </div>
      {source === 'tag' && (
        <label className="field">
          <span>Tag</span>
          <select className="sel" aria-label="Tag" value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">Choose a tag…</option>
            {[...new Set([...(tag ? [tag] : []), ...tags])].map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
      )}
      {source === 'collection' && (
        <label className="field">
          <span>Collection</span>
          <select className="sel" aria-label="Collection" value={collectionId} onChange={(e) => setCollectionId(e.target.value)}>
            <option value="">{collections ? 'Choose a collection…' : 'Loading…'}</option>
            {(collections ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {source === 'recipes' && (
        <>
          <input
            type="search"
            className="cb-search cb-sheet-search"
            aria-label="Search recipes"
            placeholder="Search recipes"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <div className="cb-pick-list">
            {browse.loading && cards.length === 0 && <p className="muted tiny">Loading…</p>}
            {cards.map((c) => (
              <PickRow key={c.id} card={c} checked={picked.includes(c.id)} already={false} onToggle={() => toggle(c.id)} />
            ))}
          </div>
          <p className="tiny muted">{picked.length === 1 ? '1 recipe picked' : `${picked.length} recipes picked`}</p>
        </>
      )}
      <div className="cb-sheet-actions">
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" disabled={!pool} onClick={() => pool && onSave(pool)}>
          Save
        </button>
      </div>
    </Sheet>
  )
}

// Shuffle → Fixed: which recipe the slot keeps (the pool's first by default). An empty
// pool has nothing to offer, so the caller's recipe picker takes over.
export function FixSheet({ slot, onClose, onSave, onPickOther }: { slot: MealPoolSlot; onClose: () => void; onSave: (recipeId: string) => void; onPickOther: () => void }) {
  const options = slot.poolRecipes ?? []
  const [choice, setChoice] = useState(options[0]?.id ?? '')
  return (
    <Sheet title="Make it fixed" onClose={onClose}>
      <p className="tiny muted cb-sheet-sub">This {slot.role} will always be the same recipe.</p>
      <div className="rd-pair-list" role="radiogroup" aria-label="Recipe to keep">
        {options.map((r) => (
          <button
            key={r.id}
            type="button"
            role="radio"
            aria-checked={choice === r.id}
            aria-label={r.title ?? 'Untitled'}
            className={`cb-pick mb-fix-opt ${choice === r.id ? 'on' : ''}`}
            onClick={() => setChoice(r.id)}
          >
            <span className={`cb-check ${choice === r.id ? 'on' : ''}`} aria-hidden="true">{choice === r.id && CHECK}</span>
            <span className={`cb-pick-img ${cardGradient(r.id, slot.role)}`} aria-hidden="true">{r.emoji ?? '🍽️'}</span>
            <span className="cb-pick-t">{r.title ?? 'Untitled'}</span>
          </button>
        ))}
      </div>
      <div className="cb-sheet-actions">
        <button type="button" className="btn btn-ghost rd-actions-start" onClick={onPickOther}>
          Another recipe…
        </button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" disabled={!choice} onClick={() => onSave(choice)}>
          Make fixed
        </button>
      </div>
    </Sheet>
  )
}

// The shared recipe browser over the screen, for picking one recipe (change a dish, Swap
// once, fix a slot to a recipe outside its pool).
export function RecipePickOverlay({ title, onPick, onClose }: { title: string; onPick: (r: Recipe) => void; onClose: () => void }) {
  const { recipes, loading } = useRecipes()
  return (
    <div className="plan-pick-overlay mb-pick-overlay">
      <div className="plan-pick-head">
        <button type="button" className="pill" onClick={onClose} style={{ cursor: 'pointer' }}>
          <Icon name="cl" /> Back
        </button>
        <div className="wf-serif" style={{ fontSize: 20, fontWeight: 600, marginLeft: 14 }}>
          {title}
        </div>
      </div>
      <RecipeBrowser recipes={recipes} loading={loading} onPick={onPick} selectLabel="Use this" />
    </div>
  )
}

type Suggestion = { key: string; name: string; sub: string; role: string; recipeId?: string; tag?: string; emoji?: string | null; course?: string }

// "Suggested for new slots": the main's pairings that aren't on the meal yet. Nothing is
// added until a button is pressed; hidden when there's nothing to offer.
export function SuggestedPanel({
  meal,
  onAddFixed,
  onAddShuffle,
}: {
  meal: Meal
  onAddFixed: (recipeId: string, role: string) => void
  onAddShuffle: (role: string, pool: MealPool) => void
}) {
  const mainId = meal.recipes.find((d) => d.role === 'main')?.recipeId ?? null
  const [pairings, setPairings] = useState<RecipePairing[]>([])
  useEffect(() => {
    setPairings([])
    if (!mainId) return
    let alive = true
    cookbookApi
      .pairings(mainId)
      .then((p) => alive && setPairings(Array.isArray(p?.pairings) ? p.pairings : []))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [mainId])

  const onMeal = new Set(meal.recipes.map((d) => d.recipeId))
  const pools = (meal.slots ?? []).filter((s): s is MealPoolSlot => s.kind === 'pool')
  for (const s of pools) if (s.pool?.kind === 'recipes') s.pool.recipeIds.forEach((id) => onMeal.add(id))
  const usedTags = new Set(pools.flatMap((s) => (s.pool?.kind === 'tag' ? [s.pool.tag.toLowerCase()] : [])))
  const items: Suggestion[] = pairings.flatMap((p): Suggestion[] => {
    if (p.recipe && !onMeal.has(p.recipe.id)) {
      return [{ key: p.id, name: p.recipe.title, sub: `Recipe · ${cap(p.recipe.course)}`, role: roleForCourse(p.recipe.course), recipeId: p.recipe.id, emoji: p.recipe.emoji, course: p.recipe.course }]
    }
    if (p.tag && !usedTags.has(p.tag.toLowerCase())) return [{ key: p.id, name: p.tag, sub: 'Tag · shuffles any recipe with it', role: 'side', tag: p.tag }]
    return []
  })
  if (items.length === 0) return null

  return (
    <section className="card mb-panel" aria-label="Suggested for new slots">
      <span className="eyebrow">Suggested for new slots</span>
      <p className="tiny muted">From the main’s pairings. Nothing is added until you pick.</p>
      <div className="rd-pair-list">
        {items.map((s) => (
          <div key={s.key} className="rd-pair-row">
            <span className={`cb-pick-img ${s.recipeId ? cardGradient(s.recipeId, s.course) : 'g-veg'}`} aria-hidden="true">
              {s.recipeId ? (s.emoji ?? '🍽️') : '🏷️'}
            </span>
            <span className="rd-coll-name">
              <span className="cb-pick-t">{s.name}</span>
              <span className="tiny muted">{s.sub}</span>
            </span>
            {s.recipeId && (
              <button type="button" className="pill" aria-label={`Add ${s.name} fixed`} onClick={() => onAddFixed(s.recipeId!, s.role)}>
                Add fixed
              </button>
            )}
            <button
              type="button"
              className="pill"
              aria-label={`Add ${s.name} as shuffle`}
              onClick={() => onAddShuffle(s.role, s.tag ? { kind: 'tag', tag: s.tag } : { kind: 'recipes', recipeIds: [s.recipeId!] })}
            >
              Add as shuffle
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}

function longDay(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}
function shortDay(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

// Opened for one planned night (the meal is that night's copy): its picks with Reroll, Lock
// and Swap once. Each changes this night only.
export function NightPanel({ meal, entryId, onChanged, onSwap }: { meal: Meal; entryId: string; onChanged: () => void; onSwap: (pick: EntryDish) => void }) {
  const [instance, setInstance] = useState<MealInstance | null>(null)
  useEffect(() => {
    if (!meal.templateId) return
    let alive = true
    mealBuilderApi
      .instances(meal.templateId)
      .then((list) => alive && setInstance(list.find((i) => i.entryId === entryId) ?? null))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [meal.templateId, entryId])

  const slots = (meal.slots ?? []).filter((s): s is MealPoolSlot => s.kind === 'pool' && (s.picks?.length ?? 0) > 0)
  if (slots.length === 0) return null
  const cooked = instance?.status === 'cooked'
  return (
    <section className="card mb-panel" aria-label="This night">
      <span className="eyebrow">{instance ? `This night · ${longDay(instance.date)}` : 'This night'}</span>
      {slots.map((s) => {
        const picks: EntryDish[] = [...(s.picks ?? [])]
          .sort((a, b) => a.index - b.index)
          .map((p) => ({ recipeId: p.recipeId, title: p.title, emoji: p.emoji, imageUrl: null, course: null, role: s.role, source: 'pick', slotId: s.id, pickIndex: p.index, locked: p.locked }))
        return <PickBox key={s.id} entryId={entryId} picks={picks} readOnly={cooked} onSwap={cooked ? undefined : onSwap} onChanged={onChanged} />
      })}
      <p className="tiny muted">Changes here apply to only this night, not the template.</p>
    </section>
  )
}

// The nights planned from this template, newest first. Hidden until there is one.
export function PastInstances({ mealId }: { mealId: string }) {
  const [list, setList] = useState<MealInstance[]>([])
  useEffect(() => {
    let alive = true
    mealBuilderApi
      .instances(mealId)
      .then((l) => alive && setList(Array.isArray(l) ? l : []))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [mealId])
  if (list.length === 0) return null
  return (
    <section className="card mb-panel" aria-label="Past instances">
      <span className="eyebrow">Past instances</span>
      <ul className="mb-instances">
        {list.map((i) => {
          const with_ = i.picks.map((p) => p.title).filter(Boolean).join(', ')
          const line = [shortDay(i.date), with_ ? `with ${with_}` : null, i.status === 'cooked' ? '✓ Cooked' : 'Planned', i.taste ? `Taste ${i.taste}` : null]
            .filter(Boolean)
            .join(' · ')
          return (
            <li key={i.entryId}>
              <span className="mb-instance-l">{line}</span>
              {i.note && <span className="tiny muted">{i.note}</span>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
