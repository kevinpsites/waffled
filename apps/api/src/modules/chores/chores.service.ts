// Chores domain — data access + business logic. Routes live in chores.routes.ts. Today's
// instances materialize on demand; completion awards stars via the ledger.
import type { QueryResultRow, PoolClient } from 'pg'
import { query, rollback, withTransaction } from '../../platform/db'
import { type Tenant } from '../households/households'
import { getDefaultCurrencyKey } from '../currencies/currencies'
import { getBlobStore, mediaUrl } from '../../platform/storage'
import { badRequest, httpError } from '../../platform/http-error'
import { assertPersonInHousehold } from '../../platform/household-refs'
import { assertNotSelfDealing, requireCapability } from '../../platform/permissions'
import type { ChoreEditScope, ChoreRow, CreateChoreInput, PersonChoreSummary, TodayInstance } from './chores.types'
import { isIsoDate, isUuid } from '../../platform/validate'
import { log } from '../../platform/logger'

// Rewards sub-toggle (settings.chores.rewards) — the spend half of the economy, default on.
export async function getChoreRewardsEnabled(householdId: string): Promise<boolean> {
  const { rows } = await query<{ v: boolean | null }>(
    `select (settings #>> '{chores,rewards}')::boolean as v from households where id = $1`,
    [householdId]
  )
  return rows[0]?.v ?? true
}

export async function setChoreRewardsEnabled(householdId: string, on: boolean): Promise<boolean> {
  await query(
    `update households
        set settings = coalesce(settings, '{}'::jsonb)
                       || jsonb_build_object('chores',
                            coalesce(settings->'chores', '{}'::jsonb)
                            || jsonb_build_object('rewards', $2::boolean))
      where id = $1`,
    [householdId, on]
  )
  return on
}

interface ChoreInstanceRow extends QueryResultRow {
  id: string
  due_on: string | Date
  person_id: string | null
  status: string
  completed_at: Date | null
  reward_currency: string | null
  reward_amount: number | null
  awarded: boolean
  requires_approval: boolean
  requires_photo: boolean
  proof_storage_key: string | null
  proof_content_type: string | null
  had_proof: boolean
  title_snapshot: string
  emoji_snapshot: string | null
  due_time_snapshot: string | null
  rrule_snapshot: string | null
}

// Thrown when a photo-proof chore has no proof image; the route maps it to a 422.
export class ProofRequiredError extends Error {
  constructor() {
    super('a photo is required to complete this chore')
    this.name = 'ProofRequiredError'
  }
}

// Proof keys come from the client, so a key some other row holds (a family photo, a recipe
// image, another chore's proof) is not a chore's to delete. These are every column that
// stores a media key (migrations 0051, 0052, 0079); a new one belongs here too.
async function mediaKeyHeldElsewhere(key: string, exceptInstanceId: string | null): Promise<boolean> {
  const { rowCount } = await query(
    `select 1 from photos where storage_key = $1
     union all select 1 from recipes where storage_key = $1
     union all select 1 from recipe_ingest_photos where storage_key = $1
     union all select 1 from chore_instances where proof_storage_key = $1 and ($2::uuid is null or id <> $2)
     limit 1`,
    [key, exceptInstanceId]
  )
  return !!rowCount
}

// A best-effort proof delete that never throws into the caller. Call it after the instance's
// own column is cleared, so any row still holding the key keeps its blob.
export function deleteProofBlob(key: string | null | undefined): Promise<boolean> {
  if (!key) return Promise.resolve(false)
  return mediaKeyHeldElsewhere(key, null)
    .then(async (held) => {
      if (held) return false
      await getBlobStore().delete(key)
      return true
    })
    .catch((err) => {
      log.warn('chore proof blob delete failed', { key, err })
      return false
    })
}

export const MAX_CHORE_REWARD = 1000

function assertRewardAmount(value: unknown): void {
  if (value == null) return
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_CHORE_REWARD) {
    throw badRequest(`rewardAmount must be a whole number from 0 to ${MAX_CHORE_REWARD}`)
  }
}

// "Today" as a calendar day: household-local when a timezone is given, so chores don't roll
// over at UTC midnight; UTC otherwise.
export function todayDate(tz?: string): string {
  if (!tz) return new Date().toISOString().slice(0, 10)
  const m: Record<string, string> = {}
  for (const p of new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())) m[p.type] = p.value
  return `${m.year}-${m.month}-${m.day}`
}

export async function householdTz(householdId: string): Promise<string> {
  const { rows } = await query<{ timezone: string }>(`select timezone from households where id = $1`, [householdId])
  return rows[0]?.timezone ?? 'UTC'
}

// A valid ?date= within ±31 days of `today`, else today — the bounds keep materializing
// future instances cheap.
const DAY_MS = 86_400_000
export function requestedDate(raw: unknown, today: string): string {
  if (typeof raw !== 'string' || !isIsoDate(raw)) return today
  const diff = Math.round((Date.parse(`${raw}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS)
  if (Number.isNaN(diff) || diff < -31 || diff > 31) return today
  return raw
}

// POST /api/chores and the MCP create_chore tool. Carving the family up takes
// 'chore.manage', but anyone can add a chore that's up-for-grabs or one for themselves.
export async function createChoreFromInput(tenant: Tenant, body: Partial<CreateChoreInput>): Promise<ChoreRow> {
  if (!body.title || !body.title.trim()) throw badRequest('title is required')
  assertRewardAmount(body.rewardAmount)
  if (body.personId != null) {
    if (!isUuid(body.personId)) throw badRequest('valid personId required')
    await assertPersonInHousehold(tenant.householdId, body.personId)
  }
  // A reward is currency, so setting one is a manager's call even on your own chore.
  if ((body.personId != null && body.personId !== tenant.personId) || (body.rewardAmount ?? 0) > 0) {
    await requireCapability(tenant, 'chore.manage')
  }
  return createChore(tenant, { ...body, title: body.title.trim() })
}

export async function createChore(tenant: Tenant, input: CreateChoreInput): Promise<ChoreRow> {
  const currency = input.rewardCurrency?.trim() || (await getDefaultCurrencyKey(tenant.householdId))
  // A blank/absent rrule persists as NULL — a true one-off — rather than being coerced to
  // FREQ=DAILY. One-offs have no scheduled materialization path, so we drop their instance.
  const rrule = input.rrule?.trim() || null
  const { rows } = await query<ChoreRow>(
    `insert into chores
       (household_id, title, emoji, person_id, rrule, reward_currency, reward_amount, due_time, requires_approval, requires_photo, rollover)
     values ($1, $2, $3, $4, $5, $6, coalesce($7,0), $8, $9, $10, $11)
     returning *`,
    [
      tenant.householdId,
      input.title,
      input.emoji ?? null,
      input.personId ?? null,
      rrule,
      currency,
      input.rewardAmount ?? 0,
      input.dueTime ?? null,
      input.requiresApproval ?? false,
      input.requiresPhoto ?? false,
      input.rollover ?? true,
    ]
  )
  const chore = rows[0]

  // One-off: materialize exactly ONE instance on the requested due date. Snapshot columns
  // mirror the recurring INSERT; the unique (chore_id, due_on) index guards a double-create.
  if (chore.rrule == null) {
    const dueOn = input.dueOn?.trim() || todayDate(await householdTz(tenant.householdId))
    await query(
      `insert into chore_instances
         (household_id, chore_id, person_id, due_on, reward_currency, reward_amount,
          requires_approval, requires_photo, title_snapshot, emoji_snapshot,
          due_time_snapshot, rrule_snapshot)
       select household_id, id, person_id, $2::date, reward_currency, reward_amount,
              requires_approval, requires_photo, title, emoji, due_time, rrule
         from chores where id = $1
       on conflict (chore_id, due_on) do nothing`,
      [chore.id, dueOn]
    )
  }
  return chore
}

const WEEKDAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

// Materialize today's instances (idempotent): DAILY always, WEEKLY when today's weekday is
// in the rrule's BYDAY list — day codes are distinct 2-letter tokens, so a substring match is safe.
export async function ensureTodayInstances(householdId: string, dueOn: string): Promise<void> {
  const dow = WEEKDAY_CODES[new Date(dueOn + 'T00:00:00').getDay()]
  await query(
    `insert into chore_instances
       (household_id, chore_id, person_id, due_on, reward_currency, reward_amount,
        requires_approval, requires_photo, title_snapshot, emoji_snapshot,
        due_time_snapshot, rrule_snapshot)
     select household_id, id, person_id, $2::date, reward_currency, reward_amount,
            requires_approval, requires_photo, title, emoji, due_time, rrule
       from chores
      where household_id = $1 and is_active and deleted_at is null and rrule is not null
        and (recurrence_start_on is null or recurrence_start_on <= $2::date)
        and (recurrence_end_at is null or recurrence_end_at::date >= $2::date)
        and (
          rrule ilike '%FREQ=DAILY%'
          or (rrule ilike '%FREQ=WEEKLY%' and rrule ~ ('BYDAY=[A-Z,]*' || $3))
        )
     on conflict (chore_id, due_on) do nothing`,
    [householdId, dueOn, dow]
  )
}

// Claim an up-for-grabs instance — only if still unclaimed, so two kids can't grab one.
export async function claimInstance(tenant: Tenant, id: string, personId: string): Promise<ChoreInstanceRow | null> {
  const { rows } = await query<ChoreInstanceRow>(
    `update chore_instances set person_id=$3
       where household_id=$1 and id=$2 and person_id is null and deleted_at is null
       returning *`,
    [tenant.householdId, id, personId]
  )
  return rows[0] ?? null
}

// Move an instance to another person, or back to up-for-grabs. Unlike claimInstance it
// doesn't require it to be unassigned; status/awarded are untouched.
export async function setInstanceAssignee(
  tenant: Tenant,
  id: string,
  personId: string | null
): Promise<ChoreInstanceRow | null> {
  const { rows } = await query<ChoreInstanceRow>(
    `update chore_instances set person_id=$3
       where household_id=$1 and id=$2 and deleted_at is null
       returning *`,
    [tenant.householdId, id, personId]
  )
  return rows[0] ?? null
}

interface SummaryRow extends QueryResultRow {
  id: string
  name: string
  avatar_emoji: string | null
  color_hex: string | null
  member_type: string
  is_admin: boolean
  total: string
  done: string
  stars: string
}

// Per-person done/total for the day + balance in the default currency (the kiosk rings).
export async function todaySummary(householdId: string, dueOn: string, tz = 'UTC'): Promise<PersonChoreSummary[]> {
  const defaultCurrency = await getDefaultCurrencyKey(householdId)
  const { rows } = await query<SummaryRow>(
    `select p.id, p.name, p.avatar_emoji, p.color_hex, p.member_type, p.is_admin,
            count(c.id) as total,
            count(c.id) filter (where ci.status = 'done') as done,
            coalesce(b.balance, 0) as stars
       from persons p
       left join chore_instances ci
         on ci.person_id = p.id and ci.household_id = $1 and ci.deleted_at is null
       left join chores c
         on c.id = ci.chore_id
         and (c.deleted_at is null or ci.status in ('done', 'awaiting'))
         and (ci.due_on = $2::date
              or (ci.due_on < $2::date and ci.status = 'pending' and c.rrule is null and c.rollover)
              or (ci.due_on > $2::date and ci.status = 'pending' and c.rrule is null
                  and (ci.created_at at time zone $4)::date <= $2::date))
       -- v_person_balances groups by household too: joining on person_id alone would
       -- pick up (and duplicate) a balance another household wrote for this person.
       left join v_person_balances b
         on b.person_id = p.id and b.household_id = $1 and b.currency = $3
      where p.household_id = $1 and p.deleted_at is null
      group by p.id, b.balance
      order by p.sort_order, p.created_at`,
    [householdId, dueOn, defaultCurrency, tz]
  )
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    avatarEmoji: r.avatar_emoji,
    colorHex: r.color_hex,
    memberType: r.member_type,
    isAdmin: r.is_admin,
    total: Number(r.total),
    done: Number(r.done),
    stars: Number(r.stars),
  }))
}

// Unassigned pending instances someone can claim, kept separate from the person summaries
// so consumers never mistake this bucket for a household member.
export async function upForGrabsCount(householdId: string, dueOn: string, tz = 'UTC'): Promise<number> {
  const { rows } = await query<{ total: string }>(
    `select count(*) as total
       from chore_instances ci
       join chores c on c.id = ci.chore_id and c.deleted_at is null
      where ci.household_id = $1
        and ci.person_id is null
        and ci.status = 'pending'
        and ci.deleted_at is null
        and (ci.due_on = $2::date
             or (ci.due_on < $2::date and c.rrule is null and c.rollover)
             or (ci.due_on > $2::date and c.rrule is null
                 and (ci.created_at at time zone $3)::date <= $2::date))`,
    [householdId, dueOn, tz]
  )
  return Number(rows[0]?.total ?? 0)
}

// Per-chore streak: consecutive days (ending today if done, else yesterday). Day-based, so
// exact for daily chores and an approximation for weekly ones.
async function streaksByChore(householdId: string, dueOn: string): Promise<Map<string, number>> {
  const { rows } = await query<{ chore_id: string; due_on: string }>(
    `select chore_id, due_on::text from chore_instances
       where household_id=$1 and status='done' and deleted_at is null
         and due_on > ($2::date - 60) and due_on <= $2::date`,
    [householdId, dueOn]
  )
  const doneByChore = new Map<string, Set<string>>()
  for (const r of rows) {
    if (!doneByChore.has(r.chore_id)) doneByChore.set(r.chore_id, new Set())
    doneByChore.get(r.chore_id)!.add(r.due_on.slice(0, 10))
  }
  const dayMs = 86_400_000
  const out = new Map<string, number>()
  for (const [choreId, days] of doneByChore) {
    // start at today if it's done, else yesterday, then walk back while done.
    let cursor = new Date(dueOn + 'T00:00:00')
    if (!days.has(dueOn)) cursor = new Date(cursor.getTime() - dayMs)
    let streak = 0
    while (days.has(cursor.toISOString().slice(0, 10))) {
      streak++
      cursor = new Date(cursor.getTime() - dayMs)
    }
    out.set(choreId, streak)
  }
  return out
}

// `opts.streaks: false` skips the ~60-day scan for callers that never show streaks.
export async function listTodayInstances(
  householdId: string,
  dueOn: string,
  tz = 'UTC',
  opts?: { streaks?: boolean; personId?: string }
): Promise<TodayInstance[]> {
  const { rows } = await query<QueryResultRow>(
    `select ci.id, ci.status, ci.reward_amount, ci.reward_currency, ci.person_id, ci.requires_approval,
            ci.requires_photo, ci.proof_storage_key, ci.had_proof, ci.due_on::text as due_on,
            c.id as chore_id, ci.title_snapshot as chore_title, ci.emoji_snapshot as emoji,
            ci.rrule_snapshot as rrule, ci.due_time_snapshot::text as due_time,
            p.name as person_name, p.avatar_emoji, p.color_hex
       from chore_instances ci
       join chores c on c.id = ci.chore_id
       left join persons p on p.id = ci.person_id
      where ci.household_id = $1 and ci.deleted_at is null
        and (c.deleted_at is null or ci.status in ('done', 'awaiting'))
        and (ci.due_on = $2::date
             or (ci.due_on < $2::date and ci.status = 'pending' and c.rrule is null and c.rollover)
             or (ci.due_on > $2::date and ci.status = 'pending' and c.rrule is null
                 and (ci.created_at at time zone $3)::date <= $2::date))
        and ($4::uuid is null or ci.person_id = $4::uuid)
      order by p.sort_order nulls last, ci.due_time_snapshot nulls last, ci.title_snapshot`,
    [householdId, dueOn, tz, opts?.personId ?? null]
  )
  const streaks = opts?.streaks === false ? new Map<string, number>() : await streaksByChore(householdId, dueOn)
  return rows.map((r) => ({
    id: r.id,
    choreId: r.chore_id,
    choreTitle: r.chore_title,
    emoji: r.emoji,
    personId: r.person_id,
    personName: r.person_name,
    personAvatar: r.avatar_emoji,
    personColor: r.color_hex,
    dueOn: r.due_on,
    dueTime: r.due_time ? String(r.due_time).slice(0, 5) : null,
    status: r.status,
    rewardAmount: r.reward_amount,
    rewardCurrency: r.reward_currency,
    rrule: r.rrule,
    requiresApproval: r.requires_approval,
    requiresPhoto: r.requires_photo,
    proofUrl: mediaUrl(r.proof_storage_key),
    hadProof: r.had_proof,
    streak: streaks.get(r.chore_id) ?? 0,
  }))
}

// All instances awaiting a parent's OK, across every date. Same shape as listTodayInstances.
export async function listAwaitingInstances(householdId: string): Promise<TodayInstance[]> {
  const { rows } = await query<QueryResultRow>(
    `select ci.id, ci.status, ci.reward_amount, ci.reward_currency, ci.person_id, ci.requires_approval,
            ci.requires_photo, ci.proof_storage_key, ci.had_proof, ci.due_on::text as due_on,
            c.id as chore_id, ci.title_snapshot as chore_title, ci.emoji_snapshot as emoji,
            ci.rrule_snapshot as rrule, ci.due_time_snapshot::text as due_time,
            p.name as person_name, p.avatar_emoji, p.color_hex
       from chore_instances ci
       join chores c on c.id = ci.chore_id
       left join persons p on p.id = ci.person_id
      where ci.household_id = $1 and ci.status = 'awaiting' and ci.deleted_at is null
      order by ci.due_on desc, p.sort_order nulls last, ci.title_snapshot`,
    [householdId]
  )
  return rows.map((r) => ({
    id: r.id,
    choreId: r.chore_id,
    choreTitle: r.chore_title,
    emoji: r.emoji,
    personId: r.person_id,
    personName: r.person_name,
    personAvatar: r.avatar_emoji,
    personColor: r.color_hex,
    dueOn: r.due_on,
    dueTime: r.due_time ? String(r.due_time).slice(0, 5) : null,
    status: r.status,
    rewardAmount: r.reward_amount,
    rewardCurrency: r.reward_currency,
    rrule: r.rrule,
    requiresApproval: r.requires_approval,
    requiresPhoto: r.requires_photo,
    proofUrl: mediaUrl(r.proof_storage_key),
    hadProof: r.had_proof,
    streak: 0,
  }))
}

export const UPDATABLE_CHORE: Record<string, string> = {
  title: 'title',
  emoji: 'emoji',
  personId: 'person_id',
  rewardAmount: 'reward_amount',
  rewardCurrency: 'reward_currency',
  dueTime: 'due_time',
  isActive: 'is_active',
  rrule: 'rrule',
  requiresApproval: 'requires_approval',
  requiresPhoto: 'requires_photo',
  rollover: 'rollover',
}

// WHAT `PATCH /api/chores/:id` ACCEPTS — the template columns above, plus `dueOn`.
//
// `dueOn` is not a chore column (a one-off's day lives on its instance), so it is absent
// from `UPDATABLE_CHORE` and a route gating on that map alone refuses a `dueOn`-only patch.
// One exported list, so the gate and the implementation cannot drift.
export const PATCHABLE_CHORE_FIELDS: string[] = [...Object.keys(UPDATABLE_CHORE), 'dueOn']

const INSTANCE_PATCH: Record<string, string> = {
  title: 'title_snapshot',
  emoji: 'emoji_snapshot',
  personId: 'person_id',
  rewardAmount: 'reward_amount',
  rewardCurrency: 'reward_currency',
  dueTime: 'due_time_snapshot',
  requiresApproval: 'requires_approval',
  requiresPhoto: 'requires_photo',
}

export class ChoreScopeError extends Error {
  constructor(message: string, readonly statusCode: 400 | 409 = 400) {
    super(message)
    this.name = 'ChoreScopeError'
  }
}

function assignments(
  patch: Record<string, unknown>,
  fields: Record<string, string>,
  start = 1
): { sql: string[]; values: unknown[]; next: number } {
  const sql: string[] = []
  const values: unknown[] = []
  let next = start
  for (const [field, column] of Object.entries(fields)) {
    if (field in patch && patch[field] !== undefined) {
      sql.push(`${column} = $${next++}`)
      values.push(patch[field])
    }
  }
  return { sql, values, next }
}

async function lockedInstance(
  client: PoolClient,
  householdId: string,
  choreId: string,
  instanceId: string | undefined
): Promise<ChoreInstanceRow> {
  if (!instanceId) throw new ChoreScopeError('instanceId is required for this edit scope')
  const { rows } = await client.query<ChoreInstanceRow>(
    `select * from chore_instances
      where household_id = $1 and chore_id = $2 and id = $3 and deleted_at is null
      for update`,
    [householdId, choreId, instanceId]
  )
  if (!rows[0]) throw new ChoreScopeError('chore occurrence not found', 409)
  return rows[0]
}

function requireMutableInstance(instance: ChoreInstanceRow): void {
  if (instance.status !== 'pending') {
    throw new ChoreScopeError('completed and awaiting-approval chores are immutable history', 409)
  }
}

function instanceDate(instance: ChoreInstanceRow): string {
  return instance.due_on instanceof Date
    ? instance.due_on.toISOString().slice(0, 10)
    : instance.due_on.slice(0, 10)
}

/// The chore row as it stands, for paths with nothing to write to it.
async function readChore(
  client: PoolClient,
  householdId: string,
  id: string
): Promise<ChoreRow | null> {
  const { rows } = await client.query<ChoreRow>(
    `select * from chores where household_id = $1 and id = $2 and deleted_at is null`,
    [householdId, id]
  )
  return rows[0] ?? null
}

async function updateTemplate(
  client: PoolClient,
  householdId: string,
  id: string,
  patch: Record<string, unknown>
): Promise<ChoreRow | null> {
  const set = assignments(patch, UPDATABLE_CHORE)
  if (!set.sql.length) return null
  const { rows } = await client.query<ChoreRow>(
    `update chores set ${set.sql.join(', ')}
      where household_id = $${set.next} and id = $${set.next + 1} and deleted_at is null
      returning *`,
    [...set.values, householdId, id]
  )
  return rows[0] ?? null
}

async function updatePendingSnapshots(
  client: PoolClient,
  householdId: string,
  choreId: string,
  patch: Record<string, unknown>,
  fromDate?: string
): Promise<void> {
  const set = assignments(patch, INSTANCE_PATCH)
  if ('rrule' in patch && patch.rrule !== undefined) {
    set.sql.push(`rrule_snapshot = $${set.next++}`)
    set.values.push(patch.rrule)
  }
  if (!set.sql.length) return
  const dateClause = fromDate
    ? `and ci.due_on >= $${set.next + 2}::date`
    : `and ci.due_on >= (now() at time zone h.timezone)::date`
  const values = [...set.values, householdId, choreId]
  if (fromDate) values.push(fromDate)
  await client.query(
    `update chore_instances ci
        set ${set.sql.join(', ')}
       from households h
      where ci.household_id = h.id
        and ci.household_id = $${set.next}
        and ci.chore_id = $${set.next + 1}
        and ci.deleted_at is null
        and ci.status = 'pending'
        ${dateClause}`,
    values
  )
}

async function insertOneOffInstance(
  client: PoolClient,
  choreId: string,
  dueOn: string
): Promise<void> {
  await client.query(
    `insert into chore_instances
       (household_id, chore_id, person_id, due_on, reward_currency, reward_amount,
        requires_approval, requires_photo, title_snapshot, emoji_snapshot,
        due_time_snapshot, rrule_snapshot)
     select household_id, id, person_id, $2::date, reward_currency, reward_amount,
            requires_approval, requires_photo, title, emoji, due_time, rrule
       from chores where id = $1
     on conflict (chore_id, due_on) do nothing`,
    [choreId, dueOn]
  )
}

export async function updateChore(
  householdId: string,
  id: string,
  patch: Record<string, unknown>,
  scope: ChoreEditScope = 'all',
  instanceId?: string
): Promise<ChoreRow | null> {
  return withTransaction(async (client) => {
    const currentResult = await client.query<ChoreRow>(
      `select * from chores where household_id = $1 and id = $2 and deleted_at is null for update`,
      [householdId, id]
    )
    const current = currentResult.rows[0]
    if (!current) return rollback(null)

    if (scope === 'this') {
      const instance = await lockedInstance(client, householdId, id, instanceId)
      requireMutableInstance(instance)
      if ('rrule' in patch && patch.rrule !== instance.rrule_snapshot) {
        throw new ChoreScopeError('repeat changes must apply to this and future chores or the entire series')
      }
      const set = assignments(patch, INSTANCE_PATCH)
      if (!set.sql.length) throw new ChoreScopeError('no occurrence fields provided')
      await client.query(
        `update chore_instances set ${set.sql.join(', ')} where id = $${set.next}`,
        [...set.values, instance.id]
      )
      return current
    }

    if (scope === 'following') {
      if (!current.rrule) throw new ChoreScopeError('a one-off chore has no following occurrences')
      const instance = await lockedInstance(client, householdId, id, instanceId)
      const dueOn = instanceDate(instance)

      await client.query(
        `update chores set recurrence_end_at = ($1::date - 1)::timestamptz where id = $2`,
        [dueOn, current.id]
      )
      const split = await client.query<ChoreRow>(
        `insert into chores
           (household_id, title, emoji, person_id, rrule, recurrence_start_on,
            recurrence_end_at, reward_currency, reward_amount, due_time,
            requires_approval, requires_photo, rollover, is_active, show_on_kiosk)
         select household_id, title, emoji, person_id, rrule, $2::date,
                $3::timestamptz, reward_currency, reward_amount, due_time,
                requires_approval, requires_photo, rollover, is_active, show_on_kiosk
           from chores where id = $1
         returning *`,
        [current.id, dueOn, current.recurrence_end_at]
      )
      const newId = split.rows[0].id
      // A dueOn-ONLY patch touches no chore COLUMN, so `updateTemplate` returns null for it.
      // That is not "nothing to update" — the dueOn handling below IS the update.
      const updated = (await updateTemplate(client, householdId, newId, patch))
        ?? (('dueOn' in patch) ? await readChore(client, householdId, newId) : null)
      if (!updated) throw new ChoreScopeError('no updatable fields provided')

      const repeatChanged = 'rrule' in patch && patch.rrule !== current.rrule
      await client.query(
        `update chore_instances
            set chore_id = $1
          where household_id = $2 and chore_id = $3 and due_on >= $4::date
            and deleted_at is null and status <> 'pending'`,
        [newId, householdId, current.id, dueOn]
      )
      if (repeatChanged) {
        await client.query(
          `update chore_instances set deleted_at = now()
            where household_id = $1 and chore_id = $2 and due_on >= $3::date
              and deleted_at is null and status = 'pending'`,
          [householdId, current.id, dueOn]
        )
        if (updated.rrule === null) {
          const oneOffDate = typeof patch.dueOn === 'string' && patch.dueOn ? patch.dueOn : dueOn
          await insertOneOffInstance(client, newId, oneOffDate)
        }
      } else {
        await client.query(
          `update chore_instances set chore_id = $1
            where household_id = $2 and chore_id = $3 and due_on >= $4::date
              and deleted_at is null and status = 'pending'`,
          [newId, householdId, current.id, dueOn]
        )
        await updatePendingSnapshots(client, householdId, newId, patch, dueOn)
      }
      return updated
    }

    // A dueOn-ONLY patch is still an update — see the note above `UPDATABLE_CHORE_PATCH`.
    const updated = (await updateTemplate(client, householdId, id, patch))
      ?? (('dueOn' in patch) ? await readChore(client, householdId, id) : null)
    if (!updated) throw new ChoreScopeError('no updatable fields provided')
    const repeatChanged = 'rrule' in patch && patch.rrule !== current.rrule
    const fallbackDate = instanceId
      ? instanceDate(await lockedInstance(client, householdId, id, instanceId))
      : todayDate(await householdTz(householdId))
    if (repeatChanged) {
      await client.query(
        `delete from chore_instances ci
          using households h
         where ci.household_id = h.id and ci.household_id = $1 and ci.chore_id = $2
           and ci.deleted_at is null and ci.status = 'pending'
           and ci.due_on >= (now() at time zone h.timezone)::date`,
        [householdId, id]
      )
      if (updated.rrule === null) {
        const oneOffDate = typeof patch.dueOn === 'string' && patch.dueOn ? patch.dueOn : fallbackDate
        await insertOneOffInstance(client, id, oneOffDate)
      }
    } else {
      await updatePendingSnapshots(client, householdId, id, patch)
    }
    if (updated.rrule === null && typeof patch.dueOn === 'string' && patch.dueOn.trim()) {
      await client.query(
        `update chore_instances set due_on = $1
          where household_id = $2 and chore_id = $3 and deleted_at is null and status = 'pending'`,
        [patch.dueOn.trim(), householdId, id]
      )
    }
    return updated
  })
}

export async function getChore(householdId: string, id: string): Promise<ChoreRow | null> {
  const { rows } = await query<ChoreRow>(
    `select * from chores where household_id = $1 and id = $2 and deleted_at is null`,
    [householdId, id]
  )
  return rows[0] ?? null
}

// One occurrence's own (snapshotted) fields, as a scope 'this' edit leaves them.
export async function getOccurrence(householdId: string, choreId: string, instanceId: string) {
  const { rows } = await query<{ id: string; title: string; emoji: string | null; personId: string | null; dueOn: string; dueTime: string | null; rewardAmount: number | null }>(
    `select id, title_snapshot as title, emoji_snapshot as emoji, person_id as "personId",
            to_char(due_on, 'YYYY-MM-DD') as "dueOn", due_time_snapshot as "dueTime", reward_amount as "rewardAmount"
       from chore_instances
      where household_id = $1 and chore_id = $2 and id = $3 and deleted_at is null`,
    [householdId, choreId, instanceId]
  )
  return rows[0] ?? null
}

const CHORE_EDIT_SCOPES: readonly ChoreEditScope[] = ['this', 'following', 'all']

// The whole PATCH /api/chores/:id contract (permission, scope, validation), shared with the
// MCP update_chore tool. `body` is the request body: patch fields plus `scope` / `instanceId`.
export async function updateChoreFromInput(tenant: Tenant, id: string, body: Record<string, unknown>): Promise<ChoreRow> {
  await requireCapability(tenant, 'chore.manage')
  if (!isUuid(id)) throw httpError(404, 'chore not found', 'NotFound')
  const { scope: rawScope, instanceId: rawInstanceId, ...patch } = body
  const scope = (rawScope ?? 'all') as ChoreEditScope
  if (!CHORE_EDIT_SCOPES.includes(scope)) throw badRequest('scope must be this, following, or all')
  const instanceId = typeof rawInstanceId === 'string' ? rawInstanceId : undefined
  if (scope !== 'all' && (!instanceId || !isUuid(instanceId))) throw badRequest('valid instanceId required for this scope')

  assertRewardAmount(patch.rewardAmount)
  if (typeof patch.title === 'string') {
    if (!patch.title.trim()) throw badRequest('title cannot be empty')
    patch.title = patch.title.trim()
  }
  if (patch.personId != null) {
    if (typeof patch.personId !== 'string' || !isUuid(patch.personId)) throw badRequest('valid personId required')
    await assertPersonInHousehold(tenant.householdId, patch.personId)
  }
  if (patch.dueOn != null && patch.dueOn !== '') {
    if (typeof patch.dueOn !== 'string' || !isIsoDate(patch.dueOn)) throw badRequest('dueOn must be a real YYYY-MM-DD date')
  }
  if (!PATCHABLE_CHORE_FIELDS.some((field) => field in patch)) throw badRequest('no updatable fields provided')

  let updated: ChoreRow | null
  try {
    updated = await updateChore(tenant.householdId, id, patch, scope, instanceId)
  } catch (error) {
    if (error instanceof ChoreScopeError) {
      throw httpError(error.statusCode, error.message, error.statusCode === 409 ? 'Conflict' : 'BadRequest')
    }
    throw error
  }
  if (!updated) throw httpError(404, 'chore not found', 'NotFound')
  return updated
}

export async function softDeleteChore(
  householdId: string,
  id: string,
  scope: ChoreEditScope = 'all',
  instanceId?: string
): Promise<boolean> {
  return withTransaction(async (client) => {
    const current = await client.query<ChoreRow>(
      `select * from chores where household_id = $1 and id = $2 and deleted_at is null for update`,
      [householdId, id]
    )
    if (!current.rows[0]) return rollback(false)

    if (scope === 'this') {
      const instance = await lockedInstance(client, householdId, id, instanceId)
      requireMutableInstance(instance)
      await client.query(`update chore_instances set deleted_at = now() where id = $1`, [instance.id])
    } else if (scope === 'following') {
      if (!current.rows[0].rrule) throw new ChoreScopeError('a one-off chore has no following occurrences')
      const instance = await lockedInstance(client, householdId, id, instanceId)
      const dueOn = instanceDate(instance)
      await client.query(
        `update chores set recurrence_end_at = ($1::date - 1)::timestamptz where id = $2`,
        [dueOn, id]
      )
      await client.query(
        `update chore_instances set deleted_at = now()
          where household_id = $1 and chore_id = $2 and due_on >= $3::date
            and deleted_at is null and status = 'pending'`,
        [householdId, id, dueOn]
      )
    } else {
      await client.query(`update chores set deleted_at = now() where id = $1`, [id])
      await client.query(
        `update chore_instances set deleted_at = now()
          where household_id = $1 and chore_id = $2 and deleted_at is null and status = 'pending'`,
        [householdId, id]
      )
    }
    return true
  })
}

export function presentInstance(i: ChoreInstanceRow) {
  return {
    id: i.id,
    personId: i.person_id,
    status: i.status,
    completedAt: i.completed_at,
    rewardAmount: i.reward_amount,
    awarded: i.awarded,
    requiresPhoto: i.requires_photo,
    proofUrl: mediaUrl(i.proof_storage_key),
    hadProof: i.had_proof,
  }
}

// Award a chore's stars once (one positive ledger entry + the awarded flag).
async function awardStars(client: PoolClient, tenant: Tenant, inst: ChoreInstanceRow, id: string): Promise<boolean> {
  if (inst.awarded || !inst.reward_amount || !inst.person_id) return false
  await client.query(
    `insert into ledger_entries (household_id, person_id, currency, amount, reason, ref_type, ref_id, created_by)
     values ($1,$2,$3,$4,'chore_completed','chore_instance',$5,$6)`,
    [tenant.householdId, inst.person_id, inst.reward_currency ?? 'stars', inst.reward_amount, id, tenant.personId]
  )
  await client.query(`update chore_instances set awarded=true where id=$1`, [id])
  return true
}

// Mark done + award stars. A chore needing a parent's OK parks in 'awaiting'; one needing a
// photo proof requires a blob `key` or raises ProofRequiredError. Idempotent.
export async function completeInstance(
  tenant: Tenant,
  id: string,
  proof?: { storageKey?: string | null; contentType?: string | null }
): Promise<ChoreInstanceRow | null> {
  return withTransaction(async (client) => {
    const cur = await client.query<ChoreInstanceRow>(
      `select * from chore_instances where household_id=$1 and id=$2 and deleted_at is null for update`,
      [tenant.householdId, id]
    )
    const inst = cur.rows[0]
    if (!inst) {
      return rollback(null)
    }
    if (inst.status === 'done' || inst.status === 'awaiting') {
      return inst
    }
    const newKey = proof?.storageKey?.trim() || null
    if (inst.requires_photo && !newKey && !inst.proof_storage_key) {
      throw new ProofRequiredError()
    }
    if (newKey && (await mediaKeyHeldElsewhere(newKey, id))) throw badRequest('invalid proof image key')
    const nextStatus = inst.requires_approval ? 'awaiting' : 'done'
    const upd = await client.query<ChoreInstanceRow>(
      `update chore_instances
          set status=$2, completed_by=$1, completed_at=now(),
              proof_storage_key=coalesce($4, proof_storage_key),
              proof_content_type=coalesce($5, proof_content_type),
              had_proof=(had_proof or $4 is not null)
        where id=$3 returning *`,
      [tenant.personId, nextStatus, id, newKey, proof?.contentType?.trim() || null]
    )
    const updated = upd.rows[0]
    if (nextStatus === 'done' && (await awardStars(client, tenant, updated, id))) updated.awarded = true
    return updated
  })
}

// Parent approves an 'awaiting' instance → 'done' + award. Idempotent on 'done'.
// onlyAwaiting (the MCP tool) refuses any other status, so an agent can't skip a submission.
export async function approveInstance(tenant: Tenant, id: string, opts: { onlyAwaiting?: boolean } = {}): Promise<ChoreInstanceRow | null> {
  return withTransaction(async (client) => {
    const cur = await client.query<ChoreInstanceRow>(
      `select * from chore_instances where household_id=$1 and id=$2 and deleted_at is null for update`,
      [tenant.householdId, id]
    )
    const inst = cur.rows[0]
    if (!inst) return rollback(null)
    if (opts.onlyAwaiting && inst.status !== 'awaiting') {
      throw httpError(409, `this chore is ${inst.status}, not awaiting approval`, 'Conflict')
    }
    if (inst.status === 'done') return inst
    assertNotSelfDealing(tenant, inst.person_id ?? inst.completed_by ?? '', 'approve a chore for')
    const upd = await client.query<ChoreInstanceRow>(
      `update chore_instances set status='done', completed_at=coalesce(completed_at, now()) where id=$1 returning *`,
      [id]
    )
    const updated = upd.rows[0]
    if (await awardStars(client, tenant, updated, id)) updated.awarded = true
    return updated
  })
}

// Parent rejects an 'awaiting' instance → back to 'pending'; any proof photo is cleared.
export async function rejectInstance(tenant: Tenant, id: string): Promise<ChoreInstanceRow | null> {
  const prev = await query<{ proof_storage_key: string | null }>(
    `select proof_storage_key from chore_instances
       where household_id=$1 and id=$2 and status='awaiting' and deleted_at is null`,
    [tenant.householdId, id]
  )
  const { rows } = await query<ChoreInstanceRow>(
    `update chore_instances set status='pending', completed_by=null, completed_at=null,
         proof_storage_key=null, proof_content_type=null, had_proof=false
       where household_id=$1 and id=$2 and status='awaiting' and deleted_at is null
       returning *`,
    [tenant.householdId, id]
  )
  if (rows[0]) void deleteProofBlob(prev.rows[0]?.proof_storage_key)
  return rows[0] ?? null
}

// Undo for a member: only the chore's own person (or, up for grabs, who completed it), or chore.approve. Checked
// before uncompleteInstance's transaction, since the capability read takes its own connection.
export async function uncompleteInstanceAs(tenant: Tenant, id: string): Promise<ChoreInstanceRow | null> {
  const { rows } = await query<{ person_id: string | null; completed_by: string | null }>(
    `select person_id, completed_by from chore_instances where household_id=$1 and id=$2 and deleted_at is null`,
    [tenant.householdId, id]
  )
  if (!rows[0]) return null
  // An up-for-grabs chore has no person; whoever completed it owns the undo.
  const owner = rows[0].person_id ?? rows[0].completed_by
  if (owner !== tenant.personId) await requireCapability(tenant, 'chore.approve')
  return uncompleteInstance(tenant, id)
}

// Revert to pending; if stars were awarded, write a reversing ledger entry.
export async function uncompleteInstance(tenant: Tenant, id: string): Promise<ChoreInstanceRow | null> {
  let proofToDelete: string | null = null
  const result = await withTransaction(async (client) => {
    const cur = await client.query<ChoreInstanceRow>(
      `select * from chore_instances where household_id=$1 and id=$2 and deleted_at is null for update`,
      [tenant.householdId, id]
    )
    const inst = cur.rows[0]
    if (!inst) {
      return rollback(null)
    }
    const upd = await client.query<ChoreInstanceRow>(
      `update chore_instances set status='pending', completed_by=null, completed_at=null,
           proof_storage_key=null, proof_content_type=null, had_proof=false where id=$1 returning *`,
      [id]
    )
    const updated = upd.rows[0]
    proofToDelete = inst.proof_storage_key
    if (inst.awarded && inst.reward_amount && inst.person_id) {
      await client.query(
        `insert into ledger_entries (household_id, person_id, currency, amount, reason, ref_type, ref_id, created_by)
         values ($1,$2,$3,$4,'chore_uncompleted','chore_instance',$5,$6)`,
        [
          tenant.householdId,
          inst.person_id,
          inst.reward_currency ?? 'stars',
          -inst.reward_amount,
          id,
          tenant.personId,
        ]
      )
      await client.query(`update chore_instances set awarded=false where id=$1`, [id])
      updated.awarded = false
    }
    return updated
  })
  // After commit, so the held-elsewhere check no longer sees this instance's own key.
  if (result) void deleteProofBlob(proofToDelete)
  return result
}

export function presentChore(c: ChoreRow) {
  return {
    id: c.id,
    title: c.title,
    emoji: c.emoji,
    personId: c.person_id,
    rrule: c.rrule,
    rewardCurrency: c.reward_currency,
    rewardAmount: c.reward_amount,
    dueTime: c.due_time,
    isActive: c.is_active,
    requiresApproval: (c as { requires_approval?: boolean }).requires_approval ?? false,
    requiresPhoto: (c as { requires_photo?: boolean }).requires_photo ?? false,
    rollover: (c as { rollover?: boolean }).rollover ?? true,
  }
}

// ── Stored proof photos (Settings → review/manage) ───────────────────────────
// The currently-kept proof photos, scoped to settled ('done') instances — awaiting proofs
// go through approve/reject.
export interface StoredProof {
  instanceId: string
  choreTitle: string
  emoji: string | null
  personName: string | null
  personAvatar: string | null
  personColor: string | null
  proofUrl: string | null
  completedAt: Date | null
}

export async function listStoredProofs(householdId: string): Promise<StoredProof[]> {
  const { rows } = await query<QueryResultRow>(
    `select ci.id, ci.proof_storage_key, ci.completed_at,
            ci.title_snapshot as chore_title, ci.emoji_snapshot as emoji,
            p.name as person_name, p.avatar_emoji, p.color_hex
       from chore_instances ci
       join chores c on c.id = ci.chore_id
       left join persons p on p.id = ci.person_id
      where ci.household_id = $1 and ci.proof_storage_key is not null
        and ci.status = 'done' and ci.deleted_at is null
      order by ci.completed_at desc nulls last`,
    [householdId]
  )
  return rows.map((r) => ({
    instanceId: r.id,
    choreTitle: r.chore_title,
    emoji: r.emoji,
    personName: r.person_name,
    personAvatar: r.avatar_emoji,
    personColor: r.color_hex,
    proofUrl: mediaUrl(r.proof_storage_key),
    completedAt: r.completed_at,
  }))
}

// Delete one stored proof: null the key/content-type (keep had_proof) + drop the blob.
export async function deleteStoredProof(householdId: string, id: string): Promise<boolean> {
  const prev = await query<{ proof_storage_key: string | null }>(
    `select proof_storage_key from chore_instances
       where household_id = $1 and id = $2 and proof_storage_key is not null and deleted_at is null`,
    [householdId, id]
  )
  const { rowCount } = await query(
    `update chore_instances set proof_storage_key = null, proof_content_type = null
       where household_id = $1 and id = $2 and proof_storage_key is not null and deleted_at is null`,
    [householdId, id]
  )
  if (rowCount) void deleteProofBlob(prev.rows[0]?.proof_storage_key)
  return !!rowCount
}

// Delete every stored (settled) proof for a household. Returns how many.
export async function clearStoredProofs(householdId: string): Promise<number> {
  const { rows } = await query<{ proof_storage_key: string }>(
    `with cleared as (
       select id, proof_storage_key from chore_instances
        where household_id = $1 and proof_storage_key is not null
          and status = 'done' and deleted_at is null
        for update
     ), upd as (
       update chore_instances ci set proof_storage_key = null, proof_content_type = null
         from cleared e where ci.id = e.id
     )
     select proof_storage_key from cleared`,
    [householdId]
  )
  for (const r of rows) void deleteProofBlob(r.proof_storage_key)
  return rows.length
}
