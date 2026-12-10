// Lists domain — matches the handoff Lists mock (multi-list, parameterized).
// The household has many named lists (Groceries, Lake trip packing, Target run,
// Costco, …) each with an emoji + live item count. Items carry a section
// (CLOTHES / GEAR / FOR THE KIDS via `category`), a freeform quantity ("×4"),
// an assignee (avatar) and a checked state. The grocery list keeps its existing
// get-or-create endpoints (the Today dashboard's Grocery card depends on them).
import { getPool, query } from '../../platform/db'
import { type Tenant } from '../households/households'
import { getRecipe, listIngredients, getOverrides } from '../meals/meals.service'
import { aisleFor, isStaple } from './aisles'
// Read-time only, and deliberately so — see groceryBoard.
import { pantryHitsForNames } from '../pantry/presence'
import { formatAmount, normalizeQuantity, parseQuantity, plainQuantity } from './quantity'
import type { ListRow, ListItemRow, CreateListInput, PatchItemInput } from './lists.types'
import { badRequest, httpError } from '../../platform/http-error'
import { moduleEnabled } from '../../platform/modules'
import { assertPersonInHousehold } from '../../platform/household-refs'

export async function getOrCreateGroceryList(tenant: Tenant): Promise<ListRow> {
  const found = await query<ListRow>(
    `select * from lists
       where household_id = $1 and list_type = 'grocery' and deleted_at is null
       order by created_at limit 1`,
    [tenant.householdId]
  )
  if (found.rows[0]) return found.rows[0]
  const created = await query<ListRow>(
    `insert into lists (household_id, name, emoji, list_type, is_auto_built, created_by)
     values ($1, 'Grocery', '🛒', 'grocery', false, $2)
     returning *`,
    [tenant.householdId, tenant.personId]
  )
  return created.rows[0]
}

// All of the household's lists with their live item count — the number of items
// still to do. Checked items are excluded for EVERY list type: on a custom list a
// checked item is done; on the grocery list it's in the cart. Either way the rail
// badge counts what's left, so it ticks down as you shop / check things off.
export async function listLists(householdId: string) {
  const { rows } = await query<ListRow & { item_count: string }>(
    `select l.id, l.name, l.emoji, l.list_type, l.is_auto_built, l.sort_mode,
            (select count(*) from list_items i
              where i.list_id = l.id and i.deleted_at is null and not i.checked) as item_count
       from lists l
      where l.household_id = $1 and l.deleted_at is null and l.list_type <> 'template'
      order by (l.list_type = 'grocery') desc, l.sort_order, l.created_at`,
    [householdId]
  )
  return rows.map((r) => ({ ...presentList(r), itemCount: Number(r.item_count) }))
}

export async function getList(householdId: string, id: string): Promise<ListRow | null> {
  const { rows } = await query<ListRow>(
    `select * from lists where household_id = $1 and id = $2 and deleted_at is null`,
    [householdId, id]
  )
  return rows[0] ?? null
}

export async function createList(tenant: Tenant, input: CreateListInput): Promise<ListRow> {
  const { rows } = await query<ListRow>(
    `insert into lists (household_id, name, emoji, list_type, is_auto_built, sort_order, created_by)
     values ($1, $2, $3, 'custom', false, coalesce($4, 0), $5)
     returning *`,
    [tenant.householdId, input.name, input.emoji ?? null, input.sortOrder ?? null, tenant.personId]
  )
  return rows[0]
}

// POST /api/lists and the MCP create_list tool.
export async function createListFromInput(tenant: Tenant, body: Partial<CreateListInput>): Promise<ListRow> {
  if (typeof body.name !== 'string' || !body.name.trim()) throw badRequest('name is required')
  return createList(tenant, { ...body, name: body.name.trim() })
}

export async function updateList(
  householdId: string,
  id: string,
  patch: { name?: string; emoji?: string | null }
): Promise<ListRow | null> {
  const sets: string[] = []
  const vals: unknown[] = []
  let i = 1
  if (typeof patch.name === 'string') {
    sets.push(`name = $${i++}`)
    vals.push(patch.name)
  }
  if ('emoji' in patch) {
    sets.push(`emoji = $${i++}`)
    vals.push(patch.emoji ?? null)
  }
  if (sets.length === 0) return getList(householdId, id)
  vals.push(householdId, id)
  const { rows } = await query<ListRow>(
    `update lists set ${sets.join(', ')}
      where household_id = $${i++} and id = $${i++} and deleted_at is null
      returning *`,
    vals
  )
  return rows[0] ?? null
}

// PATCH /api/lists/:id and the MCP update_list tool: rename and/or change the emoji.
export async function updateListFromInput(
  householdId: string,
  id: string,
  body: { name?: unknown; emoji?: string | null }
): Promise<ListRow> {
  const notFound = () => httpError(404, 'list not found', 'NotFound')
  if (!UUID_RE.test(id)) throw notFound()
  if (typeof body.name === 'string' && !body.name.trim()) throw badRequest('name cannot be empty')
  const patch: { name?: string; emoji?: string | null } = {}
  if (typeof body.name === 'string') patch.name = body.name.trim()
  if ('emoji' in body) patch.emoji = body.emoji ?? null
  const list = await updateList(householdId, id, patch)
  if (!list) throw notFound()
  return list
}

// Deleting a list takes its items with it — a shopping/packing list is throwaway,
// so any items not yet checked off go too (cascade, in one transaction) rather
// than lingering as orphaned rows.
export async function softDeleteList(householdId: string, id: string): Promise<boolean> {
  const client = await getPool().connect()
  try {
    await client.query('begin')
    const r = await client.query(
      `update lists set deleted_at = now()
         where household_id = $1 and id = $2 and deleted_at is null`,
      [householdId, id]
    )
    const found = (r.rowCount ?? 0) > 0
    if (found) {
      await client.query(
        `update list_items set deleted_at = now()
           where household_id = $1 and list_id = $2 and deleted_at is null`,
        [householdId, id]
      )
    }
    await client.query('commit')
    return found
  } catch (err) {
    await client.query('rollback')
    throw err
  } finally {
    client.release()
  }
}

// ---- list templates (mark-as-template / apply) ------------------------------
// A template is a `lists` row with list_type='template' whose items are stored
// unchecked; there's no separate table (Option A). Templates are filtered out of
// the normal rail (listLists filters list_type<>'template') and surfaced in their
// own "Templates" group. Marking a list as a template CONVERTS it in place (it
// stops being an active list and becomes the reusable one), so there's exactly
// one editable copy — edit it and every list you spin off it reflects the change.

// The household's saved templates (newest first).
export async function listTemplates(householdId: string) {
  const { rows } = await query<ListRow & { item_count: string }>(
    `select l.id, l.name, l.emoji, l.list_type, l.is_auto_built, l.sort_mode,
            (select count(*) from list_items i
              where i.list_id = l.id and i.deleted_at is null and not i.checked) as item_count
       from lists l
      where l.household_id = $1 and l.deleted_at is null and l.list_type = 'template'
      order by l.created_at desc`,
    [householdId]
  )
  return rows.map((r) => ({ ...presentList(r), itemCount: Number(r.item_count) }))
}

// Mark a list as a reusable template by CONVERTING it in place (list_type ->
// 'template'), unchecking its items so it reads as a clean starting point. No
// copy is made, so there's a single editable template — no drift, no duplicates.
// Only a plain 'custom' list can be converted (the auto grocery list is off
// limits, and templates/grocery return null). One transaction. Returns the
// updated row, or null if there's no eligible list.
export async function convertToTemplate(householdId: string, id: string): Promise<ListRow | null> {
  const client = await getPool().connect()
  try {
    await client.query('begin')
    const upd = await client.query<ListRow>(
      `update lists set list_type = 'template'
         where household_id = $1 and id = $2 and deleted_at is null and list_type = 'custom'
         returning *`,
      [householdId, id]
    )
    const row = upd.rows[0]
    if (!row) {
      await client.query('rollback')
      return null
    }
    await client.query(
      `update list_items set checked = false, checked_at = null, checked_by = null
         where household_id = $1 and list_id = $2 and deleted_at is null`,
      [householdId, id]
    )
    await client.query('commit')
    return row
  } catch (err) {
    await client.query('rollback')
    throw err
  } finally {
    client.release()
  }
}

// Move a template back into the active Lists rail (list_type -> 'custom'), e.g.
// to undo an accidental convert. Returns the updated row, or null if it isn't a
// template in this household.
export async function convertToList(householdId: string, id: string): Promise<ListRow | null> {
  const { rows } = await query<ListRow>(
    `update lists set list_type = 'custom'
       where household_id = $1 and id = $2 and deleted_at is null and list_type = 'template'
       returning *`,
    [householdId, id]
  )
  return rows[0] ?? null
}

// Apply a template: spin up a fresh list_type='custom' list from the template's
// items, all unchecked, recording source_template_id for provenance. Returns null
// if the template isn't a live template in this household. One transaction.
export async function applyTemplate(
  tenant: Tenant,
  templateId: string,
  name?: string
): Promise<ListRow | null> {
  const client = await getPool().connect()
  try {
    await client.query('begin')
    const tpl = await client.query<ListRow>(
      `select * from lists where household_id = $1 and id = $2 and deleted_at is null and list_type = 'template'`,
      [tenant.householdId, templateId]
    )
    const template = tpl.rows[0]
    if (!template) {
      await client.query('rollback')
      return null
    }
    const created = await client.query<ListRow>(
      `insert into lists (household_id, name, emoji, list_type, is_auto_built, source_template_id, created_by)
       values ($1, $2, $3, 'custom', false, $4, $5)
       returning *`,
      [tenant.householdId, (name && name.trim()) || template.name, template.emoji, templateId, tenant.personId]
    )
    const list = created.rows[0]
    await client.query(
      `insert into list_items
         (household_id, list_id, name, quantity, category, store, source, sort_order, created_by, checked)
       select household_id, $2, name, quantity, category, store, source, sort_order, $3, false
         from list_items
        where household_id = $1 and list_id = $4 and deleted_at is null`,
      [tenant.householdId, list.id, tenant.personId, templateId]
    )
    await client.query('commit')
    return list
  } catch (err) {
    await client.query('rollback')
    throw err
  } finally {
    client.release()
  }
}

export async function listItems(householdId: string, listId: string): Promise<ListItemRow[]> {
  const { rows } = await query<ListItemRow>(
    `select i.*, p.name as assignee_name, p.avatar_emoji as assignee_avatar, p.color_hex as assignee_color,
            cb.name as creator_name, cb.avatar_emoji as creator_avatar, cb.color_hex as creator_color
       from list_items i
       left join persons p on p.id = i.assigned_to and p.deleted_at is null
       left join persons cb on cb.id = i.created_by and cb.deleted_at is null
      where i.household_id = $1 and i.list_id = $2 and i.deleted_at is null
      order by i.checked, i.sort_order nulls last, i.created_at`,
    [householdId, listId]
  )
  return rows
}

// The store box is free text and every client writes it (web + iOS), so the same shop
// typed with different capitalisation has to land on one store — otherwise the By-store
// view splits into two identically-labelled sections and the quick-select offers both.
// Trims, then snaps onto the casing the household already uses (most-used wins); a
// genuinely new store keeps whatever the user typed.
export async function canonicalStore(householdId: string, store: string | null | undefined): Promise<string | null> {
  const trimmed = store?.trim()
  if (!trimmed) return null
  const { rows } = await query<{ store: string }>(
    `select store from list_items
       where household_id = $1 and deleted_at is null
         and store is not null and lower(btrim(store)) = lower($2)
       group by store
       order by count(*) desc, store
       limit 1`,
    [householdId, trimmed]
  )
  return rows[0]?.store ?? trimmed
}

export async function addItem(
  tenant: Tenant,
  listId: string,
  input: { name: string; quantity?: string | null; category?: string | null; store?: string | null; assignedTo?: string | null; priority?: number }
): Promise<ListItemRow> {
  const { rows } = await query<ListItemRow>(
    `with ins as (
       insert into list_items (household_id, list_id, name, quantity, category, store, assigned_to, priority, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       returning *
     )
     select ins.*, p.name as assignee_name, p.avatar_emoji as assignee_avatar, p.color_hex as assignee_color,
            cb.name as creator_name, cb.avatar_emoji as creator_avatar, cb.color_hex as creator_color
       from ins
       left join persons p on p.id = ins.assigned_to and p.deleted_at is null
       left join persons cb on cb.id = ins.created_by and cb.deleted_at is null`,
    [
      tenant.householdId,
      listId,
      input.name,
      input.quantity ?? null,
      input.category ?? null,
      await canonicalStore(tenant.householdId, input.store),
      input.assignedTo ?? null,
      input.priority ?? 3,
      tenant.personId,
    ]
  )
  return rows[0]
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface AddItemBody {
  name?: string
  quantity?: string
  category?: string
  store?: string
  assignedTo?: string
  priority?: number
}

// Priority is a 1–5 urgency scale: 1 = not urgent, 3 = normal, 5 = urgent.
export function isValidPriority(v: unknown): v is 1 | 2 | 3 | 4 | 5 {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5
}

// POST /api/lists/:id/items and the MCP add_list_item tool: validate, then add.
export async function addItemFromInput(tenant: Tenant, listId: string, body: AddItemBody): Promise<ListItemRow> {
  const notFound = () => httpError(404, 'list not found', 'NotFound')
  if (!UUID_RE.test(listId)) throw notFound()
  const list = await getList(tenant.householdId, listId)
  if (!list) throw notFound()
  if (!body.name || !body.name.trim()) throw badRequest('name is required')
  if ('priority' in body && !isValidPriority(body.priority)) {
    throw badRequest('priority must be an integer from 1 (not urgent) to 5 (urgent)')
  }
  if (body.assignedTo != null) await assertPersonInHousehold(tenant.householdId, body.assignedTo)
  return addItem(tenant, listId, {
    name: body.name.trim(),
    quantity: body.quantity ?? null,
    category: body.category ?? null,
    store: body.store ?? null,
    assignedTo: body.assignedTo ?? null,
    priority: body.priority,
  })
}

// Toggle an item's checked state (records who/when). Household-scoped; null if
// no such live item in this household.
export async function setItemChecked(
  tenant: Tenant,
  id: string,
  checked: boolean
): Promise<ListItemRow | null> {
  const { rows } = await query<ListItemRow>(
    `with upd as (
       update list_items
          set checked = $1,
              checked_at = case when $1 then now() else null end,
              checked_by = case when $1 then $2::uuid else null end
        where household_id = $3 and id = $4 and deleted_at is null
        returning *
     )
     select upd.*, p.name as assignee_name, p.avatar_emoji as assignee_avatar, p.color_hex as assignee_color,
            cb.name as creator_name, cb.avatar_emoji as creator_avatar, cb.color_hex as creator_color
       from upd
       left join persons p on p.id = upd.assigned_to and p.deleted_at is null
       left join persons cb on cb.id = upd.created_by and cb.deleted_at is null`,
    [checked, tenant.personId, tenant.householdId, id]
  )
  return rows[0] ?? null
}

export async function patchItem(
  tenant: Tenant,
  id: string,
  patch: PatchItemInput
): Promise<ListItemRow | null> {
  const sets: string[] = []
  const vals: unknown[] = []
  let i = 1
  if (typeof patch.checked === 'boolean') {
    sets.push(`checked = $${i++}`)
    vals.push(patch.checked)
    sets.push(`checked_at = case when $${i - 1} then now() else null end`)
    sets.push(`checked_by = case when $${i - 1} then $${i++}::uuid else null end`)
    vals.push(tenant.personId)
  }
  if ('assignedTo' in patch) {
    sets.push(`assigned_to = $${i++}`)
    vals.push(patch.assignedTo ?? null)
  }
  if ('quantity' in patch) {
    sets.push(`quantity = $${i++}`)
    vals.push(patch.quantity ?? null)
  }
  if ('category' in patch) {
    sets.push(`category = $${i++}`)
    vals.push(patch.category ?? null)
  }
  if ('store' in patch) {
    sets.push(`store = $${i++}`)
    vals.push(await canonicalStore(tenant.householdId, patch.store))
  }
  if (typeof patch.priority === 'number') {
    sets.push(`priority = $${i++}`)
    vals.push(patch.priority)
  }
  if (typeof patch.name === 'string') {
    sets.push(`name = $${i++}`)
    vals.push(patch.name)
  }
  if (sets.length === 0) {
    const cur = await listItemById(tenant.householdId, id)
    return cur
  }
  vals.push(tenant.householdId, id)
  const { rows } = await query<ListItemRow>(
    `with upd as (
       update list_items set ${sets.join(', ')}
        where household_id = $${i++} and id = $${i++} and deleted_at is null
        returning *
     )
     select upd.*, p.name as assignee_name, p.avatar_emoji as assignee_avatar, p.color_hex as assignee_color,
            cb.name as creator_name, cb.avatar_emoji as creator_avatar, cb.color_hex as creator_color
       from upd
       left join persons p on p.id = upd.assigned_to and p.deleted_at is null
       left join persons cb on cb.id = upd.created_by and cb.deleted_at is null`,
    vals
  )
  return rows[0] ?? null
}

const PATCHABLE_ITEM_FIELDS = ['checked', 'assignedTo', 'quantity', 'category', 'store', 'priority', 'name']

// PATCH /api/list-items/:id and the MCP update_list_item tool: validate, then patch.
export async function patchItemFromInput(tenant: Tenant, id: string, body: PatchItemInput): Promise<ListItemRow> {
  const notFound = () => httpError(404, 'item not found', 'NotFound')
  if (!UUID_RE.test(id)) throw notFound()
  if (!PATCHABLE_ITEM_FIELDS.some((k) => k in body)) throw badRequest('no patchable fields provided')
  if ('checked' in body && typeof body.checked !== 'boolean') throw badRequest('checked must be a boolean')
  if ('priority' in body && !isValidPriority(body.priority)) {
    throw badRequest('priority must be an integer from 1 (not urgent) to 5 (urgent)')
  }
  if (body.assignedTo != null) await assertPersonInHousehold(tenant.householdId, body.assignedTo)
  const item = await patchItem(tenant, id, body)
  if (!item) throw notFound()
  return item
}

async function listItemById(householdId: string, id: string): Promise<ListItemRow | null> {
  const { rows } = await query<ListItemRow>(
    `select i.*, p.name as assignee_name, p.avatar_emoji as assignee_avatar, p.color_hex as assignee_color,
            cb.name as creator_name, cb.avatar_emoji as creator_avatar, cb.color_hex as creator_color
       from list_items i
       left join persons p on p.id = i.assigned_to and p.deleted_at is null
       left join persons cb on cb.id = i.created_by and cb.deleted_at is null
      where i.household_id = $1 and i.id = $2 and i.deleted_at is null`,
    [householdId, id]
  )
  return rows[0] ?? null
}

export async function softDeleteItem(householdId: string, id: string): Promise<boolean> {
  const { rowCount } = await query(
    `update list_items set deleted_at = now()
       where household_id = $1 and id = $2 and deleted_at is null`,
    [householdId, id]
  )
  return !!rowCount
}

// Bulk-edit list items: set section (category), assignee and/or priority on many
// items in one call (the web/iOS multi-select action bar). Household-scoped in the
// WHERE, so caller-supplied ids that belong to another household are simply not
// matched — no IDOR. `checked` is intentionally NOT bulk-editable (that's the
// per-item check/complete flow). Returns the number of rows actually updated.
export async function bulkPatchItems(
  householdId: string,
  ids: string[],
  patch: { category?: string | null; store?: string | null; assignedTo?: string | null; priority?: number }
): Promise<number> {
  const sets: string[] = []
  const vals: unknown[] = []
  let i = 1
  if ('category' in patch) {
    sets.push(`category = $${i++}`)
    vals.push(patch.category ?? null)
  }
  if ('store' in patch) {
    sets.push(`store = $${i++}`)
    vals.push(await canonicalStore(householdId, patch.store))
  }
  if ('assignedTo' in patch) {
    sets.push(`assigned_to = $${i++}`)
    vals.push(patch.assignedTo ?? null)
  }
  if (typeof patch.priority === 'number') {
    sets.push(`priority = $${i++}`)
    vals.push(patch.priority)
  }
  if (sets.length === 0) return 0
  vals.push(householdId, ids)
  const { rowCount } = await query(
    `update list_items set ${sets.join(', ')}
      where household_id = $${i++} and id = any($${i++}::uuid[]) and deleted_at is null`,
    vals
  )
  return rowCount ?? 0
}

// Auto-clear: soft-delete a CUSTOM list's checked items once they've been checked
// longer than that list's `auto_clear_checked` window. Runs lazily whenever the list
// is loaded — no cron. `auto_clear_checked` defaults to 24h (set on the column +
// backfilled onto existing custom lists in migration 0089); a NULL value means
// "never" (the documented sentinel), so those lists are skipped. Deliberately scoped
// to list_type='custom': on the grocery list a "checked" row means it's in the cart
// and the weekly rebuild relies on that state, so grocery has its own week-based sweep
// (autoClearCheckedGroceryItems) and templates are never touched. Returns how many rows
// were cleared.
export async function autoClearCheckedItems(householdId: string, listId: string): Promise<number> {
  const { rowCount } = await query(
    `update list_items i set deleted_at = now()
       from lists l
      where l.id = i.list_id
        and l.id = $2 and l.household_id = $1 and l.list_type = 'custom'
        and l.auto_clear_checked is not null
        and i.deleted_at is null and i.checked and i.checked_at is not null
        and i.checked_at < now() - l.auto_clear_checked`,
    [householdId, listId]
  )
  return rowCount ?? 0
}

// The grocery list's own sweep: a hand-added row (week_start null, so it shows on every
// week's board) is soft-deleted once it was checked before the current household week
// began. Meal-plan rows are left alone, including legacy ones with no week: they belong
// to their week's board, and the rebuild relies on their checks. Lazy like
// autoClearCheckedItems; a no-op on any other list.
export async function autoClearCheckedGroceryItems(householdId: string, listId: string): Promise<number> {
  const prefs = await householdWeekPrefs(householdId)
  const { rowCount } = await query(
    `update list_items i set deleted_at = now()
       from lists l
      where l.id = i.list_id
        and l.id = $2 and l.household_id = $1 and l.list_type = 'grocery'
        and i.deleted_at is null and i.week_start is null and i.source <> 'auto' and i.checked
        and coalesce(i.checked_at, i.updated_at) < ($3::date::timestamp at time zone $4)`,
    [householdId, listId, currentWeekStart(prefs), prefs.tz]
  )
  return rowCount ?? 0
}

// Manual "Clear completed" for a custom list — soft-delete all its checked items
// right now (the Completed-section Clear button). Custom-only for the same reason as
// autoClearCheckedItems; the grocery board has its own clear-checks flow. Returns the
// number cleared.
export async function clearCompletedItems(householdId: string, listId: string): Promise<number> {
  const { rowCount } = await query(
    `update list_items i set deleted_at = now()
       from lists l
      where l.id = i.list_id
        and l.id = $2 and l.household_id = $1 and l.list_type = 'custom'
        and i.deleted_at is null and i.checked`,
    [householdId, listId]
  )
  return rowCount ?? 0
}

// Add a recipe's ingredients to the grocery list from its page — an *explicit*
// user action, so rows get source='recipe' (not 'auto'): the weekly rebuild only
// recomputes derived 'auto' rows, and these must survive it. Merges into rows
// already on the list by name. Returns null if the recipe isn't in this household.
export async function addRecipeToGrocery(
  tenant: Tenant,
  recipeId: string,
  weekStart: string,
  // When provided, only these recipe-ingredient ids are added (the "choose specific
  // ingredients" picker) — the shopper already has the rest on hand. `undefined`/`null`
  // keeps the original all-non-staple behavior.
  ingredientIds?: string[] | null,
  // Set when this add is part of putting a whole plate on the list: rows CREATED here
  // are stamped with the plate, so taking that plate back off can delete what it put
  // there without touching rows that were already on the list. Rows we merely merge
  // into keep whatever created them — a plate wanting a row doesn't make it the
  // plate's to delete.
  createdByMealId?: string | null
): Promise<ListItemRow[] | null> {
  const recipe = await getRecipe(tenant.householdId, recipeId)
  if (!recipe) return null

  const list = await getOrCreateGroceryList(tenant)
  const allIngredients = await listIngredients(tenant.householdId, recipeId)
  const pick = ingredientIds == null ? null : new Set(ingredientIds)
  const ingredients = pick ? allIngredients.filter((ing) => pick.has(ing.id)) : allIngredients
  const subs = getOverrides(recipe).subs ?? {}
  // Merge/credit only against THIS week's rows + the global manual list — an off-plan
  // add belongs to the week you're shopping, so it can't collide with another week.
  const existing = await query<{ id: string; name: string; quantity: string | null; source: string; source_recipe_ids: string[] | null }>(
    `select id, name, quantity, source, source_recipe_ids from list_items
       where household_id=$1 and list_id=$2 and deleted_at is null
         and (week_start = $3 or week_start is null)`,
    [tenant.householdId, list.id, weekStart]
  )
  const have = new Map(existing.rows.map((r) => [r.name.trim().toLowerCase(), r]))
  // names written during THIS call — duplicate ingredient rows in one recipe
  // (same name in two steps) must still merge with each other, while a repeat
  // POST for an already-credited recipe must not re-add anything.
  const touched = new Set<string>()

  const added: ListItemRow[] = []
  for (const ing of ingredients) {
    // honor an in-app substitution: shop for the swap, not the original.
    const sub = subs[ing.name.trim().toLowerCase()]
    const name = (sub && sub.trim() ? sub.trim() : ing.name).trim()
    const row = ing as { aisle?: string | null; is_staple?: boolean }
    // pantry staples are assumed in-house — leave them off the list (matches the
    // weekly auto-build and the mock's "Pantry check"). But that is only a guess, and
    // an explicit pick beats it: when the picker sends ingredientIds the shopper has
    // ticked each row by hand, so honor the selection exactly rather than silently
    // delivering fewer items than the sheet promised.
    if (!pick && (row.is_staple || isStaple(name))) continue
    const key = name.toLowerCase()
    const quantity =
      ing.amount != null ? `${formatAmount(Number(ing.amount))}${ing.unit ? ` ${ing.unit}` : ''}` : null
    const aisle = row.aisle && row.aisle !== 'Other' ? row.aisle : aisleFor(name, ing.unit)

    const dupe = have.get(key)
    if (dupe) {
      // An 'auto' row gains an off-plan stake here, so promote it to 'recipe' or
      // the next weekly rebuild would wipe it. Hand-added rows stay 'manual'.
      const source = dupe.source === 'auto' ? 'recipe' : dupe.source
      if ((dupe.source_recipe_ids ?? []).includes(recipeId) && !touched.has(key)) {
        // this recipe already contributed to the row (a repeat POST / double-tap)
        // — re-merging would double the quantity without bound. Just promote.
        if (source !== dupe.source) {
          await query(`update list_items set source=$1 where id=$2`, [source, dupe.id])
          dupe.source = source
        }
        continue
      }
      // already on the list — bump the quantity and credit this recipe too,
      // rather than silently skipping (so two recipes' limes become "2").
      const mergedQty = mergeQuantity(dupe.quantity, quantity)
      const ids = [...new Set([...(dupe.source_recipe_ids ?? []), recipeId])]
      await query(`update list_items set quantity=$1, source_recipe_ids=$2, source=$3 where id=$4`, [mergedQty, ids, source, dupe.id])
      dupe.quantity = mergedQty
      dupe.source_recipe_ids = ids
      dupe.source = source
      touched.add(key)
      continue
    }
    const { rows } = await query<ListItemRow>(
      `insert into list_items
         (household_id, list_id, name, quantity, category, source, source_recipe_ids, created_by, week_start, created_by_meal_id)
       values ($1,$2,$3,$4,$5,'recipe',$6,$7,$8,$9) returning *`,
      [tenant.householdId, list.id, name, quantity, aisle, [recipeId], tenant.personId, weekStart, createdByMealId ?? null]
    )
    // cache the REAL inserted row (with its id) so a later duplicate name in this
    // same recipe merges into it instead of 500ing on an empty-id update.
    have.set(key, rows[0])
    touched.add(key)
    added.push(rows[0])
  }
  return added
}

// "Add plate to list" — put a whole Meal Builder plate's shopping on the grocery
// list WITHOUT scheduling it. Each dish goes through addRecipeToGrocery, so the
// established semantics all still hold: rows are source='recipe' (an explicit
// off-plan add the weekly rebuild must not wipe), staples are skipped, and two
// dishes both wanting mayonnaise merge into ONE row crediting both recipes.
// On top of that the plate itself is credited on every row it contributed to, so
// the board can render it as one parent row with child recipe rows instead of
// guessing which meal a set of ingredients came from. Returns the rows created
// (merged-into rows aren't "added"), or null if the plate isn't in this household.
export async function addMealToGrocery(
  tenant: Tenant,
  mealId: string,
  weekStart: string
): Promise<ListItemRow[] | null> {
  const { rows: meal } = await query<{ id: string }>(
    `select id from meals where household_id = $1 and id = $2 and deleted_at is null`,
    [tenant.householdId, mealId]
  )
  if (!meal[0]) return null
  const { rows: dishes } = await query<{ recipe_id: string }>(
    `select recipe_id from meal_recipes where meal_id = $1 order by sort_order`,
    [mealId]
  )
  const list = await getOrCreateGroceryList(tenant)

  const added: ListItemRow[] = []
  for (const d of dishes) {
    const rows = await addRecipeToGrocery(tenant, d.recipe_id, weekStart, null, mealId)
    if (rows) added.push(...rows)
  }
  if (dishes.length) {
    // Credit the plate on every off-plan row carrying one of its dishes (including
    // rows an earlier add already created). 'auto' rows are excluded: they're derived
    // from the week's plan and get wiped by the next rebuild.
    await query(
      `update list_items
          set source_meal_ids = (select array_agg(distinct x) from unnest(source_meal_ids || $5::uuid[]) as x)
        where household_id = $1 and list_id = $2 and deleted_at is null and source <> 'auto'
          and (week_start = $3 or week_start is null)
          and source_recipe_ids && $4::uuid[]`,
      [tenant.householdId, list.id, weekStart, dishes.map((d) => d.recipe_id), [mealId]]
    )
  }
  return added
}

// Undo an off-plan "add recipe to grocery": take that recipe's ingredients back
// off the list. Rows that exist ONLY for this recipe (source='recipe' crediting
// just this id) are soft-deleted; rows shared with another recipe or hand-added
// keep living — we only strip this recipe's credit (array_remove). Returns the
// number of rows removed, or null if the recipe isn't in this household.
export async function removeRecipeFromGrocery(
  tenant: Tenant,
  recipeId: string,
  weekStart: string
): Promise<number | null> {
  const recipe = await getRecipe(tenant.householdId, recipeId)
  if (!recipe) return null
  const list = await getOrCreateGroceryList(tenant)

  // Delete rows solely owned by this recipe (an explicit off-plan add with no
  // other stake) — exactly [recipeId], and not a hand-added 'manual' row. Scoped to
  // the week the add belongs to (or a legacy global row).
  const del = await query(
    `update list_items set deleted_at = now()
       where household_id = $1 and list_id = $2 and deleted_at is null
         and source = 'recipe' and source_recipe_ids = ARRAY[$3]::uuid[]
         and (week_start = $4 or week_start is null)`,
    [tenant.householdId, list.id, recipeId, weekStart]
  )
  // Strip this recipe's credit from rows that survive (shared with another recipe,
  // or a 'manual' row this recipe had merged onto). Week-scoped like the delete above,
  // or removing recipe R from one week would wipe R's credit off ANOTHER week's
  // planned-meal rows (making their meal-color dots vanish) — a cross-week clobber.
  await query(
    `update list_items set source_recipe_ids = array_remove(source_recipe_ids, $3::uuid)
       where household_id = $1 and list_id = $2 and deleted_at is null
         and $3 = ANY(source_recipe_ids)
         and (week_start = $4 or week_start is null)`,
    [tenant.householdId, list.id, recipeId, weekStart]
  )
  return del.rowCount ?? 0
}

// Undo "Add plate to list": take the plate's shopping back off. Those rows are
// source='recipe', which the weekly rebuild never wipes, so without this they stay
// on the list forever — Refresh and Start over won't shift them either.
//
// The rule that matters: a row is only DELETED when this plate is its sole reason
// for existing. A row shared with a meal actually planned that week survives with
// the plate's credit stripped, because the week still needs that ingredient — the
// naive "delete everything this plate credits" quietly steals the week's shopping
// when an off-plan plate happens to repeat a planned dish.
export async function removeMealFromGrocery(
  tenant: Tenant,
  mealId: string,
  weekStart: string
): Promise<number | null> {
  const { rows: meal } = await query<{ id: string }>(
    `select id from meals where household_id = $1 and id = $2 and deleted_at is null`,
    [tenant.householdId, mealId]
  )
  if (!meal[0]) return null
  const { rows: dishes } = await query<{ recipe_id: string }>(
    `select recipe_id from meal_recipes where meal_id = $1`,
    [mealId]
  )
  const list = await getOrCreateGroceryList(tenant)
  const dishIds = dishes.map((d) => d.recipe_id)

  if (dishIds.length) {
    // Every recipe the week itself is planning — directly, or as a dish on a
    // scheduled plate. Same union the rebuild uses.
    const weekEnd = isoAddDays(weekStart, 6)
    const { rows: planned } = await query<{ recipe_id: string }>(
      `select distinct d.recipe_id from meal_plan_entry_dishes d
        where d.household_id=$1 and d.date >= $2 and d.date <= $3`,
      [tenant.householdId, weekStart, weekEnd]
    )
    const plannedIds = planned.map((p) => p.recipe_id)
    // Sole reason = a row THIS PLATE created (not merely one it wants — adding a
    // plate credits it onto rows that were already on the list, and those are the
    // shopper's, not ours), still credited to no other plate, whose recipes are all
    // dishes of this plate and none of them planned this week.
    //
    // `created_by_meal_id` is null for rows written before 0092, so those are never
    // auto-deleted — see that migration for why they are deliberately not backfilled.
    const del = await query(
      `update list_items set deleted_at = now()
         where household_id = $1 and list_id = $2 and deleted_at is null
           and source = 'recipe'
           and created_by_meal_id = $3
           and source_meal_ids <@ ARRAY[$3]::uuid[] and $3 = ANY(source_meal_ids)
           and source_recipe_ids <@ $4::uuid[]
           and not (source_recipe_ids && $5::uuid[])
           and (week_start = $6 or week_start is null)`,
      [tenant.householdId, list.id, mealId, dishIds, plannedIds, weekStart]
    )
    // Survivors keep the row (someone still wants it) but stop being this plate's:
    // otherwise the board would go on drawing an Unscheduled shelf for a plate the
    // user just took off.
    await query(
      `update list_items set source_meal_ids = array_remove(source_meal_ids, $3::uuid)
         where household_id = $1 and list_id = $2 and deleted_at is null
           and $3 = ANY(source_meal_ids)
           and (week_start = $4 or week_start is null)`,
      [tenant.householdId, list.id, mealId, weekStart]
    )
    return del.rowCount ?? 0
  }
  return 0
}

// Combine two freeform grocery quantities. Same unit (or both unit-less) → sum
// the numbers ("1 lb" + "0.5 lb" → "1.5 lb", "1" + "1" → "2"). Otherwise keep
// both ("1 cup" + "2 tbsp" → "1 cup + 2 tbsp").
export function mergeQuantity(a: string | null, b: string | null): string | null {
  const pa = parseQuantity(a)
  const pb = parseQuantity(b)
  if (pa.n != null && pb.n != null && pa.unit.toLowerCase() === pb.unit.toLowerCase()) {
    const sum = pa.n + pb.n
    return pb.unit ? `${formatAmount(sum)} ${pb.unit}` : formatAmount(sum)
  }
  if (a && b) return `${a} + ${b}`
  return a ?? b
}

// ---- pantry staples (assumed in-house; excluded from the auto-build) --------

const DEFAULT_STAPLES = ['Olive oil', 'Garlic', 'Rice', 'Parmesan', 'Butter', 'Salt & pepper', 'Pasta', 'Eggs']

export async function listPantryStaples(householdId: string): Promise<Array<{ id: string; name: string }>> {
  const { rows } = await query<{ id: string; name: string }>(
    `select id, name from pantry_staples where household_id=$1 and deleted_at is null order by lower(name)`,
    [householdId]
  )
  return rows
}

export async function ensureDefaultStaples(householdId: string): Promise<void> {
  const { rowCount } = await query(`select 1 from pantry_staples where household_id=$1 limit 1`, [householdId])
  if (rowCount) return
  for (const name of DEFAULT_STAPLES) {
    await query(`insert into pantry_staples (household_id, name) values ($1,$2) on conflict do nothing`, [householdId, name])
  }
}

export async function addPantryStaple(householdId: string, name: string): Promise<{ id: string; name: string }> {
  const { rows } = await query<{ id: string; name: string }>(
    `insert into pantry_staples (household_id, name) values ($1,$2)
       on conflict (household_id, lower(name)) where deleted_at is null do update set deleted_at = null
     returning id, name`,
    [householdId, name]
  )
  return rows[0]
}

export async function removePantryStaple(householdId: string, id: string): Promise<boolean> {
  const { rowCount } = await query(
    `update pantry_staples set deleted_at = now() where household_id=$1 and id=$2 and deleted_at is null`,
    [householdId, id]
  )
  return !!rowCount
}

function isoAddDays(iso: string, n: number): string {
  const d = new Date(iso + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export type FirstDayOfWeek = 'sunday' | 'monday'

// THE week arithmetic — the one definition of "which week does this date belong to",
// which the 0088 backfill replicates in SQL and iOS mirrors in `Cal.weekStart`. Pure and
// timezone-free on purpose: a timezone is only ever needed to decide what "today" is, and
// once you have a calendar date the snap is plain day counting. Everything that needs a
// week key goes through here so the board, the rebuild and the backfill cannot drift.
export function snapToWeekStart(iso: string, firstDay: FirstDayOfWeek): string {
  const d = new Date(iso + 'T00:00:00Z')
  const dow = d.getUTCDay() // 0=Sun..6=Sat
  // A monday household's Sunday closes the week that began six days earlier.
  const back = firstDay === 'monday' ? (dow === 0 ? 6 : dow - 1) : dow
  d.setUTCDate(d.getUTCDate() - back)
  return d.toISOString().slice(0, 10)
}

// A caller-supplied `?weekStart=`, or null when there is nothing usable in it and the
// route should fall back to the household's current week. THE one gate in front of the
// snap: /api/lists/grocery/* and /api/meals/:id/add-to-list both used to carry their own
// copy of this, under a comment claiming they shared it — so a floor added to one would
// silently not exist on the other.
//
// Three things have to be true, and the regex alone only gets the first:
//   1. it looks like a date;
//   2. it IS one — "2026-13-45" passes the regex, and JS silently normalizes it rather
//      than rejecting, so it has to round-trip back to the same string;
//   3. the SNAP can still represent it. This is the one that isn't obvious: the snap
//      subtracts up to six days, so "0001-01-01" walks out of the supported range and
//      becomes "0000-12-31" — a year Postgres has no representation for, so the date
//      cast 500s. A floor costs nothing real; grocery weeks are not historical data.
export function parseWeekStartParam(raw: unknown): string | null {
  const ws = typeof raw === 'string' ? raw : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ws)) return null
  const d = new Date(`${ws}T00:00:00Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== ws) return null
  if (ws < '1970-01-01') return null
  return ws
}

async function householdWeekPrefs(householdId: string): Promise<{ firstDay: FirstDayOfWeek; tz: string }> {
  const { rows } = await query<{ week_start: string; timezone: string | null }>(
    `select week_start, timezone from households where id=$1`,
    [householdId]
  )
  return {
    firstDay: rows[0]?.week_start === 'monday' ? 'monday' : 'sunday',
    tz: (rows[0]?.timezone ?? '').trim() || 'UTC',
  }
}

// The start (YYYY-MM-DD) of a household's CURRENT week, honoring BOTH its first-day-of-week
// preference (sunday|monday) and its timezone — the single server-side source of truth
// for "which week is it". It backs the grocery board/rebuild default week, the rebuild's
// legacy-absorb check, and the 0088 backfill, so a backfilled row lands on precisely the
// week the board shows. Mirrors the iOS `Cal.weekStart(Date(), householdTz)`.
// `offsetWeeks` shifts by whole weeks.
export async function householdWeekStart(householdId: string, offsetWeeks = 0): Promise<string> {
  return isoAddDays(currentWeekStart(await householdWeekPrefs(householdId)), offsetWeeks * 7)
}

// "today" as seen in the household's timezone, then snapped by plain day arithmetic.
function currentWeekStart({ firstDay, tz }: { firstDay: FirstDayOfWeek; tz: string }): string {
  const todayLocal = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  return snapToWeekStart(todayLocal, firstDay)
}

// The household week containing an ARBITRARY date. Grocery rows are keyed by week start
// and the board only ever asks for week starts, so a caller that names a mid-week date
// (a meal's date, the 1st of a month) must be snapped or its rows land on a key nothing
// will ever read again.
export async function householdWeekStartFor(householdId: string, iso: string): Promise<string> {
  const { firstDay } = await householdWeekPrefs(householdId)
  return snapToWeekStart(iso, firstDay)
}

// What the board for the household week containing `iso` still has to buy: its unchecked
// items (the same rows groceryBoard lists, counted without building it or creating a list).
// Null with the Lists module off, so callers hide their grocery button.
export async function groceryToBuy(tenant: Tenant, iso: string): Promise<{ weekStart: string; toBuy: number } | null> {
  const { rows } = await query<{ settings: unknown }>(`select settings from households where id = $1`, [tenant.householdId])
  if (!moduleEnabled(rows[0]?.settings, 'lists')) return null
  const weekStart = await householdWeekStartFor(tenant.householdId, iso)
  const { rows: count } = await query<{ n: number }>(
    `select count(*)::int as n from list_items li
      where li.household_id = $1 and li.deleted_at is null and not li.checked
        and (li.week_start = $2 or li.week_start is null)
        and li.list_id = (select id from lists where household_id = $1 and list_type = 'grocery'
                           and deleted_at is null order by created_at limit 1)`,
    [tenant.householdId, weekStart]
  )
  return { weekStart, toBuy: count[0]?.n ?? 0 }
}

// Rebuild the auto portion of the grocery list from a week's planned meals
// (breakfast, lunch, dinner, snack): gather ingredients, drop staples, aggregate
// same-name (sum same-unit amounts), tag each with source recipes (per-meal
// dots), set the aisle. Scoped to `weekStart` so building one week never touches
// another week's rows.
export async function rebuildGroceryFromWeek(tenant: Tenant, weekStart: string): Promise<number> {
  const list = await getOrCreateGroceryList(tenant)
  // Only the current week folds in legacy NULL-week rows (see householdWeekStart).
  const absorbLegacy = weekStart === (await householdWeekStart(tenant.householdId))
  // Matches this week's rows, plus legacy NULL rows when rebuilding the current week.
  const weekClause = absorbLegacy ? '(week_start = $3 or week_start is null)' : 'week_start = $3'
  const weekEnd = isoAddDays(weekStart, 6)
  // The week's shopping is every recipe its nights expand to: planned recipes, plus each
  // planned meal's fixed dishes and that night's picks (meal_plan_entry_dishes).
  const dinners = await query<{ recipe_id: string; overrides: unknown }>(
    `select r.id as recipe_id, r.overrides from recipes r
      where r.household_id = $1 and r.deleted_at is null
        and r.id in (
          select d.recipe_id from meal_plan_entry_dishes d
           where d.household_id=$1 and d.date >= $2 and d.date <= $3
        )`,
    [tenant.householdId, weekStart, weekEnd]
  )
  await ensureDefaultStaples(tenant.householdId)
  const staples = new Set((await listPantryStaples(tenant.householdId)).map((s) => s.name.trim().toLowerCase()))

  type Agg = {
    name: string
    aisle: string | null
    unit: string | null
    amount: number | null
    recipeIds: Set<string>
    // per-recipe quantity strings, so the surviving-off-plan-row branch below can
    // merge exactly the portions of recipes that are NEW to that row.
    contribs: Array<{ recipeId: string; qty: string | null }>
  }
  const byName = new Map<string, Agg>()
  for (const { recipe_id, overrides } of dinners.rows) {
    const subs = ((overrides ?? {}) as { subs?: Record<string, string> }).subs ?? {}
    const ings = await listIngredients(tenant.householdId, recipe_id)
    for (const ing of ings) {
      const row = ing as typeof ing & { aisle?: string | null; is_staple?: boolean }
      // honor an in-app substitution before aggregating / filtering staples.
      const sub = subs[ing.name.trim().toLowerCase()]
      const name = sub && sub.trim() ? sub.trim() : ing.name.trim()
      const key = name.toLowerCase()
      if (row.is_staple || staples.has(key)) continue
      const amt = ing.amount == null ? null : Number(ing.amount)
      let g = byName.get(key)
      if (!g) {
        g = { name, aisle: row.aisle ?? 'Other', unit: ing.unit, amount: amt, recipeIds: new Set(), contribs: [] }
        byName.set(key, g)
      } else if (amt != null && (ing.unit ?? '') === (g.unit ?? '')) {
        // same unit (or both unit-less, e.g. "1 lime" ×2 → "2")
        g.amount = (g.amount ?? 0) + amt
      }
      g.recipeIds.add(recipe_id)
      g.contribs.push({ recipeId: recipe_id, qty: amt != null ? `${amt}${ing.unit ? ` ${ing.unit}` : ''}` : null })
    }
  }

  // remember which auto items were already checked off (so a refresh doesn't
  // un-check what's in the cart), then replace the auto set; manual items stay.
  const prevChecked = new Set(
    (
      await query<{ name: string }>(
        `select name from list_items where household_id=$1 and list_id=$2 and source='auto' and checked and deleted_at is null and ${weekClause}`,
        [tenant.householdId, list.id, weekStart]
      )
    ).rows.map((r) => r.name.trim().toLowerCase())
  )
  // Same reasoning for the store: it's hand-assigned, the rebuild can't derive it from
  // the meal plan, and losing it on every refresh would empty the By-store view.
  const prevStore = new Map(
    (
      await query<{ name: string; store: string }>(
        `select name, store from list_items
           where household_id=$1 and list_id=$2 and source='auto' and deleted_at is null
             and store is not null and btrim(store) <> '' and ${weekClause}`,
        [tenant.householdId, list.id, weekStart]
      )
    ).rows.map((r) => [r.name.trim().toLowerCase(), r.store] as const)
  )
  await query(`delete from list_items where household_id=$1 and list_id=$2 and source='auto' and ${weekClause}`, [tenant.householdId, list.id, weekStart])

  // Explicit off-plan adds (source='recipe') survive the wipe above. When the
  // week's build needs a name one of them already covers, credit the planned
  // recipes on that row instead of inserting a duplicate — and merge in the
  // portions of recipes NEW to the row (a recipe already credited contributed
  // its amount when it was added/planned before, so re-merging it on every
  // rebuild would grow the quantity without bound).
  // Off-plan rows for THIS week only — so a week's planned portion is credited onto
  // its own week's off-plan row, never another week's (which would make a shared-name
  // row's quantity depend on rebuild history across weeks).
  const recipeRows = await query<{ id: string; name: string; quantity: string | null; source_recipe_ids: string[] | null }>(
    `select id, name, quantity, source_recipe_ids from list_items
       where household_id=$1 and list_id=$2 and source='recipe' and deleted_at is null and ${weekClause}`,
    [tenant.householdId, list.id, weekStart]
  )
  const offPlanByName = new Map(recipeRows.rows.map((r) => [r.name.trim().toLowerCase(), r]))

  let order = 0
  for (const g of byName.values()) {
    const surviving = offPlanByName.get(g.name.trim().toLowerCase())
    if (surviving) {
      const prevIds = new Set(surviving.source_recipe_ids ?? [])
      const newContribs = g.contribs.filter((c) => !prevIds.has(c.recipeId))
      const ids = [...new Set([...(surviving.source_recipe_ids ?? []), ...g.recipeIds])]
      if (newContribs.length || ids.length !== prevIds.size) {
        let qty = surviving.quantity
        for (const c of newContribs) qty = mergeQuantity(qty, c.qty)
        await query(`update list_items set quantity=$1, source_recipe_ids=$2 where id=$3`, [qty, ids, surviving.id])
      }
      continue
    }
    const qty = g.amount != null ? `${formatAmount(g.amount)}${g.unit ? ` ${g.unit}` : ''}` : g.unit
    const key = g.name.trim().toLowerCase()
    const checked = prevChecked.has(key)
    await query(
      `insert into list_items (household_id, list_id, name, quantity, category, store, source, source_recipe_ids, checked, checked_at, sort_order, created_by, week_start)
       values ($1,$2,$3,$4,$5,$6,'auto',$7,$8,$9,$10,$11,$12)`,
      [tenant.householdId, list.id, g.name, qty, g.aisle, prevStore.get(key) ?? null, [...g.recipeIds], checked, checked ? new Date() : null, order++, tenant.personId, weekStart]
    )
  }
  return byName.size
}

// "Start over" for a week: un-check that week's own items (meal-derived + off-plan),
// giving a fresh list for the week. Refresh, by contrast, keeps checks (see
// rebuildGroceryFromWeek's prevChecked). Deliberately does NOT touch global (NULL-week)
// manual rows + staples: those are one running list shown on every week, so clearing
// them from one week would silently un-check them everywhere — breaking the "one week
// never touches another" promise. Uncheck a global item individually instead. Returns
// the number of rows cleared.
export async function clearGroceryChecks(tenant: Tenant, weekStart: string): Promise<number> {
  const list = await getOrCreateGroceryList(tenant)
  const res = await query(
    `update list_items set checked = false, checked_at = null
       where household_id = $1 and list_id = $2 and deleted_at is null and checked
         and week_start = $3`,
    [tenant.householdId, list.id, weekStart]
  )
  return res.rowCount ?? 0
}

const DINNER_COLORS = ['#2F7FED', '#EC6049', '#8B5CF6', '#E0A500', '#25A368', '#EC4899', '#14B8A6']
const MEAL_ORDER: Record<string, number> = { breakfast: 0, lunch: 1, dinner: 2, snack: 3 }

// The grocery "board": the list items + this week's planned meals (each with a
// color, so items can show per-meal dots) + the pantry staples. Powers the
// grocery view. Colors are stable per recipe so a dish keeps one dot color even
// when it's planned in more than one slot.
export async function groceryBoard(tenant: Tenant, weekStart: string) {
  const list = await getOrCreateGroceryList(tenant)
  await autoClearCheckedGroceryItems(tenant.householdId, list.id)
  const weekEnd = isoAddDays(weekStart, 6)
  // the two board queries are independent — fetch them in one round-trip
  const [mealRows, itemRows] = await Promise.all([
    query<{ date: string; meal_type: string; recipe_id: string | null; meal_id: string | null; title: string | null; emoji: string | null }>(
      `select e.date, e.meal_type, e.recipe_id, e.meal_id,
              coalesce(r.title, m.name, e.title) as title, r.emoji
         from meal_plan_entries e
         left join recipes r on r.id = e.recipe_id and r.deleted_at is null
         left join meals m on m.id = e.meal_id and m.deleted_at is null
        where e.household_id=$1 and e.deleted_at is null
          and e.date >= $2 and e.date <= $3
        order by e.date`,
      [tenant.householdId, weekStart, weekEnd]
    ),
    query<ListItemRow>(
      // This week's meal-derived + off-plan rows (week_start=$3) plus the global
      // manually-typed running list (week_start is null).
      `select li.*, p.name as assignee_name, p.avatar_emoji as assignee_avatar, p.color_hex as assignee_color,
              cb.name as creator_name, cb.avatar_emoji as creator_avatar, cb.color_hex as creator_color
         from list_items li
         left join persons p on p.id = li.assigned_to
         left join persons cb on cb.id = li.created_by and cb.deleted_at is null
        where li.household_id=$1 and li.list_id=$2 and li.deleted_at is null
          and (li.week_start = $3 or li.week_start is null)
        order by li.sort_order nulls last, li.created_at`,
      [tenant.householdId, list.id, weekStart]
    ),
  ])
  // A Meal Builder plate in a slot renders as ONE parent row with its dishes as
  // child rows, so pull the plates' dishes for both the planned and (below) the
  // unscheduled meals in one query.
  const dishesByMeal = await mealDishes(
    tenant.householdId,
    mealRows.rows.map((d) => d.meal_id).filter((id): id is string => !!id)
  )

  const colorByRecipe = new Map<string, string>()
  const colorByMeal = new Map<string, string>()
  let nextColor = 0
  const meals = mealRows.rows
    .map((d) => {
      let color: string
      if (d.meal_id) {
        // Provenance dots are per-MEAL for a plate: one color for the whole plate.
        if (!colorByMeal.has(d.meal_id)) colorByMeal.set(d.meal_id, DINNER_COLORS[nextColor++ % DINNER_COLORS.length])
        color = colorByMeal.get(d.meal_id)!
      } else if (d.recipe_id) {
        if (!colorByRecipe.has(d.recipe_id)) colorByRecipe.set(d.recipe_id, DINNER_COLORS[nextColor++ % DINNER_COLORS.length])
        color = colorByRecipe.get(d.recipe_id)!
      } else {
        color = DINNER_COLORS[nextColor++ % DINNER_COLORS.length]
      }
      return {
        date: d.date,
        mealType: d.meal_type,
        recipeId: d.recipe_id,
        mealId: d.meal_id,
        title: d.title,
        emoji: d.emoji,
        color,
        recipes: d.meal_id ? (dishesByMeal.get(d.meal_id) ?? []) : [],
      }
    })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (MEAL_ORDER[a.mealType] ?? 9) - (MEAL_ORDER[b.mealType] ?? 9)))

  // "You already have this" — matched at READ time, not stamped during the weekly
  // rebuild. A stamped flag would go stale the moment someone cooks a meal or scans a
  // new item, while the board is re-read on every visit, so read-time is both simpler
  // and always current. It FLAGS and never filters: the matcher is presence-only, so
  // "you have eggs" can be true when you have one egg and the recipe wants twelve —
  // silently dropping the row would be a worse bug than the badge fixes.
  // null (module off) ⇒ every row reports `pantry: null` and the client shows nothing.
  const pantryHits = await pantryHitsForNames(
    tenant.householdId,
    itemRows.rows.map((i) => i.name)
  )
  // Where each row comes from, by name: the recipe, and the planned meal it's on (a
  // pick is flagged, so a client can say "shuffled side").
  const plannedFrom = new Map<string, { mealTitle: string | null; pick: boolean }>()
  for (const d of mealRows.rows) {
    if (d.meal_id) {
      for (const r of dishesByMeal.get(d.meal_id) ?? []) {
        if (!plannedFrom.has(r.recipeId)) plannedFrom.set(r.recipeId, { mealTitle: d.title, pick: r.source === 'pick' })
      }
    } else if (d.recipe_id && !plannedFrom.has(d.recipe_id)) {
      plannedFrom.set(d.recipe_id, { mealTitle: null, pick: false })
    }
  }
  const sourceIds = [...new Set(itemRows.rows.flatMap((i) => i.source_recipe_ids ?? []))]
  const titles = new Map(
    sourceIds.length
      ? (
          await query<{ id: string; title: string }>(
            `select id, title from recipes where household_id = $1 and id = any($2::uuid[]) and deleted_at is null`,
            [tenant.householdId, sourceIds]
          )
        ).rows.map((r) => [r.id, r.title] as const)
      : []
  )
  const items = itemRows.rows.map((i) => ({
    ...presentListItem(i),
    sources: (i.source_recipe_ids ?? [])
      .filter((id) => titles.has(id))
      .map((id) => ({ recipeId: id, title: titles.get(id)!, mealTitle: plannedFrom.get(id)?.mealTitle ?? null, pick: plannedFrom.get(id)?.pick ?? false })),
    // fall back to name-based classification when a row has no/Other aisle (older
    // items, hand-added items) so the board stays cleanly grouped like the mock.
    aisle: i.category && i.category !== 'Other' ? i.category : aisleFor(i.name, i.quantity),
    // The pantry item covering this row, with its OWN amount ("1 bag") — a display
    // claim the data supports, unlike any comparison against the recipe's "1½ lb".
    pantry: pantryHits?.get(i.name.trim().toLowerCase()) ?? null,
  }))

  // Recipes explicitly added from their page that aren't planned this week —
  // surfaced so the by-meal view can give them their own section instead of
  // lumping them into "Other items". Explicit adds live on 'recipe' rows OR as
  // ids merged onto hand-added 'manual' rows; only derived 'auto' rows are
  // excluded — their ids come from a week build (plan-ahead / last week's
  // rollover) and would show phantom "Unscheduled" sections. Colors continue
  // the planned meals' rotation so their dots stay distinct.
  // Planned = the week's recipes AND every dish on the week's plates.
  const plannedIds = new Set<string>()
  for (const d of mealRows.rows) {
    if (d.recipe_id) plannedIds.add(d.recipe_id)
    for (const r of dishesByMeal.get(d.meal_id ?? '') ?? []) plannedIds.add(r.recipeId)
  }
  const offPlanIds = [
    ...new Set(items.filter((i) => i.source !== 'auto').flatMap((i) => i.sourceRecipeIds)),
  ].filter((id) => !plannedIds.has(id))

  // Plates added to the list without being scheduled ("Add plate to list"). The link
  // is explicit (list_items.source_meal_ids), so a saved plate that merely shares
  // these dishes never shows up here.
  const unscheduledMealIds = [
    ...new Set(items.filter((i) => i.source !== 'auto').flatMap((i) => i.sourceMealIds)),
  ].filter((id) => !mealRows.rows.some((d) => d.meal_id === id))
  const unscheduledMealRows = unscheduledMealIds.length
    ? (
        await query<{ id: string; name: string }>(
          `select id, name from meals where household_id=$1 and id = any($2::uuid[]) and deleted_at is null order by lower(name)`,
          [tenant.householdId, unscheduledMealIds]
        )
      ).rows
    : []
  const unscheduledDishes = await mealDishes(tenant.householdId, unscheduledMealRows.map((m) => m.id))
  const unscheduledMeals = unscheduledMealRows.map((m) => {
    if (!colorByMeal.has(m.id)) colorByMeal.set(m.id, DINNER_COLORS[nextColor++ % DINNER_COLORS.length])
    return { mealId: m.id, name: m.name, color: colorByMeal.get(m.id)!, recipes: unscheduledDishes.get(m.id) ?? [] }
  })
  // A dish that belongs to one of those plates renders under its parent row, so it
  // must not ALSO appear as a loose unscheduled recipe.
  const inAMeal = new Set(unscheduledMeals.flatMap((m) => m.recipes.map((r) => r.recipeId)))

  const [unscheduledRecipes, staples] = await Promise.all([
    offPlanIds.length
      ? query<{ id: string; title: string; emoji: string | null }>(
          `select id, title, emoji from recipes
            where household_id=$1 and id = any($2) and deleted_at is null
            order by lower(title)`,
          [tenant.householdId, offPlanIds]
        ).then((r) => r.rows)
      : Promise.resolve([]),
    listPantryStaples(tenant.householdId),
  ])
  const unscheduled = unscheduledRecipes
    .filter((r) => !inAMeal.has(r.id))
    .map((r) => {
      if (!colorByRecipe.has(r.id)) colorByRecipe.set(r.id, DINNER_COLORS[nextColor++ % DINNER_COLORS.length])
      return { recipeId: r.id, title: r.title, emoji: r.emoji, color: colorByRecipe.get(r.id)! }
    })

  return {
    list: presentList(list),
    weekStart,
    meals,
    unscheduled,
    unscheduledMeals,
    items,
    staples,
  }
}

// meal id → its dishes in plate order (title/emoji for the child rows).
type MealDish = { recipeId: string; title: string | null; emoji: string | null; role: string; source: 'fixed' | 'pick' }

async function mealDishes(
  householdId: string,
  mealIds: readonly string[]
): Promise<Map<string, MealDish[]>> {
  const ids = [...new Set(mealIds)].filter(Boolean)
  const out = new Map<string, MealDish[]>()
  if (!ids.length) return out
  // A planned night's picks are dishes too ('pick'), in their slot's place.
  const { rows } = await query<{ meal_id: string; recipe_id: string; title: string | null; emoji: string | null; role: string; source: 'fixed' | 'pick' }>(
    `select d.meal_id, d.recipe_id, r.title, r.emoji, d.role, d.source
       from (
         select mr.meal_id, mr.recipe_id, mr.role, 'fixed' as source, mr.sort_order as o, 0 as pi
           from meal_recipes mr where mr.meal_id = any($2::uuid[])
         union all
         select s.meal_id, p.recipe_id, s.role, 'pick', s.sort_order, p.pick_index
           from meal_pool_picks p join meal_pool_slots s on s.id = p.slot_id where s.meal_id = any($2::uuid[])
       ) d
       join meals m on m.id = d.meal_id and m.household_id = $1 and m.deleted_at is null
       left join recipes r on r.id = d.recipe_id and r.deleted_at is null
      order by d.o, d.pi`,
    [householdId, ids]
  )
  for (const r of rows) {
    const list = out.get(r.meal_id) ?? out.set(r.meal_id, []).get(r.meal_id)!
    list.push({ recipeId: r.recipe_id, title: r.title, emoji: r.emoji, role: r.role, source: r.source })
  }
  return out
}

// The household's previously-used store names, most-used first — the durable
// quick-select for the store field (so a store you typed once stays offered even
// after that week's items are cleared). Distinct over all non-deleted items, so
// "Costco" typed before comes back as a chip rather than being retyped.
// Folded case-insensitively (offering both "Costco" and "costco" defeats the point of a
// quick-select), each variant group reported under its most-used casing. New writes are
// snapped by canonicalStore; this also tidies rows written before that existed.
export async function listStores(householdId: string): Promise<string[]> {
  const { rows } = await query<{ store: string }>(
    `select (array_agg(store order by cnt desc, store))[1] as store
       from (
         select store, count(*)::int as cnt
           from list_items
          where household_id = $1 and deleted_at is null
            and store is not null and btrim(store) <> ''
          group by store
       ) variants
      group by lower(btrim(store))
      order by sum(cnt) desc, min(store)
      limit 50`,
    [householdId]
  )
  return rows.map((r) => r.store)
}

export function presentList(l: ListRow) {
  return {
    id: l.id,
    name: l.name,
    emoji: l.emoji,
    listType: l.list_type,
    isAutoBuilt: l.is_auto_built,
    sortMode: l.sort_mode,
  }
}

// A pg `date` column comes back as a JS Date at local midnight; render it as a plain
// YYYY-MM-DD (local components, so no timezone shift) to match the weekStart the
// clients send.
function isoDateOnly(d: unknown): string | null {
  if (d == null) return null
  if (typeof d === 'string') return d.slice(0, 10)
  const dt = d as Date
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

export function presentListItem(i: ListItemRow) {
  return {
    id: i.id,
    name: i.name,
    // Tidied on the way out, not just on the way in, so rows written before the
    // formatter existed stop showing "0.6666666666666666 cup" without a data migration.
    // Anything that doesn't parse cleanly is returned untouched.
    quantity: normalizeQuantity(i.quantity),
    // The same value with the fraction spelled out ("1 1/2 lb"), for edit fields —
    // nobody can type ½ on a keyboard. Saving it normalizes straight back.
    quantityInput: plainQuantity(normalizeQuantity(i.quantity)),
    checked: i.checked,
    checkedAt: i.checked_at,
    weekStart: isoDateOnly(i.week_start),
    section: i.category,
    store: i.store,
    priority: i.priority ?? 3,
    sortOrder: i.sort_order,
    source: i.source,
    sourceRecipeIds: i.source_recipe_ids ?? [],
    // Which Meal Builder plate(s) this row was added for (empty for a plain recipe
    // add or a hand-typed row) — the board groups off-plan rows under their plate.
    sourceMealIds: (i as { source_meal_ids?: string[] | null }).source_meal_ids ?? [],
    assignee:
      i.assigned_to == null
        ? null
        : {
            personId: i.assigned_to,
            name: i.assignee_name ?? null,
            avatarEmoji: i.assignee_avatar ?? null,
            colorHex: i.assignee_color ?? null,
          },
    addedBy:
      i.created_by == null
        ? null
        : {
            personId: i.created_by,
            name: i.creator_name ?? null,
            avatarEmoji: i.creator_avatar ?? null,
            colorHex: i.creator_color ?? null,
          },
  }
}
