import { useEffect, useId, useState, type FormEvent } from 'react'
import {
  cookbookApi,
  type CookbookCard,
  type CookbookCollection,
  type CookbookRowOption,
} from '../../lib/api'
import { CHECK } from './CheckGlyph'
import { cardGradient } from './CookbookCards'

// The Cookbook's three sheets: Edit rows (order + hide, per household), New collection,
// and the Add-to-collection picker. All use the shared .modal-overlay / .modal-card frame.

export const serverMessage = (err: unknown, fallback: string) => (err as { body?: { message?: string } }).body?.message ?? fallback

// Exported: the recipe page's sheets (Mark cooked, Add to collection, Edit pairings) use the same frame.
export function Sheet({ title, onClose, wide, children }: { title: string; onClose: () => void; wide?: boolean; children: React.ReactNode }) {
  const id = useId()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-card cb-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        style={{ maxWidth: wide ? 560 : 440 }}
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" className="modal-close" aria-label="Close" onClick={onClose}>×</button>
        <div id={id} className="wf-serif cb-sheet-t">{title}</div>
        {children}
      </div>
    </div>
  )
}

const KIND_LABEL: Record<CookbookRowOption['kind'], string> = { shelf: 'Smart shelf', meals: 'Meal templates', collection: 'Collection' }

export function EditRowsModal({ rows, onClose }: { rows: CookbookRowOption[]; onClose: () => void }) {
  const [list, setList] = useState(rows)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const move = (i: number, d: -1 | 1) =>
    setList((l) => {
      const j = i + d
      if (j < 0 || j >= l.length) return l
      const next = [...l]
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })
  const toggle = (key: string) => setList((l) => l.map((r) => (r.key === key ? { ...r, hidden: !r.hidden } : r)))

  async function save() {
    setSaving(true)
    setError(null)
    try {
      await cookbookApi.saveRows(list.map((r) => ({ key: r.key, hidden: r.hidden })))
      onClose()
    } catch (err) {
      setError(serverMessage(err, 'Couldn’t save the rows.'))
      setSaving(false)
    }
  }

  return (
    <Sheet title="Edit rows" onClose={onClose}>
      <p className="tiny muted cb-sheet-sub">Order and show the rows on the Cookbook home. This applies to everyone in the household.</p>
      <ol className="cb-rows-list">
        {list.map((r, i) => (
          <li key={r.key} className={`cb-rows-item ${r.hidden ? 'off' : ''}`}>
            <span className="cb-rows-move">
              <button type="button" className="icon-btn" aria-label={`Move ${r.title} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
              </button>
              <button type="button" className="icon-btn" aria-label={`Move ${r.title} down`} disabled={i === list.length - 1} onClick={() => move(i, 1)}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
              </button>
            </span>
            <span className="cb-rows-name">
              <span className="eyebrow">{KIND_LABEL[r.kind]}</span>
              <span className="cb-rows-title">{r.title}</span>
            </span>
            <span
              role="switch"
              tabIndex={0}
              aria-checked={!r.hidden}
              aria-label={`Show ${r.title}`}
              className={`toggle ${r.hidden ? '' : 'on'}`}
              onClick={() => toggle(r.key)}
              onKeyDown={(e) => {
                if (e.key === ' ' || e.key === 'Enter') {
                  e.preventDefault()
                  toggle(r.key)
                }
              }}
            />
          </li>
        ))}
      </ol>
      {error && <p className="tiny cb-sheet-error" role="alert">{error}</p>}
      <div className="cb-sheet-actions">
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={saving} onClick={save}>Save</button>
      </div>
    </Sheet>
  )
}

export function NewCollectionModal({ onClose, onCreated }: { onClose: () => void; onCreated?: (c: CookbookCollection) => void }) {
  const [name, setName] = useState('')
  const [emoji, setEmoji] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim() || saving) return
    setSaving(true)
    setError(null)
    try {
      const c = await cookbookApi.createCollection({ name: name.trim(), emoji: emoji.trim() || null })
      onCreated?.(c)
      onClose()
    } catch (err) {
      setError(serverMessage(err, 'Couldn’t create the collection.'))
      setSaving(false)
    }
  }

  return (
    <Sheet title="New collection" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="field-row">
          <label className="field" style={{ flex: 3 }}>
            <span>Name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Rice dishes" autoFocus maxLength={80} />
          </label>
          <label className="field" style={{ flex: 1 }}>
            <span>Emoji</span>
            <input value={emoji} onChange={(e) => setEmoji(e.target.value)} placeholder="🍚" maxLength={16} />
          </label>
        </div>
        {error && <p className="tiny cb-sheet-error" role="alert">{error}</p>}
        <div className="cb-sheet-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={!name.trim() || saving}>Create</button>
        </div>
      </form>
    </Sheet>
  )
}

// Exported for the meal template's hand-picked pool editor.
export function PickRow({ card, checked, already, onToggle }: { card: CookbookCard; checked: boolean; already: boolean; onToggle: () => void }) {
  const emoji = card.type === 'meal' ? (card.dishes[0]?.emoji ?? '🍽️') : (card.emoji ?? '🍽️')
  return (
    <label className={`cb-pick ${already ? 'already' : ''}`}>
      <input type="checkbox" className="sr-only" checked={checked || already} disabled={already} onChange={onToggle} aria-label={card.title} />
      <span className={`cb-check ${checked || already ? 'on' : ''}`} aria-hidden="true">{(checked || already) && CHECK}</span>
      <span className={`cb-pick-img ${cardGradient(card.id, card.type === 'recipe' ? card.course : null)}`} aria-hidden="true">{emoji}</span>
      <span className="cb-pick-t">{card.title}</span>
      <span className="tiny muted">{already ? 'Added' : card.type === 'meal' ? 'Meal' : ''}</span>
    </label>
  )
}

