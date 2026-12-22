// Weekly planning: the session and each step's read. The session record is planning's own
// (planning:*); a step that shows another module's rows also needs that module's read scope,
// the way get_today's sections do. Step writes live in planning-steps.ts.
import {
  completeSession,
  deleteSession,
  earliestWeekStart,
  getSessionById,
  getView,
  patchSession,
  resolveSteps,
  resolveWeekStart,
  settleStep,
  startSession,
  STEPS,
  type Session,
  type SessionStep,
} from '../../weeklyPlanning/weeklyPlanning'
import { getLooseEnds } from '../../weeklyPlanning/steps/looseEnds'
import { getHorizon } from '../../weeklyPlanning/steps/horizon'
import { getFamilyNightBoard } from '../../weeklyPlanning/steps/familyNight'
import { getConnectionBoard, getConnectionSlots, InvalidPairingError } from '../../weeklyPlanning/steps/connection'
import { getGoalsStepView } from '../../weeklyPlanning/steps/goals'
import { mealsStepView } from '../../weeklyPlanning/steps/meals'
import { getTasksBoard } from '../../weeklyPlanning/steps/tasks'
import { getKidsStepView } from '../../weeklyPlanning/steps/kids'
import { getRecap } from '../../weeklyPlanning/steps/recap'
import { rangeEvents } from '../../events/events'
import { httpError } from '../../../platform/http-error'
import { moduleEnabled, type ModuleKey } from '../../../platform/modules'
import type { Tenant } from '../../households/households'
import { callerHas, defineTool, sectionOn, ToolInputError, type ToolContext } from '../registry'
import { capped, DATE_SCHEMA, ID_SCHEMA, isUuid, optDate, optEnum, optUuid, reqUuid } from '../args'
import { presentEventForAgent } from './calendar'
import { DATA_NOTE, DESTRUCTIVE, READ, WRITE } from './shared'

export const STEP_KEYS = STEPS.map((s) => s.key)
const STEP_SCHEMA = { type: 'string', enum: STEP_KEYS }
const SESSION_ID = { ...ID_SCHEMA, description: 'The session id from get_weekly_plan or start_planning_session' }

export async function requireSession(tenant: Tenant, sessionId: string): Promise<Session> {
  const session = await getSessionById(tenant.householdId, sessionId)
  if (!session) throw new ToolInputError('planning session not found')
  return session
}

// A session the step writes may still change: active, and not for a week already past
// (the floor resolveWeekStart applies to every wire-supplied week).
export async function requireOpenSession(tenant: Tenant, sessionId: string): Promise<Session> {
  const session = await requireSession(tenant, sessionId)
  if (session.status !== 'active') throw new ToolInputError('this planning session is saved and not active; reopen it with go_to_planning_step first')
  await refusePastWeek(tenant, session)
  return session
}

export async function refusePastWeek(tenant: Tenant, session: Session): Promise<void> {
  if (session.weekStart < (await earliestWeekStart(tenant.householdId))) throw new ToolInputError('this planning session is for a past week')
}

export function needScope(ctx: ToolContext, scope: string): void {
  if (!callerHas(ctx, scope)) throw httpError(403, `This connection is missing the required scope: ${scope}`, 'Forbidden')
}

// A service's `{ ok: false, status, message }` answer, as the error the route would send.
export function failWith(r: { status: number; message: string }): never {
  throw httpError(r.status, r.message)
}

function presentStep(s: SessionStep) {
  return {
    key: s.key, title: s.title, ask: s.ask, primary: s.primary, act: s.act, number: s.number,
    available: s.available, status: s.status, decidedAt: s.decidedAt, parked: s.parked,
  }
}

// The next runnable step after `key`, as the kiosk's nextStepAfter picks it.
function nextStepAfter(steps: SessionStep[], key: string): SessionStep | null {
  const avail = steps.filter((s) => s.available)
  const i = avail.findIndex((s) => s.key === key)
  return i >= 0 && i + 1 < avail.length ? avail[i + 1] : null
}

function availableStep(steps: SessionStep[], key: string): SessionStep {
  const step = steps.find((s) => s.key === key)
  if (!step) throw new ToolInputError(`step must be one of ${STEP_KEYS.join(', ')}`)
  if (!step.available) throw new ToolInputError(`the ${step.title} step is not available in this household (its module is off or it is turned off)`)
  return step
}

async function sessionState(tenant: Tenant, session: Session) {
  const steps = await resolveSteps(tenant.householdId, session.id)
  return { session, steps: steps.map(presentStep) }
}

defineTool({
  name: 'get_weekly_plan',
  description:
    "The weekly planning session for a week (default: the week the kiosk would plan next). Returns the session (null until one is started), its currentStep, and the ten steps in the order the kiosk runs them, each with its question (ask), whether it is available here, and its status (pending, done, skipped). Run a session with start_planning_session, read a step with get_planning_step, answer it with finish_planning_step." +
    DATA_NOTE,
  scope: 'planning:read',
  module: 'weeklyPlanning',
  annotations: { title: 'Get the weekly plan', ...READ },
  inputSchema: {
    type: 'object',
    properties: { weekStart: { ...DATE_SCHEMA, description: "Any day of the week to plan, YYYY-MM-DD; snapped to the household's week start, never before the current week" } },
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const view = await getView(tenant.householdId, optDate(args, 'weekStart'))
    const steps = view.steps.map(presentStep)
    const { session } = view
    const where = session
      ? `Session ${session.status}${session.status === 'active' && session.currentStep ? `, on ${session.currentStep}` : ''}`
      : 'No session yet'
    return {
      data: { weekStart: view.weekStart, defaultWeekStart: view.defaultWeekStart, minWeekStart: view.minWeekStart, session, steps },
      summary: `Week of ${view.weekStart}. ${where}. Steps: ${steps.filter((s) => s.available).map((s) => `${s.key} (${s.status})`).join(', ')}.`,
    }
  },
})

// The read scopes a step's view draws on, each only while its module is on.
const STEP_READS: Record<string, { scope: string; module?: ModuleKey }[]> = {
  calendar: [{ scope: 'calendar:read' }],
  familyNight: [{ scope: 'calendar:read' }],
  connection: [{ scope: 'calendar:read' }],
  goals: [{ scope: 'goals:read', module: 'goals' }],
  meals: [{ scope: 'meals:read', module: 'meals' }],
  tasks: [{ scope: 'chores:read', module: 'chores' }],
  kids: [{ scope: 'calendar:read' }, { scope: 'goals:read', module: 'goals' }, { scope: 'chores:read', module: 'chores' }],
  recap: [{ scope: 'calendar:read' }, { scope: 'goals:read', module: 'goals' }, { scope: 'chores:read', module: 'chores' }, { scope: 'meals:read', module: 'meals' }],
}

// Which grant and module each loose-end kind comes from.
const LOOSE_END_SOURCE: Record<string, { scope: string; module: ModuleKey } | null> = {
  chore: { scope: 'chores:read', module: 'chores' },
  list: { scope: 'lists:read', module: 'lists' },
  rhythm: { scope: 'rhythms:read', module: 'rhythms' },
  parked: null,
}

const MAX_EVENTS = 150

// A step's read scopes, checked by its read and by any write that answers with its view.
export function requireStepReads(ctx: ToolContext, step: string): void {
  for (const need of STEP_READS[step] ?? []) {
    if (!need.module || moduleEnabled(ctx.householdSettings, need.module)) needScope(ctx, need.scope)
  }
}

// Whether a loose end of this kind may be shown to the caller (its module's read + toggle).
export function looseEndVisible(ctx: ToolContext, kind: string): boolean {
  const src = LOOSE_END_SOURCE[kind]
  return !src || sectionOn(ctx, src.scope, src.module)
}

async function stepView(tenant: Tenant, ctx: ToolContext, step: string, weekStart: string, session: Session | null, people?: string[]): Promise<Record<string, unknown>> {
  const sessionId = session?.id ?? null
  switch (step) {
    case 'looseEnds': {
      const view = await getLooseEnds(tenant.householdId, weekStart, sessionId)
      const shown = (kind: string) => looseEndVisible(ctx, kind)
      const omitted = Object.keys(LOOSE_END_SOURCE).filter((k) => !shown(k))
      const notDone = view.notDone.filter((i) => shown(i.kind))
      return { ...view, notDone, routes: view.routes.filter((r) => shown(r.kind)), counts: { ...view.counts, notDone: notDone.length }, omitted }
    }
    case 'calendar': {
      const to = new Date(Date.parse(`${weekStart}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10)
      const events = await rangeEvents(tenant.householdId, weekStart, to, tenant.personId)
      return { from: weekStart, to, events: capped(events.map(presentEventForAgent), MAX_EVENTS) }
    }
    case 'horizon':
      return { ...(await getHorizon(tenant.householdId, sessionId)) }
    case 'familyNight':
      return { ...(await getFamilyNightBoard(tenant.householdId, weekStart)) }
    case 'connection':
      if (people) {
        try {
          return { ...(await getConnectionSlots(tenant.householdId, weekStart, tenant.personId, people)) }
        } catch (err) {
          if (err instanceof InvalidPairingError) throw new ToolInputError(err.message)
          throw err
        }
      }
      return { ...(await getConnectionBoard(tenant.householdId, weekStart, tenant.personId)) }
    case 'goals':
      return { ...(await getGoalsStepView(tenant, sessionId, session?.weekStart ?? null)) }
    case 'meals':
      return { ...(await mealsStepView(tenant, weekStart)) }
    case 'tasks':
      return { ...(await getTasksBoard(tenant.householdId, weekStart)) }
    case 'kids':
      return { ...(await getKidsStepView(tenant, weekStart, sessionId)) }
    case 'recap':
      return { ...(await getRecap(tenant, weekStart, session)) }
  }
  throw new ToolInputError(`step must be one of ${STEP_KEYS.join(', ')}`)
}

defineTool({
  name: 'get_planning_step',
  description:
    "What one weekly planning step shows, read the way the kiosk reads it. looseEnds: last week's unfinished chores, list items and rhythms plus parked notes, and where each can be routed. calendar: the week's events. horizon: parked notes and the tags they can carry. connection: each pair of members ranked by time since they were together, with free slots (pass people for a pairing of your own). goals: each goal list with its goals, focus and week targets. meals: the week's dinners, empty nights and the shopping trip. tasks: chores per member for the week. kids: a card per child with focus and look-forward options. recap: the week as decided. Pass sessionId once a session exists. Some steps also need the scope of the module they show." +
    DATA_NOTE,
  scope: 'planning:read',
  module: 'weeklyPlanning',
  annotations: { title: 'Read a planning step', ...READ },
  inputSchema: {
    type: 'object',
    properties: {
      step: STEP_SCHEMA,
      sessionId: SESSION_ID,
      weekStart: { ...DATE_SCHEMA, description: 'Without a session: the week to read (default the week to plan)' },
      people: { type: 'array', items: ID_SCHEMA, description: 'connection only: two or more member ids to find free slots for' },
    },
    required: ['step'],
    additionalProperties: false,
  },
  run: async (tenant, args, ctx) => {
    const step = optEnum(args, 'step', STEP_KEYS)
    if (!step) throw new ToolInputError('step is required')
    const sessionId = optUuid(args, 'sessionId')
    const session = sessionId ? await requireSession(tenant, sessionId) : null
    const steps = await resolveSteps(tenant.householdId, session?.id ?? null)
    const def = availableStep(steps, step)
    requireStepReads(ctx, step)
    const people = args.people
    if (people !== undefined && (step !== 'connection' || !Array.isArray(people) || !people.every(isUuid))) {
      throw new ToolInputError('people is a list of member ids, for the connection step only')
    }
    const weekStart = session?.weekStart ?? (await resolveWeekStart(tenant.householdId, optDate(args, 'weekStart')))
    const view = await stepView(tenant, ctx, step, weekStart, session, people as string[] | undefined)
    return {
      data: { step, weekStart, sessionId: session?.id ?? null, ...view },
      summary: `${def.title} (week of ${weekStart}): ${def.ask}`,
    }
  },
})

defineTool({
  name: 'start_planning_session',
  description:
    "Start the weekly planning session for a week (default the week to plan next), or return the one that already exists for that week. It begins at the first available step; walk the steps in order with get_planning_step and finish_planning_step." +
    DATA_NOTE,
  scope: 'planning:write',
  module: 'weeklyPlanning',
  annotations: { title: 'Start a planning session', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: { weekStart: { ...DATE_SCHEMA, description: 'Any day of the week to plan, YYYY-MM-DD' } },
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const weekStart = optDate(args, 'weekStart')
    const existed = (await getView(tenant.householdId, weekStart)).session
    const session = await startSession(tenant, weekStart)
    const state = await sessionState(tenant, session)
    const created = !existed || existed.id !== session.id
    return {
      data: { ...state, created },
      summary: `${created ? 'Started planning' : 'Resumed planning'} the week of ${session.weekStart}; current step: ${session.currentStep ?? 'none'}.`,
      ...(created ? { createdId: session.id } : {}),
    }
  },
})

defineTool({
  name: 'finish_planning_step',
  description:
    "Answer a planning step and move on, as the kiosk's primary button (status 'done') or Skip (status 'skipped') does: the step is recorded, keeping whatever its own tools stored, and the session moves to the next available step. Finishing the last step (recap) saves the week and completes the session. step defaults to the session's currentStep." +
    DATA_NOTE,
  scope: 'planning:write',
  module: 'weeklyPlanning',
  annotations: { title: 'Finish a planning step', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      sessionId: SESSION_ID,
      status: { type: 'string', enum: ['done', 'skipped'] },
      step: { ...STEP_SCHEMA, description: "Default: the session's currentStep" },
    },
    required: ['sessionId', 'status'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const sessionId = reqUuid(args, 'sessionId')
    const status = optEnum(args, 'status', ['done', 'skipped'] as const)
    if (!status) throw new ToolInputError('status is required: done or skipped')
    const asked = optEnum(args, 'step', STEP_KEYS)
    const session = await requireOpenSession(tenant, sessionId)
    const steps = await resolveSteps(tenant.householdId, session.id)
    const key = asked ?? session.currentStep ?? steps.find((s) => s.available)?.key
    if (!key) throw new ToolInputError('this household has no planning steps turned on')
    const step = availableStep(steps, key)
    await settleStep(session.id, key, status)
    const next = nextStepAfter(steps, key)
    const updated = next
      ? await patchSession(tenant.householdId, session.id, { currentStep: next.key })
      : await completeSession(tenant.householdId, session.id)
    const state = await sessionState(tenant, updated ?? session)
    const what = status === 'done' ? 'Finished' : 'Skipped'
    return {
      data: { ...state, next: next?.key ?? null },
      summary: next ? `${what} ${step.title}; next: ${next.title} (${next.ask})` : `${what} ${step.title}; the week is saved and the session complete.`,
    }
  },
})

defineTool({
  name: 'go_to_planning_step',
  description:
    "Jump the session to an available step, as the kiosk's agenda does, without answering the current one. On a completed session this reopens it." +
    DATA_NOTE,
  scope: 'planning:write',
  module: 'weeklyPlanning',
  annotations: { title: 'Go to a planning step', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: { sessionId: SESSION_ID, step: STEP_SCHEMA },
    required: ['sessionId', 'step'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const sessionId = reqUuid(args, 'sessionId')
    const key = optEnum(args, 'step', STEP_KEYS)
    if (!key) throw new ToolInputError('step is required')
    const session = await requireSession(tenant, sessionId)
    await refusePastWeek(tenant, session)
    const step = availableStep(await resolveSteps(tenant.householdId, session.id), key)
    const patch = session.status === 'completed' ? { currentStep: key, status: 'active' as const } : { currentStep: key }
    const updated = (await patchSession(tenant.householdId, session.id, patch)) ?? session
    return { data: await sessionState(tenant, updated), summary: `Now on ${step.title}: ${step.ask}` }
  },
})

defineTool({
  name: 'discard_planning_session',
  description:
    'Throw away a planning session and put the week back to its start. Only the session record goes: everything the steps already changed (meals planned, chores handed out, notes parked) stays in its module.' +
    DATA_NOTE,
  scope: 'planning:write',
  module: 'weeklyPlanning',
  annotations: { title: 'Discard a planning session', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: { sessionId: SESSION_ID },
    required: ['sessionId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const sessionId = reqUuid(args, 'sessionId')
    if (!(await deleteSession(tenant.householdId, sessionId))) throw new ToolInputError('planning session not found')
    return { data: { sessionId, discarded: true }, summary: 'Planning session discarded.' }
  },
})
