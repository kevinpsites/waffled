// Countdowns are a core calendar feature (no module), so they ride on the calendar scopes.
import { createCountdown, deleteCountdown, listCountdowns, updateCountdown } from '../../countdowns/countdowns'
import { callerHas, defineTool, ToolInputError } from '../registry'
import { capped, DATE_SCHEMA, ID_SCHEMA, isIsoDate, optString, reqString, reqUuid, truncNote } from '../args'
import { DATA_NOTE, DESTRUCTIVE, READ, WRITE } from './shared'

const MAX_COUNTDOWNS = 100

defineTool({
  name: 'list_countdowns',
  description:
    "Everything the family is counting down to, soonest first, with daysLeft (0 = today, in the household's time zone): countdowns people added (editable: true; their ids work with update_countdown and delete_countdown), calendar events marked as countdowns, members' upcoming birthdays (with family:read) and rhythms coming due (with rhythms:read). Only the editable ones can be changed here; edit an event with update_event." +
    DATA_NOTE,
  scope: 'calendar:read',
  annotations: { title: 'List countdowns', ...READ },
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  run: async (tenant, _args, ctx) => {
    // Birthdays and rhythms are other modules' data: each needs its own read scope, as a
    // get_today section does, so calendar:read never widens a grant.
    const shown = (await listCountdowns(tenant.householdId, tenant.personId ?? null)).filter(
      (c) => (c.source !== 'birthday' || callerHas(ctx, 'family:read')) && (c.source !== 'rhythm' || callerHas(ctx, 'rhythms:read'))
    )
    const rows = shown.map((c) => ({
      id: c.id,
      title: c.title,
      date: c.date,
      daysLeft: c.daysLeft,
      source: c.source,
      emoji: c.emoji,
      editable: c.source === 'standalone',
    }))
    const c = capped(rows, MAX_COUNTDOWNS)
    const named = c.items.slice(0, 10).map((x) => `${x.title} (${x.daysLeft}d)`).join(', ')
    return { data: c, summary: `${c.total} countdown(s)${named ? `: ${named}` : ''}${truncNote(c)}.` }
  },
})

defineTool({
  name: 'add_countdown',
  description: 'Add a countdown ("12 days until Disney") that shows on Today and the calendar. date is the day it counts down to, YYYY-MM-DD.' + DATA_NOTE,
  scope: 'calendar:write',
  annotations: { title: 'Add a countdown', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string', maxLength: 200 },
      date: { ...DATE_SCHEMA, description: 'The day, YYYY-MM-DD' },
      emoji: { type: 'string', maxLength: 8 },
    },
    required: ['title', 'date'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const title = reqString(args, 'title', 200)
    const date = args.date
    if (!isIsoDate(date)) throw new ToolInputError('date must be a date as YYYY-MM-DD')
    const id = await createCountdown(tenant, { title, date, emoji: optString(args, 'emoji', 8) })
    return { data: { countdown: { id, title, date } }, summary: `Added the countdown "${title}" for ${date}.`, createdId: id }
  },
})

defineTool({
  name: 'update_countdown',
  description: 'Edit a countdown someone added (editable in list_countdowns): pass countdownId and only what changes; emoji null clears it.' + DATA_NOTE,
  scope: 'calendar:write',
  annotations: { title: 'Edit a countdown', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      countdownId: { ...ID_SCHEMA, description: 'An editable countdown id from list_countdowns' },
      title: { type: 'string', maxLength: 200 },
      date: DATE_SCHEMA,
      emoji: { type: ['string', 'null'], maxLength: 8 },
    },
    required: ['countdownId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const countdownId = reqUuid(args, 'countdownId')
    const b: Record<string, unknown> = {}
    if (args.title !== undefined) b.title = reqString(args, 'title', 200)
    if (args.date !== undefined) {
      if (!isIsoDate(args.date)) throw new ToolInputError('date must be a date as YYYY-MM-DD')
      b.date = args.date
    }
    if (args.emoji === null) b.emoji = null
    else if (args.emoji !== undefined) b.emoji = optString(args, 'emoji', 8) ?? null
    if (!Object.keys(b).length) throw new ToolInputError('pass at least one of title, date or emoji')
    if (!(await updateCountdown(tenant.householdId, countdownId, b))) throw new ToolInputError('countdown not found')
    return { data: { countdownId, updated: true }, summary: 'Updated the countdown.' }
  },
})

defineTool({
  name: 'delete_countdown',
  description: 'Delete a countdown someone added (editable in list_countdowns). Birthdays, events and rhythms are not countdowns of their own and cannot be deleted here.' + DATA_NOTE,
  scope: 'calendar:write',
  annotations: { title: 'Delete a countdown', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: { countdownId: { ...ID_SCHEMA, description: 'An editable countdown id from list_countdowns' } },
    required: ['countdownId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const countdownId = reqUuid(args, 'countdownId')
    if (!(await deleteCountdown(tenant.householdId, countdownId))) throw new ToolInputError('countdown not found')
    return { data: { countdownId, deleted: true }, summary: 'Deleted the countdown.' }
  },
})
