// PowerSync upload sink (offline writes). The client writes events locally and
// PowerSync POSTs the queued row ops here; we apply them to Postgres scoped to the
// caller's household and route/push events to Google — mirroring the REST create/
// update/delete paths but keyed on the CLIENT-generated id (so the optimistic
// local row and the replicated server row are the same row, never a duplicate).
//
// Ops are idempotent (upsert on id, idempotent delete) because PowerSync retries a
// transaction until it succeeds. Cross-household writes are silently no-op'd via a
// household guard. Google pushes are best-effort (pushEventNow records push_failed
// and the scheduler retries), so a write succeeds even when Google is unreachable.
import createAPI, { type Request, type Response } from 'lambda-api'
import { query } from '../../platform/db'
import { type Tenant } from '../households/households'
import { tenantRoute } from '../../platform/route-guards'
import { resolveWriteTarget, resolveWriteTargetById, pushEventNow } from '../calendar/calendar-sync.service'
import { recordMatch, WEIGHT } from '../goals/goal-match-memory'
import {
  assertEventReferences, assertEventTimes, updateEvent, softDeleteEvent, readOnlyOrigin, eventHiddenFrom, goalLinkHidden,
  InvalidEventTimesError,
} from '../events/events'
import { assertEventInHousehold, assertPersonInHousehold } from '../../platform/household-refs'

type Api = ReturnType<typeof createAPI>

interface CrudOp {
  op: 'PUT' | 'PATCH' | 'DELETE'
  table: string
  id: string
  data?: Record<string, unknown>
}

const asStr = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : String(v)
const asBool = (v: unknown): boolean => v === true || v === 1 || v === '1'

// events PUT — upsert the client's event row, then route to a calendar + push.
async function applyEventPut(tenant: Tenant, id: string, data: Record<string, unknown>): Promise<void> {
  // A PUT writes the whole row, so both halves are right here — createEvent (which
  // carries the same guard) is not on this path.
  assertEventTimes(asStr(data.starts_at), asStr(data.ends_at), asBool(data.all_day))
  const ins = await query<{ inserted: boolean }>(
    `insert into events
       (id, household_id, title, description, location, starts_at, ends_at, all_day, timezone,
        person_id, goal_id, goal_step_id, rhythm_id, is_countdown, origin, sync_state)
     values ($1,$2,$3,$4,$5,$6,$7,$8,
             coalesce($9, (select timezone from households where id = $2)),
             $10, $11, $12, $13, coalesce($14, false), 'manual', 'local_only')
     on conflict (id) do update set
       title = excluded.title, description = excluded.description, location = excluded.location,
       starts_at = excluded.starts_at, ends_at = excluded.ends_at, all_day = excluded.all_day,
       person_id = excluded.person_id, goal_id = excluded.goal_id, goal_step_id = excluded.goal_step_id,
       -- Kept, never cleared, unlike its neighbours above. A PUT rewrites the whole row,
       -- so any column listed here is one a client can blank simply by not knowing it
       -- exists — and the web bundle ships through a service worker, so "a client on last
       -- week's schema" is routine. Blanking this one has no visible failure: the event
       -- stays, and the rhythm quietly goes back to asking you to book what you booked.
       -- Unlinking is deliberate, so it goes through a PATCH carrying an explicit null.
       rhythm_id = coalesce(excluded.rhythm_id, events.rhythm_id),
       is_countdown = excluded.is_countdown
     where events.household_id = $2
     returning (xmax::text = '0') as inserted`,
    [
      id,
      tenant.householdId,
      asStr(data.title) ?? '(untitled)',
      asStr(data.description),
      asStr(data.location),
      asStr(data.starts_at),
      asStr(data.ends_at),
      asBool(data.all_day),
      asStr(data.timezone),
      asStr(data.person_id),
      asStr(data.goal_id),
      asStr(data.goal_step_id),
      asStr(data.rhythm_id),
      asBool(data.is_countdown),
    ]
  )
  // Teach the household matcher when a goal-linked event is first created here —
  // the kiosk creates through PowerSync, not REST, so without this the learning
  // cache never sees the link. Insert-only (xmax) so PowerSync retries of the same
  // op don't inflate the weight.
  const goalId = asStr(data.goal_id)
  if (ins.rows[0]?.inserted && goalId) {
    await recordMatch(tenant.householdId, asStr(data.title) ?? '', goalId, WEIGHT.human)
  }
  // Pick the destination calendar (explicit choice, else the owner's ★ target).
  const calId = asStr(data.calendar_id)
  const target = calId
    ? await resolveWriteTargetById(tenant.householdId, calId)
    : await resolveWriteTarget(tenant.householdId, asStr(data.person_id))
  if (target) {
    await query(
      // Stamp visibility/owner from the destination calendar (family if it somehow
      // resolves to none), so an offline-authored event on a personal calendar is
      // hidden on the shared kiosk just like a Google one.
      `update events set calendar_id = $2, sync_state = 'pending_push',
              visibility = coalesce((select visibility from calendars where id = $2 and deleted_at is null), 'family'),
              owner_person_id = (select person_id from calendars where id = $2 and deleted_at is null)
        where id = $1 and household_id = $3 and deleted_at is null`,
      [id, target.calendarId, tenant.householdId]
    )
    await pushEventNow(tenant.householdId, id)
  }
}

// events PATCH — reuse the REST update path (handles the Google push) by mapping
// the changed columns to its camelCase patch shape.
async function applyEventPatch(tenant: Tenant, id: string, data: Record<string, unknown>): Promise<void> {
  const patch: Record<string, unknown> = {}
  if ('title' in data) patch.title = asStr(data.title) ?? ''
  if ('description' in data) patch.description = asStr(data.description)
  if ('location' in data) patch.location = asStr(data.location)
  if ('starts_at' in data) patch.startsAt = asStr(data.starts_at)
  if ('ends_at' in data) patch.endsAt = asStr(data.ends_at)
  if ('all_day' in data) patch.allDay = asBool(data.all_day)
  if ('is_countdown' in data) patch.isCountdown = asBool(data.is_countdown)
  if ('person_id' in data) patch.personId = asStr(data.person_id)
  if ('goal_id' in data) patch.goalId = asStr(data.goal_id)
  if ('goal_step_id' in data) patch.goalStepId = asStr(data.goal_step_id)
  // Presence, not truthiness: an explicit null here is the deliberate unlink that the
  // PUT path refuses to infer from an absent column.
  if ('rhythm_id' in data) patch.rhythmId = asStr(data.rhythm_id)
  if (Object.keys(patch).length) await updateEvent(tenant.householdId, id, patch)
}

async function applyParticipantPut(tenant: Tenant, id: string, data: Record<string, unknown>): Promise<void> {
  await query(
    `insert into event_participants (id, household_id, event_id, person_id)
     select $1, $2, $3, $4
      where exists (select 1 from events where id = $3 and household_id = $2)
     on conflict (id) do update set person_id = excluded.person_id, deleted_at = null
       where event_participants.household_id = $2`,
    [id, tenant.householdId, asStr(data.event_id), asStr(data.person_id)]
  )
}

async function participantEventHidden(tenant: Tenant, id: string, eventId: string | null): Promise<boolean> {
  if (eventId && (await eventHiddenFrom(tenant, eventId))) return true
  const { rows } = await query<{ event_id: string }>(
    `select event_id from event_participants where id = $1 and household_id = $2`,
    [id, tenant.householdId]
  )
  return !!rows[0] && (await eventHiddenFrom(tenant, rows[0].event_id))
}

function eventReferenceInput(data: Record<string, unknown>): Record<string, unknown> {
  const input: Record<string, unknown> = {}
  if ('person_id' in data) input.personId = asStr(data.person_id)
  if ('goal_id' in data) input.goalId = asStr(data.goal_id)
  if ('goal_step_id' in data) input.goalStepId = asStr(data.goal_step_id)
  if ('calendar_id' in data) input.calendarId = asStr(data.calendar_id)
  if ('rhythm_id' in data) input.rhythmId = asStr(data.rhythm_id)
  return input
}

// Ops that are dropped rather than refused: another member's personal event (or its
// participants), or a change that would link an event to a goal the caller can't see.
// A 400 would make PowerSync retry the whole batch forever, so these never reach the
// validators below.
async function droppedOp(tenant: Tenant, op: CrudOp): Promise<boolean> {
  const data = op.data ?? {}
  if (op.table === 'events') {
    if (await eventHiddenFrom(tenant, op.id)) return true
    return op.op !== 'DELETE' && (await goalLinkHidden(tenant, op.id, eventReferenceInput(data)))
  }
  if (op.table === 'event_participants') return participantEventHidden(tenant, op.id, asStr(data.event_id))
  return false
}

async function validateOps(tenant: Tenant, ops: CrudOp[], dropped: Set<CrudOp>): Promise<void> {
  for (const op of ops) {
    if (!op || typeof op.id !== 'string' || !op.id) continue
    if (await droppedOp(tenant, op)) { dropped.add(op); continue }
    const data = op.data ?? {}
    if (op.table === 'events' && (op.op === 'PUT' || op.op === 'PATCH')) {
      let existingGoalId: string | null | undefined
      if (op.op === 'PATCH' && 'goal_step_id' in data && !('goal_id' in data)) {
        const current = await query<{ goal_id: string | null }>(
          `select goal_id from events where household_id = $1 and id = $2 and deleted_at is null`,
          [tenant.householdId, op.id]
        )
        existingGoalId = current.rows[0]?.goal_id
      }
      await assertEventReferences(tenant.householdId, eventReferenceInput(data), existingGoalId)
    } else if (op.table === 'event_participants' && (op.op === 'PUT' || op.op === 'PATCH')) {
      const eventId = asStr(data.event_id)
      const personId = asStr(data.person_id)
      if (eventId) await assertEventInHousehold(tenant.householdId, eventId)
      if (personId) await assertPersonInHousehold(tenant.householdId, personId)
    }
  }
}

export function registerPowerSyncCrudRoutes(api: Api): void {
  // PowerSync's connector uploads queued row ops here (see web WaffledConnector).
  api.post('/api/powersync/crud', tenantRoute(async (tenant, req: Request, res: Response) => {
    const ops = (req.body as { ops?: CrudOp[] } | undefined)?.ops
    if (!Array.isArray(ops)) {
      return res.status(400).json({ error: 'BadRequest', message: 'ops[] required' })
    }
    const dropped = new Set<CrudOp>()
    await validateOps(tenant, ops, dropped)
    for (const op of ops) {
      if (!op || typeof op.id !== 'string' || !op.id || dropped.has(op)) continue
      const data = op.data ?? {}
      if (op.table === 'events') {
        // Events mirrored from a subscribed ICS feed are read-only: there is no
        // write-back channel and the next poll restamps them from the feed. The
        // REST routes 409 on this; here the op is DROPPED instead, because
        // PowerSync retries a failed transaction indefinitely and an error would
        // wedge the device's whole upload queue. Same silent-no-op contract as
        // the cross-household guard above; the device's local row is corrected by
        // the next sync down.
        if (op.op !== 'PUT' && (await readOnlyOrigin(tenant.householdId, op.id))) continue
        try {
          if (op.op === 'PUT') await applyEventPut(tenant, op.id, data)
          else if (op.op === 'PATCH') await applyEventPatch(tenant, op.id, data)
          else if (op.op === 'DELETE') await softDeleteEvent(tenant.householdId, op.id)
        } catch (err) {
          // An event that ends before it starts is dropped here for the same reason
          // as a feed-owned one: PowerSync would retry the rejected transaction
          // forever. Only OUR validation error is swallowed — a real failure (a DB
          // outage, a Google push blowing up) must still surface as a 500 and be
          // retried, or the write would be lost.
          if (!(err instanceof InvalidEventTimesError)) throw err
        }
      } else if (op.table === 'event_participants') {
        if (op.op === 'PUT' || op.op === 'PATCH') await applyParticipantPut(tenant, op.id, data)
        else if (op.op === 'DELETE') {
          await query(`delete from event_participants where id = $1 and household_id = $2`, [op.id, tenant.householdId])
        }
      }
      // Unknown tables are ignored — the sync rules never sync them anyway.
    }
    return { applied: ops.length }
  }))
}
