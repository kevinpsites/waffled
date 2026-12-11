import {
  goalDetail,
  goalDisplay,
  goalListVisibleTo,
  listVisibleGoals,
  softDeleteGoalList,
  toggleGoalStep,
  visibleGoalLists,
} from '../../goals/goals.service'
import {
  createGoalFromInput,
  createGoalListFromInput,
  deleteGoalAs,
  deleteGoalLogAs,
  editGoalLogAs,
  updateGoalFromInput,
  updateGoalListFromInput,
} from '../../goals/goals-writes'
import { confirmRecap, recapQueue, skipRecap } from '../../goals/goal-calendar'
import type { Tenant } from '../../households/households'
import { query } from '../../../platform/db'
import { assertPersonsInHousehold } from '../../../platform/household-refs'
import { requireCapability } from '../../../platform/permissions'
import { defineTool, ToolInputError } from '../registry'
import { capped, clip, DATE_SCHEMA, isUuid, ID_SCHEMA, optBool, optDate, optEnum, optNumber, optString, optUuid, reqString, reqUuid, truncNote } from '../args'
import { DATA_NOTE, DESTRUCTIVE, READ, WRITE } from './shared'

const MAX_GOALS = 200
const MAX_PEOPLE = 20
const MAX_STEPS = 100
const MAX_LISTS = 100

defineTool({
  name: 'list_goals',
  description:
    "The family's goals with progress. progress.axis says what the numbers count: 'period' = completions this day/week/month (habits), 'steps' = checklist steps done, 'lifetime' = the running total. Goal ids work with get_goal, log_goal and update_goal." +
    DATA_NOTE,
  scope: 'goals:read',
  module: 'goals',
  annotations: { title: 'List goals', ...READ },
  inputSchema: {
    type: 'object',
    properties: { personId: { ...ID_SCHEMA, description: 'Only goals this member takes part in' } },
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const personId = optUuid(args, 'personId')
    const goals = (await listVisibleGoals(tenant)).filter(
      (g) => !personId || g.participants.some((p: { personId: string }) => p.personId === personId)
    )
    const c = capped(
      goals.map((g) => ({
        id: g.id,
        title: g.title,
        emoji: g.emoji,
        goalType: g.goalType,
        unit: g.unit,
        progress: goalDisplay(g),
        streakDays: g.streakDays,
        deadline: g.deadline,
        participants: g.participants.map((p: { personId: string; name?: string }) => ({ id: p.personId, name: p.name ?? null })),
      })),
      MAX_GOALS
    )
    return { data: c, summary: `${c.total} goal(s)${truncNote(c)}.` }
  },
})

type Detail = NonNullable<Awaited<ReturnType<typeof goalDetail>>>

// A goal the caller may see: in this household and not on a private list they're not in.
async function visibleGoal(tenant: Tenant, goalId: string): Promise<Detail> {
  const goal = await goalDetail(tenant.householdId, goalId)
  if (!goal || !(await goalListVisibleTo(tenant, goal.goalListId))) throw new ToolInputError('goal not found')
  return goal
}

function presentGoal(g: Detail) {
  return {
    id: g.id,
    title: g.title,
    emoji: g.emoji,
    goalType: g.goalType,
    unit: g.unit,
    target: g.target,
    totalProgress: g.totalProgress,
    progress: goalDisplay(g),
    habitPeriod: g.habitPeriod,
    habitTargetPerPeriod: g.habitTargetPerPeriod,
    trackingMode: g.trackingMode,
    deadline: g.deadline,
    goalListId: g.goalListId,
    streakDays: g.streakDays,
    thisWeek: g.thisWeek,
    participants: (g.participants ?? []).map((p: { personId: string; name?: string }) => ({ id: p.personId, name: p.name ?? null })),
    steps: g.steps.map((s) => ({ id: s.id, label: s.label, done: s.done })),
    // Grouped entries: `id` is what update_goal_log / delete_goal_log take.
    recent: g.recent.map((r) => ({
      id: r.id,
      amount: r.amount,
      loggedOn: r.dateKey,
      note: clip(r.note),
      editable: r.editable,
      people: r.participants.map((p) => p.name),
    })),
  }
}

async function goalResult(tenant: Tenant, goalId: string, summary: string) {
  const goal = presentGoal(await visibleGoal(tenant, goalId))
  return { data: { goal }, summary }
}

defineTool({
  name: 'get_goal',
  description:
    'One goal in full: progress, checklist steps (ids for set_goal_step), participants, and the 12 most recent logged entries (ids for update_goal_log / delete_goal_log; editable false means the entry came from a checklist tick, calendar event or Health sync and only its note can change).' +
    DATA_NOTE,
  scope: 'goals:read',
  module: 'goals',
  annotations: { title: 'Get a goal', ...READ },
  inputSchema: {
    type: 'object',
    properties: { goalId: { ...ID_SCHEMA, description: 'A goal id from list_goals' } },
    required: ['goalId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const goal = presentGoal(await visibleGoal(tenant, reqUuid(args, 'goalId')))
    return { data: { goal }, summary: `${goal.title}: ${goal.progress.done}${goal.progress.target != null ? ` of ${goal.progress.target}` : ''}${goal.unit ? ` ${goal.unit}` : ''}.` }
  },
})

const GOAL_TYPES = ['count', 'total', 'habit', 'checklist'] as const
const TRACKING = ['shared_total', 'each_tracks'] as const
const PERIODS = ['day', 'week', 'month'] as const

function optPeople(args: Record<string, unknown>, key: string): string[] | undefined {
  const v = args[key]
  if (v === undefined || v === null) return undefined
  if (!Array.isArray(v) || v.length > MAX_PEOPLE) throw new ToolInputError(`${key} must be a list of at most ${MAX_PEOPLE} member ids`)
  if (!v.every(isUuid)) throw new ToolInputError(`${key} must be member ids from list_family`)
  return [...new Set(v as string[])]
}

function optSteps(args: Record<string, unknown>): Array<{ id?: string; label: string }> | undefined {
  const v = args.steps
  if (v === undefined || v === null) return undefined
  if (!Array.isArray(v) || v.length > MAX_STEPS) throw new ToolInputError(`steps must be a list of at most ${MAX_STEPS}`)
  return v.map((s) => {
    if (!s || typeof s !== 'object') throw new ToolInputError('each step is { label } (and id to keep an existing step)')
    const step = s as Record<string, unknown>
    const id = optUuid(step, 'id')
    return { ...(id ? { id } : {}), label: reqString(step, 'label', 200) }
  })
}

function optPositive(args: Record<string, unknown>, key: string): number | undefined {
  const v = optNumber(args, key)
  if (v !== undefined && (v <= 0 || v > 1_000_000_000)) throw new ToolInputError(`${key} must be a positive number`)
  return v
}

async function assertListVisible(tenant: Tenant, listId: string | null | undefined): Promise<void> {
  if (listId && !(await goalListVisibleTo(tenant, listId))) throw new ToolInputError('goal list not found')
}

const GOAL_FIELDS = {
  title: { type: 'string', maxLength: 200 },
  emoji: { type: 'string', maxLength: 16 },
  unit: { type: 'string', maxLength: 32, description: "What a count or total counts, e.g. 'books', 'miles', 'hours'" },
  targetValue: { type: 'number', exclusiveMinimum: 0, description: 'The goal for a count or total (whole number for a count)' },
  habitPeriod: { type: 'string', enum: [...PERIODS], description: 'Habit: the period it repeats over' },
  habitTargetPerPeriod: { type: 'integer', minimum: 1, maximum: 10_000, description: 'Habit: completions per period' },
  deadline: { ...DATE_SCHEMA, description: 'YYYY-MM-DD, household-local' },
  goalListId: { ...ID_SCHEMA, description: 'A goal list id from list_goal_lists' },
  participantIds: { type: 'array', items: ID_SCHEMA, maxItems: MAX_PEOPLE, description: 'Who takes part (ids from list_family)' },
  steps: {
    type: 'array',
    maxItems: MAX_STEPS,
    items: { type: 'object', properties: { id: ID_SCHEMA, label: { type: 'string', maxLength: 200 } }, required: ['label'], additionalProperties: false },
    description: 'Checklist steps',
  },
}

defineTool({
  name: 'create_goal',
  description:
    "Create a goal. goalType: 'count' (a number of things, e.g. books), 'total' (an amount in a unit, e.g. miles), 'habit' (habitTargetPerPeriod times each habitPeriod) or 'checklist' (steps). " +
    "participantIds defaults to the signed-in member; a goal that includes anyone else needs a parent's permission. trackingMode 'shared_total' (default) pools everyone's progress; 'each_tracks' gives each participant their own." +
    DATA_NOTE,
  scope: 'goals:write',
  module: 'goals',
  annotations: { title: 'Create a goal', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      ...GOAL_FIELDS,
      goalType: { type: 'string', enum: [...GOAL_TYPES] },
      trackingMode: { type: 'string', enum: [...TRACKING] },
    },
    required: ['title', 'goalType'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const goalListId = optUuid(args, 'goalListId')
    const input = {
      title: reqString(args, 'title', 200),
      goalType: optEnum(args, 'goalType', GOAL_TYPES),
      trackingMode: optEnum(args, 'trackingMode', TRACKING) ?? 'shared_total',
      emoji: optString(args, 'emoji', 16) ?? null,
      unit: optString(args, 'unit', 32) ?? null,
      targetValue: optPositive(args, 'targetValue') ?? null,
      habitPeriod: optEnum(args, 'habitPeriod', PERIODS) ?? null,
      habitTargetPerPeriod: optNumber(args, 'habitTargetPerPeriod') ?? null,
      deadline: optDate(args, 'deadline') ?? null,
      goalListId: goalListId ?? null,
      participantIds: optPeople(args, 'participantIds') ?? [tenant.personId],
      steps: optSteps(args),
    }
    await assertListVisible(tenant, goalListId)
    const { id } = await createGoalFromInput(tenant, input)
    const res = await goalResult(tenant, id, `Created goal "${input.title}".`)
    return { ...res, createdId: id }
  },
})

const GOAL_CLEARABLE = ['emoji', 'unit', 'targetValue', 'deadline', 'goalListId'] as const

defineTool({
  name: 'update_goal',
  description:
    'Edit a goal: goalId from list_goals, and only the fields to change. Pass null to clear emoji, unit, targetValue, deadline or goalListId. ' +
    'participantIds replaces who takes part. steps replaces the checklist: keep an existing step by passing its id (from get_goal) so its tick survives. ' +
    "Editing a goal that isn't the signed-in member's alone needs a parent's permission." +
    DATA_NOTE,
  scope: 'goals:write',
  module: 'goals',
  annotations: { title: 'Edit a goal', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      goalId: { ...ID_SCHEMA, description: 'A goal id from list_goals' },
      ...GOAL_FIELDS,
      emoji: { type: ['string', 'null'], maxLength: 16 },
      unit: { type: ['string', 'null'], maxLength: 32 },
      targetValue: { type: ['number', 'null'], exclusiveMinimum: 0 },
      deadline: { ...GOAL_FIELDS.deadline, type: ['string', 'null'] },
      goalListId: { ...ID_SCHEMA, type: ['string', 'null'] },
    },
    required: ['goalId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const goalId = reqUuid(args, 'goalId')
    const fields: Record<string, unknown> = {
      title: args.title === undefined ? undefined : reqString(args, 'title', 200),
      emoji: optString(args, 'emoji', 16),
      unit: optString(args, 'unit', 32),
      targetValue: optPositive(args, 'targetValue'),
      habitPeriod: optEnum(args, 'habitPeriod', PERIODS),
      habitTargetPerPeriod: optNumber(args, 'habitTargetPerPeriod'),
      deadline: optDate(args, 'deadline'),
      goalListId: optUuid(args, 'goalListId'),
      participantIds: optPeople(args, 'participantIds'),
      steps: optSteps(args),
    }
    for (const key of GOAL_CLEARABLE) if (args[key] === null) fields[key] = null
    const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))
    if (!Object.keys(patch).length) throw new ToolInputError('pass at least one field to change')
    await visibleGoal(tenant, goalId)
    await assertListVisible(tenant, patch.goalListId as string | null | undefined)
    await updateGoalFromInput(tenant, goalId, patch)
    return goalResult(tenant, goalId, 'Goal updated.')
  },
})

defineTool({
  name: 'delete_goal',
  description:
    "Delete a goal and its progress from view (goalId from list_goals). Deleting a goal that isn't the signed-in member's alone needs a parent's permission." + DATA_NOTE,
  scope: 'goals:write',
  module: 'goals',
  annotations: { title: 'Delete a goal', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: { goalId: { ...ID_SCHEMA, description: 'A goal id from list_goals' } },
    required: ['goalId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const goalId = reqUuid(args, 'goalId')
    const goal = await visibleGoal(tenant, goalId)
    await deleteGoalAs(tenant, goalId)
    return { data: { ok: true, goalId }, summary: `Deleted goal "${goal.title}".` }
  },
})

defineTool({
  name: 'set_goal_step',
  description: 'Tick (done: true) or untick (done: false) a checklist step: stepId from get_goal. A tick counts as progress for the signed-in member.' + DATA_NOTE,
  scope: 'goals:write',
  module: 'goals',
  annotations: { title: 'Tick a checklist step', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      goalId: { ...ID_SCHEMA, description: 'A checklist goal id' },
      stepId: { ...ID_SCHEMA, description: 'A step id from get_goal' },
      done: { type: 'boolean' },
    },
    required: ['goalId', 'stepId', 'done'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const goalId = reqUuid(args, 'goalId')
    const stepId = reqUuid(args, 'stepId')
    const done = optBool(args, 'done')
    if (done === undefined) throw new ToolInputError('done is required (true to tick, false to untick)')
    await visibleGoal(tenant, goalId)
    if (!(await toggleGoalStep(tenant, goalId, stepId, done))) throw new ToolInputError('step not found')
    return goalResult(tenant, goalId, done ? 'Step ticked.' : 'Step unticked.')
  },
})

defineTool({
  name: 'update_goal_log',
  description:
    "Correct a logged entry: logId from get_goal's recent list, and any of amount (non-zero, in the goal's unit), note, loggedOn (YYYY-MM-DD). An entry with editable false only takes a note. Needs a parent's permission unless the goal is the signed-in member's alone." +
    DATA_NOTE,
  scope: 'goals:write',
  module: 'goals',
  annotations: { title: 'Edit a goal log', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      goalId: ID_SCHEMA,
      logId: { ...ID_SCHEMA, description: "An entry id from get_goal's recent list" },
      amount: { type: 'number' },
      note: { type: ['string', 'null'], maxLength: 500 },
      loggedOn: { ...DATE_SCHEMA, description: 'Move it to this day, household-local' },
    },
    required: ['goalId', 'logId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const goalId = reqUuid(args, 'goalId')
    const logId = reqUuid(args, 'logId')
    const patch: Record<string, unknown> = {}
    const amount = optNumber(args, 'amount')
    if (amount !== undefined) patch.amount = amount
    if (args.note !== undefined) patch.note = args.note === null ? null : optString(args, 'note', 500) ?? null
    const loggedOn = optDate(args, 'loggedOn')
    if (loggedOn) patch.loggedOn = loggedOn
    if (!Object.keys(patch).length) throw new ToolInputError('pass at least one of amount, note, loggedOn')
    await visibleGoal(tenant, goalId)
    await editGoalLogAs(tenant, goalId, logId, patch)
    return goalResult(tenant, goalId, 'Entry updated.')
  },
})

defineTool({
  name: 'delete_goal_log',
  description:
    "Remove a logged entry: logId from get_goal's recent list. An entry with editable false belongs to its source (untick the step, or the calendar/Health) and is refused. Needs a parent's permission unless the goal is the signed-in member's alone." +
    DATA_NOTE,
  scope: 'goals:write',
  module: 'goals',
  annotations: { title: 'Delete a goal log', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: { goalId: ID_SCHEMA, logId: { ...ID_SCHEMA, description: "An entry id from get_goal's recent list" } },
    required: ['goalId', 'logId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const goalId = reqUuid(args, 'goalId')
    const logId = reqUuid(args, 'logId')
    await visibleGoal(tenant, goalId)
    await deleteGoalLogAs(tenant, goalId, logId)
    return goalResult(tenant, goalId, 'Entry removed.')
  },
})

// ── Goal lists ────────────────────────────────────────────────────────────────

defineTool({
  name: 'list_goal_lists',
  description: 'The goal lists (groups) the signed-in member can see, with their members and goal counts. Private lists show only to their members.' + DATA_NOTE,
  scope: 'goals:read',
  module: 'goals',
  annotations: { title: 'List goal lists', ...READ },
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  run: async (tenant) => {
    const lists = (await visibleGoalLists(tenant)).map((l) => ({
      id: l.id,
      name: l.name,
      emoji: l.emoji,
      isPrivate: l.isPrivate,
      goalCount: l.goalCount,
      members: l.members.map((m) => ({ id: m.personId, name: m.name })),
    }))
    const c = capped(lists, MAX_LISTS)
    return { data: c, summary: c.total ? `${c.total} goal list(s): ${c.items.map((l) => l.name).join(', ')}${truncNote(c)}.` : 'No goal lists yet.' }
  },
})

const LIST_FIELDS = {
  name: { type: 'string', maxLength: 100 },
  emoji: { type: 'string', maxLength: 16 },
  isPrivate: { type: 'boolean', description: 'Only its members can see it' },
  memberIds: { type: 'array', items: ID_SCHEMA, maxItems: MAX_PEOPLE, description: 'Who is in the list (ids from list_family)' },
}

defineTool({
  name: 'create_goal_list',
  description: 'Create a goal list (a group of goals, e.g. "Family" or "Kevin & Kelly"). Any member may.' + DATA_NOTE,
  scope: 'goals:write',
  module: 'goals',
  annotations: { title: 'Create a goal list', ...WRITE },
  inputSchema: { type: 'object', properties: LIST_FIELDS, required: ['name'], additionalProperties: false },
  run: async (tenant, args) => {
    const name = reqString(args, 'name', 100)
    const memberIds = optPeople(args, 'memberIds')
    const { id } = await createGoalListFromInput(tenant, {
      name,
      emoji: optString(args, 'emoji', 16) ?? null,
      isPrivate: optBool(args, 'isPrivate') ?? false,
      memberIds,
    })
    return { data: { list: { id, name } }, summary: `Created goal list "${name}".`, createdId: id }
  },
})

defineTool({
  name: 'update_goal_list',
  description:
    'Edit a goal list: listId from list_goal_lists, and only the fields to change; memberIds replaces the membership. emoji null clears it. Needs a parent\'s permission.' + DATA_NOTE,
  scope: 'goals:write',
  module: 'goals',
  annotations: { title: 'Edit a goal list', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: { listId: { ...ID_SCHEMA, description: 'A list id from list_goal_lists' }, ...LIST_FIELDS, emoji: { type: ['string', 'null'], maxLength: 16 } },
    required: ['listId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const listId = reqUuid(args, 'listId')
    const patch: Record<string, unknown> = {}
    if (args.name !== undefined) patch.name = reqString(args, 'name', 100)
    if (args.emoji !== undefined) patch.emoji = optString(args, 'emoji', 16) ?? null
    const isPrivate = optBool(args, 'isPrivate')
    if (isPrivate !== undefined) patch.isPrivate = isPrivate
    const memberIds = optPeople(args, 'memberIds')
    if (memberIds !== undefined) patch.memberIds = memberIds
    if (!Object.keys(patch).length) throw new ToolInputError('pass at least one field to change')
    await requireCapability(tenant, 'goal.manage')
    await assertListVisible(tenant, listId)
    await updateGoalListFromInput(tenant, listId, patch)
    return { data: { ok: true, listId }, summary: 'Goal list updated.' }
  },
})

defineTool({
  name: 'delete_goal_list',
  description: "Delete a goal list (listId from list_goal_lists). Its goals are kept, just no longer grouped. Needs a parent's permission." + DATA_NOTE,
  scope: 'goals:write',
  module: 'goals',
  annotations: { title: 'Delete a goal list', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: { listId: { ...ID_SCHEMA, description: 'A list id from list_goal_lists' } },
    required: ['listId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const listId = reqUuid(args, 'listId')
    await requireCapability(tenant, 'goal.manage')
    await assertListVisible(tenant, listId)
    if (!(await softDeleteGoalList(tenant.householdId, listId))) throw new ToolInputError('goal list not found')
    return { data: { ok: true, listId }, summary: 'Goal list deleted; its goals are kept.' }
  },
})

// ── Calendar recap ────────────────────────────────────────────────────────────

const MAX_RECAP = 50

defineTool({
  name: 'list_goal_recap',
  description:
    "Past calendar events linked to a goal that haven't been confirmed or skipped yet (\"did these happen?\"). Each has eventId + occurrenceDate (household-local) for confirm_goal_recap or skip_goal_recap, and suggestedAmount (e.g. the event's hours for an hours goal)." +
    DATA_NOTE,
  scope: 'goals:read',
  module: 'goals',
  annotations: { title: 'List goal recap', ...READ },
  inputSchema: {
    type: 'object',
    properties: { goalId: { ...ID_SCHEMA, description: 'Only this goal' } },
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const goalId = optUuid(args, 'goalId')
    const visibleIds = new Set((await listVisibleGoals(tenant)).map((g) => g.id))
    const items = (await recapQueue(tenant.householdId, goalId))
      .filter((i) => visibleIds.has(i.goalId))
      .slice(0, MAX_RECAP)
      .map((i) => ({
        eventId: i.eventId,
        occurrenceDate: i.occurrenceDate,
        title: i.title,
        startsAt: i.startsAt,
        goalId: i.goalId,
        goalTitle: i.goalTitle,
        goalType: i.goalType,
        unit: i.unit,
        suggestedAmount: i.suggestedAmount,
        defaultPersonIds: i.defaultPersonIds,
        stepLabel: i.stepLabel,
      }))
    return { data: { items, total: items.length }, summary: items.length ? `${items.length} event(s) to confirm: ${items.slice(0, 5).map((i) => `${i.title} → ${i.goalTitle}`).join('; ')}.` : 'Nothing to recap.' }
  },
})

const RECAP_ARGS = {
  eventId: { ...ID_SCHEMA, description: 'eventId from list_goal_recap' },
  occurrenceDate: { ...DATE_SCHEMA, description: 'occurrenceDate from list_goal_recap' },
}

function recapTarget(args: Record<string, unknown>): { eventId: string; occurrenceDate: string } {
  const eventId = reqUuid(args, 'eventId')
  const occurrenceDate = optDate(args, 'occurrenceDate')
  if (!occurrenceDate) throw new ToolInputError('occurrenceDate is required (YYYY-MM-DD, from list_goal_recap)')
  return { eventId, occurrenceDate }
}

// The goal an event counts toward, if the caller may see it; the same "not found" otherwise,
// so a private list's event can't be confirmed or skipped by a non-member.
async function recapGoal(tenant: Tenant, eventId: string): Promise<Detail> {
  const { rows } = await query<{ goal_id: string }>(
    `select goal_id from events where id = $1 and household_id = $2 and deleted_at is null and goal_id is not null`,
    [eventId, tenant.householdId]
  )
  if (!rows[0]) throw new ToolInputError('event or goal link not found')
  try {
    return await visibleGoal(tenant, rows[0].goal_id)
  } catch {
    throw new ToolInputError('event or goal link not found')
  }
}

defineTool({
  name: 'confirm_goal_recap',
  description:
    "Confirm a recap event happened: it logs progress on its goal, dated to the event's day. amount defaults to the suggestedAmount from list_goal_recap (a checklist step needs none); personIds to the event's people. Confirming twice never double-counts." +
    DATA_NOTE,
  scope: 'goals:write',
  module: 'goals',
  annotations: { title: 'Confirm a goal recap', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      ...RECAP_ARGS,
      amount: { type: 'number', description: "In the goal's unit (default: the suggested amount)" },
      personIds: { type: 'array', items: ID_SCHEMA, maxItems: MAX_PEOPLE },
      note: { type: 'string', maxLength: 500 },
    },
    required: ['eventId', 'occurrenceDate'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const { eventId, occurrenceDate } = recapTarget(args)
    let amount = optNumber(args, 'amount')
    if (amount !== undefined && (amount === 0 || Math.abs(amount) > 1_000_000)) throw new ToolInputError('amount must be a non-zero number')
    let personIds = optPeople(args, 'personIds')
    const note = optString(args, 'note', 500) ?? null
    const goal = await recapGoal(tenant, eventId)
    const resolved = await query(
      `select 1 from event_goal_logs where event_id = $1 and occurrence_date = $2 and goal_id = $3`,
      [eventId, occurrenceDate, goal.id]
    )
    if (resolved.rowCount) {
      return { data: { status: 'duplicate', eventId, occurrenceDate }, summary: 'Already confirmed or skipped earlier; nothing changed.' }
    }
    // A checklist recap ticks its step; the amount is never used.
    if (goal.goalType === 'checklist') amount ??= 1
    if (amount === undefined || personIds === undefined) {
      const item = (await recapQueue(tenant.householdId, goal.id)).find((i) => i.eventId === eventId && i.occurrenceDate === occurrenceDate)
      if (!item) throw new ToolInputError('recap event not found; pass amount and personIds, or check eventId and occurrenceDate against list_goal_recap')
      amount ??= item.suggestedAmount
      personIds ??= item.defaultPersonIds
    }
    if (!amount) throw new ToolInputError(`no amount to suggest for this event; pass amount in the goal's unit${goal.unit ? ` (${goal.unit})` : ''}`)
    await assertPersonsInHousehold(tenant.householdId, personIds)
    const status = await confirmRecap(tenant, eventId, occurrenceDate, amount, personIds, note)
    if (status === null) throw new ToolInputError('event or goal link not found')
    const said = { logged: 'Logged.', already_logged: 'Resolved; that day was already logged by hand, so nothing new was added.', duplicate: 'Already confirmed earlier; nothing changed.' }[status]
    return { data: { status, eventId, occurrenceDate, amount }, summary: said }
  },
})

defineTool({
  name: 'skip_goal_recap',
  description: "Mark a recap event as not counting (it didn't happen, or shouldn't count): the recap stops asking and no progress is logged." + DATA_NOTE,
  scope: 'goals:write',
  module: 'goals',
  annotations: { title: 'Skip a goal recap', ...WRITE },
  inputSchema: { type: 'object', properties: RECAP_ARGS, required: ['eventId', 'occurrenceDate'], additionalProperties: false },
  run: async (tenant, args) => {
    const { eventId, occurrenceDate } = recapTarget(args)
    await recapGoal(tenant, eventId)
    if (!(await skipRecap(tenant, eventId, occurrenceDate))) throw new ToolInputError('event or goal link not found')
    return { data: { ok: true, eventId, occurrenceDate }, summary: 'Skipped; the recap will not ask about it again.' }
  },
})
