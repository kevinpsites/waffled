// Rhythms: each tool calls the service its /api/rhythms route uses. The routes check no
// capability (any member may manage rhythms), so neither do these.
import {
  completeRhythm,
  createRhythm,
  deleteRhythm,
  listAttention,
  listCompletions,
  listRhythms,
  scheduleRhythm,
  skipPeriod,
  updateRhythm,
  type AttentionItem,
  type Rhythm,
  type RhythmWithPeriod,
} from '../../rhythms/rhythms'
import { presentEvent } from '../../events/events'
import { eventInstant } from './calendar'
import { zonedToUtc } from '../../capture/tz'
import { todayDate } from '../../chores/chores.service'
import { defineTool, ToolInputError } from '../registry'
import { capped, clip, DATE_SCHEMA, ID_SCHEMA, isIsoDate, optBool, optDate, optString, optUuid, reqString, reqUuid, truncNote } from '../args'
import { DATA_NOTE, DESTRUCTIVE, READ, WRITE } from './shared'

const MAX_RHYTHMS = 200

function presentRhythm(r: Rhythm | RhythmWithPeriod) {
  const base = {
    id: r.id,
    title: r.title,
    emoji: r.emoji,
    notes: clip(r.notes),
    personId: r.personId,
    satisfiedBy: r.satisfiedBy,
    every: r.every,
    leadTime: r.leadTime,
    isActive: r.isActive,
    nextDueAt: r.nextDueAt,
    lastCompletedAt: r.lastCompletedAt,
    startsOn: r.startsOn,
    bookWithin: r.bookWithin,
    autoSchedule: r.autoSchedule,
  }
  if (!('satisfied' in r)) return base
  return {
    ...base,
    currentPeriodStart: r.currentPeriodStart,
    currentPeriodEnd: r.currentPeriodEnd,
    satisfied: r.satisfied,
    bookedAt: r.bookedAt,
  }
}

function presentAttention(a: AttentionItem) {
  const who = { rhythmId: a.rhythm.id, title: a.rhythm.title, emoji: a.rhythm.emoji, personId: a.rhythm.personId }
  return a.kind === 'due'
    ? { kind: a.kind, ...who, dueAt: a.dueAt, overdue: a.overdue }
    : { kind: a.kind, ...who, periodStart: a.periodStart, periodEnd: a.periodEnd, windowEnd: a.windowEnd }
}

const notFound = () => new ToolInputError('rhythm not found')

// A timestamp argument, a time without an offset read as household-local (as add_event does).
function optInstant(args: Record<string, unknown>, key: string, tz: string): string | undefined {
  const v = optString(args, key, 40)
  if (v === undefined) return undefined
  if (/^\d{4}-\d{2}-\d{2}$/.test(v) && isIsoDate(v)) return zonedToUtc(`${v}T00:00`, tz)
  const day = v.slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) || !isIsoDate(day)) {
    throw new ToolInputError(`${key} must be a date (YYYY-MM-DD) or a date and time like 2026-11-20T15:30`)
  }
  return eventInstant(v, false, tz, key)
}

const INTERVAL = { type: 'string', description: "A Postgres interval such as '3 months', '2 weeks' or '10 days'" }
const TIMESTAMP = { type: 'string', description: "YYYY-MM-DDTHH:MM in the household's timezone, or with an offset" }

defineTool({
  name: 'list_rhythms',
  description:
    "The household's rhythms: things that should keep happening. satisfiedBy 'completion' rhythms (change a filter) are done and then come due again after `every`; 'scheduling' rhythms (date night) are satisfied by booking a calendar event in each period. Paused rhythms (isActive false) are included. Ids work with get_rhythm and the other rhythm tools." +
    DATA_NOTE,
  scope: 'rhythms:read',
  module: 'rhythms',
  annotations: { title: 'List rhythms', ...READ },
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  run: async (tenant) => {
    const c = capped((await listRhythms(tenant.householdId)).map(presentRhythm), MAX_RHYTHMS)
    const named = c.items.map((r) => `${r.title}${r.isActive ? '' : ' (paused)'}`).join(', ')
    return { data: c, summary: c.total ? `${c.total} rhythm(s): ${named}${truncNote(c)}.` : 'No rhythms yet.' }
  },
})

defineTool({
  name: 'get_rhythm',
  description: 'One rhythm with its settings and its recent completion history (newest first, plus the total and the average days between completions).' + DATA_NOTE,
  scope: 'rhythms:read',
  module: 'rhythms',
  annotations: { title: 'Get a rhythm', ...READ },
  inputSchema: {
    type: 'object',
    properties: { rhythmId: { ...ID_SCHEMA, description: 'A rhythm id from list_rhythms' } },
    required: ['rhythmId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const id = reqUuid(args, 'rhythmId')
    const rhythm = (await listRhythms(tenant.householdId)).find((r) => r.id === id)
    if (!rhythm) throw notFound()
    const history = await listCompletions(tenant.householdId, id, 10)
    const completions = history.completions.map((c) => ({ ...c, notes: clip(c.notes) }))
    return {
      data: { rhythm: presentRhythm(rhythm), history: { ...history, completions } },
      summary: `"${rhythm.title}": every ${rhythm.every}, ${history.total} completion(s).`,
    }
  },
})

defineTool({
  name: 'list_rhythm_attention',
  description:
    "What needs attention from the rhythms up to a day (default today, household-local), as the Today screen and the weekly planner ask: kind 'due' = a completion rhythm due or overdue (finish it with complete_rhythm); kind 'unscheduled' = a scheduling rhythm's period with nothing booked yet (book_rhythm or skip_rhythm_period with its periodStart)." +
    DATA_NOTE,
  scope: 'rhythms:read',
  module: 'rhythms',
  annotations: { title: 'List rhythms needing attention', ...READ },
  inputSchema: {
    type: 'object',
    properties: { to: { ...DATE_SCHEMA, description: 'Look ahead to this day, YYYY-MM-DD (default today)' } },
    additionalProperties: false,
  },
  run: async (tenant, args, ctx) => {
    const to = optDate(args, 'to') ?? todayDate(ctx.timezone)
    const c = capped((await listAttention(tenant.householdId, to)).map(presentAttention), MAX_RHYTHMS)
    const named = c.items.map((i) => `${i.title} (${i.kind === 'due' ? (i.overdue ? 'overdue' : 'due') : 'to book'})`).join(', ')
    return { data: { to, ...c }, summary: c.total ? `${c.total} rhythm(s) need attention by ${to}: ${named}${truncNote(c)}.` : `Nothing needs attention by ${to}.` }
  },
})

defineTool({
  name: 'create_rhythm',
  description:
    "Add a rhythm. satisfiedBy 'completion' needs nextDueAt (when it is first due); satisfiedBy 'scheduling' needs startsOn (the first period's start) and may set bookWithin (only bookings in the first part of each period count, e.g. every '1 month', bookWithin '7 days'). autoSchedule with an rrule makes it book itself. Any member may add one." +
    DATA_NOTE,
  scope: 'rhythms:write',
  module: 'rhythms',
  annotations: { title: 'Create a rhythm', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      satisfiedBy: { type: 'string', enum: ['completion', 'scheduling'] },
      every: INTERVAL,
      emoji: { type: 'string' },
      notes: { type: 'string' },
      personId: { ...ID_SCHEMA, description: 'Whose it is (ids from list_family); omit for the household' },
      nextDueAt: { ...TIMESTAMP, description: "completion only: when it is first due" },
      leadTime: { ...INTERVAL, description: 'How long before the due date it starts showing (default 0)' },
      startsOn: { ...DATE_SCHEMA, description: 'scheduling only: the first period starts this day' },
      bookWithin: { ...INTERVAL, description: 'scheduling only: how much of each period a booking counts in' },
      autoSchedule: { type: 'boolean', description: 'scheduling only: book every period itself, from rrule' },
      rrule: { type: 'string', description: 'RFC 5545 RRULE for autoSchedule (no COUNT or UNTIL)' },
    },
    required: ['title', 'satisfiedBy', 'every'],
    additionalProperties: false,
  },
  run: async (tenant, args, ctx) => {
    const rhythm = await createRhythm(tenant, {
      title: reqString(args, 'title', 200),
      satisfiedBy: reqString(args, 'satisfiedBy', 20),
      every: reqString(args, 'every', 50),
      emoji: optString(args, 'emoji', 16),
      notes: optString(args, 'notes', 2000),
      personId: optUuid(args, 'personId'),
      nextDueAt: optInstant(args, 'nextDueAt', ctx.timezone),
      leadTime: optString(args, 'leadTime', 50),
      startsOn: optDate(args, 'startsOn'),
      bookWithin: optString(args, 'bookWithin', 50),
      autoSchedule: optBool(args, 'autoSchedule'),
      rrule: optString(args, 'rrule', 200),
    })
    return { data: { rhythm: presentRhythm(rhythm) }, summary: `Added rhythm "${rhythm.title}".`, createdId: rhythm.id }
  },
})

// Fields a null clears, as PATCH /api/rhythms/:id reads them.
const CLEARABLE = ['emoji', 'notes', 'personId', 'bookWithin'] as const

defineTool({
  name: 'update_rhythm',
  description:
    "Edit a rhythm: pass rhythmId and only the fields to change. isActive false pauses it (it stops coming due), true resumes it. null clears emoji, notes, personId or bookWithin. nextDueAt applies to completion rhythms only. Its shape (satisfiedBy) and a scheduling rhythm's start can't change; delete it and add a new one instead." +
    DATA_NOTE,
  scope: 'rhythms:write',
  module: 'rhythms',
  annotations: { title: 'Edit, pause or resume a rhythm', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      rhythmId: { ...ID_SCHEMA, description: 'A rhythm id from list_rhythms' },
      title: { type: 'string' },
      emoji: { type: ['string', 'null'] },
      notes: { type: ['string', 'null'] },
      personId: { ...ID_SCHEMA, type: ['string', 'null'] },
      every: INTERVAL,
      leadTime: INTERVAL,
      bookWithin: { ...INTERVAL, type: ['string', 'null'] },
      isActive: { type: 'boolean', description: 'false pauses, true resumes' },
      nextDueAt: { ...TIMESTAMP, description: 'completion only: move the next due date' },
    },
    required: ['rhythmId'],
    additionalProperties: false,
  },
  run: async (tenant, args, ctx) => {
    const id = reqUuid(args, 'rhythmId')
    const fields: Record<string, unknown> = {
      title: args.title === undefined ? undefined : reqString(args, 'title', 200),
      emoji: optString(args, 'emoji', 16),
      notes: optString(args, 'notes', 2000),
      personId: args.personId == null ? undefined : reqUuid(args, 'personId'),
      every: optString(args, 'every', 50),
      leadTime: optString(args, 'leadTime', 50),
      bookWithin: optString(args, 'bookWithin', 50),
      isActive: optBool(args, 'isActive'),
      nextDueAt: optInstant(args, 'nextDueAt', ctx.timezone),
    }
    for (const key of CLEARABLE) if (args[key] === null) fields[key] = null
    const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))
    if (!Object.keys(patch).length) throw new ToolInputError('pass at least one field to change')
    const rhythm = await updateRhythm(tenant.householdId, id, patch)
    if (!rhythm) throw notFound()
    const what = patch.isActive === false ? 'Paused' : patch.isActive === true ? 'Resumed' : 'Updated'
    return { data: { rhythm: presentRhythm(rhythm) }, summary: `${what} rhythm "${rhythm.title}".` }
  },
})

defineTool({
  name: 'delete_rhythm',
  description: 'Retire a rhythm for good. Its completion history is kept but it no longer shows anywhere; to stop it for a while, use update_rhythm with isActive false instead.' + DATA_NOTE,
  scope: 'rhythms:write',
  module: 'rhythms',
  annotations: { title: 'Delete a rhythm', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: { rhythmId: { ...ID_SCHEMA, description: 'A rhythm id from list_rhythms' } },
    required: ['rhythmId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const id = reqUuid(args, 'rhythmId')
    if (!(await deleteRhythm(tenant.householdId, id))) throw notFound()
    return { data: { id, deleted: true }, summary: 'Rhythm retired.' }
  },
})

defineTool({
  name: 'complete_rhythm',
  description:
    "Mark a completion rhythm done, now or at completedAt (not in the future). The next due date restarts from when it was actually done. A scheduling rhythm can't be completed: book_rhythm or skip_rhythm_period instead." +
    DATA_NOTE,
  scope: 'rhythms:write',
  module: 'rhythms',
  annotations: { title: 'Complete a rhythm', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      rhythmId: { ...ID_SCHEMA, description: 'A rhythm id from list_rhythms' },
      completedAt: { ...TIMESTAMP, description: 'When it was done (default now)' },
      notes: { type: 'string' },
    },
    required: ['rhythmId'],
    additionalProperties: false,
  },
  run: async (tenant, args, ctx) => {
    const id = reqUuid(args, 'rhythmId')
    const rhythm = await completeRhythm(tenant.householdId, id, tenant.personId ?? null, optInstant(args, 'completedAt', ctx.timezone) ?? null, optString(args, 'notes', 2000) ?? null)
    if (!rhythm) throw notFound()
    const next = rhythm.nextDueAt ? `; next due ${rhythm.nextDueAt.slice(0, 10)}` : ''
    return { data: { rhythm: presentRhythm(rhythm) }, summary: `Completed "${rhythm.title}"${next}.` }
  },
})

defineTool({
  name: 'skip_rhythm_period',
  description:
    "Let one period of a scheduling rhythm go quiet without booking anything (it isn't happening this time). periodStart is the period's start, from list_rhythm_attention or list_rhythms (currentPeriodStart)." +
    DATA_NOTE,
  scope: 'rhythms:write',
  module: 'rhythms',
  annotations: { title: 'Skip a rhythm period', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      rhythmId: { ...ID_SCHEMA, description: 'A scheduling rhythm id' },
      periodStart: { ...DATE_SCHEMA, description: 'The period to skip, YYYY-MM-DD' },
    },
    required: ['rhythmId', 'periodStart'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const id = reqUuid(args, 'rhythmId')
    const periodStart = optDate(args, 'periodStart')
    if (!periodStart) throw new ToolInputError('periodStart is required as YYYY-MM-DD')
    if (!(await skipPeriod(tenant.householdId, id, periodStart, tenant.personId ?? null))) throw notFound()
    return { data: { rhythmId: id, periodStart, skipped: true }, summary: `Skipped the period starting ${periodStart}.` }
  },
})

defineTool({
  name: 'book_rhythm',
  description:
    "Book a period of a scheduling rhythm: puts a real calendar event, linked to the rhythm, on the calendar. startsAt/endsAt are YYYY-MM-DDTHH:MM in the household's timezone (or include an offset); for allDay give just dates, endsAt being the last day. title defaults to the rhythm title. Pass periodStart to make sure the booking lands in the period you mean." +
    DATA_NOTE,
  scope: 'rhythms:write',
  module: 'rhythms',
  alsoNeeds: { scope: 'calendar:write' },
  annotations: { title: 'Book a rhythm on the calendar', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      rhythmId: { ...ID_SCHEMA, description: 'A scheduling rhythm id' },
      startsAt: TIMESTAMP,
      endsAt: TIMESTAMP,
      allDay: { type: 'boolean' },
      title: { type: 'string' },
      periodStart: { ...DATE_SCHEMA, description: 'The period this booking is for, YYYY-MM-DD' },
    },
    required: ['rhythmId', 'startsAt'],
    additionalProperties: false,
  },
  run: async (tenant, args, ctx) => {
    const id = reqUuid(args, 'rhythmId')
    const allDay = optBool(args, 'allDay') ?? false
    const endsRaw = optString(args, 'endsAt', 40)
    const event = await scheduleRhythm(tenant, id, {
      startsAt: eventInstant(reqString(args, 'startsAt', 40), allDay, ctx.timezone, 'startsAt'),
      endsAt: endsRaw ? eventInstant(endsRaw, allDay, ctx.timezone, 'endsAt') : undefined,
      allDay,
      title: optString(args, 'title', 200),
      periodStart: optDate(args, 'periodStart'),
    })
    if (!event) throw notFound()
    const ev = presentEvent(event)
    return { data: { event: { id: ev.id, title: ev.title, startsAt: ev.startsAt, endsAt: ev.endsAt, allDay: ev.allDay, rhythmId: ev.rhythmId } }, summary: `Booked "${ev.title}".`, createdId: ev.id }
  },
})
