import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { Icon } from './icons'
import { ListsModal } from './components/ListsModal'
import { ListItemModal } from './components/ListItemModal'
import { PriorityFlag } from './components/priority'
import { GroceryBoard } from './components/GroceryBoard'
import { ShareListModal } from './components/ShareListModal'
import type { ShareListItem } from './components/share-list'
import { filterListItems } from './components/list-search'
import {
  groceryApi,
  useLists,
  useTemplates,
  useListDetail,
  usePersons,
  type ListItem,
  type ListSummary,
  type Person,
} from '../lib/api'
import { useTopbarRight } from './topbar-slot'
import '../styles/lists.css'
import { CHECK } from './components/CheckGlyph'
import { reportFailure } from './components/Toast'

// "Waffled suggests" chips are static in the handoff (no suggestion engine yet) —
// they add their label to the list when tapped. Called out in the summary.
const SUGGESTIONS = ['Bug spray', 'Phone chargers', 'Snacks for the drive', 'Trash bags']


// Pluralized summary line under the list name: "12 items · 2 done". The headline
// count is the active (unchecked) items only — completed items don't pad the total.
function summaryLine(items: ListItem[]): string {
  const active = items.filter((i) => !i.checked).length
  const done = items.length - active
  const head = `${active} item${active === 1 ? '' : 's'}`
  return done > 0 ? `${head} · ${done} done` : head
}

// Person avatar (color-tinted bubble + emoji), matching the handoff `av()`.
function Avatar({
  emoji,
  color,
  onClick,
}: {
  emoji: string | null
  color: string | null
  onClick?: (e: React.MouseEvent) => void
}) {
  return (
    <div
      className="av sm lav"
      style={{ background: `${color ?? '#A6A29B'}22` }}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      aria-label={onClick ? 'Assign' : undefined}
    >
      {emoji ?? '🙂'}
    </div>
  )
}

function ItemRow({
  item,
  people,
  onToggle,
  onAssign,
  onEdit,
  onDelete,
  onDragStart,
  onDragEnd,
  selecting,
  selected,
  onSelect,
}: {
  item: ListItem
  people: Person[]
  onToggle: (item: ListItem) => void
  onAssign: (item: ListItem, personId: string | null) => void
  onEdit: (item: ListItem) => void
  onDelete: (item: ListItem) => void
  onDragStart?: (item: ListItem) => void
  onDragEnd?: () => void
  selecting?: boolean
  selected?: boolean
  onSelect?: (item: ListItem) => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const a = item.assignee
  // Lists are hand-built, so attribution is "added by {name}" only; guard on
  // source anyway so any stray auto item doesn't claim a person added it.
  const addedBy = item.source !== 'auto' ? item.addedBy : null

  return (
    <div
      className={`litem ${item.checked ? 'done' : ''}${selecting ? ' selecting' : ''}${selected ? ' selected' : ''}`}
      draggable={!!onDragStart && !selecting}
      onDragStart={onDragStart && !selecting ? () => onDragStart(item) : undefined}
      onDragEnd={onDragEnd}
    >
      {/* In select mode the row shows ONLY the square selection box — the round
          completion checkbox is hidden so a tap can't accidentally check an item
          off while the user is trying to pick it. */}
      {selecting ? (
        <button
          type="button"
          className={`lck lsel ${selected ? 'on' : ''}`}
          aria-label={selected ? `Deselect ${item.name}` : `Select ${item.name}`}
          aria-pressed={!!selected}
          onClick={() => onSelect?.(item)}
        >
          {selected ? CHECK : null}
        </button>
      ) : (
        // Only the checkbox toggles; tapping the name opens the editor.
        <button
          type="button"
          className={`lck ${item.checked ? 'on' : ''}`}
          aria-label={item.checked ? `Uncheck ${item.name}` : `Check ${item.name}`}
          aria-pressed={item.checked}
          onClick={() => onToggle(item)}
        >
          {item.checked ? CHECK : null}
        </button>
      )}
      <button
        type="button"
        className="lnm lnm-btn"
        // While selecting, the name doubles as a select target; leave its label
        // implicit (the item text) so it doesn't collide with the checkbox's
        // "Select {name}" accessible name.
        aria-label={selecting ? undefined : `Edit ${item.name}`}
        onClick={() => (selecting ? onSelect?.(item) : onEdit(item))}
      >
        <PriorityFlag priority={item.priority} />
        <span className="lnm-text">{item.name}</span>
        {addedBy?.name && (
          <span className="gattr gattr-by">
            {addedBy.avatarEmoji && (
              <span
                className="gattr-av"
                aria-hidden
                style={addedBy.colorHex ? { background: `${addedBy.colorHex}22` } : undefined}
              >
                {addedBy.avatarEmoji}
              </span>
            )}
            added by {addedBy.name}
          </span>
        )}
      </button>
      {item.quantity ? <span className="lqty">{item.quantity}</span> : null}
      <div className="litem-assign" style={{ position: 'relative' }}>
        {a ? (
          <Avatar emoji={a.avatarEmoji} color={a.colorHex} onClick={() => setMenuOpen((v) => !v)} />
        ) : (
          <button
            type="button"
            className="av sm lav"
            aria-label="Assign"
            style={{ background: 'var(--panel)', color: 'var(--ink-3)', border: 0, cursor: 'pointer', fontSize: 14 }}
            onClick={() => setMenuOpen((v) => !v)}
          >
            +
          </button>
        )}
        {menuOpen && (
          <div className="assign-menu" style={{ right: 0, top: 36 }}>
            {people.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  onAssign(item, p.id)
                  setMenuOpen(false)
                }}
              >
                <span>{p.avatarEmoji ?? '🙂'}</span>
                {p.name}
              </button>
            ))}
            {a && (
              <button
                type="button"
                onClick={() => {
                  onAssign(item, null)
                  setMenuOpen(false)
                }}
              >
                <span>✕</span> Unassign
              </button>
            )}
          </div>
        )}
      </div>
      {/* × delete on the far right — hidden while selecting so a stray tap can't
          delete an item the user meant to pick. */}
      {!selecting && (
        <button type="button" className="litem-act litem-del" aria-label={`Delete ${item.name}`} onClick={() => onDelete(item)}>×</button>
      )}
    </div>
  )
}

// A just-checked item lingers in place this long (undo window) before tucking
// into the Completed section — mirrors the grocery board so the two list views
// behave the same.
const COMPLETE_GRACE_MS = 2000

// Split items into active (still on the list) and completed (checked off, past
// the grace window). Checked items are pulled OUT of their section into a single
// Completed group so they visibly "go somewhere" instead of lingering inline.
export function partitionListItems(
  items: ListItem[],
  recent: Set<string>
): { active: ListItem[]; completed: ListItem[] } {
  const active: ListItem[] = []
  const completed: ListItem[] = []
  for (const it of items) {
    if (it.checked && !recent.has(it.id)) completed.push(it)
    else active.push(it)
  }
  return { active, completed }
}

// Group items into sections (null section → "Items"), keeping the API's order
// (unchecked first, then checked) WITHIN each section. Sections themselves are
// ordered A–Z by name so they hold a fixed position — the API's item order isn't
// stable across refetches, and ordering by it made sections hop around as items
// were added/checked/moved. The no-section "Items" catch-all always sorts last.
export function groupBySection(items: ListItem[]): Array<{ title: string; key: string; items: ListItem[] }> {
  const order: string[] = []
  const map = new Map<string, ListItem[]>()
  for (const it of items) {
    const key = it.section ?? '__other__'
    if (!map.has(key)) {
      map.set(key, [])
      order.push(key)
    }
    map.get(key)!.push(it)
  }
  return order
    .map((key) => ({ key, title: key === '__other__' ? 'Items' : key, items: map.get(key)! }))
    .sort((a, b) => {
      if (a.key === '__other__') return 1
      if (b.key === '__other__') return -1
      return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
    })
}

// Assign sections to two columns by their position in the section order (even
// index → left, odd → right). Deliberately NOT balanced by item count: a running-
// count split reflows every time an item is checked off (its section's count
// changes), so sections visibly jump between columns. Index parity keeps each
// section anchored to its column regardless of how many items it has — it only
// shifts if a section empties out of the list entirely.
function splitColumns(sections: ReturnType<typeof groupBySection>) {
  const left: typeof sections = []
  const right: typeof sections = []
  sections.forEach((s, i) => (i % 2 === 0 ? left : right).push(s))
  return [left, right] as const
}

// A section chooser that can also create a NEW section inline. Shared by the add
// bar (pick where a new item lands) and the bulk toolbar (move selected items) so
// "make a new section" works the same in both. `value === undefined` shows the
// placeholder (bulk toolbar's unset state); `null` = the "No section" choice.
function SectionPicker({
  value,
  onChange,
  sections,
  ariaLabel,
  placeholder,
  noneLabel = 'No section',
  className = '',
  disabled = false,
}: {
  value: string | null | undefined
  onChange: (v: string | null) => void
  sections: string[]
  ariaLabel: string
  placeholder?: string
  noneLabel?: string
  className?: string
  disabled?: boolean
}) {
  const [creating, setCreating] = useState(false)
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (creating) inputRef.current?.focus() }, [creating])

  if (creating) {
    const confirm = () => {
      const name = draft.trim()
      if (name) onChange(name)
      setDraft('')
      setCreating(false)
    }
    const cancel = () => { setDraft(''); setCreating(false) }
    return (
      <span className={`lists-secpick-new ${className}`}>
        <input
          ref={inputRef}
          className="lists-secpick-input"
          value={draft}
          placeholder="New section"
          aria-label="New section name"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Guard against the enclosing add-bar <form> submitting on Enter.
            if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); confirm() }
            else if (e.key === 'Escape') { e.preventDefault(); cancel() }
          }}
        />
        <button type="button" className="linkbtn" onClick={confirm}>Add</button>
        <button type="button" className="linkbtn" aria-label="Cancel new section" onClick={cancel}>×</button>
      </span>
    )
  }

  return (
    <select
      className={`sel ${className}`}
      aria-label={ariaLabel}
      disabled={disabled}
      value={value === undefined ? '' : (value ?? '__none__')}
      onChange={(e) => {
        const v = e.target.value
        if (v === '__new__') { setCreating(true); return }
        if (placeholder !== undefined && v === '') return
        onChange(v === '__none__' ? null : v)
      }}
    >
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      <option value="__none__">{noneLabel}</option>
      {sections.map((s) => <option key={s} value={s}>{s}</option>)}
      {/* A just-created section isn't in `sections` yet (no item uses it until this
          value is committed) — render it so the select can actually SHOW the choice
          instead of snapping back to the first option and looking like it cleared. */}
      {typeof value === 'string' && value && !sections.includes(value) && (
        <option value={value}>{value}</option>
      )}
      <option value="__new__">+ New section…</option>
    </select>
  )
}

export function Lists() {
  const { lists, loading: listsLoading, error: listsError, refetch: refetchLists } = useLists()
  // The Plan's Grocery list button names the week it was showing. Read it once: it is
  // cleared from the history entry (a reload starts on this week) and dropped when the
  // board closes, so reopening the grocery list from here starts on this week too.
  const location = useLocation()
  const navigate = useNavigate()
  const [groceryWeek, setGroceryWeek] = useState<string | null>(
    () => (location.state as { groceryWeek?: string } | null)?.groceryWeek ?? null,
  )
  useEffect(() => {
    if ((location.state as { groceryWeek?: string } | null)?.groceryWeek) {
      navigate(location.pathname, { replace: true, state: null })
    }
  }, [location, navigate])
  const { templates } = useTemplates()
  const { persons } = usePersons()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [editingList, setEditingList] = useState<{ id: string; name: string; emoji: string | null } | null>(null)
  // A template the user chose "Use template" on — opens the create modal pre-pointed
  // at it so they can name the new list before it's created.
  const [templateModal, setTemplateModal] = useState<{ id: string; name: string; emoji: string | null } | null>(null)
  const [confirmDel, setConfirmDel] = useState(false)
  const [draft, setDraft] = useState('')
  const addingRef = useRef(false)
  const addInputRef = useRef<HTMLInputElement>(null)
  const [filterPerson, setFilterPerson] = useState<string | null>(null)
  const [filterMenu, setFilterMenu] = useState(false)
  // Free-text search over the selected list (name / section / quantity), matching
  // iOS. Purely local — the whole list is already in memory.
  const [query, setQuery] = useState('')
  // Opt-in "By priority" view. Off by default so changing an item's priority never
  // reorders the list (the manual/section order is preserved); on, it flattens the
  // sections into one list ordered highest-priority first.
  const [sortByPriority, setSortByPriority] = useState(false)
  const [itemModal, setItemModal] = useState<{ item: ListItem | null } | null>(null)
  // "Share list" — the same phone handoff the grocery board offers, for any list.
  const [sharing, setSharing] = useState(false)
  const [groceryOpen, setGroceryOpen] = useState(false)
  // Just-checked items lingering in place during the undo grace window.
  const [recent, setRecent] = useState<Set<string>>(new Set())
  // Completed section is collapsed by default (checked items tuck away).
  const [showDone, setShowDone] = useState(false)
  // Section chosen in the add bar. Stays selected across quick adds so several
  // items in a row land in the same section (mirrors iOS's mass-add behavior).
  const [addSection, setAddSection] = useState<string | null>(null)
  // Regular sections collapsed by the user (mirrors the grocery board's per-section
  // collapse). Keyed on the stable section key from groupBySection.
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set())
  const toggleSectionCollapse = (key: string) =>
    setCollapsedSections((s) => {
      const n = new Set(s)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return n
    })
  // Multi-select mode + the set of selected item ids, for bulk edit.
  const [selecting, setSelecting] = useState(false)
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set())
  const toggleItemSelected = (item: ListItem) =>
    setSelectedItems((s) => {
      const n = new Set(s)
      if (n.has(item.id)) n.delete(item.id)
      else n.add(item.id)
      return n
    })
  // Staged bulk edit: a change to section / assignee / priority is held here and
  // only written on "Done" — choosing a value no longer fires immediately. A key
  // is present ONLY if the user set it, so Done patches just those fields and
  // never wipes attributes the user didn't touch (tri-state: absent = leave,
  // null = clear, value = set).
  type BulkStaged = { section?: string | null; assignedTo?: string | null; priority?: number }
  const [bulkStaged, setBulkStaged] = useState<BulkStaged>({})
  const startSelecting = () => { setSelecting(true); setSelectedItems(new Set()); setBulkStaged({}) }
  const cancelSelecting = () => { setSelecting(false); setSelectedItems(new Set()); setBulkStaged({}) }
  // Drag-to-reorganize: the item being dragged (ref, not state, so the drop
  // handler reads it synchronously) + the section highlighted as a drop target.
  const dragId = useRef<string | null>(null)
  const [dragOverKey, setDragOverKey] = useState<string | null>(null)
  // Header overflow (⋯) menu: rename / save-as-template (or move-to-lists) / delete.
  const [actionsMenu, setActionsMenu] = useState(false)
  const actionsRef = useRef<HTMLDivElement>(null)
  // Close the ⋯ menu on any outside click, and reset the delete confirm with it.
  useEffect(() => {
    if (!actionsMenu) return
    const onDown = (e: MouseEvent) => {
      if (actionsRef.current && !actionsRef.current.contains(e.target as Node)) {
        setActionsMenu(false)
        setConfirmDel(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [actionsMenu])

  // On first load, the grocery list opens straight into its auto-built board
  // (its primary view) rather than the plain sectioned list. Without this you'd
  // land on the grocery list rendered as bare sections.
  const bootstrapped = useRef(false)
  useEffect(() => {
    if (bootstrapped.current || lists.length === 0) return
    bootstrapped.current = true
    const grocery = lists.find((l) => l.listType === 'grocery')
    if (grocery && selectedId === null) {
      setSelectedId(grocery.id)
      setGroceryOpen(true)
    }
  }, [lists, selectedId])

  // The hub (sidebar + list view) never renders the grocery list as plain
  // sections — opening grocery is a full-screen board takeover instead. A
  // template can be selected too (from the Templates group); it edits through the
  // same detail view.
  const selected: ListSummary | null = useMemo(() => {
    const byId = lists.find((l) => l.id === selectedId)
    if (byId && byId.listType !== 'grocery') return byId
    const tpl = templates.find((t) => t.id === selectedId)
    if (tpl) return tpl
    return lists.find((l) => l.listType !== 'grocery') ?? byId ?? lists[0] ?? null
  }, [lists, templates, selectedId])
  const isTemplate = selected?.listType === 'template'
  const { items, loading: itemsLoading, setItems, refetch: refetchItems } = useListDetail(selected?.id ?? null)

  // A search belongs to the list it was typed on — switching lists starts fresh
  // rather than showing the next list already filtered by a stale query.
  const selectedListId = selected?.id ?? null
  useEffect(() => {
    setQuery('')
  }, [selectedListId])

  // Stable so GroceryBoard's topbar effect (deps: [onBack]) doesn't re-fire every
  // render — an inline lambda here caused an infinite setState loop.
  const closeGrocery = useCallback(() => {
    setGroceryOpen(false)
    setGroceryWeek(null)
  }, [])

  // A list is worth sharing only while something on it is still outstanding.
  // Lives in the header's ⋯ menu beside Rename/Delete rather than the topbar —
  // it's an occasional action, and the topbar is for "Add item". (The grocery
  // board keeps its own topbar button: that board has no ⋯ menu.)
  const hasUnchecked = items.some((i) => !i.checked)

  useTopbarRight(
    () => (
      <>
        <button type="button" className="pill btn-primary topbar-new" onClick={() => setItemModal({ item: null })}>
          <Icon name="plus" />
          <span>Add item</span>
        </button>
      </>
    ),
    []
  )

  // Optimistic check toggle. A freshly-checked item lingers in place for a short
  // grace window (easy undo) before it tucks into the Completed section.
  async function toggle(item: ListItem) {
    const next = !item.checked
    if (next) {
      setRecent((s) => new Set(s).add(item.id))
      setTimeout(() => setRecent((s) => { const n = new Set(s); n.delete(item.id); return n }), COMPLETE_GRACE_MS)
    } else {
      setRecent((s) => { const n = new Set(s); n.delete(item.id); return n })
    }
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, checked: next } : i)))
    try {
      const updated = await groceryApi.patchListItem(item.id, { checked: next })
      setItems((prev) => prev.map((i) => (i.id === item.id ? updated : i)))
    } catch {
      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, checked: item.checked } : i)))
    }
  }

  // Move a dragged item into a different section (optimistic; PATCHes category).
  // Section key '__other__' means the null/"Items" section.
  async function moveToSection(id: string, sectionKey: string) {
    const item = items.find((i) => i.id === id)
    if (!item) return
    const target = sectionKey === '__other__' ? null : sectionKey
    if ((item.section ?? null) === target) return
    const snapshot = items
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, section: target } : i)))
    try {
      const updated = await groceryApi.patchListItem(id, { section: target })
      setItems((prev) => prev.map((i) => (i.id === id ? updated : i)))
    } catch {
      setItems(snapshot)
    }
  }

  async function assign(item: ListItem, personId: string | null) {
    try {
      const updated = await groceryApi.patchListItem(item.id, { assignedTo: personId })
      setItems((prev) => prev.map((i) => (i.id === item.id ? updated : i)))
    } catch (err) {
      reportFailure(err, 'Couldn’t reassign that item — try again.')
    }
  }

  // Optimistic delete; restore on failure.
  async function remove(item: ListItem) {
    let snapshot: ListItem[] = []
    setItems((prev) => {
      snapshot = prev
      return prev.filter((i) => i.id !== item.id)
    })
    try {
      await groceryApi.deleteItem(item.id)
      refetchLists()
    } catch {
      setItems(snapshot)
    }
  }

  // Manual "Clear completed": drop every checked item from the list now (server
  // soft-deletes them). Optimistic; restore on failure. Custom lists only.
  async function clearCompleted() {
    if (!selected || isTemplate) return
    let snapshot: ListItem[] = []
    setItems((prev) => {
      snapshot = prev
      return prev.filter((i) => !i.checked)
    })
    try {
      await groceryApi.clearCompleted(selected.id)
      refetchLists()
    } catch {
      setItems(snapshot)
    }
  }

  // Apply one attribute (section / assignee / priority) to every selected item in
  // one round-trip, then refetch. Selection is kept so several attributes can be
  // applied to the same set.
  async function applyBulk(patch: { section?: string | null; assignedTo?: string | null; priority?: number }) {
    const ids = [...selectedItems]
    if (!ids.length) return
    try {
      await groceryApi.bulkPatchItems(ids, patch)
      refetchItems()
      refetchLists()
    } catch (err) {
      reportFailure(err, 'Couldn’t update those items — try again.')
    }
  }

  // "Done": write only the fields the user actually staged, then leave select
  // mode. Building the patch from present keys keeps untouched attributes intact.
  async function commitBulk() {
    const patch: BulkStaged = {}
    if ('section' in bulkStaged) patch.section = bulkStaged.section
    if ('assignedTo' in bulkStaged) patch.assignedTo = bulkStaged.assignedTo
    if ('priority' in bulkStaged) patch.priority = bulkStaged.priority
    if (Object.keys(patch).length) await applyBulk(patch)
    cancelSelecting()
  }

  async function addItem(name: string) {
    const trimmed = name.trim()
    if (!trimmed || !selected || addingRef.current) return
    addingRef.current = true
    try {
      const item = await groceryApi.addListItem(selected.id, { name: trimmed, section: addSection })
      setItems((prev) => [...prev, item])
      refetchLists()
    } finally {
      addingRef.current = false
    }
  }

  function onAddSubmit(e: FormEvent) {
    e.preventDefault()
    addItem(draft).then(() => setDraft(''))
  }

  // Reset selection only if the selected id is gone from BOTH lists and templates
  // (converting a list to a template moves it between the two — don't clear it).
  useEffect(() => {
    if (selectedId && !lists.some((l) => l.id === selectedId) && !templates.some((t) => t.id === selectedId)) {
      setSelectedId(null)
    }
  }, [lists, templates, selectedId])

  // Clear per-list UI state whenever the selected list changes. This component is
  // long-lived (only `selectedId` changes when you switch lists), so without this a
  // pending multi-selection/staging or add-bar section would leak into the next list
  // — and pressing Done after switching would PATCH the PREVIOUS list's items.
  useEffect(() => {
    setSelecting(false)
    setSelectedItems(new Set())
    setBulkStaged({})
    setAddSection(null)
    setCollapsedSections(new Set())
  }, [selectedId])

  // Delete the selected list (and, server-side, its items). Two-tap confirm since
  // it discards anything not yet checked off.
  async function deleteSelected() {
    if (!selected) return
    if (!confirmDel) {
      setConfirmDel(true)
      return
    }
    try {
      await groceryApi.deleteList(selected.id)
    } catch (err) {
      setConfirmDel(false)
      reportFailure(err, 'Couldn’t delete that list — try again.')
      return
    }
    setConfirmDel(false)
    setActionsMenu(false)
    setSelectedId(null)
    refetchLists()
  }

  // Convert the selected list into a reusable template: it leaves YOUR LISTS and
  // moves to the TEMPLATES group (staying selected — the header switches to
  // template mode). Its items are unchecked server-side.
  async function saveSelectedAsTemplate() {
    if (!selected || isTemplate) return
    try {
      await groceryApi.saveAsTemplate(selected.id) // taps 'grocery' → both groups refetch
      refetchLists()
    } catch (err) {
      reportFailure(err, 'Couldn’t save that list as a template — try again.')
    }
  }

  // Use the selected template: open the create modal pre-pointed at it so the
  // user names the new list (a fresh list from the template's CURRENT items, all
  // unchecked, is created on submit).
  function useSelectedTemplate() {
    if (!selected || !isTemplate) return
    setTemplateModal({ id: selected.id, name: selected.name, emoji: selected.emoji })
  }

  // Move the selected template back into YOUR LISTS (undo a convert).
  async function moveTemplateToLists() {
    if (!selected || !isTemplate) return
    try {
      await groceryApi.unmarkTemplate(selected.id) // taps 'grocery' → both groups refetch
      refetchLists()
    } catch (err) {
      reportFailure(err, 'Couldn’t move that template back to your lists — try again.')
    }
  }

  if (listsError) {
    return <div className="muted" style={{ padding: 30 }}>Couldn't load your lists — try reloading or signing in again.</div>
  }

  // The grocery list opens its dedicated auto-built board (takes over the screen).
  if (groceryOpen) {
    return <GroceryBoard onBack={closeGrocery} initialWeek={groceryWeek} />
  }

  // Person filter and search stack: both narrow what's on screen, and the search
  // applies to completed items too (same as iOS) because it flows through
  // partitionListItems below.
  const byPerson = filterPerson ? items.filter((i) => i.assignee?.personId === filterPerson) : items
  const searching = query.trim().length > 0
  const visibleItems = filterListItems(byPerson, query)
  const { active: activeItems, completed: completedItems } = partitionListItems(visibleItems, recent)
  // While a search is running every section renders open: a match hiding inside a
  // section the user collapsed yesterday reads as "search is broken". Their collapse
  // choices are suspended, not forgotten — clearing the search puts them back. Same
  // for Completed, which is collapsed by default and would otherwise hide every
  // checked match behind a count.
  const sectionCollapsed = (key: string) => !searching && collapsedSections.has(key)
  const doneOpen = showDone || searching
  // The whole Completed group, ignoring both narrowing controls. Clear deletes every
  // checked item on the list, so the number printed beside it has to be that number —
  // "Completed 1 · Clear" that deletes thirty is a trap, not a count.
  const allCompleted = items.filter((i) => i.checked && !recent.has(i.id))
  const sections = groupBySection(activeItems)
  const [leftCol, rightCol] = splitColumns(sections)
  // Flattened, highest-priority-first view (stable — ties keep manual order).
  const prioritySorted = [...activeItems].sort((a, b) => (b.priority ?? 3) - (a.priority ?? 3))
  // Existing section names (for the add-bar picker + the item modal's datalist).
  const sectionNames = [...new Set(items.map((i) => i.section).filter((s): s is string => !!s))]

  return (
    <div className="lists-home">
      <div className="lists-rail">
        <div className="lists-rail-label">YOUR LISTS</div>
        <div className="lists-rail-items">
          {lists.map((l) => {
            const on = l.id === selected?.id
            const auto = l.listType === 'grocery'
            return (
              <button
                key={l.id}
                type="button"
                className={`list-item ${on ? 'on' : ''}`}
                onClick={() => {
                  setSelectedId(l.id)
                  setGroceryOpen(l.listType === 'grocery')
                  setConfirmDel(false)
                }}
              >
                <span className="lemo">{l.emoji ?? '📝'}</span>
                {l.name}
                <span className={`lct ${auto ? 'auto' : ''}`}>
                  {auto ? `✦ ${l.itemCount}` : l.itemCount}
                </span>
              </button>
            )
          })}
          {!listsLoading && lists.length === 0 && (
            <div className="tiny muted" style={{ padding: '4px 8px', fontWeight: 600 }}>No lists yet.</div>
          )}
        </div>
        <button type="button" className="btn btn-ghost lists-new" onClick={() => setCreating(true)}>
          <Icon name="plus" />
          New list
        </button>

        {templates.length > 0 && (
          <>
            <div className="lists-rail-label lists-rail-tpl">TEMPLATES</div>
            <div className="lists-rail-items">
              {templates.map((t) => {
                const on = t.id === selected?.id
                return (
                  <button
                    key={t.id}
                    type="button"
                    className={`list-item ${on ? 'on' : ''}`}
                    onClick={() => {
                      setSelectedId(t.id)
                      setGroceryOpen(false)
                      setConfirmDel(false)
                    }}
                  >
                    <span className="lemo">{t.emoji ?? '📑'}</span>
                    {t.name}
                    <span className="lct">{t.itemCount}</span>
                  </button>
                )
              })}
            </div>
          </>
        )}
      </div>

      <div className="lists-main">
        {selected && (
          <>
            <div className="lists-head">
              <div className="lists-head-emoji">{selected.emoji ?? (isTemplate ? '📑' : '📝')}</div>
              <div className="card-h wf-serif lists-head-name">
                {selected.name}
                {isTemplate && <span className="lists-tpl-badge">TEMPLATE</span>}
              </div>
              <div className="muted" style={{ fontWeight: 600 }}>
                {isTemplate ? `${items.length} item${items.length === 1 ? '' : 's'}` : summaryLine(items)}
              </div>
              <div className="lists-head-actions">
              {/* Search sits first in the action group, ahead of the filter pills —
                  it narrows the same view they do. Local only; the list is already
                  loaded. */}
              <div className="lists-search-wrap">
                <input
                  className="lists-search"
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Escape') setQuery('') }}
                  placeholder="Search this list…"
                  aria-label="Search this list"
                  autoComplete="off"
                  spellCheck={false}
                />
                {query !== '' && (
                  <button
                    type="button"
                    className="lists-search-clear"
                    aria-label="Clear search"
                    onClick={() => setQuery('')}
                  >
                    ×
                  </button>
                )}
              </div>
              <div className="filter-wrap" onClick={(e) => e.stopPropagation()}>
                <button type="button" className="pill filter-pill" onClick={() => setFilterMenu((v) => !v)}>
                  <Icon name="filter" />
                  {filterPerson ? persons.find((p) => p.id === filterPerson)?.name ?? 'Everyone' : 'Everyone'}
                </button>
                {filterMenu && (
                  <div className="assign-menu" style={{ right: 0, top: 40 }}>
                    <button type="button" onClick={() => { setFilterPerson(null); setFilterMenu(false) }}>
                      <span>👪</span> Everyone
                    </button>
                    {persons.map((p) => (
                      <button key={p.id} type="button" onClick={() => { setFilterPerson(p.id); setFilterMenu(false) }}>
                        <span>{p.avatarEmoji ?? '🙂'}</span> {p.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                className={`pill filter-pill${sortByPriority ? ' on' : ''}`}
                aria-pressed={sortByPriority}
                title="Sort this list by priority (highest first)"
                onClick={() => setSortByPriority((v) => !v)}
              >
                <Icon name="filter" /> {sortByPriority ? 'By priority' : 'Sort: manual'}
              </button>
              {!selecting && (
                <button
                  type="button"
                  className="pill filter-pill lists-select-pill"
                  title="Select multiple items to edit at once"
                  onClick={startSelecting}
                >
                  <Icon name="tasks" /> Select
                </button>
              )}
              {isTemplate && (
                <button type="button" className="pill btn-primary" style={{ cursor: 'pointer' }} title="Create a new list from this template (current items, unchecked)" onClick={useSelectedTemplate}>
                  ▶ Use template
                </button>
              )}
              <div className="filter-wrap" ref={actionsRef} onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className="pill lists-more"
                  aria-label="More actions"
                  aria-haspopup="menu"
                  aria-expanded={actionsMenu}
                  onClick={() => { setActionsMenu((v) => !v); setConfirmDel(false) }}
                >
                  ⋯
                </button>
                {actionsMenu && (
                  <div className="assign-menu" style={{ right: 0, top: 40 }}>
                    <button type="button" onClick={() => { setEditingList({ id: selected.id, name: selected.name, emoji: selected.emoji }); setActionsMenu(false) }}>
                      <span aria-hidden>✎</span> {isTemplate ? 'Rename template' : 'Rename'}
                    </button>
                    {/* Only worth offering while something is still outstanding. */}
                    {hasUnchecked && (
                      <button type="button" onClick={() => { setSharing(true); setActionsMenu(false) }}>
                        <span aria-hidden>📤</span> Share list
                      </button>
                    )}
                    {isTemplate ? (
                      <button type="button" onClick={() => { moveTemplateToLists(); setActionsMenu(false) }}>
                        <span aria-hidden>↩</span> Move to Lists
                      </button>
                    ) : (
                      <button type="button" onClick={() => { saveSelectedAsTemplate(); setActionsMenu(false) }}>
                        <span aria-hidden>📑</span> Save as template
                      </button>
                    )}
                    {/* Two-tap confirm: the first tap keeps the menu open so the second can land. */}
                    <button type="button" className="lists-more-del" onClick={deleteSelected}>
                      <span aria-hidden>🗑</span> {confirmDel ? 'Tap again to delete' : isTemplate ? 'Delete template' : 'Delete'}
                    </button>
                  </div>
                )}
              </div>
              </div>
            </div>
            <div className="tiny muted lists-hint">
              {isTemplate
                ? 'This is a template · edit its items here and every list you make from it uses the latest'
                : 'Tap the box to check off · tap an item to edit · tap an avatar to assign'}
            </div>

            <form className="ai-bar lists-addbar" onSubmit={onAddSubmit}>
              <div className="ai-spark" aria-hidden>
                <Icon name="spark" />
              </div>
              <input
                ref={addInputRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={'Add to this list… “bug spray and 2 water bottles”'}
                aria-label="Add to this list"
              />
              <SectionPicker
                className="lists-addbar-sec"
                ariaLabel="Section for new items"
                value={addSection}
                sections={sectionNames}
                onChange={setAddSection}
              />
              <div className="mic" aria-hidden>
                <Icon name="mic" />
              </div>
            </form>

            <div className="lists-suggest">
              <span className="tiny lists-suggest-label">Waffled suggests:</span>
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" className="sug-chip" onClick={() => addItem(s)}>
                  <svg viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: '<path d="M12 5v14M5 12h14"/>' }} />
                  {s}
                </button>
              ))}
            </div>

            {selecting && (
              <div className="lists-bulkbar" role="toolbar" aria-label="Bulk edit selected items">
                <span className="lists-bulkbar-n">{selectedItems.size} selected</span>
                <SectionPicker
                  ariaLabel="Set section for selected"
                  placeholder="Section…"
                  value={'section' in bulkStaged ? bulkStaged.section : undefined}
                  sections={sectionNames}
                  disabled={selectedItems.size === 0}
                  onChange={(v) => setBulkStaged((s) => ({ ...s, section: v }))}
                />
                <select
                  className="sel"
                  aria-label="Assign selected to"
                  value={'assignedTo' in bulkStaged ? (bulkStaged.assignedTo ?? '__none__') : ''}
                  disabled={selectedItems.size === 0}
                  onChange={(e) => { const v = e.target.value; if (v) setBulkStaged((s) => ({ ...s, assignedTo: v === '__none__' ? null : v })) }}
                >
                  <option value="">Assign…</option>
                  <option value="__none__">Unassign</option>
                  {persons.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <select
                  className="sel"
                  aria-label="Set priority for selected"
                  value={'priority' in bulkStaged ? String(bulkStaged.priority) : ''}
                  disabled={selectedItems.size === 0}
                  onChange={(e) => { const v = e.target.value; if (v) setBulkStaged((s) => ({ ...s, priority: Number(v) })) }}
                >
                  <option value="">Priority…</option>
                  <option value="5">5 · urgent</option>
                  <option value="4">4</option>
                  <option value="3">3 · normal</option>
                  <option value="2">2</option>
                  <option value="1">1 · not urgent</option>
                </select>
                <div className="lists-bulkbar-actions">
                  <button type="button" className="btn btn-ghost" onClick={cancelSelecting}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-primary" disabled={selectedItems.size === 0} onClick={commitBulk}>
                    Done
                  </button>
                </div>
              </div>
            )}

            {items.length === 0 && !itemsLoading ? (
              <div className="lists-empty">This list is empty — add something above.</div>
            ) : visibleItems.length === 0 ? (
              // A search that comes up dry says so in the search's own words — the
              // person-filter message only fits when the person filter is what
              // emptied the view.
              searching ? (
                <div className="lists-empty">No items match “{query.trim()}”.</div>
              ) : (
                <div className="lists-empty">Nothing assigned to {persons.find((p) => p.id === filterPerson)?.name ?? 'them'} here.</div>
              )
            ) : (
              <>
                {activeItems.length > 0 && sortByPriority && (
                  <div className="lists-section">
                    <div className="lists-section-title">By priority</div>
                    {prioritySorted.map((it) => (
                      <ItemRow
                        key={it.id}
                        item={it}
                        people={persons}
                        onToggle={toggle}
                        onAssign={assign}
                        onEdit={(i) => setItemModal({ item: i })}
                        onDelete={remove}
                        selecting={selecting}
                        selected={selectedItems.has(it.id)}
                        onSelect={toggleItemSelected}
                      />
                    ))}
                  </div>
                )}
                {activeItems.length > 0 && !sortByPriority && (
                  <div className="lists-grid">
                    {[leftCol, rightCol].map((col, ci) => (
                      <div key={ci} className="lists-col">
                        {col.map((sec) => (
                          <div
                            key={sec.key}
                            className={`lists-section${dragOverKey === sec.key ? ' drag-over' : ''}`}
                            onDragOver={(e) => { if (dragId.current) { e.preventDefault(); setDragOverKey(sec.key) } }}
                            onDragLeave={() => setDragOverKey((k) => (k === sec.key ? null : k))}
                            onDrop={() => {
                              const id = dragId.current
                              dragId.current = null
                              setDragOverKey(null)
                              if (id) moveToSection(id, sec.key)
                            }}
                          >
                            <button
                              type="button"
                              className="lists-section-title lists-section-toggle"
                              aria-expanded={!sectionCollapsed(sec.key)}
                              aria-disabled={searching}
                              // Inert while searching, like the Completed header: the
                              // search forces the section open, so a click here would
                              // be remembered with no visible effect and hide a section
                              // the user never chose to collapse once they cleared.
                              onClick={() => { if (!searching) toggleSectionCollapse(sec.key) }}
                            >
                              <span className={`cal-chev ${sectionCollapsed(sec.key) ? '' : 'open'}`} aria-hidden>›</span>
                              <span className="lists-section-name">{sec.title}</span>
                              <span className="ga-n">{sec.items.length}</span>
                            </button>
                            {!sectionCollapsed(sec.key) && sec.items.map((it) => (
                              <ItemRow
                                key={it.id}
                                item={it}
                                people={persons}
                                onToggle={toggle}
                                onAssign={assign}
                                onEdit={(i) => setItemModal({ item: i })}
                                onDelete={remove}
                                onDragStart={(i) => { dragId.current = i.id }}
                                onDragEnd={() => { dragId.current = null; setDragOverKey(null) }}
                                selecting={selecting}
                                selected={selectedItems.has(it.id)}
                                onSelect={toggleItemSelected}
                              />
                            ))}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
                {activeItems.length === 0 && completedItems.length > 0 && (
                  <div className="lists-empty">All done — everything’s checked off. 🎉</div>
                )}
                {/* Completed — checked items tuck here; collapsible, un-check to restore. */}
                {completedItems.length > 0 && (
                  <div className="lists-section lists-completed">
                    <div
                      className="lists-completed-h"
                      role="button"
                      tabIndex={0}
                      aria-expanded={doneOpen}
                      aria-disabled={searching}
                      // Inert while searching: the search forces this group open, so a
                      // click here would flip a state with no visible effect — and the
                      // user would find Completed mysteriously re-collapsed (or opened)
                      // once they cleared the search.
                      onClick={() => { if (!searching) setShowDone((v) => !v) }}
                    >
                      <span className={`cal-chev ${doneOpen ? 'open' : ''}`} aria-hidden>›</span>
                      <span>Completed</span>
                      <span className="ga-n">{allCompleted.length}</span>
                      {!isTemplate && (
                        <button
                          type="button"
                          className="linkbtn lists-clear-done"
                          onClick={(e) => { e.stopPropagation(); clearCompleted() }}
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    {doneOpen && (
                      <div className="lists-completed-list">
                        {completedItems.map((it) => (
                          <ItemRow key={it.id} item={it} people={persons} onToggle={toggle} onAssign={assign} onEdit={(i) => setItemModal({ item: i })} onDelete={remove} />
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}
        {!selected && !listsLoading && (
          <div className="lists-empty">No list selected. Create one with “New list”.</div>
        )}
      </div>

      {creating && (
        <ListsModal
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            refetchLists()
            setSelectedId(id)
          }}
        />
      )}
      {editingList && (
        <ListsModal
          list={editingList}
          onClose={() => setEditingList(null)}
          onSaved={refetchLists}
        />
      )}
      {templateModal && (
        <ListsModal
          fromTemplate={templateModal}
          onClose={() => setTemplateModal(null)}
          onCreated={(id) => {
            setSelectedId(id)
            setGroceryOpen(false)
          }}
        />
      )}
      {sharing && (
        <ShareListModal
          // A custom list groups by section where the grocery board groups by
          // aisle — same shape to the formatter, which orders unknown groups by
          // first appearance and drops headers entirely for an ungrouped list.
          items={items.map<ShareListItem>((i) => ({
            name: i.name,
            quantity: i.quantity,
            checked: i.checked,
            aisle: i.section ?? '',
            store: i.store ?? null,
            assignee: i.assignee?.name ?? null,
          }))}
          onClose={() => setSharing(false)}
        />
      )}
      {itemModal && selected && (
        <ListItemModal
          listId={selected.id}
          item={itemModal.item}
          persons={persons}
          sections={sectionNames}
          onClose={() => setItemModal(null)}
          onSaved={() => {
            refetchItems()
            refetchLists()
          }}
        />
      )}
    </div>
  )
}
