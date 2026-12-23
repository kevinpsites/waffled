// Calendar — Waffled-native events. Single events created here and read for the
// agenda / Calendar screen. "Today" buckets by the household's timezone so a kiosk
// shows the right local day. events.person_id is the color/owner; event_participants
// is the broader "who's involved" set. Events authored for a person who has a Google
// write-target calendar are routed there and pushed back (5.4, via calendar-sync).
import createAPI, { type Request, type Response } from 'lambda-api'
import type { PoolClient, QueryResultRow } from 'pg'
import { query, rollback, withTransaction } from '../../platform/db'
import { type Tenant } from '../households/households'
import { tenantRoute } from '../../platform/route-guards'
import { resolveWriteTarget, resolveWriteTargetById, pushEventNow } from '../calendar/calendar-sync.service'
import { materializeMaster } from '../calendar/expansion.service'
import { rruleProblem } from '../calendar/recurrence'
import { recordMatch, WEIGHT } from '../goals/goal-match-memory'
import { goalVisibleTo } from '../goals/goals.service'
import { upsertSeriesMeta } from './event-series-meta'
import {
  InvalidReferenceError,
  assertCalendarInHousehold,
  assertGoalInHousehold,
  assertGoalStepInHousehold,
  assertPersonsInHousehold,
  assertRhythmInHousehold,
} from '../../platform/household-refs'
import { registerEventCaptureTarget } from './events-capture'
import { badRequest, httpError } from '../../platform/http-error'
import { isIsoDate, isUuid } from '../../platform/validate'

type Api = ReturnType<typeof createAPI>

// Origins whose events Waffled mirrors but does not own. An ICS feed is somebody
// else's published calendar: there is no write-back channel, and the next poll
// restamps every feed-owned column from the feed (and clears deleted_at), so a
// local edit would silently vanish within the refresh interval and a local delete
// would come back. Refusing the write is the honest answer.
//
// Enforced here rather than only in the UI on purpose: the clients each reach
// events by a different route (REST, the PowerSync upload sink, quick-add's mutate
// verbs), so the API is the one place that covers every surface at once. The apps
// gate their own controls on top of this, to avoid offering an action that would
// only fail — but the API is what makes the rule true.
const READ_ONLY_ORIGINS = new Set(['ics'])

/// Pure predicate for callers that already hold the row (avoids a second lookup).
export function isReadOnlyOrigin(origin: string | null | undefined): boolean {
  return !!origin && READ_ONLY_ORIGINS.has(origin)
}

export async function readOnlyOrigin(householdId: string, eventId: string): Promise<string | null> {
  const { rows } = await query<{ origin: string | null }>(
    `select origin from events where household_id = $1 and id = $2 and deleted_at is null`,
    [householdId, eventId]
  )
  const origin = rows[0]?.origin ?? null
  return isReadOnlyOrigin(origin) ? origin : null
}

// An event that ends before it starts is nonsense on every surface: the agenda
// renders a negative-length block, the duration maths in the goal recap and the
// capture bar go backwards, and Google rejects the push. Enforced in the SERVICE
// functions rather than only in the route handlers, because events have three write
// paths (REST, the PowerSync upload sink, quick-add's mutate verbs) and a guard at
// one of them is bypassable from the other two — the same mistake the read-only
// -origin rule above was written to avoid.
export class InvalidEventTimesError extends Error {
  statusCode = 400

  constructor(message = 'endsAt must be after startsAt') {
    super(message)
    this.name = 'BadRequest'
  }
}

function instantMs(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const ms = value instanceof Date ? value.getTime() : Date.parse(String(value))
  return Number.isNaN(ms) ? null : ms
}

/** Throws unless the pair is ordered. A missing/cleared end is open-ended, not an
 *  error. All-day spans are day-granular and Google's all-day end is EXCLUSIVE, so a
 *  one-day all-day event legitimately lands on start === end; only a strictly earlier
 *  end is wrong there. Timed events must have real length. */
export function assertEventTimes(startsAt: unknown, endsAt: unknown, allDay: boolean): void {
  const start = instantMs(startsAt)
  const end = instantMs(endsAt)
  if (start === null || end === null) return
  if (allDay ? end < start : end <= start) throw new InvalidEventTimesError()
}

// camelCase API field → events column. Anything not here can't be patched.
// (person_id is set from participantIds; personId is also accepted directly.)
const UPDATABLE: Record<string, string> = {
  title: 'title',
  description: 'description',
  location: 'location',
  startsAt: 'starts_at',
  endsAt: 'ends_at',
  allDay: 'all_day',
  personId: 'person_id',
  goalId: 'goal_id',
  goalStepId: 'goal_step_id',
  rhythmId: 'rhythm_id',
  rrule: 'rrule',
  recurrenceEndAt: 'recurrence_end_at',
  isCountdown: 'is_countdown',
}

// Patch fields Google owns — a change to one of these is worth pushing back to
// Google. personId/participantIds are Waffled-owned and never trigger an outbound push.
const GOOGLE_OWNED_FIELDS = ['title', 'description', 'location', 'startsAt', 'endsAt', 'allDay']

export interface Participant {
  id: string
  name: string
  colorHex: string | null
  avatarEmoji: string | null
}

export interface EventRow extends QueryResultRow {
  id: string
  title: string
  description: string | null
  location: string | null
  starts_at: Date
  ends_at: Date | null
  all_day: boolean
  is_countdown?: boolean
  person_id: string | null
  goal_id?: string | null
  rhythm_id?: string | null
  goal_step_id?: string | null
  ical_uid?: string | null
  rrule?: string | null
  recurrence_end_at?: Date | null
  sync_state?: string | null
  calendar_name?: string | null
  origin?: string | null
  origin_ref_id?: string | null
  person_name?: string | null
  person_color?: string | null
  person_emoji?: string | null
  participants?: Participant[]
  // Recurrence: for a single/Google event series_id === id and occurrence_start is
  // null; for a Waffled-native expanded occurrence series_id is the master, id is the
  // occurrence row, occurrence_start is the rule slot (the edit-scope handle).
  series_id?: string
  occurrence_start?: Date | null
}

export interface CreateEventInput {
  title: string
  startsAt: string
  endsAt?: string | null
  allDay?: boolean
  // Show a "N days until…" countdown for this event (Waffled-owned; never pushed to Google).
  isCountdown?: boolean
  location?: string | null
  description?: string | null
  personId?: string | null
  participantIds?: string[]
  // Calendar → goal bridge: tag this event so its completion counts toward a goal
  // (the goal must have auto_from_calendar on). null/omitted = not linked.
  goalId?: string | null
  // Back-reference to the rhythm this event satisfies. A rhythm and a goal can both
  // ride one event, so this is independent of goalId.
  rhythmId?: string | null
  // For a checklist goal, which step this event is meant to complete; confirming
  // the recap ticks it. Only meaningful alongside a checklist goalId.
  goalStepId?: string | null
  timezone?: string | null
  // Explicit calendar choice (create-time picker): a calendar id to write to, or
  // null for "Waffled only". Omit entirely to auto-route to the owner's ★ default.
  calendarId?: string | null
  // Recurrence (Waffled-native). rrule is an RFC5545 RRULE; rdate/exdate are extra/
  // excluded occurrence instants (ISO); recurrenceEndAt is a hard stop. Omit for a
  // single event. Creating with an rrule materializes occurrences immediately.
  rrule?: string | null
  rdate?: string[] | null
  exdate?: string[] | null
  recurrenceEndAt?: string | null
}

export async function assertEventReferences(
  householdId: string,
  input: Record<string, unknown>,
  existingGoalId?: string | null
): Promise<void> {
  const people: string[] = []
  if (input.personId != null) {
    if (typeof input.personId !== 'string') throw new InvalidReferenceError('invalid person id')
    people.push(input.personId)
  }
  if (input.participantIds != null) {
    if (!Array.isArray(input.participantIds) || input.participantIds.some((id) => typeof id !== 'string')) {
      throw new InvalidReferenceError('invalid participant ids')
    }
    people.push(...input.participantIds as string[])
  }
  await assertPersonsInHousehold(householdId, people)

  const goalId = input.goalId === undefined ? existingGoalId : input.goalId
  if (goalId != null) {
    if (typeof goalId !== 'string') throw new InvalidReferenceError('invalid goal id')
    await assertGoalInHousehold(householdId, goalId)
  }
  if (input.goalStepId != null) {
    if (typeof input.goalStepId !== 'string') throw new InvalidReferenceError('invalid goal step id')
    if (!goalId) throw new InvalidReferenceError('goalId is required with goalStepId')
    await assertGoalStepInHousehold(householdId, input.goalStepId, goalId)
  }
  if (input.calendarId != null) {
    if (typeof input.calendarId !== 'string') throw new InvalidReferenceError('invalid calendar id')
    await assertCalendarInHousehold(householdId, input.calendarId)
  }
  if (input.rhythmId != null) {
    if (typeof input.rhythmId !== 'string') throw new InvalidReferenceError('invalid rhythm id')
    await assertRhythmInHousehold(householdId, input.rhythmId)
  }
}

// Replace an event's participants with the given (deduped) people.
async function replaceParticipants(
  client: PoolClient,
  householdId: string,
  eventId: string,
  personIds: string[]
): Promise<void> {
  await client.query(`delete from event_participants where event_id = $1`, [eventId])
  for (const pid of [...new Set(personIds)]) {
    await client.query(
      `insert into event_participants (household_id, event_id, person_id) values ($1,$2,$3)`,
      [householdId, eventId, pid]
    )
  }
}

export async function createEvent(tenant: Tenant, input: CreateEventInput): Promise<EventRow> {
  assertEventTimes(input.startsAt, input.endsAt, input.allDay ?? false)
  const personIds = input.participantIds ?? (input.personId ? [input.personId] : [])
  const primary = personIds[0] ?? input.personId ?? null
  // Pick the destination calendar: an explicit picker choice (calendarId present)
  // wins — a calendar id routes there, null means "Waffled only"; when omitted, fall
  // back to auto-routing to the owner's ★ default. No target ⇒ local-only event.
  const target =
    input.calendarId !== undefined
      ? input.calendarId
        ? await resolveWriteTargetById(tenant.householdId, input.calendarId)
        : null
      : await resolveWriteTarget(tenant.householdId, primary)
  const event = await withTransaction(async (client) => {
    const ins = await client.query<EventRow>(
      `insert into events
         (household_id, calendar_id, title, description, location, starts_at, ends_at, all_day, timezone,
          person_id, goal_id, goal_step_id, rhythm_id, rrule, rdate, exdate, recurrence_end_at, origin, sync_state, is_countdown,
          visibility, owner_person_id)
       values ($1,$2,$3,$4,$5,$6,$7, coalesce($8,false),
               coalesce($9, (select timezone from households where id=$1)), $10, $11, $12, $13,
               $14, $15::timestamptz[], $16::timestamptz[], $17, 'manual', $18, coalesce($19,false),
               -- visibility/owner follow the destination calendar; local-only (null) ⇒ family
               coalesce((select visibility from calendars where id=$2 and deleted_at is null), 'family'),
               (select person_id from calendars where id=$2 and deleted_at is null))
       returning *`,
      [
        tenant.householdId,
        target?.calendarId ?? null,
        input.title,
        input.description ?? null,
        input.location ?? null,
        input.startsAt,
        input.endsAt ?? null,
        input.allDay ?? false,
        input.timezone ?? null,
        primary,
        input.goalId ?? null,
        input.goalStepId ?? null,
        input.rhythmId ?? null,
        input.rrule ?? null,
        input.rdate ?? null,
        input.exdate ?? null,
        input.recurrenceEndAt ?? null,
        target ? 'pending_push' : 'local_only',
        input.isCountdown ?? false,
      ]
    )
    const event = ins.rows[0]
    await replaceParticipants(client, tenant.householdId, event.id, personIds)
    return event
  })
  // A new recurring master expands into occurrences right away (don't wait for
  // the rolling-window tick), so it appears on the calendar immediately.
  if (event.rrule) await materializeMaster(event.id)
  // A goal picked at create time is a strong human signal — teach the matcher.
  if (event.goal_id) await recordMatch(tenant.householdId, event.title, event.goal_id, WEIGHT.human)
  // Push outside the transaction; failures are recorded as push_failed (retried
  // on the next sync) and never fail the create.
  if (target) await pushEventNow(tenant.householdId, event.id)
  return event
}

// True when a write would point an event (or its goal step) at a goal in a private list
// the caller isn't in. Only a CHANGED link counts: clients resend the stored goal_id on
// every edit, and a member may edit a family event someone else linked to their goal.
export async function goalLinkHidden(tenant: Tenant, eventId: string | null, input: Record<string, unknown>): Promise<boolean> {
  const settingGoal = typeof input.goalId === 'string'
  const settingStep = input.goalStepId != null
  if (!settingGoal && !settingStep) return false
  let stored: string | null = null
  if (eventId) {
    const { rows } = await query<{ goal_id: string | null }>(
      `select goal_id from events where household_id = $1 and id = $2`, [tenant.householdId, eventId]
    )
    stored = rows[0]?.goal_id ?? null
  }
  const target = settingGoal ? (input.goalId as string) : stored
  if (!target) return false
  if (settingGoal && target === stored && !settingStep) return false
  // A goal outside the household is assertEventReferences' 404, not a hidden one.
  const { rowCount } = await query(`select 1 from goals where household_id = $1 and id = $2`, [tenant.householdId, target])
  return !!rowCount && !(await goalVisibleTo(tenant, target))
}

export async function assertGoalLinkVisible(tenant: Tenant, eventId: string | null, input: Record<string, unknown>): Promise<void> {
  if (await goalLinkHidden(tenant, eventId, input)) throw new InvalidReferenceError('invalid goal id')
}

// POST /api/events and the MCP add_event tool: validate the request, check every
// referenced id belongs to the household, then create.
export async function createEventFromInput(tenant: Tenant, body: Partial<CreateEventInput>): Promise<EventRow> {
  if (!body.title || !body.title.trim()) throw badRequest('title is required')
  if (!body.startsAt || Number.isNaN(Date.parse(body.startsAt))) throw badRequest('startsAt must be a valid timestamp')
  const rruleIssue = body.rrule ? rruleProblem(body.rrule) : null
  if (rruleIssue) throw badRequest(rruleIssue)
  await assertEventReferences(tenant.householdId, body as Record<string, unknown>)
  await assertGoalLinkVisible(tenant, null, body as Record<string, unknown>)
  return createEvent(tenant, { ...body, title: body.title.trim() } as CreateEventInput)
}

// Reads UNION two row kinds (see EventRow): plain single/Google events
// (events.rrule is null) and materialized Waffled-native occurrences (joined to their
// master m). Both expose the same columns + series_id/occurrence_start, so callers
// and the presenter don't special-case recurrence.
function participantsSub(idExpr: string): string {
  return `coalesce((
    select json_agg(json_build_object(
             'id', pp.id, 'name', pp.name, 'colorHex', pp.color_hex, 'avatarEmoji', pp.avatar_emoji)
           order by pp.sort_order, pp.created_at)
      from event_participants ep
      join persons pp on pp.id = ep.person_id and pp.deleted_at is null
     where ep.event_id = ${idExpr} and ep.deleted_at is null
  ), '[]'::json) as participants`
}

const SINGLE_SELECT = `
  select e.id as id, e.id as series_id, null::timestamptz as occurrence_start,
         e.title, e.description, e.location, e.starts_at, e.ends_at, e.all_day, e.is_countdown, e.person_id, e.goal_id, e.goal_step_id, e.rhythm_id,
         e.rrule, e.recurrence_end_at, e.sync_state, e.origin, e.origin_ref_id, c.summary as calendar_name,
         p.name as person_name, p.color_hex as person_color, p.avatar_emoji as person_emoji,
         ${participantsSub('e.id')}
    from events e
    join households h on h.id = e.household_id
    left join persons p on p.id = e.person_id and p.deleted_at is null
    left join calendars c on c.id = e.calendar_id and c.deleted_at is null
   where e.household_id = $1 and e.deleted_at is null and e.rrule is null`

const OCC_SELECT = `
  select o.id as id, m.id as series_id, o.original_start as occurrence_start,
         coalesce(o.title, m.title) as title,
         nullif(coalesce(ov.description, m.description), '') as description,
         nullif(coalesce(o.location, m.location), '') as location,
         o.starts_at, o.ends_at, o.all_day, m.is_countdown, o.person_id, m.goal_id, m.goal_step_id, m.rhythm_id,
         m.rrule, m.recurrence_end_at, m.sync_state, m.origin, m.origin_ref_id, c.summary as calendar_name,
         p.name as person_name, p.color_hex as person_color, p.avatar_emoji as person_emoji,
         ${participantsSub('m.id')}
    from event_occurrences o
    join events m on m.id = o.event_id and m.deleted_at is null
    left join event_overrides ov on ov.id = o.override_id and ov.deleted_at is null
    join households h on h.id = o.household_id
    left join persons p on p.id = o.person_id and p.deleted_at is null
    left join calendars c on c.id = m.calendar_id and c.deleted_at is null
   where o.household_id = $1 and o.deleted_at is null`

// Viewer scope for personal calendars: family events are visible to everyone; personal
// events only to their owner. A null viewer (a bare kiosk device with no profile claimed)
// sees family only — `owner_person_id = NULL` never matches. `alias` is the events /
// occurrences table alias; `p` is the param placeholder holding the viewer's person id.
export const visibleTo = (alias: string, p: string) =>
  `and (${alias}.visibility = 'family' or ${alias}.owner_person_id = ${p})`

// Writes go through the same gate as reads: someone else's personal event 404s.
// True when the event exists but is another member's personal one: an upsert by id
// must not overwrite it, while an unknown id is still a create.
export async function eventHiddenFrom(tenant: Tenant, id: string): Promise<boolean> {
  const { rowCount } = await query(
    `select 1 from events e where e.household_id = $1 and e.id = $2
        and not (e.visibility = 'family' or e.owner_person_id is not distinct from $3)`,
    [tenant.householdId, id, tenant.personId ?? null]
  )
  return !!rowCount
}

export async function eventVisibleTo(tenant: Tenant, id: string): Promise<boolean> {
  const { rowCount } = await query(
    `select 1 from events e where e.household_id = $1 and e.id = $2 and e.deleted_at is null ${visibleTo('e', '$3')}`,
    [tenant.householdId, id, tenant.personId ?? null]
  )
  return !!rowCount
}

export async function todayEvents(householdId: string, date: string, viewerPersonId: string | null): Promise<EventRow[]> {
  const { rows } = await query<EventRow>(
    `${SINGLE_SELECT} ${visibleTo('e', '$3')} and (e.starts_at at time zone h.timezone)::date = $2::date
     union all
     ${OCC_SELECT} ${visibleTo('o', '$3')} and (o.starts_at at time zone h.timezone)::date = $2::date
     order by all_day, starts_at`,
    [householdId, date, viewerPersonId]
  )
  return rows
}

// Events starting in [from, to], plus all-day events that began earlier and are still on at `from`
// (their end is exclusive), so a week or month grid can draw a trip that started before it.
const inRange = (alias: string) =>
  `and ((${alias}.starts_at at time zone h.timezone)::date between $2::date and $3::date
        or (${alias}.all_day and (${alias}.starts_at at time zone h.timezone)::date < $2::date
            and (${alias}.ends_at at time zone h.timezone)::date > $2::date))`

export async function rangeEvents(householdId: string, from: string, to: string, viewerPersonId: string | null): Promise<EventRow[]> {
  const { rows } = await query<EventRow>(
    `${SINGLE_SELECT} ${visibleTo('e', '$4')} ${inRange('e')}
     union all
     ${OCC_SELECT} ${visibleTo('o', '$4')} ${inRange('o')}
     order by starts_at`,
    [householdId, from, to, viewerPersonId]
  )
  return rows
}

// Looks up a master/single event by id (not an occurrence). The detail screen for a
// recurring occurrence fetches its series via series_id. Scoped to the viewer so a deep
// link to someone else's personal event 404s instead of leaking.
export async function getEventById(householdId: string, id: string, viewerPersonId: string | null): Promise<EventRow | null> {
  const { rows } = await query<EventRow>(
    `${SINGLE_SELECT.replace('and e.rrule is null', '')} ${visibleTo('e', '$3')} and e.id = $2`,
    [householdId, id, viewerPersonId]
  )
  return rows[0] ?? null
}

// A Waffled-only manual event whose owner changes may now have somewhere to go: it was
// local only because nobody with a connected calendar owned it. Adopt the new owner's write
// target, stamped like a create. An owner who already had a target means "Waffled only" was
// an explicit choice, so that event stays put.
async function routeToNewOwner(
  householdId: string,
  before: { calendar_id: string | null; origin: string | null; person_id: string | null },
  event: EventRow
): Promise<boolean> {
  if (before.calendar_id || before.origin !== 'manual') return false
  const owner = event.person_id
  if (!owner || owner === before.person_id) return false
  if (before.person_id && (await resolveWriteTarget(householdId, before.person_id))) return false
  const target = await resolveWriteTarget(householdId, owner)
  if (!target) return false
  // `calendar_id is null` claims the row: of two edits racing here only one routes and pushes,
  // so the other can't insert a second Google copy before the first stores its id.
  const claimed = await query(
    `update events set calendar_id = $3, sync_state = 'pending_push',
            visibility = coalesce((select visibility from calendars where id = $3 and deleted_at is null), 'family'),
            owner_person_id = (select person_id from calendars where id = $3 and deleted_at is null)
      where household_id = $1 and id = $2 and calendar_id is null and deleted_at is null`,
    [householdId, event.id, target.calendarId]
  )
  if (!claimed.rowCount) return false
  await pushEventNow(householdId, event.id)
  return true
}

export async function updateEvent(
  householdId: string,
  id: string,
  patch: Record<string, unknown>
): Promise<EventRow | null> {
  const personIds = Array.isArray(patch.participantIds)
    ? [...new Set(patch.participantIds as string[])]
    : null
  const peopleChanged = personIds !== null || 'personId' in patch
  const before = peopleChanged
    ? (await query<{ calendar_id: string | null; origin: string | null; person_id: string | null }>(
        `select calendar_id, origin, person_id from events where household_id = $1 and id = $2 and deleted_at is null`,
        [householdId, id]
      )).rows[0]
    : undefined

  // A patch may carry only one half of the pair — "make it end at 4" says nothing
  // about the start — so the missing half comes from the STORED row. Checking only
  // patch-against-patch (as the upstream fix did) lets a one-sided edit invert an
  // event silently. allDay counts too: clearing it re-reads the same stored pair
  // under the stricter timed rule, where a same-instant all-day span is zero-length.
  if ('startsAt' in patch || 'endsAt' in patch || 'allDay' in patch) {
    const cur = await query<{ starts_at: Date; ends_at: Date | null; all_day: boolean }>(
      `select starts_at, ends_at, all_day from events
        where household_id = $1 and id = $2 and deleted_at is null`,
      [householdId, id]
    )
    const row = cur.rows[0]
    // No row ⇒ let the update below return null and the caller 404.
    if (row) {
      assertEventTimes(
        'startsAt' in patch ? patch.startsAt : row.starts_at,
        'endsAt' in patch ? patch.endsAt : row.ends_at,
        'allDay' in patch ? Boolean(patch.allDay) : row.all_day
      )
    }
  }

  let event = await withTransaction(async (client) => {
    const sets: string[] = []
    const values: unknown[] = []
    let i = 1
    for (const [field, column] of Object.entries(UPDATABLE)) {
      if (field === 'personId') continue // derived from participantIds (or handled below)
      if (field in patch && patch[field] !== undefined) {
        sets.push(`${column} = $${i++}`)
        values.push(patch[field])
      }
    }
    if (personIds) {
      sets.push(`person_id = $${i++}`)
      values.push(personIds[0] ?? null)
    } else if ('personId' in patch) {
      sets.push(`person_id = $${i++}`)
      values.push(patch.personId ?? null)
    }

    let event: EventRow | undefined
    if (sets.length > 0) {
      values.push(householdId, id)
      const upd = await client.query<EventRow>(
        `update events set ${sets.join(', ')}
           where household_id = $${i++} and id = $${i} and deleted_at is null
           returning *`,
        values
      )
      event = upd.rows[0]
    } else {
      const cur = await client.query<EventRow>(
        `select * from events where household_id = $1 and id = $2 and deleted_at is null`,
        [householdId, id]
      )
      event = cur.rows[0]
    }

    if (!event) {
      return rollback(null)
    }
    if (personIds) await replaceParticipants(client, householdId, id, personIds)
    return event
  })
  if (!event) return null
  // Picking a goal on an event (here or via the suggestion link) is a strong
  // human signal — teach the household matcher.
  if ('goalId' in patch && event.goal_id) await recordMatch(householdId, event.title, event.goal_id, WEIGHT.human)
  // If a goal (or step) link changed on a GOOGLE series instance (one of many
  // events rows sharing an ical_uid), record it at the series level and fan it out
  // to every current instance — so the link covers the whole series and a fresh
  // instance streaming in later inherits it (calendar-sync's applySeriesMeta). A
  // Waffled-native event (no ical_uid) keeps today's single-event behavior.
  const ical = event.ical_uid as string | null | undefined
  if (('goalId' in patch || 'goalStepId' in patch) && ical) {
    await upsertSeriesMeta(householdId, ical, event.goal_id ?? null, event.goal_step_id ?? null)
  }
  // Mirror the edit to Google only when a Google-owned field changed — person/
  // participants are Waffled-owned (Google has no such field), so don't push for them.
  const touchedGoogle = GOOGLE_OWNED_FIELDS.some((f) => f in patch)
  if (event.calendar_id && touchedGoogle) await pushEventNow(householdId, id)
  else if (before && (await routeToNewOwner(householdId, before, event))) {
    const routed = await query<EventRow>(`select * from events where id = $1`, [id])
    event = routed.rows[0] ?? event
  }
  // Re-expand if this is (or just became / stopped being) a recurring master, so
  // its occurrences reflect the edited rule/timing/fields.
  if (event.rrule || 'rrule' in patch) await materializeMaster(id)
  return event
}

export async function softDeleteEvent(householdId: string, id: string): Promise<boolean> {
  const { rows } = await query<{ calendar_id: string | null }>(
    `update events
        set deleted_at = now(),
            sync_state = case when calendar_id is not null then 'pending_push' else sync_state end
      where household_id = $1 and id = $2 and deleted_at is null
      returning calendar_id`,
    [householdId, id]
  )
  const row = rows[0]
  if (!row) return false
  // Mirror the deletion to Google (delete tolerates an already-gone event).
  if (row.calendar_id) await pushEventNow(householdId, id)
  return true
}

// ── Recurrence edit scopes (this / this-and-following) ──────────────────────────
// "all" reuses updateEvent/softDeleteEvent on the master. These two handle a single
// occurrence (an override row) or a series split. A split creates a complete new
// master; a single occurrence accepts only fields backed by event_overrides.

// camelCase patch field → event_overrides column (the per-occurrence overridable set).
const OVERRIDE_FIELDS: Record<string, string> = {
  title: 'title',
  description: 'description',
  location: 'location',
  startsAt: 'starts_at',
  endsAt: 'ends_at',
  status: 'status',
}

const SERIES_ONLY_FIELDS = [...Object.keys(UPDATABLE), 'participantIds']
  .filter((field) => !(field in OVERRIDE_FIELDS))
  .sort()

// Returns null instant duration helper.
function durationMs(m: { starts_at: Date; ends_at: Date | null }): number | null {
  return m.ends_at ? m.ends_at.getTime() - m.starts_at.getTime() : null
}

/** An "all events" edit starts from the occurrence the person opened, but updating
 * the master to that later occurrence date would silently discard everything before
 * it. Apply the selected occurrence's time delta to the original master instead. */
async function rebaseAllSeriesTiming(
  householdId: string,
  seriesId: string,
  occurrenceStart: string,
  patch: Record<string, unknown>
): Promise<Record<string, unknown> | null> {
  if (typeof patch.startsAt !== 'string') return patch
  const { rows } = await query<{ starts_at: Date; ends_at: Date | null }>(
    `select m.starts_at, m.ends_at
       from events m
      where m.id = $1 and m.household_id = $2 and m.deleted_at is null and m.rrule is not null
        and exists (
          select 1 from event_occurrences o
           where o.event_id = m.id and o.household_id = m.household_id and o.original_start = $3
        )`,
    [seriesId, householdId, occurrenceStart]
  )
  const master = rows[0]
  if (!master) return null

  const editedStartMs = new Date(patch.startsAt).getTime()
  const occurrenceStartMs = new Date(occurrenceStart).getTime()
  const rebasedStartMs = master.starts_at.getTime() + (editedStartMs - occurrenceStartMs)
  const rebased: Record<string, unknown> = { ...patch, startsAt: new Date(rebasedStartMs).toISOString() }

  if (typeof patch.endsAt === 'string') {
    const editedDurationMs = new Date(patch.endsAt).getTime() - editedStartMs
    rebased.endsAt = new Date(rebasedStartMs + editedDurationMs).toISOString()
  } else if (!('endsAt' in patch) && master.ends_at) {
    const masterDurationMs = master.ends_at.getTime() - master.starts_at.getTime()
    rebased.endsAt = new Date(rebasedStartMs + masterDurationMs).toISOString()
  }
  return rebased
}

/** scope=this: upsert an override for one occurrence (edit fields, or cancel), then
 *  re-materialize. Returns false if the series doesn't exist for this household. */
export async function overrideOccurrence(
  householdId: string,
  seriesId: string,
  occurrenceStart: string,
  patch: Record<string, unknown>,
  opts: { cancel?: boolean } = {}
): Promise<boolean> {
  const m = await query<{ id: string; starts_at: Date; ends_at: Date | null; all_day: boolean }>(
    `select id, starts_at, ends_at, all_day from events
      where id = $1 and household_id = $2 and deleted_at is null and rrule is not null`,
    [seriesId, householdId]
  )
  const master = m.rows[0]
  if (!master) return false

  // Same stored-row comparison as updateEvent, but the "current" values are this
  // occurrence's (the override row has no all_day of its own — it inherits).
  if ('startsAt' in patch || 'endsAt' in patch) {
    const occ = await query<{ starts_at: Date; ends_at: Date | null }>(
      `select starts_at, ends_at from event_occurrences
        where household_id = $1 and event_id = $2 and original_start = $3 and deleted_at is null`,
      [householdId, seriesId, occurrenceStart]
    )
    // No materialized row is normal, not exceptional: cancelling an occurrence
    // tombstones it, and slots past the expansion horizon were never written. Without
    // a fallback a one-sided patch would compare against null — the guard silently
    // skipping, the same hole this check closes for updateEvent. Rebuild the slot the
    // way the materializer does (expansion.service → recurrence.push): the start is
    // the rule slot itself, the end is that plus the master's duration, and all_day
    // always comes from the master (the occurrence row only mirrors it).
    const row = occ.rows[0] ?? {
      starts_at: new Date(occurrenceStart),
      ends_at: master.ends_at
        ? new Date(new Date(occurrenceStart).getTime() + (master.ends_at.getTime() - master.starts_at.getTime()))
        : null,
    }
    assertEventTimes(
      'startsAt' in patch ? patch.startsAt : row.starts_at,
      'endsAt' in patch ? patch.endsAt : row.ends_at,
      master.all_day
    )
  }

  const sets: string[] = []
  const vals: unknown[] = []
  const add = (col: string, val: unknown) => {
    vals.push(val)
    sets.push(`${col} = $${vals.length}`)
  }
  for (const [field, col] of Object.entries(OVERRIDE_FIELDS)) {
    if (field in patch && patch[field] !== undefined) {
      // NULL means "inherit" in the override schema. Empty text is the explicit
      // clear sentinel for nullable text fields and is normalized on reads.
      const value = (field === 'description' || field === 'location') && patch[field] === null
        ? ''
        : patch[field]
      add(col, value)
    }
  }
  if (opts.cancel) add('is_cancelled', true)

  vals.push(householdId, seriesId, occurrenceStart)
  const hp = `$${vals.length - 2}`
  const ep = `$${vals.length - 1}`
  const op = `$${vals.length}`
  const upd = await query<{ id: string }>(
    `update event_overrides set ${[...sets, 'deleted_at = null'].join(', ')}
       where household_id = ${hp} and event_id = ${ep} and original_start = ${op} and deleted_at is null
       returning id`,
    vals
  )
  if (!upd.rows[0]) {
    const cols = ['household_id', 'event_id', 'original_start']
    const ins: unknown[] = [householdId, seriesId, occurrenceStart]
    for (const [field, col] of Object.entries(OVERRIDE_FIELDS)) {
      if (field in patch && patch[field] !== undefined) {
        cols.push(col)
        ins.push((field === 'description' || field === 'location') && patch[field] === null ? '' : patch[field])
      }
    }
    if (opts.cancel) {
      cols.push('is_cancelled')
      ins.push(true)
    }
    await query(
      `insert into event_overrides (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})`,
      ins
    )
  }
  await materializeMaster(seriesId)
  return true
}

/** scope=following on edit: cap the original series just before the occurrence and
 *  spin off a NEW master (inheriting all fields + participants + goal) from the split
 *  point, with the patch applied. Returns the new master row, or null if not found. */
export async function splitSeries(
  householdId: string,
  seriesId: string,
  occurrenceStart: string,
  patch: Record<string, unknown>
): Promise<EventRow | null> {
  const created = await withTransaction(async (client) => {
    const cur = await client.query<EventRow & { calendar_id: string | null; timezone: string; rdate: Date[] | null; exdate: Date[] | null; recurrence_end_at: Date | null }>(
      `select * from events where id = $1 and household_id = $2 and deleted_at is null and rrule is not null for update`,
      [seriesId, householdId]
    )
    const m = cur.rows[0]
    if (!m) {
      return rollback(null)
    }
    const capAt = new Date(new Date(occurrenceStart).getTime() - 1000)
    await client.query(`update events set recurrence_end_at = $1 where id = $2`, [capAt, seriesId])

    const participantIds = Array.isArray(patch.participantIds)
      ? [...new Set(patch.participantIds as string[])]
      : null
    const newStart = (typeof patch.startsAt === 'string' ? patch.startsAt : null) ?? occurrenceStart
    const dur = durationMs(m)
    const newEnd =
      'endsAt' in patch ? (patch.endsAt as string | null) : dur != null ? new Date(new Date(newStart).getTime() + dur) : null
    assertEventTimes(newStart, newEnd, 'allDay' in patch ? Boolean(patch.allDay) : m.all_day)
    const newPersonId = participantIds
      ? participantIds[0] ?? null
      : 'personId' in patch
        ? (patch.personId as string | null)
        : m.person_id
    const ins = await client.query<EventRow>(
      `insert into events
         (household_id, calendar_id, title, description, location, starts_at, ends_at, all_day, timezone,
          person_id, goal_id, goal_step_id, rrule, rdate, exdate, recurrence_end_at, origin, sync_state,
          is_countdown, visibility, owner_person_id, rhythm_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::timestamptz[],$15::timestamptz[],$16,'manual','local_only',
               $17,$18,$19,$20)
       returning *`,
      [
        m.household_id,
        m.calendar_id,
        (patch.title as string) ?? m.title,
        'description' in patch ? (patch.description as string | null) : m.description,
        'location' in patch ? (patch.location as string | null) : m.location,
        newStart,
        newEnd,
        'allDay' in patch ? Boolean(patch.allDay) : m.all_day,
        m.timezone,
        newPersonId,
        'goalId' in patch ? (patch.goalId as string | null) : m.goal_id ?? null,
        'goalStepId' in patch ? (patch.goalStepId as string | null) : m.goal_step_id ?? null,
        'rrule' in patch ? (patch.rrule as string | null) : m.rrule,
        m.rdate,
        m.exdate,
        'recurrenceEndAt' in patch ? (patch.recurrenceEndAt as string | null) : m.recurrence_end_at,
        'isCountdown' in patch ? Boolean(patch.isCountdown) : m.is_countdown ?? false,
        m.visibility,
        m.owner_person_id,
        'rhythmId' in patch ? (patch.rhythmId as string | null) : m.rhythm_id ?? null,
      ]
    )
    const created = ins.rows[0]
    if (participantIds) {
      await replaceParticipants(client, householdId, created.id, participantIds)
    } else {
      // Carry the whole participant set when the edit didn't replace it.
      await client.query(
        `insert into event_participants (household_id, event_id, person_id, external_email, external_name, role, rsvp, is_organizer)
         select household_id, $1, person_id, external_email, external_name, role, rsvp, is_organizer
           from event_participants where event_id = $2 and deleted_at is null`,
        [created.id, seriesId]
      )
    }
    return created
  })
  if (!created) return null
  await materializeMaster(seriesId)
  await materializeMaster(created.id)
  return created
}

/** scope=following on delete: just cap the series before the occurrence (drops it and
 *  everything after). Returns false if the series doesn't exist for this household. */
export async function capSeries(householdId: string, seriesId: string, occurrenceStart: string): Promise<boolean> {
  const capAt = new Date(new Date(occurrenceStart).getTime() - 1000)
  const { rows } = await query<{ id: string }>(
    `update events set recurrence_end_at = $1
      where id = $2 and household_id = $3 and deleted_at is null and rrule is not null
      returning id`,
    [capAt, seriesId, householdId]
  )
  if (!rows[0]) return false
  await materializeMaster(seriesId)
  return true
}

// PATCH /api/events/:id and the MCP update_event tool. scope 'all' (default) edits the
// master; 'this' overrides one occurrence; 'following' splits the series at occurrenceStart.
export async function updateEventFromInput(
  tenant: Tenant,
  id: string,
  patch: Record<string, unknown>
): Promise<{ event: EventRow } | { ok: true }> {
  const notFound = (what = 'event') => httpError(404, `${what} not found`, 'NotFound')
  if (!isUuid(id) || !(await eventVisibleTo(tenant, id))) throw notFound()
  const ro = await readOnlyOrigin(tenant.householdId, id)
  if (ro) {
    throw httpError(409, 'This event comes from a subscribed calendar feed and can only be changed at the source.', 'ReadOnlyEvent', { origin: ro })
  }
  if (typeof patch.startsAt === 'string' && Number.isNaN(Date.parse(patch.startsAt))) throw badRequest('startsAt must be a valid timestamp')
  const patchRruleIssue = typeof patch.rrule === 'string' && patch.rrule ? rruleProblem(patch.rrule) : null
  if (patchRruleIssue) throw badRequest(patchRruleIssue)
  const scope = typeof patch.scope === 'string' ? patch.scope : 'all'
  const occurrenceStart = typeof patch.occurrenceStart === 'string' ? patch.occurrenceStart : null
  delete patch.scope
  delete patch.occurrenceStart
  const hasField = Object.keys(UPDATABLE).some((field) => field in patch) || 'participantIds' in patch
  if (!hasField) throw badRequest('no updatable fields provided')
  if (!['this', 'following', 'all'].includes(scope)) throw badRequest('scope must be this, following, or all')
  if (occurrenceStart && Number.isNaN(Date.parse(occurrenceStart))) throw badRequest('occurrenceStart must be a valid timestamp')
  if (scope === 'this') {
    const unsupported = SERIES_ONLY_FIELDS.filter((field) => field in patch)
    if (unsupported.length) {
      throw httpError(400, 'scope=this cannot update fields that belong to the recurring series', 'UnsupportedOccurrenceFields', { fields: unsupported })
    }
  }
  let existingGoalId: string | null | undefined
  if (patch.goalStepId != null && patch.goalId === undefined) {
    const current = await query<{ goal_id: string | null }>(
      `select goal_id from events where household_id = $1 and id = $2 and deleted_at is null`,
      [tenant.householdId, id]
    )
    existingGoalId = current.rows[0]?.goal_id
  }
  await assertEventReferences(tenant.householdId, patch, existingGoalId)
  await assertGoalLinkVisible(tenant, id, patch)
  if (scope === 'this' || scope === 'following') {
    if (!occurrenceStart) throw badRequest('occurrenceStart is required for this/following scope')
    if (scope === 'this') {
      if (!(await overrideOccurrence(tenant.householdId, id, occurrenceStart, patch))) throw notFound('recurring event')
      return { ok: true }
    }
    const created = await splitSeries(tenant.householdId, id, occurrenceStart, patch)
    if (!created) throw notFound('recurring event')
    return { event: created }
  }
  const updatePatch = occurrenceStart ? await rebaseAllSeriesTiming(tenant.householdId, id, occurrenceStart, patch) : patch
  if (!updatePatch) throw notFound('recurring event occurrence')
  const event = await updateEvent(tenant.householdId, id, updatePatch)
  if (!event) throw notFound()
  return { event }
}

export function presentEvent(e: EventRow) {
  return {
    id: e.id,
    title: e.title,
    description: e.description ?? null,
    location: e.location,
    startsAt: e.starts_at,
    endsAt: e.ends_at,
    allDay: e.all_day,
    isCountdown: e.is_countdown ?? false,
    personId: e.person_id,
    goalId: e.goal_id ?? null,
    rhythmId: e.rhythm_id ?? null,
    goalStepId: e.goal_step_id ?? null,
    rrule: e.rrule ?? null,
    recurrenceEndAt: e.recurrence_end_at ?? null,
    // The Google calendar this event lives on (its name) + whether it's pushed —
    // drives the detail screen's "Calendar · synced from Google" row.
    calendarName: e.calendar_name ?? null,
    syncState: e.sync_state ?? null,
    origin: e.origin ?? null,
    originRefId: e.origin_ref_id ?? null,
    personName: e.person_name ?? null,
    personColor: e.person_color ?? null,
    personEmoji: e.person_emoji ?? null,
    participants: e.participants ?? [],
    // The series this row belongs to + (for a recurring occurrence) which slot —
    // the handle clients pass back for "edit this occurrence".
    seriesId: e.series_id ?? e.id,
    occurrenceStart: e.occurrence_start ?? null,
  }
}

function localToday(): string {
  return new Date().toISOString().slice(0, 10)
}

export function registerEventRoutes(api: Api): void {
  // Tier 2 capture: events answer /api/capture/{resolve,commit} for reschedule/delete.
  registerEventCaptureTarget()

  api.post('/api/events', tenantRoute(async (tenant, req: Request, res: Response) => {
    const event = await createEventFromInput(tenant, (req.body ?? {}) as Partial<CreateEventInput>)
    return res.status(201).json({ event: presentEvent(event) })
  }))

  // Today's agenda (bucketed by household timezone).
  api.get('/api/events/today', tenantRoute(async (tenant, req: Request) => {
    const dateParam = typeof req.query?.date === 'string' ? req.query.date : ''
    const date = isIsoDate(dateParam) ? dateParam : localToday()
    const events = await todayEvents(tenant.householdId, date, tenant.personId ?? null)
    return { date, events: events.map(presentEvent) }
  }))

  // Events in a date range (Calendar screen).
  api.get('/api/events', tenantRoute(async (tenant, req: Request, res: Response) => {
    const from = typeof req.query?.from === 'string' ? req.query.from : ''
    const to = typeof req.query?.to === 'string' ? req.query.to : ''
    if (!isIsoDate(from) || !isIsoDate(to)) {
      return res.status(400).json({ error: 'BadRequest', message: 'from and to (YYYY-MM-DD) are required' })
    }
    const events = await rangeEvents(tenant.householdId, from, to, tenant.personId ?? null)
    return { from, to, events: events.map(presentEvent) }
  }))

  // A single event with its full detail (rrule, calendar) — the detail screen.
  api.get('/api/events/:id', tenantRoute(async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    if (!isUuid(id)) return res.status(404).json({ error: 'NotFound', message: 'event not found' })
    const event = await getEventById(tenant.householdId, id, tenant.personId ?? null)
    if (!event) return res.status(404).json({ error: 'NotFound', message: 'event not found' })
    return { event: presentEvent(event) }
  }))

  api.patch('/api/events/:id', tenantRoute(async (tenant, req: Request) => {
    const result = await updateEventFromInput(tenant, req.params.id ?? '', { ...((req.body ?? {}) as Record<string, unknown>) })
    return 'event' in result ? { event: presentEvent(result.event) } : result
  }))

  api.delete('/api/events/:id', tenantRoute(async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    if (!isUuid(id) || !(await eventVisibleTo(tenant, id))) return res.status(404).json({ error: 'NotFound', message: 'event not found' })
    const roDelete = await readOnlyOrigin(tenant.householdId, id)
    if (roDelete) {
      return res.status(409).json({
        error: 'ReadOnlyEvent',
        message: 'This event comes from a subscribed calendar feed. Remove the feed to stop showing it.',
        origin: roDelete,
      })
    }
    // Recurrence delete scope via query params (DELETE carries no body).
    const scope = typeof req.query?.scope === 'string' ? req.query.scope : 'all'
    const occurrenceStart = typeof req.query?.occurrenceStart === 'string' ? req.query.occurrenceStart : null
    if (!['this', 'following', 'all'].includes(scope)) {
      return res.status(400).json({ error: 'BadRequest', message: 'scope must be this, following, or all' })
    }
    if (scope === 'this' || scope === 'following') {
      if (!occurrenceStart || Number.isNaN(Date.parse(occurrenceStart))) {
        return res.status(400).json({ error: 'BadRequest', message: 'occurrenceStart is required for this/following scope' })
      }
      const ok =
        scope === 'this'
          ? await overrideOccurrence(tenant.householdId, id, occurrenceStart, {}, { cancel: true })
          : await capSeries(tenant.householdId, id, occurrenceStart)
      if (!ok) return res.status(404).json({ error: 'NotFound', message: 'recurring event not found' })
      return res.status(204).send('')
    }
    const ok = await softDeleteEvent(tenant.householdId, id)
    if (!ok) return res.status(404).json({ error: 'NotFound', message: 'event not found' })
    // Tombstone any occurrences (no-op for a single event).
    await materializeMaster(id)
    return res.status(204).send('')
  }))
}
