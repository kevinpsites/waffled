// A planned night on the meal plan: reroll its pool picks, lock or swap one, mark it
// cooked. Shared by the /api/meals/entries routes and the MCP meal tools.
import { query, withTransaction } from '../../platform/db'
import { badRequest } from '../../platform/http-error'
import { assertRecipeInHousehold } from '../../platform/household-refs'
import { log } from '../../platform/logger'
import { isUuid } from '../../platform/validate'
import type { Tenant } from '../households/households'
import { householdWeekStartFor, rebuildGroceryFromWeek } from '../lists/lists.service'
import { syncMealEventForEntry } from '../meals/meal-events'
import { weekEntries } from '../meals/meals.service'
import { householdToday } from './cookbook.service'
import { COOK_COLS, logCook, presentCook, type CookInput, type CookRow } from './cook-log'
import { getPoolSlot, rerollPicks, setPick } from './meal-pools'

export interface EntryRef {
  id: string
  date: string
  meal_id: string | null
}

export async function loadEntry(householdId: string, id: string): Promise<EntryRef | null> {
  if (!isUuid(id)) return null
  const { rows } = await query<EntryRef>(
    `select id, to_char(date, 'YYYY-MM-DD') as date, meal_id from meal_plan_entries
      where household_id = $1 and id = $2 and deleted_at is null`,
    [householdId, id]
  )
  return rows[0] ?? null
}

export async function presentEntryById(householdId: string, entry: EntryRef) {
  return (await weekEntries(householdId, entry.date, 1)).find((e) => e.id === entry.id) ?? null
}

// After picks change: the calendar event names the dishes, and a generated grocery list
// for that week follows them (a week nobody built a list for stays untouched).
async function afterPicksChanged(tenant: Tenant, entryId: string, date: string) {
  await syncMealEventForEntry(tenant, entryId).catch((err) => log.warn('meal event sync failed', { err }))
  await refreshGroceryFor(tenant, date)
}

async function refreshGroceryFor(tenant: Tenant, date: string) {
  const weekStart = await householdWeekStartFor(tenant.householdId, date)
  const { rowCount } = await query(
    `select 1 from list_items where household_id = $1 and week_start = $2 and source = 'auto' and deleted_at is null limit 1`,
    [tenant.householdId, weekStart]
  )
  if (rowCount) await rebuildGroceryFromWeek(tenant, weekStart)
}

// Returns how many picks changed; a night with no saved-meal pools has none.
export async function rerollEntry(tenant: Tenant, entry: EntryRef, target: { slotId?: string; index?: number }): Promise<number> {
  if (!entry.meal_id) return 0
  const changed = await rerollPicks(tenant.householdId, entry.meal_id, target)
  if (changed) await afterPicksChanged(tenant, entry.id, entry.date)
  return changed
}

// 'ok', or what was not found ('slot' or 'pick').
export async function setEntryPick(
  tenant: Tenant,
  entry: EntryRef,
  b: { slotId?: unknown; index?: unknown; locked?: unknown; recipeId?: unknown }
): Promise<'ok' | 'slot' | 'pick'> {
  const slot = entry.meal_id && typeof b.slotId === 'string' ? await getPoolSlot(entry.meal_id, b.slotId) : null
  if (!slot) return 'slot'
  if (b.locked !== undefined && typeof b.locked !== 'boolean') throw badRequest('locked must be true or false')
  let recipeId: string | undefined
  if (b.recipeId !== undefined) {
    if (typeof b.recipeId !== 'string') throw badRequest('recipeId must be a uuid')
    await assertRecipeInHousehold(tenant.householdId, b.recipeId)
    recipeId = b.recipeId
  }
  const ok = await setPick(slot, typeof b.index === 'number' ? b.index : -1, { locked: b.locked as boolean | undefined, recipeId })
  if (!ok) return 'pick'
  if (recipeId) await afterPicksChanged(tenant, entry.id, entry.date)
  return 'ok'
}

// Idempotent: a dish already logged for this night (a retry, a double tap) is skipped,
// and the result lists every cook tied to the night.
export async function markEntryCooked(tenant: Tenant, entry: EntryRef, input: CookInput) {
  const today = await householdToday(tenant.householdId)
  await withTransaction(async (client) => {
    await client.query(`select 1 from meal_plan_entries where id = $1 for update`, [entry.id])
    const { rows: dishes } = await client.query<{ recipe_id: string }>(
      `select distinct d.recipe_id from meal_plan_entry_dishes d
        where d.entry_id = $1
          and not exists (select 1 from recipe_cooks c where c.entry_id = d.entry_id and c.recipe_id = d.recipe_id)`,
      [entry.id]
    )
    for (const d of dishes) {
      await logCook(tenant, d.recipe_id, { ...input, date: input.date ?? entry.date }, { today, entryId: entry.id, client })
    }
    await client.query(`update meal_plan_entries set status = 'cooked' where id = $1`, [entry.id])
  })
  const { rows: cooks } = await query<CookRow>(
    `select ${COOK_COLS} from recipe_cooks where household_id = $1 and entry_id = $2 order by created_at`,
    [tenant.householdId, entry.id]
  )
  return cooks.map(presentCook)
}

// "Reroll unlocked": every unlocked pick on the nights in [start, start + days). Returns
// how many nights changed.
export async function rerollRange(tenant: Tenant, start: string, days: number): Promise<number> {
  const { rows } = await query<{ id: string; meal_id: string; date: string }>(
    `select id, meal_id, to_char(date, 'YYYY-MM-DD') as date from meal_plan_entries
      where household_id = $1 and deleted_at is null and meal_id is not null
        and date >= $2::date and date < $2::date + $3::int`,
    [tenant.householdId, start, days]
  )
  let rerolled = 0
  const dates = new Set<string>()
  for (const r of rows) {
    if ((await rerollPicks(tenant.householdId, r.meal_id)) > 0) {
      rerolled++
      dates.add(r.date)
      await syncMealEventForEntry(tenant, r.id).catch((err) => log.warn('meal event sync failed', { err }))
    }
  }
  const weeks = new Set<string>()
  for (const d of dates) weeks.add(await householdWeekStartFor(tenant.householdId, d))
  for (const w of weeks) await refreshGroceryFor(tenant, w)
  return rerolled
}
