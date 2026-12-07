// Cookbook + Plan redesign routes (docs/product/cookbook-redesign-plan.md): the home and
// browse grid, collections, pairings, the cook log, pool slots and planned-night picks.
// Gated by the `meals` module like the rest of recipes and meal planning.
import createAPI, { type Request, type Response } from 'lambda-api'
import { getPool, query } from '../../platform/db'
import { badRequest } from '../../platform/http-error'
import { moduleRoutes } from '../../platform/route-guards'
import { assertRecipeInHousehold } from '../../platform/household-refs'
import { weekEntries } from '../meals/meals.service'
import { getMeal, presentMeal } from '../meals/meal-builder.service'
import { syncMealEventForEntry } from '../meals/meal-events'
import { householdWeekStartFor, rebuildGroceryFromWeek } from '../lists/lists.service'
import type { Tenant } from '../households/households'
import { cookbookBrowse, cookbookHome, householdToday, saveRowPrefs } from './cookbook.service'
import {
  addItems,
  collectionContents,
  createCollection,
  deleteCollection,
  getCollection,
  listCollections,
  presentCollection,
  readCollectionInput,
  readItemIds,
  removeItems,
  updateCollection,
} from './collections'
import { getPairings, readPairingItems, setPairings } from './pairings'
import { COOK_COLS, deleteCook, listCooks, logCook, presentCook, readCookInput, updateCook, type CookRow } from './cook-log'
import {
  convertDishToPool,
  convertPoolToDish,
  createPoolSlot,
  deletePoolSlot,
  getPoolSlot,
  readPoolSlotInput,
  reorderSlots,
  rerollPicks,
  setPick,
  templateInstances,
  updatePoolSlot,
} from './meal-pools'

type Api = ReturnType<typeof createAPI>

const { tenantRoute } = moduleRoutes('meals')
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const notFound = (res: Response, what: string) => res.status(404).json({ error: 'NotFound', message: `${what} not found` })

interface EntryRef {
  id: string
  date: string
  meal_id: string | null
}

async function loadEntry(householdId: string, id: string): Promise<EntryRef | null> {
  if (!UUID_RE.test(id)) return null
  const { rows } = await query<EntryRef>(
    `select id, to_char(date, 'YYYY-MM-DD') as date, meal_id from meal_plan_entries
      where household_id = $1 and id = $2 and deleted_at is null`,
    [householdId, id]
  )
  return rows[0] ?? null
}

async function presentEntryById(householdId: string, entry: EntryRef) {
  return (await weekEntries(householdId, entry.date, 1)).find((e) => e.id === entry.id) ?? null
}

// After picks change: the calendar event names the dishes, and a generated grocery list
// for that week follows them (a week nobody built a list for stays untouched).
async function afterPicksChanged(tenant: Tenant, entryId: string, date: string) {
  await syncMealEventForEntry(tenant, entryId).catch((err) => console.error('meal event sync failed', err))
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

export function registerCookbookRoutes(api: Api): void {
  // ── Home + browse ───────────────────────────────────────────────────────────
  api.get('/api/cookbook/home', tenantRoute(async (tenant, req: Request) => cookbookHome(tenant, req.query as Record<string, unknown>)))
  api.get('/api/cookbook/browse', tenantRoute(async (tenant, req: Request) => cookbookBrowse(tenant, req.query as Record<string, unknown>)))
  api.put('/api/cookbook/rows', tenantRoute(async (tenant, req: Request) => ({ rows: await saveRowPrefs(tenant, req.body) })))

  // ── Collections ─────────────────────────────────────────────────────────────
  api.get('/api/collections', tenantRoute(async (tenant) => ({ collections: await listCollections(tenant.householdId) })))

  api.post('/api/collections', tenantRoute(async (tenant, req: Request, res: Response) => {
    const c = await createCollection(tenant, readCollectionInput(req.body, false))
    return res.status(201).json({ collection: presentCollection(c) })
  }))

  api.get('/api/collections/:id', tenantRoute(async (tenant, req: Request, res: Response) => {
    const c = UUID_RE.test(req.params.id ?? '') ? await getCollection(tenant.householdId, req.params.id!) : null
    if (!c) return notFound(res, 'collection')
    const today = await householdToday(tenant.householdId)
    const contents = await collectionContents(tenant.householdId, c.id, today)
    return { collection: presentCollection(c, { recipes: contents.recipes.length, meals: contents.meals.length }), ...contents }
  }))

  api.patch('/api/collections/:id', tenantRoute(async (tenant, req: Request, res: Response) => {
    if (!UUID_RE.test(req.params.id ?? '')) return notFound(res, 'collection')
    const c = await updateCollection(tenant.householdId, req.params.id!, readCollectionInput(req.body, true))
    if (!c) return notFound(res, 'collection')
    return { collection: presentCollection(c) }
  }))

  api.delete('/api/collections/:id', tenantRoute(async (tenant, req: Request, res: Response) => {
    if (!UUID_RE.test(req.params.id ?? '') || !(await deleteCollection(tenant.householdId, req.params.id!))) return notFound(res, 'collection')
    return res.status(204).send('')
  }))

  api.post('/api/collections/:id/items', tenantRoute(async (tenant, req: Request, res: Response) => {
    const c = UUID_RE.test(req.params.id ?? '') ? await getCollection(tenant.householdId, req.params.id!) : null
    if (!c) return notFound(res, 'collection')
    await addItems(tenant.householdId, c.id, readItemIds(req.body))
    return { ok: true }
  }))

  api.delete('/api/collections/:id/items', tenantRoute(async (tenant, req: Request, res: Response) => {
    const c = UUID_RE.test(req.params.id ?? '') ? await getCollection(tenant.householdId, req.params.id!) : null
    if (!c) return notFound(res, 'collection')
    await removeItems(c.id, readItemIds(req.body))
    return { ok: true }
  }))

  // ── Pairings ────────────────────────────────────────────────────────────────
  api.get('/api/recipes/:id/pairings', tenantRoute(async (tenant, req: Request) => {
    const id = req.params.id ?? ''
    await assertRecipeInHousehold(tenant.householdId, id)
    return getPairings(tenant.householdId, id, await householdToday(tenant.householdId))
  }))

  api.put('/api/recipes/:id/pairings', tenantRoute(async (tenant, req: Request) => {
    const id = req.params.id ?? ''
    await assertRecipeInHousehold(tenant.householdId, id)
    await setPairings(tenant.householdId, id, readPairingItems(req.body, id))
    return getPairings(tenant.householdId, id, await householdToday(tenant.householdId))
  }))

  // ── Cook log ────────────────────────────────────────────────────────────────
  api.get('/api/recipes/:id/cooks', tenantRoute(async (tenant, req: Request) => {
    const id = req.params.id ?? ''
    await assertRecipeInHousehold(tenant.householdId, id)
    return { cooks: (await listCooks(tenant.householdId, id)).map(presentCook) }
  }))

  api.patch('/api/recipes/:id/cooks/:cookId', tenantRoute(async (tenant, req: Request, res: Response) => {
    const { id = '', cookId = '' } = req.params
    if (!UUID_RE.test(id) || !UUID_RE.test(cookId)) return notFound(res, 'cook')
    const cook = await updateCook(tenant.householdId, id, cookId, readCookInput(req.body))
    if (!cook) return notFound(res, 'cook')
    return { cook: presentCook(cook) }
  }))

  api.delete('/api/recipes/:id/cooks/:cookId', tenantRoute(async (tenant, req: Request, res: Response) => {
    const { id = '', cookId = '' } = req.params
    if (!UUID_RE.test(id) || !UUID_RE.test(cookId) || !(await deleteCook(tenant.householdId, id, cookId))) return notFound(res, 'cook')
    return res.status(204).send('')
  }))

  // ── Pool slots on a meal ────────────────────────────────────────────────────
  api.post('/api/meals/:id/pool-slots', tenantRoute(async (tenant, req: Request, res: Response) => {
    const meal = UUID_RE.test(req.params.id ?? '') ? await getMeal(tenant.householdId, req.params.id!) : null
    if (!meal) return notFound(res, 'meal')
    const slot = await createPoolSlot(tenant.householdId, meal.id, readPoolSlotInput(req.body, false))
    return res.status(201).json({ slot: { id: slot.id } })
  }))

  api.patch('/api/meals/:id/pool-slots/:slotId', tenantRoute(async (tenant, req: Request, res: Response) => {
    const meal = UUID_RE.test(req.params.id ?? '') ? await getMeal(tenant.householdId, req.params.id!) : null
    const slot = meal ? await getPoolSlot(meal.id, req.params.slotId ?? '') : null
    if (!slot) return notFound(res, 'slot')
    const updated = await updatePoolSlot(tenant.householdId, slot, readPoolSlotInput(req.body, true))
    return { slot: { id: updated.id } }
  }))

  api.delete('/api/meals/:id/pool-slots/:slotId', tenantRoute(async (tenant, req: Request, res: Response) => {
    const meal = UUID_RE.test(req.params.id ?? '') ? await getMeal(tenant.householdId, req.params.id!) : null
    const slot = meal ? await getPoolSlot(meal.id, req.params.slotId ?? '') : null
    if (!slot) return notFound(res, 'slot')
    await deletePoolSlot(slot.id)
    return res.status(204).send('')
  }))

  // ── The template editor: Fixed ↔ Shuffle, one slot order, past nights ──────
  api.post('/api/meals/:id/recipes/:recipeId/to-pool', tenantRoute(async (tenant, req: Request, res: Response) => {
    const meal = UUID_RE.test(req.params.id ?? '') ? await getMeal(tenant.householdId, req.params.id!) : null
    if (!meal) return notFound(res, 'meal')
    // Partial, so a request that names no role keeps the dish's own (the full read defaults to side).
    const input = readPoolSlotInput(req.body, true)
    if (!input.pool) return res.status(400).json({ error: 'BadRequest', message: 'pool is required' })
    if (!(await convertDishToPool(tenant.householdId, meal.id, req.params.recipeId ?? '', input))) return notFound(res, 'dish')
    return { meal: await presentMeal(tenant.householdId, meal) }
  }))

  api.post('/api/meals/:id/pool-slots/:slotId/to-fixed', tenantRoute(async (tenant, req: Request, res: Response) => {
    const meal = UUID_RE.test(req.params.id ?? '') ? await getMeal(tenant.householdId, req.params.id!) : null
    const slot = meal ? await getPoolSlot(meal.id, req.params.slotId ?? '') : null
    if (!meal || !slot) return notFound(res, 'slot')
    const recipeId = (req.body as { recipeId?: unknown } | undefined)?.recipeId
    if (typeof recipeId !== 'string') throw badRequest('recipeId is required')
    await convertPoolToDish(tenant.householdId, slot, recipeId)
    return { meal: await presentMeal(tenant.householdId, meal) }
  }))

  api.put('/api/meals/:id/slots/order', tenantRoute(async (tenant, req: Request, res: Response) => {
    const meal = UUID_RE.test(req.params.id ?? '') ? await getMeal(tenant.householdId, req.params.id!) : null
    if (!meal) return notFound(res, 'meal')
    const ids = (req.body as { slotIds?: unknown } | undefined)?.slotIds
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) throw badRequest('slotIds must be an array of ids')
    await reorderSlots(meal.id, ids as string[])
    return { meal: await presentMeal(tenant.householdId, meal) }
  }))

  api.get('/api/meals/:id/instances', tenantRoute(async (tenant, req: Request, res: Response) => {
    const meal = UUID_RE.test(req.params.id ?? '') ? await getMeal(tenant.householdId, req.params.id!) : null
    if (!meal) return notFound(res, 'meal')
    return { instances: await templateInstances(tenant.householdId, meal.id) }
  }))

  // ── A planned night: reroll, lock / swap a pick, mark cooked ────────────────
  api.post('/api/meals/entries/:id/reroll', tenantRoute(async (tenant, req: Request, res: Response) => {
    const entry = await loadEntry(tenant.householdId, req.params.id ?? '')
    if (!entry) return notFound(res, 'entry')
    const b = (req.body ?? {}) as { slotId?: unknown; index?: unknown }
    if (entry.meal_id) {
      const changed = await rerollPicks(tenant.householdId, entry.meal_id, {
        slotId: typeof b.slotId === 'string' ? b.slotId : undefined,
        index: typeof b.index === 'number' ? b.index : undefined,
      })
      if (changed) await afterPicksChanged(tenant, entry.id, entry.date)
    }
    return { entry: await presentEntryById(tenant.householdId, entry) }
  }))

  api.patch('/api/meals/entries/:id/picks', tenantRoute(async (tenant, req: Request, res: Response) => {
    const entry = await loadEntry(tenant.householdId, req.params.id ?? '')
    if (!entry || !entry.meal_id) return notFound(res, 'entry')
    const b = (req.body ?? {}) as { slotId?: unknown; index?: unknown; locked?: unknown; recipeId?: unknown }
    const slot = typeof b.slotId === 'string' ? await getPoolSlot(entry.meal_id, b.slotId) : null
    if (!slot) return notFound(res, 'slot')
    if (b.locked !== undefined && typeof b.locked !== 'boolean') throw badRequest('locked must be true or false')
    let recipeId: string | undefined
    if (b.recipeId !== undefined) {
      if (typeof b.recipeId !== 'string') throw badRequest('recipeId must be a uuid')
      await assertRecipeInHousehold(tenant.householdId, b.recipeId)
      recipeId = b.recipeId
    }
    const ok = await setPick(slot, typeof b.index === 'number' ? b.index : -1, { locked: b.locked as boolean | undefined, recipeId })
    if (!ok) return notFound(res, 'pick')
    if (recipeId) await afterPicksChanged(tenant, entry.id, entry.date)
    return { entry: await presentEntryById(tenant.householdId, entry) }
  }))

  api.post('/api/meals/entries/:id/cooked', tenantRoute(async (tenant, req: Request, res: Response) => {
    const entry = await loadEntry(tenant.householdId, req.params.id ?? '')
    if (!entry) return notFound(res, 'entry')
    const input = readCookInput(req.body)
    const today = await householdToday(tenant.householdId)
    // Idempotent: a dish already logged for this night (a retry, a double tap) is skipped,
    // and the reply lists every cook tied to the night.
    const client = await getPool().connect()
    try {
      await client.query('begin')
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
      await client.query('commit')
    } catch (err) {
      await client.query('rollback')
      throw err
    } finally {
      client.release()
    }
    const { rows: cooks } = await query<CookRow>(
      `select ${COOK_COLS} from recipe_cooks where household_id = $1 and entry_id = $2 order by created_at`,
      [tenant.householdId, entry.id]
    )
    return { cooks: cooks.map(presentCook), entry: await presentEntryById(tenant.householdId, entry) }
  }))

  // "Reroll unlocked": every unlocked pick on the nights in [start, start + days).
  api.post('/api/meals/plan/reroll', tenantRoute(async (tenant, req: Request) => {
    const b = (req.body ?? {}) as { start?: unknown; days?: unknown }
    if (typeof b.start !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.start)) throw badRequest('start (YYYY-MM-DD) is required')
    const days = typeof b.days === 'number' && b.days > 0 ? Math.min(45, Math.floor(b.days)) : 7
    const { rows } = await query<{ id: string; meal_id: string; date: string }>(
      `select id, meal_id, to_char(date, 'YYYY-MM-DD') as date from meal_plan_entries
        where household_id = $1 and deleted_at is null and meal_id is not null
          and date >= $2::date and date < $2::date + $3::int`,
      [tenant.householdId, b.start, days]
    )
    let rerolled = 0
    const dates = new Set<string>()
    for (const r of rows) {
      if ((await rerollPicks(tenant.householdId, r.meal_id)) > 0) {
        rerolled++
        dates.add(r.date)
        await syncMealEventForEntry(tenant, r.id).catch((err) => console.error('meal event sync failed', err))
      }
    }
    const weeks = new Set<string>()
    for (const d of dates) weeks.add(await householdWeekStartFor(tenant.householdId, d))
    for (const w of weeks) await refreshGroceryFor(tenant, w)
    return { rerolled }
  }))
}
