import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  cookbookApi,
  localToday,
  type CookbookCollection,
  type CookbookRecipeCard,
  type RecipeCook,
  type RecipeCookInput,
  type RecipePairings,
} from '../../lib/api'
import { NewCollectionModal, Sheet } from './CookbookModals'
import { cardGradient } from './CookbookCards'
import { RatingInput } from './RatingInput'

// The recipe page's sheets: Mark cooked (rate and note) and editing a logged cook, Add to
// collection, and Edit pairings. All sit in the Cookbook's shared Sheet frame.

const serverMessage = (err: unknown, fallback: string) => (err as { body?: { message?: string } }).body?.message ?? fallback
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

type Ratings = { taste: number | null; filling: number | null; cost: number | null }

// New cooks send only what was filled in; an edit sends every field so a cleared one clears.
export function CookSheet({
  cook,
  defaultDate,
  onClose,
  onSave,
  onDelete,
}: {
  cook?: RecipeCook
  // A planned night logs on its own date, not today.
  defaultDate?: string
  onClose: () => void
  onSave: (input: RecipeCookInput) => Promise<void>
  onDelete?: () => Promise<void>
}) {
  const editing = !!cook
  const [date, setDate] = useState(cook?.cookedOn ?? defaultDate ?? localToday())
  const [note, setNote] = useState(cook?.note ?? '')
  const [r, setR] = useState<Ratings>({ taste: cook?.taste ?? null, filling: cook?.filling ?? null, cost: cook?.cost ?? null })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run(work: () => Promise<void>, fallback: string) {
    setBusy(true)
    setError(null)
    try {
      await work()
      onClose()
    } catch (err) {
      setError(serverMessage(err, fallback))
      setBusy(false)
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !date) return
    const input: RecipeCookInput = { date }
    if (editing) Object.assign(input, { note: note.trim() || null, ...r })
    else {
      if (note.trim()) input.note = note.trim()
      for (const k of ['taste', 'filling', 'cost'] as const) if (r[k] != null) input[k] = r[k]
    }
    void run(() => onSave(input), 'Couldn’t save this cook.')
  }

  return (
    <Sheet title={editing ? 'Edit cook' : 'Mark cooked'} onClose={onClose}>
      <form onSubmit={submit} className="rd-cook-form">
        <label className="field">
          <span>Date</span>
          <input type="date" value={date} max={localToday()} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <div className="rd-cook-ratings">
          <span className="eyebrow">How was it?</span>
          <RatingInput label="Taste" value={r.taste} onChange={(v) => setR((s) => ({ ...s, taste: v }))} />
          <RatingInput label="Filling" value={r.filling} onChange={(v) => setR((s) => ({ ...s, filling: v }))} />
          <RatingInput label="Cost" value={r.cost} onChange={(v) => setR((s) => ({ ...s, cost: v }))} />
          <span className="tiny muted">Each is optional. Tap a number again to clear it.</span>
        </div>
        <label className="field">
          <span>Note</span>
          <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What would you change next time?" />
        </label>
        {error && <p className="tiny cb-sheet-error" role="alert">{error}</p>}
        <div className="cb-sheet-actions">
          {onDelete && (
            <button type="button" className="btn btn-ghost rd-danger rd-actions-start" disabled={busy} onClick={() => void run(onDelete, 'Couldn’t delete this cook.')}>
              Delete
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !date}>Save</button>
        </div>
      </form>
    </Sheet>
  )
}

const countLine = (c: CookbookCollection) =>
  [c.recipeCount ? `${c.recipeCount} recipe${c.recipeCount === 1 ? '' : 's'}` : null, c.mealCount ? `${c.mealCount} meal${c.mealCount === 1 ? '' : 's'}` : null]
    .filter(Boolean)
    .join(' · ') || 'Empty'

// Every collection with a switch: on adds this recipe, off takes it out, straight away.
// Without a recipeId (the recipe editor) the switches only report the choice, which the
// editor saves with the recipe; New collection is still made at once.
export function CollectionsSheet({
  recipeId,
  memberOf,
  onClose,
  onChange,
  onCreated,
}: {
  recipeId?: string
  memberOf: string[]
  onClose: () => void
  onChange: (ids: string[]) => void
  onCreated?: (c: CookbookCollection) => void
}) {
  const [list, setList] = useState<CookbookCollection[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [ids, setIds] = useState<Set<string>>(new Set(memberOf))
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    cookbookApi
      .collections()
      .then((c) => alive && setList(c))
      .catch(() => alive && setFailed(true))
    return () => {
      alive = false
    }
  }, [])

  // Toggles save independently, so a failure must undo only its own collection — read the
  // latest set, not the one this render's closure captured.
  const idsRef = useRef(ids)
  function commit(next: Set<string>) {
    idsRef.current = next
    setIds(next)
    onChange([...next])
  }
  function flip(id: string, on: boolean) {
    const next = new Set(idsRef.current)
    if (on) next.add(id)
    else next.delete(id)
    commit(next)
  }

  async function toggle(c: CookbookCollection) {
    const on = idsRef.current.has(c.id)
    flip(c.id, !on)
    setError(null)
    if (!recipeId) return
    try {
      if (on) await cookbookApi.removeFromCollection(c.id, { recipeIds: [recipeId] })
      else await cookbookApi.addToCollection(c.id, { recipeIds: [recipeId] })
    } catch (err) {
      flip(c.id, on)
      setError(serverMessage(err, on ? `Couldn’t take it out of ${c.name}.` : `Couldn’t add it to ${c.name}.`))
    }
  }

  async function created(c: CookbookCollection) {
    onCreated?.(c)
    if (!recipeId) {
      setList((l) => [...(l ?? []), c])
      flip(c.id, true)
      return
    }
    setList((l) => [...(l ?? []), { ...c, recipeCount: 1 }])
    try {
      await cookbookApi.addToCollection(c.id, { recipeIds: [recipeId] })
      flip(c.id, true)
    } catch (err) {
      setError(serverMessage(err, `Made ${c.name}, but couldn’t add this recipe to it.`))
    }
  }

  if (creating) return <NewCollectionModal onClose={() => setCreating(false)} onCreated={(c) => void created(c)} />

  return (
    <Sheet title="Add to collection" onClose={onClose}>
      <p className="tiny muted cb-sheet-sub">A recipe can be in as many collections as you like.</p>
      <div className="rd-coll-list">
        {!list && !failed && <p className="muted tiny">Loading…</p>}
        {failed && <p className="muted tiny">Couldn’t load your collections.</p>}
        {list?.length === 0 && <p className="muted tiny">No collections yet. Make the first one below.</p>}
        {list?.map((c) => {
          const on = ids.has(c.id)
          return (
            <div key={c.id} className="rd-coll-row">
              <span className={`cb-pick-img ${cardGradient(c.id)}`} aria-hidden="true">{c.emoji ?? '📁'}</span>
              <span className="rd-coll-name">
                <span className="cb-pick-t">{c.name}</span>
                <span className="tiny muted">{countLine(c)}</span>
              </span>
              <span
                role="switch"
                tabIndex={0}
                aria-checked={on}
                aria-label={c.name}
                className={`toggle ${on ? 'on' : ''}`}
                onClick={() => void toggle(c)}
                onKeyDown={(e) => {
                  if (e.key === ' ' || e.key === 'Enter') {
                    e.preventDefault()
                    void toggle(c)
                  }
                }}
              />
            </div>
          )
        })}
      </div>
      {error && <p className="tiny cb-sheet-error" role="alert">{error}</p>}
      <div className="cb-sheet-actions">
        <button type="button" className="btn btn-ghost rd-actions-start" onClick={() => setCreating(true)}>New collection</button>
        <button type="button" className="btn btn-primary" onClick={onClose}>Done</button>
      </div>
    </Sheet>
  )
}

type PairItem = { key: string; recipe: CookbookRecipeCard; tag?: undefined } | { key: string; tag: string; recipe?: undefined }

function Thumb({ recipe }: { recipe?: CookbookRecipeCard }) {
  if (!recipe) {
    return (
      <span className="rd-pair-thumb tagged" aria-hidden="true">
        <svg viewBox="0 0 24 24">
          <path d="M3 12V4h8l10 10-8 8L3 12z" />
          <circle cx="7.5" cy="8.5" r="1.3" />
        </svg>
      </span>
    )
  }
  return (
    <span className={`rd-pair-thumb ${cardGradient(recipe.id, recipe.course)}`} aria-hidden="true">
      {recipe.imageUrl ? <img src={recipe.imageUrl} alt="" /> : (recipe.emoji ?? '🍽️')}
    </span>
  )
}

function PairRow({ item, sub, action }: { item: { recipe?: CookbookRecipeCard; tag?: string }; sub: string; action: ReactNode }) {
  return (
    <div className="rd-pair-row">
      <Thumb recipe={item.recipe} />
      <span className="rd-coll-name">
        <span className="cb-pick-t">{item.recipe?.title ?? item.tag}</span>
        <span className="tiny muted">{sub}</span>
      </span>
      {action}
    </div>
  )
}

const PLUS = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
)

// "Pairs well with" notes: recipes or tags, no role menu (the slot comes from the course).
// Nothing is written until Done.
export function EditPairingsSheet({
  recipeId,
  recipeTitle,
  initial,
  onClose,
  onSaved,
}: {
  recipeId: string
  recipeTitle: string
  initial: RecipePairings
  onClose: () => void
  onSaved: (p: RecipePairings) => void
}) {
  const [items, setItems] = useState<PairItem[]>(() =>
    initial.pairings.flatMap((p): PairItem[] => (p.recipe ? [{ key: `r:${p.recipe.id}`, recipe: p.recipe }] : p.tag ? [{ key: `t:${p.tag.toLowerCase()}`, tag: p.tag }] : [])),
  )
  const [q, setQ] = useState('')
  const [results, setResults] = useState<CookbookRecipeCard[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const term = q.trim()

  useEffect(() => {
    if (!term) {
      setResults([])
      return
    }
    let alive = true
    const t = setTimeout(() => {
      cookbookApi
        .browse({ set: 'recipes', q: term })
        .then((b) => alive && setResults(b.items.filter((c): c is CookbookRecipeCard => c.type === 'recipe')))
        .catch(() => alive && setResults([]))
    }, 200)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [term])

  const has = (key: string) => items.some((i) => i.key === key)
  const addable = (c: CookbookRecipeCard) => c.id !== recipeId && !has(`r:${c.id}`)
  const addRecipe = (c: CookbookRecipeCard) => {
    setItems((l) => [...l, { key: `r:${c.id}`, recipe: c }])
    setQ('')
  }
  const addTag = (tag: string) => {
    setItems((l) => [...l, { key: `t:${tag.toLowerCase()}`, tag }])
    setQ('')
  }
  const remove = (key: string) => setItems((l) => l.filter((i) => i.key !== key))

  async function done() {
    setSaving(true)
    setError(null)
    try {
      const saved = await cookbookApi.savePairings(
        recipeId,
        items.map((i) => (i.recipe ? { recipeId: i.recipe.id } : { tag: i.tag })),
      )
      onSaved(saved)
      onClose()
    } catch (err) {
      setError(serverMessage(err, 'Couldn’t save the pairings.'))
      setSaving(false)
    }
  }

  const found = results.filter(addable)
  const suggestions = initial.suggestions.filter(addable)
  const addButton = (name: string, onClick: () => void) => (
    <button type="button" className="pill" aria-label={name} onClick={onClick}>
      {PLUS}
      Add
    </button>
  )

  return (
    <Sheet title="Pairs well with" onClose={onClose} wide>
      <p className="tiny muted cb-sheet-sub">
        Shown as suggestions when you build a meal around {recipeTitle}. Nothing is added to a meal until you pick it.
      </p>
      <span className="eyebrow">Your pairings</span>
      <div className="rd-pair-list">
        {items.length === 0 && <p className="muted tiny">Nothing yet. Search below for a recipe, or add a tag like “Green veg”.</p>}
        {items.map((i) => (
          <PairRow
            key={i.key}
            item={i}
            sub={i.recipe ? `Recipe · ${cap(i.recipe.course)}` : 'Tag · any recipe with it'}
            action={
              <button type="button" className="icon-btn rd-pair-remove" aria-label={`Remove ${i.recipe?.title ?? i.tag}`} onClick={() => remove(i.key)}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            }
          />
        ))}
      </div>
      <input
        type="search"
        className="cb-search cb-sheet-search"
        aria-label="Add a recipe or tag"
        placeholder="Add a recipe or a tag…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && term) {
            e.preventDefault()
            if (found[0]) addRecipe(found[0])
            else if (!has(`t:${term.toLowerCase()}`)) addTag(term)
          }
        }}
      />
      {term && (
        <div className="rd-pair-list rd-pair-results">
          {found.slice(0, 6).map((c) => (
            <PairRow key={c.id} item={{ recipe: c }} sub={`Recipe · ${cap(c.course)}`} action={addButton(`Add ${c.title}`, () => addRecipe(c))} />
          ))}
          {!has(`t:${term.toLowerCase()}`) && (
            <PairRow item={{ tag: term }} sub="Tag · any recipe with it" action={addButton(`Add tag “${term}”`, () => addTag(term))} />
          )}
        </div>
      )}
      {suggestions.length > 0 && (
        <>
          <span className="eyebrow rd-pair-eyebrow">Cooked with it before</span>
          <div className="rd-pair-list">
            {suggestions.map((c) => (
              <PairRow key={c.id} item={{ recipe: c }} sub="Shared a night with it" action={addButton(`Add ${c.title}`, () => addRecipe(c))} />
            ))}
          </div>
        </>
      )}
      {error && <p className="tiny cb-sheet-error" role="alert">{error}</p>}
      <div className="cb-sheet-actions">
        <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void done()}>Done</button>
      </div>
    </Sheet>
  )
}
