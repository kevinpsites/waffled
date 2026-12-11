// Goal writes with their validation and capability checks, shared by the /api/goals routes
// and the MCP goal tools so the two can't drift. Each throws an httpError (400/403/404),
// which a route answers as-is and an MCP tool reports as a fixable error.
import { requireCapability } from '../../platform/permissions'
import { httpError, badRequest } from '../../platform/http-error'
import { InvalidReferenceError, assertGoalListInHousehold, assertPersonsInHousehold } from '../../platform/household-refs'
import { isIsoDate } from '../../platform/validate'
import type { Tenant } from '../households/households'
import type { CreateGoalInput, CreateGoalListInput, UpdateGoalListInput } from './goals.types'
import {
  GOAL_TYPES,
  HABIT_PERIODS,
  MAX_GOAL_AMOUNT,
  HEALTH_METRICS,
  PARTICIPANT_MODES,
  TARGET_BASES,
  TRACKING_MODES,
  createGoal,
  createGoalList,
  deleteGoalLog,
  editGoalLog,
  goalExists,
  goalParticipantIds,
  goalTypeFor,
  goalVisibleTo,
  healthMetricFitsGoalType,
  personsInHousehold,
  softDeleteGoal,
  updateGoal,
  updateGoalList,
} from './goals.service'

// Well inside the numeric columns, so an absurd number is a 400, never a database overflow.
const MAX_PER_PERIOD = 10_000
const MAX_LOG_AMOUNT = MAX_GOAL_AMOUNT
const MAX_TARGET = 1_000_000_000

const notFound = (what = 'goal') => httpError(404, `${what} not found`, 'NotFound')
const NOT_EDITABLE = 'this entry is managed by its source (a checklist tick, calendar event, or Health sync)'

// Shape checks shared by create + edit. `goalType` is the effective type (the body's, or the
// stored one on an edit) so a count goal's whole-number target holds either way. Absent
// fields are skipped, so an edit only validates what it changes.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function goalShapeError(body: any, goalType?: string | null): string | null {
  if (body.targetValue != null && body.targetValue !== '') {
    const n = Number(body.targetValue)
    if (!Number.isFinite(n) || Math.abs(n) > MAX_TARGET) return `targetValue must be a number up to ${MAX_TARGET}`
    if (goalType === 'count' && !Number.isInteger(n)) return 'a count goal target must be a whole number'
  }
  if (body.deadline != null && body.deadline !== '' && !(typeof body.deadline === 'string' && isIsoDate(body.deadline))) {
    return 'deadline must be a YYYY-MM-DD date'
  }
  // A blank habitPeriod would be stored and break every read that computes a period.
  if (body.habitPeriod != null && !(typeof body.habitPeriod === 'string' && HABIT_PERIODS.has(body.habitPeriod))) {
    return 'habitPeriod must be day, week, or month'
  }
  if (body.habitTargetPerPeriod != null) {
    const n = Number(body.habitTargetPerPeriod)
    if (!Number.isInteger(n) || n <= 0 || n > MAX_PER_PERIOD) return `habitTargetPerPeriod must be a whole number from 1 to ${MAX_PER_PERIOD}`
  }
  if (Array.isArray(body.milestones)) {
    for (const m of body.milestones) {
      if (!Number.isFinite(Number(m?.threshold))) return 'milestone threshold must be a number'
    }
  }
  return null
}

function healthError(body: { healthMetric?: unknown; healthDailyTarget?: unknown }, goalType: string | null | undefined): string | null {
  if (body.healthMetric != null && !HEALTH_METRICS.has(String(body.healthMetric))) return 'invalid healthMetric'
  if (body.healthMetric != null && goalType && !healthMetricFitsGoalType(String(body.healthMetric), goalType)) {
    return 'healthMetric does not fit this goalType'
  }
  if (body.healthDailyTarget != null && !(Number(body.healthDailyTarget) >= 0)) return 'healthDailyTarget must be a non-negative number'
  return null
}

async function assertPersonIds(householdId: string, ids: unknown, label: string): Promise<void> {
  if (ids === undefined) return
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) throw new InvalidReferenceError(`invalid ${label} ids`)
  await assertPersonsInHousehold(householdId, ids)
}

// A goal whose sole participant is the caller is their own; anything else (shared, someone
// else's, or a family goal with nobody on it) takes goal.manage. 404s a missing id, or one
// in a private list the caller isn't in, first.
export async function assertCanManageGoal(tenant: Tenant, goalId: string): Promise<void> {
  if (!(await goalVisibleTo(tenant, goalId))) throw notFound()
  if (!(await goalExists(tenant.householdId, goalId))) throw notFound()
  const parts = await goalParticipantIds(tenant.householdId, goalId)
  if (!(parts.length === 1 && parts[0] === tenant.personId)) await requireCapability(tenant, 'goal.manage')
}

export async function createGoalFromInput(tenant: Tenant, body: Partial<CreateGoalInput>): Promise<{ id: string }> {
  if (!body.title || typeof body.title !== 'string' || !body.title.trim()) throw badRequest('title is required')
  if (!body.goalType || !GOAL_TYPES.has(body.goalType)) throw badRequest('goalType is required')
  if (!body.trackingMode || !TRACKING_MODES.has(body.trackingMode)) throw badRequest('trackingMode is required')
  if (body.participantMode != null && !PARTICIPANT_MODES.has(String(body.participantMode))) throw badRequest('invalid participantMode')
  if (body.targetBasis != null && !TARGET_BASES.has(String(body.targetBasis))) throw badRequest('invalid targetBasis')
  const err = healthError(body, body.goalType) ?? goalShapeError(body, body.goalType)
  if (err) throw badRequest(err)
  if (body.goalListId != null) await assertGoalListInHousehold(tenant.householdId, body.goalListId)
  await assertPersonIds(tenant.householdId, body.participantIds, 'participant')
  // A goal that assigns nobody else (no one, or only the caller) is self-scoped.
  const assigned = Array.isArray(body.participantIds) ? body.participantIds.filter(Boolean) : []
  if (assigned.some((pid) => pid !== tenant.personId)) await requireCapability(tenant, 'goal.manage')
  return createGoal(tenant, { ...body, title: body.title.trim() } as CreateGoalInput)
}

export async function updateGoalFromInput(tenant: Tenant, id: string, input: Record<string, unknown>): Promise<void> {
  const body = { ...input } as {
    goalType?: string; trackingMode?: string; participantMode?: string; targetBasis?: string
    healthMetric?: unknown; healthDailyTarget?: unknown; deadline?: unknown; title?: unknown
    goalListId?: string | null; participantIds?: string[]
  }
  // A present enum must be a known value; a blank one is refused rather than stored.
  if (body.goalType !== undefined && !GOAL_TYPES.has(String(body.goalType))) throw badRequest('invalid goalType')
  if (body.trackingMode !== undefined && !TRACKING_MODES.has(String(body.trackingMode))) throw badRequest('invalid trackingMode')
  if (body.participantMode != null && !PARTICIPANT_MODES.has(String(body.participantMode))) throw badRequest('invalid participantMode')
  if (body.targetBasis != null && !TARGET_BASES.has(String(body.targetBasis))) throw badRequest('invalid targetBasis')
  if (body.title !== undefined && (typeof body.title !== 'string' || !body.title.trim())) throw badRequest('title cannot be empty')
  // The body's goalType when re-sent (web and iOS both do), else the stored one.
  const effectiveType = body.goalType ?? (await goalTypeFor(tenant.householdId, id))
  const err = goalShapeError(body, effectiveType) ?? healthError(body, effectiveType)
  if (err) throw badRequest(err)
  // A cleared deadline arrives as '', which a date column can't take.
  if (body.deadline === '') body.deadline = null
  if (typeof body.title === 'string') body.title = body.title.trim()
  if (body.goalListId != null) await assertGoalListInHousehold(tenant.householdId, body.goalListId)
  await assertPersonIds(tenant.householdId, body.participantIds, 'participant')
  await assertCanManageGoal(tenant, id)
  if (body.participantIds?.some((pid) => pid !== tenant.personId)) await requireCapability(tenant, 'goal.manage')
  if (!(await updateGoal(tenant, id, body))) throw notFound()
}

export async function deleteGoalAs(tenant: Tenant, id: string): Promise<void> {
  await assertCanManageGoal(tenant, id)
  if (!(await softDeleteGoal(tenant.householdId, id))) throw notFound()
}

export interface GoalLogPatchInput { amount?: unknown; note?: unknown; loggedOn?: unknown; personIds?: unknown }

// Edit one logged entry (amount / note / date / people), re-planned through the goal's rules.
export async function editGoalLogAs(tenant: Tenant, goalId: string, logId: string, body: GoalLogPatchInput): Promise<void> {
  const patch: { amount?: number; note?: string | null; loggedOn?: string; personIds?: string[] } = {}
  if (Array.isArray(body.personIds)) {
    const ids = body.personIds.filter(Boolean).map(String)
    if (ids.length && !(await personsInHousehold(tenant.householdId, ids))) throw badRequest('a logged person must be in your household')
    patch.personIds = ids
  }
  if (body.amount !== undefined) {
    const amount = Number(body.amount)
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > MAX_LOG_AMOUNT) {
      throw badRequest(`amount must be a non-zero number up to ${MAX_LOG_AMOUNT}`)
    }
    if ((await goalTypeFor(tenant.householdId, goalId)) === 'count' && !Number.isInteger(amount)) {
      throw badRequest('a count goal is logged in whole numbers')
    }
    patch.amount = amount
  }
  if (body.note !== undefined) patch.note = body.note == null ? null : String(body.note)
  if (body.loggedOn != null && body.loggedOn !== '') {
    if (typeof body.loggedOn !== 'string' || !isIsoDate(body.loggedOn)) throw badRequest('loggedOn must be a YYYY-MM-DD date')
    patch.loggedOn = body.loggedOn
  }
  await assertCanManageGoal(tenant, goalId)
  const result = await editGoalLog(tenant, goalId, logId, patch)
  if (result === 'not_found') throw notFound('entry')
  if (result === 'not_editable') throw badRequest(`${NOT_EDITABLE} — only its note can be edited here`)
}

export async function deleteGoalLogAs(tenant: Tenant, goalId: string, logId: string): Promise<void> {
  await assertCanManageGoal(tenant, goalId)
  const result = await deleteGoalLog(tenant, goalId, logId)
  if (result === 'not_found') throw notFound('entry')
  if (result === 'not_editable') throw badRequest(NOT_EDITABLE)
}

// Goal lists: any member may create one; editing and deleting take goal.manage (the
// routes' capRoute, and the MCP tools check it themselves).
export async function createGoalListFromInput(tenant: Tenant, body: Partial<CreateGoalListInput>): Promise<{ id: string }> {
  if (!body.name || typeof body.name !== 'string' || !body.name.trim()) throw badRequest('name is required')
  await assertPersonIds(tenant.householdId, body.memberIds, 'member')
  return createGoalList(tenant, { ...body, name: body.name.trim() } as CreateGoalListInput)
}

export async function updateGoalListFromInput(tenant: Tenant, id: string, body: UpdateGoalListInput): Promise<void> {
  if (body.name !== undefined && !String(body.name).trim()) throw badRequest('name cannot be empty')
  await assertPersonIds(tenant.householdId, body.memberIds, 'member')
  const patch: UpdateGoalListInput = { ...body }
  if (patch.name !== undefined) patch.name = String(patch.name).trim()
  if (!(await updateGoalList(tenant, id, patch))) throw notFound('list')
}
