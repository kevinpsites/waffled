// Goals domain — HTTP routes (/api/goals, /api/goal-lists). Logic in
// goals.service.ts; types in goals.types.ts.
import createAPI, { type Request, type Response } from 'lambda-api'
import { requireCapability } from '../../platform/permissions'
import { moduleRoutes } from '../../platform/route-guards'
import type { CreateGoalListInput, UpdateGoalListInput, CreateGoalInput } from './goals.types'
import {
  visibleGoalLists,
  softDeleteGoalList,
  listVisibleGoals,
  goalVisibleTo,
  goalDetail,
  goalActivity,
  goalNoteSuggestions,
  toggleGoalStep,
  logProgress,
  syncHealthProgress,
  goalExists,
  goalMetaFor,
  goalLogAmount,
  HEALTH_METRICS,
  personsInHousehold,
} from './goals.service'
import {
  createGoalFromInput,
  createGoalListFromInput,
  deleteGoalAs,
  deleteGoalLogAs,
  editGoalLogAs,
  updateGoalFromInput,
  updateGoalListFromInput,
  type GoalLogPatchInput,
} from './goals-writes'
import { registerGoalCaptureTarget } from './goals-capture'
import { isIsoDate, isUuid } from '../../platform/validate'

type Api = ReturnType<typeof createAPI>

// Every route here is gated by the optional `goals` module (403 when off).
const { tenantRoute, capRoute } = moduleRoutes('goals')

export function registerGoalRoutes(api: Api): void {
  // goal lists (sidebar)
  api.get('/api/goal-lists', tenantRoute(async (tenant) => ({
    lists: await visibleGoalLists(tenant),
  })))

  api.post('/api/goal-lists', tenantRoute(async (tenant, req: Request, res: Response) => {
    const list = await createGoalListFromInput(tenant, (req.body ?? {}) as Partial<CreateGoalListInput>)
    return res.status(201).json({ list })
  }))

  api.patch('/api/goal-lists/:id', capRoute('goal.manage', async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    if (!isUuid(id)) return res.status(404).json({ error: 'NotFound', message: 'list not found' })
    await updateGoalListFromInput(tenant, id, (req.body ?? {}) as UpdateGoalListInput)
    return res.status(200).json({ ok: true })
  }))

  api.delete('/api/goal-lists/:id', capRoute('goal.manage', async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    if (!isUuid(id)) return res.status(404).json({ error: 'NotFound', message: 'list not found' })
    const ok = await softDeleteGoalList(tenant.householdId, id)
    if (!ok) return res.status(404).json({ error: 'NotFound', message: 'list not found' })
    return res.status(204).send('')
  }))

  // goals
  api.post('/api/goals', tenantRoute(async (tenant, req: Request, res: Response) => {
    const goal = await createGoalFromInput(tenant, (req.body ?? {}) as Partial<CreateGoalInput>)
    return res.status(201).json({ goal })
  }))

  api.get('/api/goals', tenantRoute(async (tenant, req: Request) => {
    const listId = (req.query?.listId as string | undefined) || null
    return { goals: await listVisibleGoals(tenant, { listId: listId && isUuid(listId) ? listId : null }) }
  }))

  api.get('/api/goals/:id', tenantRoute(async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    if (!isUuid(id)) return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    if (!(await goalVisibleTo(tenant, id))) return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    const goal = await goalDetail(tenant.householdId, id)
    if (!goal) return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    return { goal }
  }))

  // Day-bucketed log history powering the goal-detail data views (Week/Month/Pace/
  // Year/By-person/Year-ring). See goalActivity for the bucketing rules.
  api.get('/api/goals/:id/activity', tenantRoute(async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    if (!isUuid(id)) return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    if (!(await goalVisibleTo(tenant, id))) return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    const activity = await goalActivity(tenant.householdId, id)
    if (!activity) return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    return activity
  }))

  // Smart note suggestions for the log sheet's "What did you do?" field — the notes
  // already logged against this goal, most-used first. Optional ?personId scopes to the
  // notes where that person was the credited participant, so the box learns per-person.
  api.get('/api/goals/:id/note-suggestions', tenantRoute(async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    if (!isUuid(id)) return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    if (!(await goalVisibleTo(tenant, id))) return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    const personIdRaw = req.query?.personId
    const personId = typeof personIdRaw === 'string' && isUuid(personIdRaw) ? personIdRaw : null
    const suggestions = await goalNoteSuggestions(tenant.householdId, id, personId)
    if (suggestions == null) return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    return { suggestions }
  }))

  api.patch('/api/goals/:id', tenantRoute(async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    if (!isUuid(id)) return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    await updateGoalFromInput(tenant, id, (req.body ?? {}) as Record<string, unknown>)
    return { goal: await goalDetail(tenant.householdId, id) }
  }))

  api.post('/api/goals/:id/log', tenantRoute(async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    if (!isUuid(id)) return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    if (!(await goalVisibleTo(tenant, id))) return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    const body = (req.body ?? {}) as { amount?: unknown; hours?: unknown; minutes?: unknown; personId?: string; personIds?: string[]; note?: string; loggedOn?: unknown }
    // Optional backdate to catch up a missed day (e.g. keep a streak alive).
    let loggedOn: string | null = null
    if (body.loggedOn != null && body.loggedOn !== '') {
      if (typeof body.loggedOn !== 'string' || !isIsoDate(body.loggedOn)) {
        return res.status(400).json({ error: 'BadRequest', message: 'loggedOn must be a YYYY-MM-DD date' })
      }
      loggedOn = body.loggedOn
    }
    const meta = await goalMetaFor(tenant.householdId, id)
    if (meta == null) {
      return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    }
    // The body→amount mapping/validation is shared with the capture commit applier
    // (goalLogAmount) so the two entry points can never diverge.
    const mapped = goalLogAmount(meta, body)
    if ('error' in mapped) {
      return res.status(400).json({ error: 'BadRequest', message: mapped.error })
    }
    const amount = mapped.amount
    const personIds = Array.isArray(body.personIds) ? body.personIds.filter(Boolean) : body.personId ? [body.personId] : []
    // Every credited person must be a real member of this household — no crediting a stranger.
    if (personIds.length && !(await personsInHousehold(tenant.householdId, personIds))) {
      return res.status(400).json({ error: 'BadRequest', message: 'unknown person' })
    }
    // Carve-out: logging for nobody (a family/shared log) or only for yourself is
    // always allowed; attributing progress to another person takes goal.manage.
    if (personIds.some((pid) => pid !== tenant.personId)) {
      await requireCapability(tenant, 'goal.manage')
    }
    await logProgress(tenant, id, amount, personIds, body.note ?? null, { at: loggedOn })
    return res.status(201).json({ ok: true })
  }))

  // Apple Health auto-fill (iPhone): the client pushes its own day's total for a linked
  // metric; we upsert it idempotently (one replaceable row per person/metric/day). Always
  // self-scoped — you sync your own Health data — so no capability is needed.
  api.post('/api/goals/:id/health-sync', tenantRoute(async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    if (!isUuid(id)) return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    if (!(await goalVisibleTo(tenant, id))) return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    const body = (req.body ?? {}) as { metric?: unknown; day?: unknown; value?: unknown }
    if (typeof body.metric !== 'string' || !HEALTH_METRICS.has(body.metric)) {
      return res.status(400).json({ error: 'BadRequest', message: 'invalid metric' })
    }
    if (typeof body.day !== 'string' || !isIsoDate(body.day)) {
      return res.status(400).json({ error: 'BadRequest', message: 'day must be a YYYY-MM-DD date' })
    }
    const value = Number(body.value)
    if (!Number.isFinite(value) || value < 0) {
      return res.status(400).json({ error: 'BadRequest', message: 'value must be a non-negative number' })
    }
    if (!(await goalExists(tenant.householdId, id))) {
      return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    }
    await syncHealthProgress(tenant, id, body.metric, body.day, value)
    return res.status(200).json({ ok: true })
  }))

  // Tick/untick a checklist step.
  api.patch('/api/goals/:id/steps/:stepId', tenantRoute(async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    const stepId = req.params.stepId ?? ''
    if (!isUuid(id) || !isUuid(stepId)) return res.status(404).json({ error: 'NotFound', message: 'step not found' })
    if (!(await goalVisibleTo(tenant, id))) return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    const done = Boolean((req.body ?? {}).done)
    const ok = await toggleGoalStep(tenant, id, stepId, done)
    if (!ok) return res.status(404).json({ error: 'NotFound', message: 'step not found' })
    return res.status(200).json({ ok: true })
  }))

  // Edit a single logged entry (amount / note / date). Re-plans through the goal's
  // counting rules, keeping the same participants.
  api.patch('/api/goals/:id/logs/:logId', tenantRoute(async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    const logId = req.params.logId ?? ''
    if (!isUuid(id) || !isUuid(logId)) return res.status(404).json({ error: 'NotFound', message: 'entry not found' })
    await editGoalLogAs(tenant, id, logId, (req.body ?? {}) as GoalLogPatchInput)
    return { goal: await goalDetail(tenant.householdId, id) }
  }))

  // Delete a single logged entry (the whole batch if it was split/attributed).
  api.delete('/api/goals/:id/logs/:logId', tenantRoute(async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    const logId = req.params.logId ?? ''
    if (!isUuid(id) || !isUuid(logId)) return res.status(404).json({ error: 'NotFound', message: 'entry not found' })
    await deleteGoalLogAs(tenant, id, logId)
    return res.status(200).json({ goal: await goalDetail(tenant.householdId, id) })
  }))

  api.delete('/api/goals/:id', tenantRoute(async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    if (!isUuid(id)) return res.status(404).json({ error: 'NotFound', message: 'goal not found' })
    await deleteGoalAs(tenant, id)
    return res.status(204).send('')
  }))

  // Capture Tier 2: register the 'goal' mutate target (resolve + `log`) into the
  // capture registry from this startup seam.
  registerGoalCaptureTarget()
}
