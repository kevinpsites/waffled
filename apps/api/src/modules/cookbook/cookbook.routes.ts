// Cookbook + Plan redesign routes (docs/product/cookbook-redesign-plan.md): the home and
// browse grid, collections, pairings, the cook log, pool slots and planned-night picks.
// Gated by the `meals` module like the rest of recipes and meal planning.
import createAPI, { type Request, type Response } from 'lambda-api'
import { badRequest } from '../../platform/http-error'
import { moduleRoutes } from '../../platform/route-guards'
import { assertRecipeInHousehold } from '../../platform/household-refs'
import { getMeal, presentMeal } from '../meals/meal-builder.service'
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
import { deleteCook, listCooks, presentCook, readCookInput, updateCook } from './cook-log'
import { loadEntry, markEntryCooked, presentEntryById, rerollEntry, rerollRange, setEntryPick } from './planned-nights'
import {
  convertDishToPool,
  convertPoolToDish,
  createPoolSlot,
  deletePoolSlot,
  getPoolSlot,
  readPoolSlotInput,
  reorderSlots,
  templateInstances,
  updatePoolSlot,
} from './meal-pools'
import { isIsoDate, isUuid } from '../../platform/validate'

type Api = ReturnType<typeof createAPI>

const { tenantRoute } = moduleRoutes('meals')

const notFound = (res: Response, what: string) => res.status(404).json({ error: 'NotFound', message: `${what} not found` })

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
    const c = isUuid(req.params.id ?? '') ? await getCollection(tenant.householdId, req.params.id!) : null
    if (!c) return notFound(res, 'collection')
    const today = await householdToday(tenant.householdId)
    const contents = await collectionContents(tenant.householdId, c.id, today)
    return { collection: presentCollection(c, { recipes: contents.recipes.length, meals: contents.meals.length }), ...contents }
  }))

  api.patch('/api/collections/:id', tenantRoute(async (tenant, req: Request, res: Response) => {
    if (!isUuid(req.params.id ?? '')) return notFound(res, 'collection')
    const c = await updateCollection(tenant.householdId, req.params.id!, readCollectionInput(req.body, true))
    if (!c) return notFound(res, 'collection')
    return { collection: presentCollection(c) }
  }))

  api.delete('/api/collections/:id', tenantRoute(async (tenant, req: Request, res: Response) => {
    if (!isUuid(req.params.id ?? '') || !(await deleteCollection(tenant.householdId, req.params.id!))) return notFound(res, 'collection')
    return res.status(204).send('')
  }))

  api.post('/api/collections/:id/items', tenantRoute(async (tenant, req: Request, res: Response) => {
    const c = isUuid(req.params.id ?? '') ? await getCollection(tenant.householdId, req.params.id!) : null
    if (!c) return notFound(res, 'collection')
    await addItems(tenant.householdId, c.id, readItemIds(req.body))
    return { ok: true }
  }))

  api.delete('/api/collections/:id/items', tenantRoute(async (tenant, req: Request, res: Response) => {
    const c = isUuid(req.params.id ?? '') ? await getCollection(tenant.householdId, req.params.id!) : null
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
    if (!isUuid(id) || !isUuid(cookId)) return notFound(res, 'cook')
    const cook = await updateCook(tenant.householdId, id, cookId, readCookInput(req.body))
    if (!cook) return notFound(res, 'cook')
    return { cook: presentCook(cook) }
  }))

  api.delete('/api/recipes/:id/cooks/:cookId', tenantRoute(async (tenant, req: Request, res: Response) => {
    const { id = '', cookId = '' } = req.params
    if (!isUuid(id) || !isUuid(cookId) || !(await deleteCook(tenant.householdId, id, cookId))) return notFound(res, 'cook')
    return res.status(204).send('')
  }))

  // ── Pool slots on a meal ────────────────────────────────────────────────────
  api.post('/api/meals/:id/pool-slots', tenantRoute(async (tenant, req: Request, res: Response) => {
    const meal = isUuid(req.params.id ?? '') ? await getMeal(tenant.householdId, req.params.id!) : null
    if (!meal) return notFound(res, 'meal')
    const slot = await createPoolSlot(tenant.householdId, meal.id, readPoolSlotInput(req.body, false))
    return res.status(201).json({ slot: { id: slot.id } })
  }))

  api.patch('/api/meals/:id/pool-slots/:slotId', tenantRoute(async (tenant, req: Request, res: Response) => {
    const meal = isUuid(req.params.id ?? '') ? await getMeal(tenant.householdId, req.params.id!) : null
    const slot = meal ? await getPoolSlot(meal.id, req.params.slotId ?? '') : null
    if (!slot) return notFound(res, 'slot')
    const updated = await updatePoolSlot(tenant.householdId, slot, readPoolSlotInput(req.body, true))
    return { slot: { id: updated.id } }
  }))

  api.delete('/api/meals/:id/pool-slots/:slotId', tenantRoute(async (tenant, req: Request, res: Response) => {
    const meal = isUuid(req.params.id ?? '') ? await getMeal(tenant.householdId, req.params.id!) : null
    const slot = meal ? await getPoolSlot(meal.id, req.params.slotId ?? '') : null
    if (!slot) return notFound(res, 'slot')
    await deletePoolSlot(slot.id)
    return res.status(204).send('')
  }))

  // ── The template editor: Fixed ↔ Shuffle, one slot order, past nights ──────
  api.post('/api/meals/:id/recipes/:recipeId/to-pool', tenantRoute(async (tenant, req: Request, res: Response) => {
    const meal = isUuid(req.params.id ?? '') ? await getMeal(tenant.householdId, req.params.id!) : null
    if (!meal) return notFound(res, 'meal')
    // Partial, so a request that names no role keeps the dish's own (the full read defaults to side).
    const input = readPoolSlotInput(req.body, true)
    if (!input.pool) return res.status(400).json({ error: 'BadRequest', message: 'pool is required' })
    if (!(await convertDishToPool(tenant.householdId, meal.id, req.params.recipeId ?? '', input))) return notFound(res, 'dish')
    return { meal: await presentMeal(tenant.householdId, meal) }
  }))

  api.post('/api/meals/:id/pool-slots/:slotId/to-fixed', tenantRoute(async (tenant, req: Request, res: Response) => {
    const meal = isUuid(req.params.id ?? '') ? await getMeal(tenant.householdId, req.params.id!) : null
    const slot = meal ? await getPoolSlot(meal.id, req.params.slotId ?? '') : null
    if (!meal || !slot) return notFound(res, 'slot')
    const recipeId = (req.body as { recipeId?: unknown } | undefined)?.recipeId
    if (typeof recipeId !== 'string') throw badRequest('recipeId is required')
    await convertPoolToDish(tenant.householdId, slot, recipeId)
    return { meal: await presentMeal(tenant.householdId, meal) }
  }))

  api.put('/api/meals/:id/slots/order', tenantRoute(async (tenant, req: Request, res: Response) => {
    const meal = isUuid(req.params.id ?? '') ? await getMeal(tenant.householdId, req.params.id!) : null
    if (!meal) return notFound(res, 'meal')
    const ids = (req.body as { slotIds?: unknown } | undefined)?.slotIds
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) throw badRequest('slotIds must be an array of ids')
    await reorderSlots(meal.id, ids as string[])
    return { meal: await presentMeal(tenant.householdId, meal) }
  }))

  api.get('/api/meals/:id/instances', tenantRoute(async (tenant, req: Request, res: Response) => {
    const meal = isUuid(req.params.id ?? '') ? await getMeal(tenant.householdId, req.params.id!) : null
    if (!meal) return notFound(res, 'meal')
    return { instances: await templateInstances(tenant.householdId, meal.id) }
  }))

  // ── A planned night: reroll, lock / swap a pick, mark cooked ────────────────
  api.post('/api/meals/entries/:id/reroll', tenantRoute(async (tenant, req: Request, res: Response) => {
    const entry = await loadEntry(tenant.householdId, req.params.id ?? '')
    if (!entry) return notFound(res, 'entry')
    const b = (req.body ?? {}) as { slotId?: unknown; index?: unknown }
    await rerollEntry(tenant, entry, {
      slotId: typeof b.slotId === 'string' ? b.slotId : undefined,
      index: typeof b.index === 'number' ? b.index : undefined,
    })
    return { entry: await presentEntryById(tenant.householdId, entry) }
  }))

  api.patch('/api/meals/entries/:id/picks', tenantRoute(async (tenant, req: Request, res: Response) => {
    const entry = await loadEntry(tenant.householdId, req.params.id ?? '')
    if (!entry || !entry.meal_id) return notFound(res, 'entry')
    const b = (req.body ?? {}) as { slotId?: unknown; index?: unknown; locked?: unknown; recipeId?: unknown }
    const result = await setEntryPick(tenant, entry, b)
    if (result !== 'ok') return notFound(res, result)
    return { entry: await presentEntryById(tenant.householdId, entry) }
  }))

  api.post('/api/meals/entries/:id/cooked', tenantRoute(async (tenant, req: Request, res: Response) => {
    const entry = await loadEntry(tenant.householdId, req.params.id ?? '')
    if (!entry) return notFound(res, 'entry')
    const cooks = await markEntryCooked(tenant, entry, readCookInput(req.body))
    return { cooks, entry: await presentEntryById(tenant.householdId, entry) }
  }))

  // "Reroll unlocked": every unlocked pick on the nights in [start, start + days).
  api.post('/api/meals/plan/reroll', tenantRoute(async (tenant, req: Request) => {
    const b = (req.body ?? {}) as { start?: unknown; days?: unknown }
    if (typeof b.start !== 'string' || !isIsoDate(b.start)) throw badRequest('start (YYYY-MM-DD) is required')
    const days = typeof b.days === 'number' && b.days > 0 ? Math.min(45, Math.floor(b.days)) : 7
    return { rerolled: await rerollRange(tenant, b.start, days) }
  }))
}
