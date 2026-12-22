// Weekly planning: the writes each step offers, through the services its routes call.
// Writing into another module (the meal plan, a goal, a chore) also needs that module's
// write scope, so planning:write never reaches further than the grant does.
import { resolveSteps } from '../../weeklyPlanning/weeklyPlanning'
import { parkItem, resolveLooseEnd, routeLooseEnd, updateParkedItem } from '../../weeklyPlanning/steps/looseEnds'
import { getConnectionBoard, writeConnectionLinks } from '../../weeklyPlanning/steps/connection'
import { setGroupFocus, setWeekTarget } from '../../weeklyPlanning/steps/goals'
import { fillEmptyDinners, parseFilledNights, parsePlanCards, setShoppingTrip, undoFilledDinners } from '../../weeklyPlanning/steps/meals'
import { answerKid, repeatLastWeek } from '../../weeklyPlanning/steps/kids'
import { getEventById } from '../../events/events'
import { requireCapability } from '../../../platform/permissions'
import { assertPersonInHousehold } from '../../../platform/household-refs'
import { defineTool, ToolInputError } from '../registry'
import type { Tenant } from '../../households/households'
import { DATE_SCHEMA, ID_SCHEMA, isIsoDate, isUuid, optEnum, optString, optUuid, reqString, reqUuid } from '../args'
import { failWith, looseEndVisible, needScope, requireOpenSession, requireStepReads, STEP_KEYS } from './planning'
import { DATA_NOTE, DESTRUCTIVE, WRITE } from './shared'

const SESSION_ID = { ...ID_SCHEMA, description: 'The session id from get_weekly_plan or start_planning_session' }
const MODULE = 'weeklyPlanning' as const
const LOOSE_END_KINDS = ['chore', 'list', 'rhythm', 'parked'] as const

// ── Step 1 · Loose ends ─────────────────────────────────────────────────────────

// An optional sessionId (a note's routing trail) must name an open session too.
async function openSessionId(tenant: Tenant, id: string | undefined): Promise<string | undefined> {
  return id ? (await requireOpenSession(tenant, id)).id : undefined
}

defineTool({
  name: 'route_loose_end',
  description:
    "Loose ends step: send an item from get_planning_step('looseEnds') to the step that will handle it (to: a destination from that read, e.g. 'tasks' or 'meals'), or to: null to undo. Routing changes nothing in the item's own module; it only records where it went. Pass the item's kind, id and title as the read gave them." +
    DATA_NOTE,
  scope: 'planning:write',
  module: MODULE,
  annotations: { title: 'Route a loose end', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      sessionId: SESSION_ID,
      kind: { type: 'string', enum: [...LOOSE_END_KINDS] },
      id: { ...ID_SCHEMA, description: 'The item id from the looseEnds read' },
      to: { type: ['string', 'null'], description: 'A destination step key, or null to undo' },
      title: { type: 'string' },
    },
    required: ['sessionId', 'kind', 'id', 'to'],
    additionalProperties: false,
  },
  run: async (tenant, args, ctx) => {
    const kind = optEnum(args, 'kind', LOOSE_END_KINDS)
    if (!kind) throw new ToolInputError('kind is required')
    const to = args.to === null ? null : reqString(args, 'to', 40)
    const r = await routeLooseEnd(tenant, {
      sessionId: (await requireOpenSession(tenant, reqUuid(args, 'sessionId'))).id,
      kind,
      id: reqUuid(args, 'id'),
      to,
      title: optString(args, 'title', 500),
      source: kind === 'parked' ? 'parked' : 'notDone',
    })
    if (!r.ok) failWith(r)
    const routes = r.routes.filter((x) => looseEndVisible(ctx, x.kind))
    return { data: { routes }, summary: to ? `Routed to ${to}.` : 'Routing undone.' }
  },
})

// The write scope each kind's "done" lands in.
const RESOLVE_SCOPE: Record<string, string | null> = { chore: 'chores:write', list: 'lists:write', rhythm: 'rhythms:write', parked: null }

defineTool({
  name: 'resolve_loose_end',
  description:
    "Loose ends step: settle an item. action 'done' completes it in its own module (completes the chore, checks the list item, completes the rhythm or skips a booking rhythm's open period, resolves a parked note); action 'drop' is for a parked note only. A chore that needs a photo can't be done here. Settling a chore, list item or rhythm also needs that module's write scope." +
    DATA_NOTE,
  scope: 'planning:write',
  module: MODULE,
  annotations: { title: 'Settle a loose end', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: [...LOOSE_END_KINDS] },
      id: { ...ID_SCHEMA, description: 'The item id from the looseEnds read' },
      action: { type: 'string', enum: ['done', 'drop'] },
      sessionId: { ...SESSION_ID, description: "The session, so the item leaves its routing trail" },
    },
    required: ['kind', 'id', 'action'],
    additionalProperties: false,
  },
  run: async (tenant, args, ctx) => {
    const kind = optEnum(args, 'kind', LOOSE_END_KINDS)
    if (!kind) throw new ToolInputError('kind is required')
    const action = optEnum(args, 'action', ['done', 'drop'] as const)
    if (!action) throw new ToolInputError('action is required: done or drop')
    const scope = RESOLVE_SCOPE[kind]
    if (scope) needScope(ctx, scope)
    const r = await resolveLooseEnd(tenant, { kind, id: reqUuid(args, 'id'), action, sessionId: await openSessionId(tenant, optUuid(args, 'sessionId')) })
    if (!r.ok) failWith(r)
    return { data: { kind: r.kind, id: r.id, action: r.action }, summary: action === 'drop' ? 'Note dropped.' : `Marked the ${kind} done.` }
  },
})

defineTool({
  name: 'park_planning_note',
  description:
    "Park a note for later (the loose ends capture bar, or parking from the horizon scan): something to deal with that isn't a chore or event yet. stepKey optionally tags the step that should act on it." +
    DATA_NOTE,
  scope: 'planning:write',
  module: MODULE,
  annotations: { title: 'Park a planning note', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      note: { type: 'string' },
      stepKey: { type: 'string', enum: STEP_KEYS, description: 'The step that should act on it' },
      sessionId: SESSION_ID,
    },
    required: ['note'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const r = await parkItem(tenant, {
      note: reqString(args, 'note', 500),
      stepKey: optString(args, 'stepKey', 40),
      sessionId: await openSessionId(tenant, optUuid(args, 'sessionId')),
    })
    if (!r.ok) failWith(r)
    return { data: { item: r.item }, summary: `Parked "${r.item.note}".`, createdId: r.item.id }
  },
})

defineTool({
  name: 'update_planning_note',
  description:
    'Fix a parked note: change its words (note) and/or its tag (stepKey, or null for no tag). Only the fields passed change. Pass sessionId to keep that session\'s routing trail in step.' +
    DATA_NOTE,
  scope: 'planning:write',
  module: MODULE,
  annotations: { title: 'Edit a parked note', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      noteId: { ...ID_SCHEMA, description: 'The parked note id' },
      note: { type: 'string' },
      stepKey: { type: ['string', 'null'], description: 'A step key, or null for no tag' },
      sessionId: SESSION_ID,
    },
    required: ['noteId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const noteId = reqUuid(args, 'noteId')
    const input: Record<string, unknown> = { sessionId: await openSessionId(tenant, optUuid(args, 'sessionId')) }
    if (args.note !== undefined) input.note = reqString(args, 'note', 500)
    if (args.stepKey !== undefined) input.stepKey = args.stepKey === null ? null : reqString(args, 'stepKey', 40)
    if (!('note' in input) && !('stepKey' in input)) throw new ToolInputError('pass note and/or stepKey')
    const r = await updateParkedItem(tenant, noteId, input)
    if (!r.ok) failWith(r)
    return { data: { item: r.item }, summary: `Updated the note "${r.item.note}".` }
  },
})

// ── Step 5 · Connection ─────────────────────────────────────────────────────────

defineTool({
  name: 'link_connection_event',
  description:
    "Connection step: record which calendar event answers a pairing (the members in personIds, as the connection read lists them), or eventId null to unlink. Add the event itself with add_event first. This does not finish the step. Also needs calendar:read." +
    DATA_NOTE,
  scope: 'planning:write',
  module: MODULE,
  annotations: { title: 'Link an event to a pairing', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      sessionId: SESSION_ID,
      personIds: { type: 'array', items: ID_SCHEMA, description: "The pairing's member ids" },
      eventId: { ...ID_SCHEMA, type: ['string', 'null'], description: 'The event id, or null to unlink' },
    },
    required: ['sessionId', 'personIds', 'eventId'],
    additionalProperties: false,
  },
  run: async (tenant, args, ctx) => {
    requireStepReads(ctx, 'connection')
    const session = await requireOpenSession(tenant, reqUuid(args, 'sessionId'))
    const ids = args.personIds
    if (!Array.isArray(ids) || ids.length < 2 || !ids.every(isUuid)) throw new ToolInputError('personIds must list the two or more members of a pairing')
    const eventId = args.eventId === null ? null : reqUuid(args, 'eventId')
    const want = new Set(ids as string[])
    const board = await getConnectionBoard(tenant.householdId, session.weekStart, tenant.personId)
    const pairing = board.pairings.find((p) => p.personIds.length === want.size && p.personIds.every((id) => want.has(id)))
    if (!pairing) throw new ToolInputError('no such pairing: pass member ids from the connection step')
    if (eventId && !(await getEventById(tenant.householdId, eventId, tenant.personId))) throw new ToolInputError('event not found')
    const step = (await resolveSteps(tenant.householdId, session.id)).find((s) => s.key === 'connection')
    const links = { ...((step?.data.links as Record<string, string> | undefined) ?? {}) }
    // The kiosk keys a pairing by its member ids in board order.
    const key = pairing.personIds.join('-')
    if (eventId) links[key] = eventId
    else delete links[key]
    await writeConnectionLinks(session.id, links)
    return { data: { links }, summary: eventId ? `Linked the event to ${pairing.who}.` : `Unlinked ${pairing.who}.` }
  },
})

// ── Step 6 · Goals ──────────────────────────────────────────────────────────────

defineTool({
  name: 'set_goal_focus',
  description:
    "Goals step: pick a goal list's focus for the week (goalId from that list, as the goals step read shows it), or goalId null for \"nothing this week\". The focus is the goal's pinned flag on the goals screen. Only lists you can see." +
    DATA_NOTE,
  scope: 'planning:write',
  module: MODULE,
  alsoNeeds: { scope: 'goals:write', module: 'goals' },
  annotations: { title: "Set a goal list's weekly focus", ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      sessionId: SESSION_ID,
      listId: { ...ID_SCHEMA, description: 'The goal list id' },
      goalId: { ...ID_SCHEMA, type: ['string', 'null'], description: 'A goal in that list, or null for none' },
    },
    required: ['sessionId', 'listId', 'goalId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const sessionId = (await requireOpenSession(tenant, reqUuid(args, 'sessionId'))).id
    const listId = reqUuid(args, 'listId')
    const goalId = args.goalId === null ? null : reqUuid(args, 'goalId')
    const r = await setGroupFocus(tenant, sessionId, listId, goalId)
    if (!r.ok) throw new ToolInputError('session, goal list or goal not found')
    return { data: { ...r.view }, summary: goalId ? 'Focus set.' : 'No focus this week for that list.' }
  },
})

defineTool({
  name: 'set_goal_week_target',
  description:
    "Goals step: set how much of a count or total goal to aim for in the session's week (a positive number), or target null to clear it." +
    DATA_NOTE,
  scope: 'planning:write',
  module: MODULE,
  alsoNeeds: { scope: 'goals:write', module: 'goals' },
  annotations: { title: "Set a goal's week target", ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      sessionId: SESSION_ID,
      goalId: ID_SCHEMA,
      target: { type: ['number', 'null'], exclusiveMinimum: 0 },
    },
    required: ['sessionId', 'goalId', 'target'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const sessionId = (await requireOpenSession(tenant, reqUuid(args, 'sessionId'))).id
    const goalId = reqUuid(args, 'goalId')
    const t = args.target
    if (t !== null && (typeof t !== 'number' || !Number.isFinite(t) || t <= 0)) throw new ToolInputError('target must be a positive number, or null to clear')
    const r = await setWeekTarget(tenant, sessionId, goalId, t)
    if (!r.ok) throw new ToolInputError('session or goal not found, or the goal is not a count or total')
    return { data: { ...r.view }, summary: t === null ? 'Week target cleared.' : `Week target set to ${t}.` }
  },
})

// ── Step 7 · Meals ──────────────────────────────────────────────────────────────

const MAX_CARDS = 14

defineTool({
  name: 'fill_empty_dinners',
  description:
    "Meals step: fill only the nights of the session's week that have no dinner; nights already decided are never touched. Pass cards (each { date, title } or { date, recipeId } or { date, mealId }) for the dinners the family chose; without cards it drafts them itself, as the kiosk's fill does. Keep the returned filled list: undo_filled_dinners takes it." +
    DATA_NOTE,
  scope: 'planning:write',
  module: MODULE,
  alsoNeeds: { scope: 'meals:write', module: 'meals' },
  annotations: { title: 'Fill empty dinners', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      sessionId: SESSION_ID,
      cards: {
        type: 'array',
        maxItems: MAX_CARDS,
        items: {
          type: 'object',
          properties: { date: DATE_SCHEMA, title: { type: 'string', maxLength: 200 }, recipeId: ID_SCHEMA, mealId: ID_SCHEMA },
          required: ['date'],
        },
      },
    },
    required: ['sessionId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const session = await requireOpenSession(tenant, reqUuid(args, 'sessionId'))
    let cards = null
    if (args.cards !== undefined) {
      if (Array.isArray(args.cards) && args.cards.length > MAX_CARDS) throw new ToolInputError(`at most ${MAX_CARDS} cards`)
      if (Array.isArray(args.cards) && args.cards.some((c) => typeof c?.title === 'string' && c.title.length > 200)) {
        throw new ToolInputError('a card title is at most 200 characters')
      }
      cards = parsePlanCards(args.cards)
      if (!cards) throw new ToolInputError('cards must be a list of { date, title | recipeId | mealId }')
    }
    const r = await fillEmptyDinners(tenant, session.weekStart, cards)
    const named = r.filled.map((f) => `${f.date} ${f.title ?? ''}`.trim()).join(', ')
    return { data: { weekStart: r.weekStart, filled: r.filled, emptyDates: r.view.emptyDates }, summary: r.filled.length ? `Filled ${r.filled.length} night(s): ${named}.` : 'No empty nights were filled.' }
  },
})

defineTool({
  name: 'undo_filled_dinners',
  description:
    "Meals step: take back what fill_empty_dinners wrote. Pass its filled list unchanged. A night someone has changed since is kept (listed in kept), never cleared." +
    DATA_NOTE,
  scope: 'planning:write',
  module: MODULE,
  alsoNeeds: { scope: 'meals:write', module: 'meals' },
  annotations: { title: 'Undo filled dinners', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: {
      sessionId: SESSION_ID,
      filled: { type: 'array', items: { type: 'object' }, description: 'The filled list fill_empty_dinners returned' },
    },
    required: ['sessionId', 'filled'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const session = await requireOpenSession(tenant, reqUuid(args, 'sessionId'))
    const claims = parseFilledNights(args.filled)
    if (!claims.length) throw new ToolInputError('filled must be the list fill_empty_dinners returned')
    const r = await undoFilledDinners(tenant, session.weekStart, claims)
    return { data: { weekStart: r.weekStart, cleared: r.cleared, kept: r.kept }, summary: `Cleared ${r.cleared.length} night(s)${r.kept.length ? `; kept ${r.kept.length} changed since` : ''}.` }
  },
})

defineTool({
  name: 'set_shopping_trip',
  description:
    "Meals step: set the week's shopping trip, a one-off chore kept to one per week. dueOn is a day inside the session's week; personId who goes (omit for up for grabs; someone other than you needs a parent's permission); dueTime HH:MM. dueOn null removes the trip." +
    DATA_NOTE,
  scope: 'planning:write',
  module: MODULE,
  alsoNeeds: [{ scope: 'meals:read', module: 'meals' }, { scope: 'chores:write', module: 'chores' }],
  annotations: { title: 'Set the shopping trip', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: {
      sessionId: SESSION_ID,
      dueOn: { ...DATE_SCHEMA, type: ['string', 'null'], description: 'The trip day, or null to remove the trip' },
      personId: { ...ID_SCHEMA, description: 'Who goes (ids from list_family)' },
      dueTime: { type: 'string', pattern: '^\\d{2}:\\d{2}$' },
    },
    required: ['sessionId', 'dueOn'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const session = await requireOpenSession(tenant, reqUuid(args, 'sessionId'))
    const dueOn = args.dueOn === null ? null : reqString(args, 'dueOn', 10)
    if (dueOn !== null && !isIsoDate(dueOn)) throw new ToolInputError('dueOn must be a date as YYYY-MM-DD, or null')
    const dueTime = optString(args, 'dueTime', 5) ?? null
    if (dueTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(dueTime)) throw new ToolInputError('dueTime must be HH:MM')
    const personId = optUuid(args, 'personId') ?? null
    // The route's own checks: a real member, and chore.manage to hand it to someone else.
    if (personId) await assertPersonInHousehold(tenant.householdId, personId)
    if (personId !== null && personId !== tenant.personId) await requireCapability(tenant, 'chore.manage')
    const r = await setShoppingTrip(tenant, session.weekStart, { dueOn, personId, dueTime, choreId: null })
    const s = r.shopping
    return {
      data: { weekStart: r.weekStart, shopping: s },
      summary: s ? `Shopping trip on ${s.dueOn}${s.personName ? ` with ${s.personName}` : ', up for grabs'}.` : 'No shopping trip this week.',
    }
  },
})

// ── Step 9 · Kids ───────────────────────────────────────────────────────────────

const ANSWER_SCHEMA = {
  type: ['object', 'null'],
  properties: { key: { type: 'string' }, text: { type: 'string' } },
  description: "{ key } picks an option from the kids read, { text } is your own words, null clears",
}

defineTool({
  name: 'answer_kid_week',
  description:
    "Kids step: answer one child's card for the week. focus is what their week is about, forward is something to look forward to; each is { key } (an option from get_planning_step('kids')), { text }, or null to clear. A field left out stays as it is. Needs the kids step's read scopes too (calendar, plus goals and chores while those modules are on)." +
    DATA_NOTE,
  scope: 'planning:write',
  module: MODULE,
  annotations: { title: "Answer a kid's week", ...WRITE },
  inputSchema: {
    type: 'object',
    properties: { sessionId: SESSION_ID, personId: { ...ID_SCHEMA, description: "The child's member id" }, focus: ANSWER_SCHEMA, forward: ANSWER_SCHEMA },
    required: ['sessionId', 'personId'],
    additionalProperties: false,
  },
  run: async (tenant, args, ctx) => {
    requireStepReads(ctx, 'kids')
    if (args.focus === undefined && args.forward === undefined) throw new ToolInputError('pass focus and/or forward')
    const r = await answerKid(tenant, { sessionId: (await requireOpenSession(tenant, reqUuid(args, 'sessionId'))).id, personId: reqUuid(args, 'personId'), focus: args.focus, forward: args.forward })
    if (!r.ok) failWith(r)
    const card = r.view.kids.find((k) => k.personId === args.personId)
    return { data: { ...r.view }, summary: `Saved ${card?.name ?? 'the'}'s week.` }
  },
})

defineTool({
  name: 'repeat_kids_last_week',
  description: "Kids step: copy last week's answers forward, as \"Same as last week\" does, keeping only those that still apply. It never overwrites an answer this session already has. Needs the kids step's read scopes too." + DATA_NOTE,
  scope: 'planning:write',
  module: MODULE,
  annotations: { title: "Repeat last week's kids answers", ...WRITE },
  inputSchema: {
    type: 'object',
    properties: { sessionId: SESSION_ID },
    required: ['sessionId'],
    additionalProperties: false,
  },
  run: async (tenant, args, ctx) => {
    requireStepReads(ctx, 'kids')
    const r = await repeatLastWeek(tenant, (await requireOpenSession(tenant, reqUuid(args, 'sessionId'))).id)
    if (!r.ok) failWith({ status: r.status, message: 'planning session not found' })
    return { data: { ...r.view }, summary: "Copied last week's answers that still apply." }
  },
})
