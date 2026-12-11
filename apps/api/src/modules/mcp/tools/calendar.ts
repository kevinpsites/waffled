import { createEventFromInput, getEventById, rangeEvents, isReadOnlyOrigin, updateEventFromInput, type EventRow } from '../../events/events'
import { zonedToUtc } from '../../capture/tz'
import { defineTool, ToolInputError } from '../registry'
import { capped, clip, DATE_SCHEMA, ID_SCHEMA, isIsoDate, isUuid, optBool, optString, optUuid, reqString, reqUuid, truncNote } from '../args'
import { DATA_NOTE, READ, WRITE } from './shared'

const MAX_SPAN_DAYS = 62
const MAX_EVENTS = 150

export function presentEventForAgent(e: EventRow) {
  return {
    id: e.id,
    seriesId: e.series_id ?? e.id,
    title: e.title,
    startsAt: e.starts_at,
    endsAt: e.ends_at,
    allDay: e.all_day,
    location: clip(e.location, 200),
    description: clip(e.description),
    person: e.person_id ? { id: e.person_id, name: e.person_name ?? null } : null,
    participants: (e.participants ?? []).map((p) => ({ id: p.id, name: p.name })),
    recurring: e.occurrence_start != null,
    // Feed-imported events can't be changed from Waffled.
    readOnly: isReadOnlyOrigin(e.origin),
  }
}

defineTool({
  name: 'list_events',
  description:
    'Calendar events between two dates (inclusive, household-local, at most 62 days). Each item has an id usable with reschedule_event / delete_event; a recurring event lists each occurrence with its own id. seriesId (the event itself, or the whole series) works with update_event.' +
    DATA_NOTE,
  scope: 'calendar:read',
  annotations: { title: 'List calendar events', ...READ },
  inputSchema: {
    type: 'object',
    properties: { from: { ...DATE_SCHEMA, description: 'First day, YYYY-MM-DD' }, to: { ...DATE_SCHEMA, description: 'Last day, YYYY-MM-DD' } },
    required: ['from', 'to'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const { from, to } = args
    if (!isIsoDate(from) || !isIsoDate(to)) throw new ToolInputError('from and to must be dates as YYYY-MM-DD')
    const span = (Date.parse(to) - Date.parse(from)) / 86_400_000
    if (span < 0) throw new ToolInputError('to must not be before from')
    if (span >= MAX_SPAN_DAYS) throw new ToolInputError(`a range covers at most ${MAX_SPAN_DAYS} days`)
    const events = await rangeEvents(tenant.householdId, from, to, tenant.personId)
    const c = capped(events.map(presentEventForAgent), MAX_EVENTS)
    return { data: { from, to, ...c }, summary: `${c.total} event(s) from ${from} to ${to}${truncNote(c)}.` }
  },
})

const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/

function readParticipantIds(args: Record<string, unknown>): string[] | undefined {
  const v = args.participantIds
  if (v == null) return undefined
  if (!Array.isArray(v) || !v.every(isUuid)) throw new ToolInputError('participantIds must be a list of member ids')
  return v
}

// All-day events are written the way the calendar editor writes them: household-local noon,
// with an exclusive end the day after the last day (event-when.ts). A timed value without
// an offset is household-local wall time.
export function eventInstant(value: string, allDay: boolean, tz: string, key: string): string {
  if (allDay) {
    const day = value.slice(0, 10)
    if (!isIsoDate(day)) throw new ToolInputError(`${key} must start with a date as YYYY-MM-DD`)
    const stored = key === 'endsAt' ? new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : day
    return zonedToUtc(`${stored}T12:00`, tz)
  }
  if (!DATETIME_RE.test(value) || !isIsoDate(value.slice(0, 10))) {
    throw new ToolInputError(`${key} must be a date and time like 2026-11-20T15:30 (set allDay for a whole day)`)
  }
  return zonedToUtc(value, tz)
}

defineTool({
  name: 'add_event',
  description:
    "Add a calendar event. startsAt/endsAt are YYYY-MM-DDTHH:MM in the household's timezone (or include an offset); for allDay give just dates, endsAt being the last day. personId is whose event it is (its color, and their default calendar if they have one connected); rrule (e.g. FREQ=WEEKLY;BYDAY=TU) makes it repeat." +
    DATA_NOTE,
  scope: 'calendar:write',
  annotations: { title: 'Add an event', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      startsAt: { type: 'string' },
      endsAt: { type: 'string' },
      allDay: { type: 'boolean' },
      location: { type: 'string' },
      description: { type: 'string' },
      personId: { ...ID_SCHEMA, description: 'Whose event (from list_family)' },
      participantIds: { type: 'array', items: ID_SCHEMA, description: 'Everyone involved' },
      rrule: { type: 'string', description: 'RFC 5545 RRULE for a repeating event' },
    },
    required: ['title', 'startsAt'],
    additionalProperties: false,
  },
  run: async (tenant, args, ctx) => {
    const allDay = optBool(args, 'allDay') ?? false
    const startsAt = eventInstant(reqString(args, 'startsAt', 40), allDay, ctx.timezone, 'startsAt')
    const endsRaw = optString(args, 'endsAt', 40)
    const endsAt = endsRaw ? eventInstant(endsRaw, allDay, ctx.timezone, 'endsAt') : null
    // An all-day endsAt is the last day, stored as the day after, so a day-before end
    // lands exactly on the start, which assertEventTimes accepts for all-day spans.
    if (endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
      throw new ToolInputError(allDay ? 'endsAt must not be before startsAt' : 'endsAt must be after startsAt')
    }
    const participantIds = readParticipantIds(args)
    const event = await createEventFromInput(tenant, {
      title: reqString(args, 'title', 200),
      startsAt,
      endsAt,
      allDay,
      location: optString(args, 'location', 300) ?? null,
      description: optString(args, 'description', 2000) ?? null,
      personId: optUuid(args, 'personId') ?? null,
      ...(participantIds ? { participantIds: participantIds as string[] } : {}),
      rrule: optString(args, 'rrule', 300) ?? null,
    })
    return { data: { event: presentEventForAgent(event) }, summary: `Added "${event.title}".`, createdId: event.id }
  },
})

// Fields a null clears.
const CLEARABLE_EVENT_FIELDS = ['location', 'description', 'personId', 'rrule'] as const

defineTool({
  name: 'update_event',
  description:
    'Edit a calendar event: pass eventId (the seriesId from list_events) and only the fields to change; the rest stay as they are. ' +
    'For a recurring event this edits the whole series, but not its times: move a single occurrence with reschedule_event. ' +
    "startsAt/endsAt (one-off events only) are YYYY-MM-DDTHH:MM in the household's timezone (or include an offset), or just dates for an all-day event, endsAt being the last day; the other half and the duration are not adjusted for you. " +
    'null clears location, description, personId or rrule (rrule null stops it repeating). participantIds replaces everyone involved. Events from a subscribed calendar feed cannot be edited.' +
    DATA_NOTE,
  scope: 'calendar:write',
  annotations: { title: 'Edit an event', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      eventId: { ...ID_SCHEMA, description: 'The seriesId from list_events' },
      title: { type: 'string' },
      startsAt: { type: 'string' },
      endsAt: { type: 'string' },
      allDay: { type: 'boolean' },
      location: { type: ['string', 'null'] },
      description: { type: ['string', 'null'] },
      personId: { ...ID_SCHEMA, type: ['string', 'null'], description: 'Whose event (from list_family); null for the whole family' },
      participantIds: { type: 'array', items: ID_SCHEMA, description: 'Everyone involved; replaces the current set' },
      rrule: { type: ['string', 'null'], description: 'RFC 5545 RRULE; null stops it repeating' },
    },
    required: ['eventId'],
    additionalProperties: false,
  },
  run: async (tenant, args, ctx) => {
    const eventId = reqUuid(args, 'eventId')
    const startsRaw = optString(args, 'startsAt', 40)
    const endsRaw = optString(args, 'endsAt', 40)
    // Visibility first: someone else's personal event reads as not found, as in list_events.
    const current = await getEventById(tenant.householdId, eventId, tenant.personId)
    if (!current) throw new ToolInputError('event not found')
    // A series' times live on its first occurrence; a new start would drop every one before it.
    if (current.rrule && (startsRaw || endsRaw || args.allDay != null)) {
      throw new ToolInputError("a repeating event's times can't be changed here; move one occurrence with reschedule_event, or change the series in the app")
    }
    const allDay = optBool(args, 'allDay') ?? current.all_day
    const fields: Record<string, unknown> = {
      title: args.title === undefined ? undefined : reqString(args, 'title', 200),
      startsAt: startsRaw ? eventInstant(startsRaw, allDay, ctx.timezone, 'startsAt') : undefined,
      endsAt: endsRaw ? eventInstant(endsRaw, allDay, ctx.timezone, 'endsAt') : undefined,
      allDay: optBool(args, 'allDay'),
      location: optString(args, 'location', 300),
      description: optString(args, 'description', 2000),
      personId: optUuid(args, 'personId'),
      participantIds: readParticipantIds(args),
      rrule: optString(args, 'rrule', 300),
    }
    for (const key of CLEARABLE_EVENT_FIELDS) if (args[key] === null) fields[key] = null
    const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))
    if (!Object.keys(patch).length) throw new ToolInputError('pass at least one field to change')
    const result = await updateEventFromInput(tenant, eventId, patch)
    const event = (await getEventById(tenant.householdId, eventId, tenant.personId)) ?? ('event' in result ? result.event : current)
    return { data: { event: presentEventForAgent(event) }, summary: `Updated "${event.title}".` }
  },
})
