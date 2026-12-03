import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import {
  cookbookApi,
  localToday,
  mealBuilderApi,
  mealsApi,
  pantryApi,
  useRecipe,
  useRecordRecipeView,
  type CookbookRatings,
  type RecipeCook,
  type RecipeCookInput,
  type RecipeIngredient,
  type RecipeMatch,
  type RecipeOverrides,
  type RecipePairings,
  type RecipeStep,
} from '../../lib/api'
import { formatQuantity, loadUnitSystem, recipeSystem, saveUnitSystem, type UnitSystem } from '../../lib/units'
import { chipText } from '../../lib/recipeChips'
import { ScheduleModal } from './ScheduleModal'
import { RecipeGroceryModal } from './RecipeGroceryModal'
import { CookConfirm } from './CookConfirm'
import { ConfirmDialog } from './ConfirmDialog'
import { Stepper } from './Stepper'
import { cardGradient, formatMinutes } from './CookbookCards'
import { CollectionsSheet, CookSheet, EditPairingsSheet } from './RecipeSheets'
import { CookLog, MealsIncluding, PairsWellWith, ToTryBand, ratingParts, shortDay } from './RecipeSections'
import '../../styles/recipe.css'
import '../../styles/cookbook.css'

// Favorite / grocery / edit / schedule / share as icon buttons on the photo header.
function RecipeActionIcons({ fav, onFav, onEdit, onSchedule, onAddToGrocery, onShare }: { fav: boolean; onFav: () => void; onEdit: () => void; onSchedule: () => void; onAddToGrocery: () => void; onShare: () => void }) {
  return (
    <>
      <button type="button" className={`icon-btn rd-fav ${fav ? 'on' : ''}`} aria-label="Favorite" aria-pressed={fav} onClick={onFav}>
        <svg viewBox="0 0 24 24"><path d="M12 20s-7-4.6-9.2-9C1.3 8 2.6 4.7 5.8 4.5 8 4.3 9.4 5.8 12 8.6c2.6-2.8 4-4.3 6.2-4.1 3.2.2 4.5 3.5 3 6.5C19 15.4 12 20 12 20z" /></svg>
      </button>
      <button type="button" className="icon-btn" aria-label="Add to grocery" onClick={onAddToGrocery}>
        <svg viewBox="0 0 24 24"><path d="M2.5 4h2.4l2.2 11.2a1.6 1.6 0 0 0 1.6 1.3h8.9a1.6 1.6 0 0 0 1.6-1.2l1.8-7.3H6.1M9.5 20.2a.9.9 0 1 1-1.8 0 .9.9 0 0 1 1.8 0zM18.6 20.2a.9.9 0 1 1-1.8 0 .9.9 0 0 1 1.8 0z" /></svg>
      </button>
      <button type="button" className="icon-btn" aria-label="Edit recipe" onClick={onEdit}>
        <svg viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></svg>
      </button>
      <button type="button" className="icon-btn" aria-label="Schedule" onClick={onSchedule}>
        <svg viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="16" rx="3" /><path d="M3 9.5h18M8 2.5v4M16 2.5v4" /></svg>
      </button>
      <button type="button" className="icon-btn" aria-label="Share recipe" onClick={onShare}>
        <svg viewBox="0 0 24 24"><path d="M12 15V4M8.5 7.5 12 4l3.5 3.5" /><path d="M6 11H5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7a1 1 0 0 0-1-1h-1" /></svg>
      </button>
    </>
  )
}

// Trigger a client-side download of the compiled markdown as a .md file (fallback for
// browsers without navigator.share, e.g. desktop).
function downloadMarkdown(markdown: string, filename: string) {
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// The one canonical recipe view: photo header, title band, ingredients (servings + US /
// Metric), method, notes and cook log, pairings and the meals that include it.
// Self-contained by id so it renders the same full screen (RecipeDetail) and in a modal
// preview (RecipeModal).

function IngredientRow({ ing, amount, onSub }: { ing: RecipeIngredient; amount: string; onSub: (val: string) => void }) {
  const [checked, setChecked] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const left = amount || '—'

  if (editing) {
    return (
      <div className="ring-row editing">
        <span className="ring-amt">{left}</span>
        <input
          className="ring-sub-input"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={`use instead of ${ing.name}…`}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { onSub(draft); setEditing(false) }
            if (e.key === 'Escape') setEditing(false)
          }}
        />
        <button type="button" className="ring-sub-ok" onClick={() => { onSub(draft); setEditing(false) }}>Save</button>
        {ing.sub && <button type="button" className="ring-sub-clear" onClick={() => { onSub(''); setEditing(false) }}>Reset</button>}
      </div>
    )
  }
  return (
    <div className={`ring-row checklist ${checked ? 'on' : ''} ${ing.sub ? 'subbed' : ''}`}>
      <span className="ring-ck" aria-hidden role="button" tabIndex={0} onClick={() => setChecked((v) => !v)}>{checked ? '✓' : ''}</span>
      <span className="ring-amt" onClick={() => setChecked((v) => !v)}>{left}</span>
      <span className="ring-name" onClick={() => setChecked((v) => !v)}>
        <span>
          {ing.name}
          {ing.prepNote && <span className="muted">, {ing.prepNote}</span>}
        </span>
        {ing.sub && <span className="ring-was">Swap: {ing.sub}</span>}
      </span>
      <button type="button" className="ring-sub-btn" aria-label="Substitute" onClick={() => { setDraft(ing.sub ?? ''); setEditing(true) }}>⇄</button>
    </div>
  )
}

function timerLabel(seconds: number): string {
  if (seconds % 60 === 0) return `Timer ${seconds / 60} min`
  return `Timer ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function StepRow({ s, chips, onNote }: { s: RecipeStep; chips: string[]; onNote: (val: string) => void }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const timer = s.timerSeconds != null && s.timerSeconds > 0 ? timerLabel(s.timerSeconds) : null
  return (
    <li className="rd-step">
      <div className="rd-step-n">{s.stepNumber}</div>
      <div className="rd-step-body">
        <div className="rd-step-t">{s.instruction}</div>
        {(chips.length > 0 || timer) && (
          <div className="rd-step-chips">
            {chips.map((c, i) => (
              <span key={`${c}-${i}`} className="tag">{c}</span>
            ))}
            {timer && <span className="timer-pill">{timer}</span>}
          </div>
        )}
        {s.note && !editing && <div className="rd-step-note">📝 {s.note}</div>}
        {editing ? (
          <div className="rd-step-noteedit">
            <textarea autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="add a note for this step…" />
            <div className="rd-step-noteactions">
              <button type="button" className="pill rd-note-save" onClick={() => { onNote(draft); setEditing(false) }}>Save</button>
              {s.note && <button type="button" className="pill" onClick={() => { onNote(''); setEditing(false) }}>Remove</button>}
              <button type="button" className="pill" onClick={() => setEditing(false)}>Cancel</button>
            </div>
          </div>
        ) : (
          <button type="button" className="rd-step-addnote" onClick={() => { setDraft(s.note ?? ''); setEditing(true) }}>
            {s.note ? 'Edit note' : '+ Add note'}
          </button>
        )}
      </div>
    </li>
  )
}

const PLAY = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 5l12 7-12 7z" />
  </svg>
)
const CHECKMARK = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 12l5 5 9-10" />
  </svg>
)
const STAR = (
  <svg viewBox="0 0 24 24" aria-hidden="true" className="rd-star">
    <path d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-3-5.4 3 1.1-6L3.2 9.4l6.1-.8z" />
  </svg>
)

type Sheet = null | { kind: 'cook'; cook?: RecipeCook } | { kind: 'collections' } | { kind: 'pairings' } | { kind: 'discard' }

export function RecipeView({ id, onSelect, selectLabel, fullScreen }: { id: string; onSelect?: () => void; selectLabel?: string; fullScreen?: boolean }) {
  const navigate = useNavigate()
  // onHand/toBuy default here so a caller (or a test) that stubs useRecipe without
  // them can't turn an absent count into a crash — absent means "no claim", same as null.
  const { recipe, ingredients, steps, onHand = null, toBuy = 0, toBuyNames = [], loading, error, refetch } = useRecipe(id)
  // Records the visit for the Recently-viewed rail — on the SCREEN, not in useRecipe
  // (the editor and Cook Mode fetch through that hook too).
  useRecordRecipeView(id)
  const [servings, setServings] = useState<number | null>(null)
  const [unitPref, setUnitPref] = useState<UnitSystem | null>(() => loadUnitSystem())
  const [showAllTags, setShowAllTags] = useState(false)
  const [fav, setFav] = useState(false)
  const [scheduling, setScheduling] = useState(false)
  const [addedNote, setAddedNote] = useState<string | null>(null)
  const [pickingGrocery, setPickingGrocery] = useState(false)
  const [cooked, setCooked] = useState(0)
  const [ratings, setRatings] = useState<CookbookRatings | null>(null)
  const [collectionIds, setCollectionIds] = useState<string[]>([])
  const [toTry, setToTry] = useState(false)
  const [notes, setNotes] = useState('')
  const [savedNotes, setSavedNotes] = useState('')
  const [notesError, setNotesError] = useState<string | null>(null)
  const [cooks, setCooks] = useState<RecipeCook[]>([])
  const [pairings, setPairings] = useState<RecipePairings>({ pairings: [], suggestions: [] })
  const [sheet, setSheet] = useState<Sheet>(null)
  const [usedMatches, setUsedMatches] = useState<RecipeMatch[] | null>(null)
  const [building, setBuilding] = useState(false)
  // The to-buy list starts closed: the banner sits directly above the ingredients, so
  // opening it by default would push them down on every recipe you look at.
  const [showToBuy, setShowToBuy] = useState(false)
  // `onHand` is null whenever we can't make the claim (the pantry module is off), and the
  // banner then says nothing about what's on hand. It must never fall back to counting
  // `isStaple` ingredients, and never render "0 of N".
  // Compiled shareable markdown, prefetched on load. Native navigator.share() needs the
  // click handler to stay inside the user gesture (Safari), so we share already-loaded text.
  const shareMd = useRef<{ markdown: string; filename: string } | null>(null)

  // Local copies follow each load of the recipe, synced during render so the first frame
  // already shows the server's values (an effect would flash "Not cooked yet").
  const [syncedFrom, setSyncedFrom] = useState<typeof recipe>(null)
  if (recipe && recipe !== syncedFrom) {
    setSyncedFrom(recipe)
    setFav(recipe.isFavorite)
    setCooked(recipe.cookedCount)
    setRatings(recipe.ratings ?? null)
    setCollectionIds(recipe.collectionIds ?? [])
    setToTry(!!recipe.toTry)
    setNotes(recipe.userNotes ?? '')
    setSavedNotes(recipe.userNotes ?? '')
  }

  useEffect(() => {
    if (recipe) {
      shareMd.current = null
      mealsApi.recipeMarkdown(recipe.id).then((r) => { shareMd.current = r }).catch(() => {})
    }
  }, [recipe])

  // The cook log and pairings load beside the recipe; a failure leaves them empty.
  useEffect(() => {
    let alive = true
    cookbookApi.cooks(id).then((c) => alive && setCooks(c)).catch(() => {})
    cookbookApi
      .pairings(id)
      .then((p) => alive && setPairings({ pairings: p?.pairings ?? [], suggestions: p?.suggestions ?? [] }))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [id])

  function toggleFav() {
    const next = !fav
    setFav(next)
    if (recipe) mealsApi.updateRecipe(recipe.id, { isFavorite: next }).catch(() => setFav(!next))
  }

  async function patchOverrides(mutate: (ov: RecipeOverrides) => RecipeOverrides) {
    if (!recipe) return
    try {
      await mealsApi.updateRecipe(recipe.id, { overrides: mutate(recipe.overrides ?? {}) })
      refetch()
    } catch {
      /* ignore */
    }
  }
  function setSub(name: string, value: string) {
    patchOverrides((ov) => {
      const subs = { ...(ov.subs ?? {}) }
      const k = name.trim().toLowerCase()
      if (value.trim()) subs[k] = value.trim()
      else delete subs[k]
      const next = { ...ov }
      if (Object.keys(subs).length) next.subs = subs
      else delete next.subs
      return next
    })
  }
  function setStepNote(n: number, value: string) {
    patchOverrides((ov) => {
      const sn = { ...(ov.stepNotes ?? {}) }
      if (value.trim()) sn[String(n)] = value.trim()
      else delete sn[String(n)]
      const next = { ...ov }
      if (Object.keys(sn).length) next.stepNotes = sn
      else delete next.stepNotes
      return next
    })
  }
  async function saveNotes() {
    const next = notes
    if (!recipe || next.trim() === savedNotes.trim()) return
    setNotesError(null)
    try {
      await mealsApi.updateRecipe(recipe.id, { userNotes: next })
      setSavedNotes(next)
    } catch {
      setNotesError('Couldn’t save your note. Try again.')
    }
  }

  async function logCook(input: RecipeCookInput) {
    const r = await mealsApi.markCooked(id, input)
    setCooked(r.recipe.cookedCount)
    setRatings(r.recipe.ratings ?? null)
    setCooks((cs) => [r.cook, ...cs].sort((a, b) => b.cookedOn.localeCompare(a.cookedOn)))
    setAddedNote('Marked as cooked — nice work.')
    refetch()
    // Cooked today: offer to update the pantry with what it likely used (skipped silently
    // when the pantry module is off or nothing on hand matched).
    if ((input.date ?? localToday()) === localToday()) {
      pantryApi.forRecipe(id).then((m) => { if (m.length) setUsedMatches(m) }).catch(() => {})
    }
  }
  async function editCook(cookId: string, input: RecipeCookInput) {
    const c = await cookbookApi.updateCook(id, cookId, input)
    setCooks((cs) => cs.map((x) => (x.id === cookId ? c : x)).sort((a, b) => b.cookedOn.localeCompare(a.cookedOn)))
    refetch()
  }
  async function deleteCook(cookId: string) {
    await cookbookApi.deleteCook(id, cookId)
    setCooks((cs) => cs.filter((x) => x.id !== cookId))
    refetch()
  }

  function keepIt() {
    setToTry(false)
    mealsApi.updateRecipe(id, { toTry: false }).then(refetch).catch(() => {
      setToTry(true)
      setAddedNote('Couldn’t keep it — try again.')
    })
  }
  async function discard() {
    try {
      await mealsApi.deleteRecipe(id)
      navigate('/meals/cookbook')
    } catch {
      setSheet(null)
      setAddedNote('Couldn’t discard it — try again.')
    }
  }

  if (loading && recipe?.id !== id) return <div className="muted" style={{ padding: 30 }}>Loading…</div>
  if (error || !recipe) return <div className="muted" style={{ padding: 30 }}>This recipe isn’t available.</div>

  const base = recipe.servings || 4
  const current = servings ?? base
  const ratio = current / base
  const system = unitPref ?? recipeSystem(ingredients)
  const amountOf = (ing: RecipeIngredient) => formatQuantity(ing.amount, ing.unit, { ratio, system })
  const chooseSystem = (s: UnitSystem) => {
    setUnitPref(s)
    saveUnitSystem(s)
  }
  const course = recipe.course ?? 'main'
  const cat = (recipe.category ?? recipe.mealType ?? '').toLowerCase()
  const role = course === 'side' ? 'side' : course === 'dessert' || cat === 'dessert' ? 'dessert' : 'main'
  // `toBuyNames` is server-derived and always agrees with `toBuy`. Empty ⇒ nothing to open
  // into, so the count stays plain text rather than a control that expands to nothing.
  const canExpand = toBuyNames.length > 0

  function addToGrocery() {
    setPickingGrocery(true)
  }
  function onGroceryAdded(added: number) {
    if (added < 0) setAddedNote('Couldn’t reach the grocery list — try again.')
    else setAddedNote(added > 0 ? `Added ${added} item${added === 1 ? '' : 's'} to this week’s grocery list.` : 'Everything’s already on the list — nothing to add.')
  }

  // A plate seeded from this recipe in its course's role, named after it with its servings.
  // The builder doubles as meal detail on web, so we go straight there.
  async function buildMeal() {
    if (building) return
    setBuilding(true)
    try {
      const r = recipe!
      const meal = await mealBuilderApi.create({ name: r.title, servings: r.servings || 4 })
      await mealBuilderApi.addDish(meal.id, { recipeId: r.id, role })
      navigate(`/meals/build/${meal.id}`)
    } catch {
      setAddedNote('Couldn’t start a meal from this recipe — try again.')
    } finally {
      setBuilding(false)
    }
  }

  async function shareRecipe() {
    // Prefer the prefetched markdown so navigator.share() fires inside the click gesture.
    // If the prefetch hasn't landed, fall back to copy + download.
    const payload = shareMd.current ?? (await mealsApi.recipeMarkdown(recipe!.id).catch(() => null))
    if (!payload) { setAddedNote('Couldn’t prepare the recipe to share — try again.'); return }
    const { markdown, filename } = payload
    const nav = navigator as Navigator & { canShare?: (d?: ShareData) => boolean }
    try {
      const file = new File([markdown], filename, { type: 'text/markdown' })
      if (nav.share && nav.canShare?.({ files: [file] })) {
        await nav.share({ title: recipe!.title, files: [file] } as ShareData)
        return
      }
      if (nav.share) {
        await nav.share({ title: recipe!.title, text: markdown })
        return
      }
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') return // user dismissed the sheet
    }
    try {
      await navigator.clipboard?.writeText(markdown)
      setAddedNote('Recipe copied to clipboard.')
    } catch {
      /* non-secure context (Safari over http) — the download still lands the recipe */
    }
    downloadMarkdown(markdown, filename)
  }

  // Categorical chips are what people scan: the first few show, the rest sit behind
  // "+N more". Free-form #hashtags drop to a quiet muted line (they're for search).
  const enc = encodeURIComponent
  const chip = (params: string) => navigate(`/meals/recipes?${params}`)
  const chipTags: Array<{ key: string; label: string; params: string }> = []
  if (fav) chipTags.push({ key: 'fav', label: '❤️ Favorites', params: 'fav=1' })
  if (cooked === 0) chipTags.push({ key: 'new', label: '🆕 New', params: 'new=1' })
  if (recipe.collection) chipTags.push({ key: 'coll', label: `📁 ${recipe.collection}`, params: `collection=${enc(recipe.collection)}` })
  if (recipe.cuisine) chipTags.push({ key: 'cuisine', label: `🌍 ${recipe.cuisine}`, params: `cuisine=${enc(recipe.cuisine)}` })
  if (recipe.mealType) chipTags.push({ key: 'meal', label: recipe.mealType.replace('-', ' '), params: `q=${enc(recipe.mealType)}` })
  if (recipe.protein) chipTags.push({ key: 'protein', label: `🥩 ${recipe.protein}`, params: `protein=${enc(recipe.protein)}` })
  if (recipe.base) chipTags.push({ key: 'base', label: `🍚 ${recipe.base}`, params: `q=${enc(recipe.base)}` })
  if (recipe.cookMethod) chipTags.push({ key: 'method', label: `🍳 ${recipe.cookMethod}`, params: `q=${enc(recipe.cookMethod)}` })
  if (recipe.effort) chipTags.push({ key: 'effort', label: `⏱️ ${recipe.effort}`, params: `q=${enc(recipe.effort)}` })
  for (const d of recipe.dietary) chipTags.push({ key: `d-${d}`, label: d, params: `diet=${enc(d)}` })
  for (const v of recipe.vegetables) chipTags.push({ key: `v-${v}`, label: `🥬 ${v}`, params: `q=${enc(v)}` })
  const VISIBLE_TAGS = 3
  const shownTags = showAllTags ? chipTags : chipTags.slice(0, VISIBLE_TAGS)
  const hiddenCount = chipTags.length - shownTags.length
  const hashtags = [...recipe.addedTags, ...(recipe.tags ?? []).filter((t) => !recipe.addedTags.includes(t))]

  const time = formatMinutes(recipe.prepTimeMinutes == null && recipe.cookTimeMinutes == null ? null : (recipe.prepTimeMinutes ?? 0) + (recipe.cookTimeMinutes ?? 0))
  const cookedLine = cooked > 0 ? `Cooked ${cooked}×${recipe.lastCookedAt ? ` · last ${shortDay(recipe.lastCookedAt)}` : ''}` : 'Not cooked yet'
  const ratingBits = ratingParts(ratings)

  return (
    <div className={`recipe-view ${fullScreen ? 'is-full' : 'is-modal'}`}>
      <div className="rd-scroll">
        <header className={`rd-photo ${recipe.imageUrl ? '' : cardGradient(recipe.id, course)}`}>
          {recipe.imageUrl ? <img src={recipe.imageUrl} alt={recipe.title} /> : <span className="rd-photo-emoji" role="img" aria-label={recipe.title}>{recipe.emoji ?? '🍽️'}</span>}
          {fullScreen && (
            <button type="button" className="icon-btn rd-photo-back" aria-label="Back" onClick={() => navigate(-1)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
            </button>
          )}
          <div className="rd-photo-actions">
            <RecipeActionIcons
              fav={fav}
              onFav={toggleFav}
              onEdit={() => navigate(`/meals/recipe/${recipe.id}/edit`)}
              onSchedule={() => setScheduling(true)}
              onAddToGrocery={addToGrocery}
              onShare={shareRecipe}
            />
          </div>
        </header>

        <section className="title-band">
          <div className="title-band-in">
            <div className="title-band-main">
              <div className="rd-tagrow">
                <span className="tag">{course[0].toUpperCase() + course.slice(1)}</span>
                {shownTags.map((t) => (
                  <button key={t.key} type="button" className="tag rd-chip" onClick={() => chip(t.params)}>{t.label}</button>
                ))}
                {chipTags.length > VISIBLE_TAGS && (
                  <button type="button" className="tag rd-chip rd-chip-more" onClick={() => setShowAllTags((v) => !v)}>
                    {showAllTags ? 'Show less' : `+${hiddenCount} more`}
                  </button>
                )}
              </div>
              <h1 className="wf-serif rd-title">{recipe.title}</h1>
              <p className="rd-meta tiny muted">
                <span>Serves {base}</span>
                {time && <span>{time}</span>}
                <span>{cookedLine}</span>
                {ratingBits.map((r, i) => (
                  <span key={r} className="rd-meta-rating">{i === 0 && r.startsWith('Taste') && STAR}{r}</span>
                ))}
                {recipe.sourceName && <span>From {recipe.sourceName}</span>}
              </p>
              {hashtags.length > 0 && <div className="rd-hashtags">{hashtags.map((t) => `#${t}`).join(' · ')}</div>}
            </div>
            <div className="title-band-actions">
              {onSelect && (
                <button type="button" className="btn btn-primary rd-select" onClick={onSelect}>{selectLabel ?? 'Select'}</button>
              )}
              <button type="button" className="btn btn-ghost" onClick={() => setSheet({ kind: 'cook' })}>
                {CHECKMARK}
                Mark cooked
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setSheet({ kind: 'collections' })}>Add to collection</button>
              {steps.length > 0 && (
                // Pick mode already has its primary (Select), so Start cooking steps down to ghost there.
                <button type="button" className={`btn ${onSelect ? 'btn-ghost' : 'btn-primary'}`} onClick={() => navigate(`/meals/recipe/${recipe.id}/cook`)}>
                  {PLAY}
                  Start cooking
                </button>
              )}
            </div>
          </div>
        </section>

        <div className="rd-content">
          {toTry && (
            <ToTryBand cooked={cooked > 0} onKeep={keepIt} onDiscard={fullScreen ? () => setSheet({ kind: 'discard' }) : undefined} />
          )}
          {addedNote && <div className="rd-added tiny" role="status">{addedNote}</div>}

          <div className="rd-cols">
            <div className="rd-col">
              {(onHand !== null || toBuy > 0) && (
                <div className={`rd-ai${showToBuy && canExpand ? ' is-open' : ''}`}>
                  <div className="rd-ai-sp"><svg viewBox="0 0 24 24"><path d="M12 2.5l1.7 5.2 5.3 1.6-5.3 1.6L12 16l-1.7-5.1-5.3-1.6 5.3-1.6z" /></svg></div>
                  <div className="rd-ai-tx">
                    {onHand !== null && (
                      <>
                        <b>{onHand.have} of {onHand.total}</b> {onHand.have === onHand.total ? 'ingredients on hand' : 'ingredients already on hand'}
                        {toBuy > 0 && ' — '}
                      </>
                    )}
                    {toBuy > 0 &&
                      (canExpand ? (
                        <button type="button" className="rd-ai-buy" aria-expanded={showToBuy} onClick={() => setShowToBuy((v) => !v)}>
                          <b>{toBuy} to buy</b>
                          <span className="rd-ai-caret">{showToBuy ? '▾' : '▸'}</span>
                        </button>
                      ) : (
                        <>
                          <b>{toBuy} to buy</b>
                          {onHand === null && ' for this recipe'}
                        </>
                      ))}
                    {showToBuy && canExpand && (
                      <ul className="rd-ai-list">
                        {toBuyNames.map((n) => (
                          <li key={n}>{n}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  {toBuy > 0 && (
                    <button type="button" className="rd-ai-go" onClick={addToGrocery}>Add to grocery</button>
                  )}
                </div>
              )}

              <section className="card rd-card rd-ings">
                <div className="rd-card-head">
                  <h2 className="card-h">Ingredients</h2>
                  <Stepper label="Servings" value={current} onChange={setServings} />
                </div>
                {ingredients.length === 0 && <p className="muted tiny">No ingredients recorded for this recipe.</p>}
                {ingredients.map((ing) => (
                  <IngredientRow key={ing.id} ing={ing} amount={amountOf(ing)} onSub={(val) => setSub(ing.name, val)} />
                ))}
                <div className="rd-ings-foot">
                  <span className="tiny muted">Amounts follow servings. Tap ⇄ to swap an ingredient.</span>
                  <span className="seg" role="group" aria-label="Units">
                    <button type="button" className={system === 'us' ? 'on' : ''} aria-pressed={system === 'us'} onClick={() => chooseSystem('us')}>US</button>
                    <button type="button" className={system === 'metric' ? 'on' : ''} aria-pressed={system === 'metric'} onClick={() => chooseSystem('metric')}>Metric</button>
                  </span>
                </div>
              </section>
            </div>

            <div className="rd-col">
              <section className="card rd-card rd-method">
                <h2 className="card-h">Method</h2>
                {steps.length === 0 && <p className="muted tiny">No steps recorded for this recipe.</p>}
                <ol className="rd-steps">
                  {steps.map((s) => (
                    <StepRow
                      key={s.stepNumber}
                      s={s}
                      chips={s.ingredients.map((c) => chipText(c, ingredients, { ratio, system }))}
                      onNote={(val) => setStepNote(s.stepNumber, val)}
                    />
                  ))}
                </ol>
              </section>

              <section className="card rd-card rd-notes">
                <h2 className="card-h">Your notes</h2>
                <label className="rd-notes-label">
                  <span className="tiny muted">Kept with this recipe, across re-imports</span>
                  <textarea
                    className="rd-notes-input"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    onBlur={() => void saveNotes()}
                    placeholder="e.g. doubles well · use less salt · the kids love this one"
                  />
                </label>
                {notesError && <p className="tiny cb-sheet-error" role="alert">{notesError}</p>}
                {recipe.notes && (
                  <details className="rd-srcnotes">
                    <summary>Recipe notes (from the source)</summary>
                    <div className="tiny muted rd-srcnotes-body">{recipe.notes}</div>
                  </details>
                )}
                <CookLog cooks={cooks} onEdit={(c) => setSheet({ kind: 'cook', cook: c })} />
              </section>
            </div>
          </div>

          <PairsWellWith data={pairings} onEdit={() => setSheet({ kind: 'pairings' })} />
          <MealsIncluding meals={recipe.meals ?? []} isSide={course === 'side'} busy={building} onBuild={buildMeal} />
        </div>
      </div>

      {scheduling && (
        <ScheduleModal recipe={recipe} onClose={() => setScheduling(false)} onScheduled={(label) => setAddedNote(`Scheduled for ${label}.`)} />
      )}
      {pickingGrocery && (
        <RecipeGroceryModal recipeId={recipe.id} title={recipe.title} ingredients={ingredients} ratio={ratio} formatAmount={amountOf} onClose={() => setPickingGrocery(false)} onAdded={onGroceryAdded} />
      )}
      {sheet?.kind === 'cook' && (
        <CookSheet
          cook={sheet.cook}
          onClose={() => setSheet(null)}
          onSave={(input) => (sheet.cook ? editCook(sheet.cook.id, input) : logCook(input))}
          onDelete={sheet.cook ? () => deleteCook(sheet.cook!.id) : undefined}
        />
      )}
      {sheet?.kind === 'collections' && (
        <CollectionsSheet recipeId={recipe.id} memberOf={collectionIds} onClose={() => setSheet(null)} onChange={setCollectionIds} />
      )}
      {sheet?.kind === 'pairings' && (
        <EditPairingsSheet recipeId={recipe.id} recipeTitle={recipe.title} initial={pairings} onClose={() => setSheet(null)} onSaved={setPairings} />
      )}
      {sheet?.kind === 'discard' && (
        <ConfirmDialog
          title={`Discard ${recipe.title}?`}
          message="It comes off your To try shelf and out of the cookbook."
          confirmLabel="Discard recipe"
          danger
          onConfirm={discard}
          onClose={() => setSheet(null)}
        />
      )}
      {usedMatches && (
        <CookConfirm
          title={recipe.title}
          matches={usedMatches}
          onClose={() => setUsedMatches(null)}
          onApplied={(n) => n > 0 && setAddedNote(`Pantry updated — ${n} item${n === 1 ? '' : 's'}.`)}
        />
      )}
    </div>
  )
}
