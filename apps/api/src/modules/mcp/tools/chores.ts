import { approveInstance, rejectInstance, softDeleteChore, uncompleteInstanceAs, createChoreFromInput, ensureTodayInstances, getChore, getOccurrence, updateChoreFromInput, listTodayInstances, presentChore, presentInstance, requestedDate, todayDate } from '../../chores/chores.service'
import { isValidRrule } from '../../calendar/recurrence'
import type { TodayInstance } from '../../chores/chores.types'
import { requireCapability } from '../../../platform/permissions'
import { defineTool, ToolInputError } from '../registry'
import { capped, DATE_SCHEMA, ID_SCHEMA, optBool, optDate, optEnum, optNumber, optString, optUuid, reqString, reqUuid, truncNote } from '../args'
import { DATA_NOTE, DESTRUCTIVE, READ, WRITE } from './shared'

const STATUSES = ['pending', 'awaiting', 'done'] as const
const EDIT_SCOPES = ['all', 'this', 'following'] as const
const MAX_CHORES = 200

export function presentChoreForAgent(i: TodayInstance) {
  return {
    id: i.id,
    choreId: i.choreId,
    title: i.choreTitle,
    status: i.status,
    person: i.personId ? { id: i.personId, name: i.personName } : null,
    dueOn: i.dueOn,
    dueTime: i.dueTime,
    reward: i.rewardAmount ? { amount: i.rewardAmount, currency: i.rewardCurrency } : null,
    recurring: i.rrule != null,
    requiresPhoto: i.requiresPhoto,
  }
}

// A day's chore instances, materializing recurring ones first (as the Tasks screen does).
export async function choresForDay(householdId: string, date: string, tz: string, personId?: string): Promise<TodayInstance[]> {
  await ensureTodayInstances(householdId, date)
  return listTodayInstances(householdId, date, tz, { streaks: false, personId })
}

defineTool({
  name: 'list_chores',
  description:
    "Chores for one day (default today, household-local; within 31 days). status: pending (open), awaiting (submitted, needs a parent's OK) or done. A chore with no person is up for grabs. Ids work with complete_chore / reassign_chore, and an awaiting one's with approve_chore." +
    DATA_NOTE,
  scope: 'chores:read',
  module: 'chores',
  annotations: { title: 'List chores', ...READ },
  inputSchema: {
    type: 'object',
    properties: {
      date: { ...DATE_SCHEMA, description: 'Day, YYYY-MM-DD (default today)' },
      status: { type: 'string', enum: [...STATUSES] },
      personId: { ...ID_SCHEMA, description: 'Only this member (ids from list_family)' },
    },
    additionalProperties: false,
  },
  run: async (tenant, args, ctx) => {
    const today = todayDate(ctx.timezone)
    const asked = optDate(args, 'date')
    const date = requestedDate(asked, today)
    if (asked && asked !== date) throw new ToolInputError('date must be within 31 days of today')
    const status = optEnum(args, 'status', STATUSES)
    const rows = await choresForDay(tenant.householdId, date, ctx.timezone, optUuid(args, 'personId'))
    const c = capped(rows.filter((i) => !status || i.status === status).map(presentChoreForAgent), MAX_CHORES)
    return { data: { date, ...c }, summary: `${c.total} chore(s) on ${date}${truncNote(c)}.` }
  },
})

function optReward(args: Record<string, unknown>): number | undefined {
  const v = optNumber(args, 'rewardAmount')
  if (v !== undefined && (!Number.isInteger(v) || v < 0)) throw new ToolInputError('rewardAmount must be a whole number, 0 or more')
  return v
}

function optDueTime(args: Record<string, unknown>): string | undefined {
  const v = optString(args, 'dueTime', 5)
  if (v && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new ToolInputError('dueTime must be HH:MM')
  return v
}

function optRrule(args: Record<string, unknown>): string | undefined {
  const v = optString(args, 'rrule', 200)
  if (v && !isValidRrule(v)) throw new ToolInputError('rrule is not a valid recurrence rule')
  return v
}

// Properties shared by create_chore and update_chore.
const CHORE_FIELDS = {
  title: { type: 'string' },
  personId: { ...ID_SCHEMA, description: 'Who does it (ids from list_family); omit for up for grabs' },
  emoji: { type: 'string' },
  rewardAmount: { type: 'integer', minimum: 0, description: 'Stars earned on completion' },
  dueOn: { ...DATE_SCHEMA, description: 'One-off only: the day, YYYY-MM-DD (default today)' },
  dueTime: { type: 'string', pattern: '^\\d{2}:\\d{2}$', description: 'HH:MM, household-local' },
  rrule: { type: 'string', description: 'RFC 5545 RRULE for a recurring chore' },
  requiresApproval: { type: 'boolean' },
  requiresPhoto: { type: 'boolean' },
}

defineTool({
  name: 'create_chore',
  description:
    "Add a chore. With no personId it's up for grabs. Assigning it to someone other than the signed-in member needs a parent's permission. A one-off lands on dueOn (default today); pass rrule (e.g. FREQ=DAILY or FREQ=WEEKLY;BYDAY=MO,TH) for a recurring chore." +
    DATA_NOTE,
  scope: 'chores:write',
  module: 'chores',
  annotations: { title: 'Create a chore', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: CHORE_FIELDS,
    required: ['title'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const rewardAmount = optReward(args)
    const dueTime = optDueTime(args)
    const rrule = optRrule(args)
    const chore = await createChoreFromInput(tenant, {
      title: reqString(args, 'title', 200),
      personId: optUuid(args, 'personId') ?? null,
      emoji: optString(args, 'emoji', 16) ?? null,
      rewardAmount,
      dueOn: optDate(args, 'dueOn'),
      dueTime: dueTime ?? null,
      rrule: rrule ?? null,
      requiresApproval: optBool(args, 'requiresApproval'),
      requiresPhoto: optBool(args, 'requiresPhoto'),
    })
    return { data: { chore: presentChore(chore) }, summary: `Added chore "${chore.title}".`, createdId: chore.id }
  },
})

// The service applies dueOn only to a one-off, so refuse it where it would be a silent no-op.
async function assertDueOnApplies(householdId: string, choreId: string, scope: string | undefined, rrule: unknown): Promise<void> {
  if (scope === 'this') throw new ToolInputError('dueOn cannot move one occurrence; it sets the day of a one-off chore')
  if (rrule === null) return
  const recurring = typeof rrule === 'string' || (await getChore(householdId, choreId))?.rrule != null
  if (recurring) throw new ToolInputError('dueOn only applies to a one-off chore; pass rrule: null to make it one')
}

// Fields a null clears: personId (up for grabs), emoji, dueTime, rrule (becomes a one-off).
const CLEARABLE = ['personId', 'emoji', 'dueTime', 'rrule'] as const

defineTool({
  name: 'update_chore',
  description:
    "Edit an existing chore: pass choreId (the choreId from list_chores) and only the fields to change; the rest stay as they are. " +
    'Pass null to clear personId (up for grabs), emoji, dueTime or rrule (turns a recurring chore into a one-off on dueOn, default today). dueOn applies to one-off chores only. ' +
    "By default the edit applies to the whole chore; for a recurring one, scope 'this' (one day) or 'following' (that day on) needs instanceId, the id from list_chores. " +
    "Needs a parent's permission." +
    DATA_NOTE,
  scope: 'chores:write',
  module: 'chores',
  annotations: { title: 'Edit a chore', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      choreId: { ...ID_SCHEMA, description: 'The chore to edit: choreId from list_chores' },
      scope: { type: 'string', enum: [...EDIT_SCOPES], description: "Recurring chores: 'all' (default), 'this' occurrence, or 'following' from it" },
      instanceId: { ...ID_SCHEMA, description: "The occurrence (id from list_chores); required for scope 'this' or 'following'" },
      ...CHORE_FIELDS,
      personId: { ...ID_SCHEMA, type: ['string', 'null'], description: 'Who does it (ids from list_family); null for up for grabs' },
      emoji: { type: ['string', 'null'] },
      dueTime: { ...CHORE_FIELDS.dueTime, type: ['string', 'null'] },
      rrule: { ...CHORE_FIELDS.rrule, type: ['string', 'null'], description: 'RFC 5545 RRULE; null makes it a one-off' },
    },
    required: ['choreId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const choreId = reqUuid(args, 'choreId')
    const fields: Record<string, unknown> = {
      title: args.title === undefined ? undefined : reqString(args, 'title', 200),
      personId: optUuid(args, 'personId'),
      emoji: optString(args, 'emoji', 16),
      rewardAmount: optReward(args),
      dueOn: optDate(args, 'dueOn'),
      dueTime: optDueTime(args),
      rrule: optRrule(args),
      requiresApproval: optBool(args, 'requiresApproval'),
      requiresPhoto: optBool(args, 'requiresPhoto'),
    }
    for (const key of CLEARABLE) if (args[key] === null) fields[key] = null
    const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))
    if (!Object.keys(patch).length) throw new ToolInputError('pass at least one field to change')
    const scope = optEnum(args, 'scope', EDIT_SCOPES)
    const instanceId = optUuid(args, 'instanceId')
    // An instanceId with no scope would otherwise edit the whole series.
    if (instanceId && !scope) throw new ToolInputError("with instanceId, pass scope: 'this' (that day), 'following' (that day on) or 'all'")
    if (patch.dueOn !== undefined) await assertDueOnApplies(tenant.householdId, choreId, scope, patch.rrule)
    const chore = await updateChoreFromInput(tenant, choreId, { ...patch, scope, instanceId })
    if (scope === 'this' && instanceId) {
      const occurrence = await getOccurrence(tenant.householdId, choreId, instanceId)
      return { data: { chore: presentChore(chore), occurrence }, summary: `Updated one day of chore "${occurrence?.title ?? chore.title}".` }
    }
    const what = scope === 'following' ? 'the rest of ' : ''
    return { data: { chore: presentChore(chore) }, summary: `Updated ${what}chore "${chore.title}".` }
  },
})

defineTool({
  name: 'approve_chore',
  description:
    "Approve a chore a kid submitted for a parent's OK: id is the chore's id from list_chores with status 'awaiting'. It becomes done and its stars are paid. Only an awaiting chore can be approved; to finish an open one use complete_chore. Needs a parent's permission." +
    DATA_NOTE,
  scope: 'chores:write',
  module: 'chores',
  annotations: { title: 'Approve a chore', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: { id: { ...ID_SCHEMA, description: "A chore id from list_chores (status 'awaiting')" } },
    required: ['id'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const id = reqUuid(args, 'id')
    await requireCapability(tenant, 'chore.approve')
    const inst = await approveInstance(tenant, id, { onlyAwaiting: true })
    if (!inst) throw new ToolInputError('chore not found')
    const paid = inst.awarded && inst.reward_amount ? ` and ${inst.reward_amount} ${inst.reward_currency ?? 'stars'} paid` : ''
    return { data: { chore: { ...presentInstance(inst), title: inst.title_snapshot } }, summary: `Approved "${inst.title_snapshot}"${paid}.` }
  },
})

defineTool({
  name: 'delete_chore',
  description:
    "Delete a chore: choreId is the choreId from list_chores. By default the whole chore goes; for a recurring one, scope 'this' (one day) or 'following' (that day on) needs instanceId, the id from list_chores. Done and approved days stay in the history. Needs a parent's permission." +
    DATA_NOTE,
  scope: 'chores:write',
  module: 'chores',
  annotations: { title: 'Delete a chore', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: {
      choreId: { ...ID_SCHEMA, description: 'The chore: choreId from list_chores' },
      scope: { type: 'string', enum: [...EDIT_SCOPES], description: "Recurring chores: 'all' (default), 'this' occurrence, or 'following' from it" },
      instanceId: { ...ID_SCHEMA, description: "The occurrence (id from list_chores); required for scope 'this' or 'following'" },
    },
    required: ['choreId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const choreId = reqUuid(args, 'choreId')
    const scope = optEnum(args, 'scope', EDIT_SCOPES)
    const instanceId = optUuid(args, 'instanceId')
    if (instanceId && !scope) throw new ToolInputError("with instanceId, pass scope: 'this' (that day), 'following' (that day on) or 'all'")
    if (scope && scope !== 'all' && !instanceId) throw new ToolInputError(`scope '${scope}' needs instanceId, the occurrence id from list_chores`)
    await requireCapability(tenant, 'chore.manage')
    const title = (await getChore(tenant.householdId, choreId))?.title
    if (!(await softDeleteChore(tenant.householdId, choreId, scope ?? 'all', instanceId))) throw new ToolInputError('chore not found')
    const what = scope === 'this' ? 'one day of ' : scope === 'following' ? 'the rest of ' : ''
    return { data: { ok: true, choreId, scope: scope ?? 'all' }, summary: `Deleted ${what}chore "${title ?? choreId}".` }
  },
})

defineTool({
  name: 'undo_chore',
  description:
    "Undo a chore's completion: id is the chore's id from list_chores (status done or awaiting). It goes back to pending, and any stars it paid are taken back. Undoing someone else's chore needs a parent's permission." +
    DATA_NOTE,
  scope: 'chores:write',
  module: 'chores',
  annotations: { title: 'Undo a chore completion', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: { id: { ...ID_SCHEMA, description: 'A chore id from list_chores' } },
    required: ['id'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const inst = await uncompleteInstanceAs(tenant, reqUuid(args, 'id'))
    if (!inst) throw new ToolInputError('chore not found')
    return { data: { chore: { ...presentInstance(inst), title: inst.title_snapshot } }, summary: `Reopened "${inst.title_snapshot}".` }
  },
})

defineTool({
  name: 'reject_chore',
  description:
    "Send back a chore a kid submitted for a parent's OK (status 'awaiting' in list_chores): it goes back to pending so they can redo it, with no stars paid. Needs a parent's permission." +
    DATA_NOTE,
  scope: 'chores:write',
  module: 'chores',
  annotations: { title: 'Send back a chore', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: { id: { ...ID_SCHEMA, description: "A chore id from list_chores (status 'awaiting')" } },
    required: ['id'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const id = reqUuid(args, 'id')
    await requireCapability(tenant, 'chore.approve')
    const inst = await rejectInstance(tenant, id)
    if (!inst) throw new ToolInputError('chore not found, or not awaiting approval')
    return { data: { chore: { ...presentInstance(inst), title: inst.title_snapshot } }, summary: `Sent back "${inst.title_snapshot}" to redo.` }
  },
})
