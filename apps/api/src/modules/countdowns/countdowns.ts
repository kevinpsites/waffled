// Countdowns — "N days until X" to build anticipation. A core Calendar feature (not a
// gated module). Four sources merged into one sorted list: standalone countdown items
// (this table), calendar events flagged is_countdown, each member's next birthday
// (derived from persons.birthday), and completion-shape rhythms counting down to their
// next due date. Read-only surfaces: a Today card + a calendar badge.
import createAPI, { type Request, type Response } from 'lambda-api'
import { query } from '../../platform/db'
import { tenantRoute } from '../../platform/route-guards'
import { moduleEnabled } from '../../platform/modules'
import type { Tenant } from '../households/households'
import { isIsoDate, isUuid } from '../../platform/validate'
import { readHouseholdSettings } from '../../platform/household-settings'
import { badRequest } from '../../platform/http-error'

type Api = ReturnType<typeof createAPI>

export type CountdownSource = 'standalone' | 'event' | 'birthday' | 'rhythm'
export interface Countdown {
  id: string
  title: string
  date: string // YYYY-MM-DD
  daysLeft: number
  source: CountdownSource
  emoji: string | null
  color: string | null
  personId: string | null
}

// Whole days from `today` (YYYY-MM-DD) to `date` (YYYY-MM-DD); 0 = today, negative = past.
function daysBetween(today: string, date: string): number {
  const a = Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10))
  const b = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10))
  return Math.round((b - a) / 86_400_000)
}

// The next occurrence (this year or next) of a birthday's month/day, as YYYY-MM-DD.
function nextBirthday(birthday: string, today: string): string {
  const mmdd = birthday.slice(5) // MM-DD
  const thisYear = `${today.slice(0, 4)}-${mmdd}`
  return daysBetween(today, thisYear) >= 0 ? thisYear : `${+today.slice(0, 4) + 1}-${mmdd}`
}

// Household "today" in its own timezone (countdowns are date-only, so tz matters).
async function householdToday(householdId: string): Promise<string> {
  const { rows } = await query<{ today: string }>(
    `select (now() at time zone timezone)::date::text as today from households where id = $1`,
    [householdId]
  )
  return rows[0]?.today ?? new Date().toISOString().slice(0, 10)
}

export async function readSleeps(householdId: string): Promise<boolean> {
  const { rows } = await query<{ sleeps: string | null }>(
    `select settings->'countdowns'->>'sleeps' as sleeps from households where id = $1`,
    [householdId]
  )
  return rows[0]?.sleeps === 'true'
}

// Rhythms is an optional module, off by default; countdowns is not. So the fourth
// source opts in on the household's module setting rather than a route guard — same
// shape as the pantry's cross-module reads.
async function readRhythmsEnabled(householdId: string): Promise<boolean> {
  return moduleEnabled(await readHouseholdSettings(householdId), 'rhythms')
}

// How far ahead a birthday is allowed to surface on the list (days). Past this it's just
// noise (a whole family's birthdays a year out), and — since nextBirthday() rolls a
// passed birthday to next year — this also hides a just-passed birthday until it's close.
// Default ~6 months.
export const DEFAULT_BIRTHDAY_HORIZON_DAYS = 183

async function readBirthdayHorizonDays(householdId: string): Promise<number> {
  const { rows } = await query<{ horizon: string | null }>(
    `select settings->'countdowns'->>'birthdayHorizonDays' as horizon from households where id = $1`,
    [householdId]
  )
  const n = Number(rows[0]?.horizon)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : DEFAULT_BIRTHDAY_HORIZON_DAYS
}

// Everything to count down to, soonest first.
export async function listCountdowns(householdId: string, viewerPersonId: string | null): Promise<Countdown[]> {
  const today = await householdToday(householdId)
  const horizonDays = await readBirthdayHorizonDays(householdId)
  const out: Countdown[] = []

  const standalone = await query<{ id: string; title: string; date: string; emoji: string | null; color: string | null }>(
    `select id, title, date::text as date, emoji, color from countdowns
       where household_id = $1 and deleted_at is null and date >= $2::date`,
    [householdId, today]
  )
  for (const r of standalone.rows) {
    out.push({ id: r.id, title: r.title, date: r.date, daysLeft: daysBetween(today, r.date), source: 'standalone', emoji: r.emoji, color: r.color, personId: null })
  }

  // Flagged calendar events (their date in the household tz). Recurring masters use the
  // series' start; countdowns are almost always one-off, so that's fine for now.
  const events = await query<{ id: string; title: string; date: string }>(
    `select e.id, e.title, (e.starts_at at time zone h.timezone)::date::text as date
       from events e join households h on h.id = e.household_id
      where e.household_id = $1 and e.deleted_at is null and e.is_countdown = true
        and (e.visibility = 'family' or e.owner_person_id = $3)
        and (e.starts_at at time zone h.timezone)::date >= $2::date`,
    [householdId, today, viewerPersonId]
  )
  for (const r of events.rows) {
    out.push({ id: r.id, title: r.title, date: r.date, daysLeft: daysBetween(today, r.date), source: 'event', emoji: null, color: null, personId: null })
  }

  // Each member's next birthday.
  const people = await query<{ id: string; name: string; birthday: string }>(
    `select id, name, birthday::text as birthday from persons
       where household_id = $1 and deleted_at is null and birthday is not null`,
    [householdId]
  )
  for (const p of people.rows) {
    const date = nextBirthday(p.birthday, today)
    // Only surface birthdays inside the horizon — keeps far-off (and just-passed,
    // now-far-off) birthdays off the list.
    if (daysBetween(today, date) > horizonDays) continue
    out.push({ id: `birthday:${p.id}`, title: `${p.name}'s birthday`, date, daysLeft: daysBetween(today, date), source: 'birthday', emoji: '🎂', color: null, personId: p.id })
  }

  // Completion-shape rhythms — "N days until the filter is due". Only this shape: a
  // scheduling-shape rhythm IS a calendar event, so the is_countdown flag above already
  // covers it and repeating it here would list the same thing twice.
  if (await readRhythmsEnabled(householdId)) {
    const rhythms = await query<{ id: string; title: string; date: string; emoji: string | null; person_id: string | null }>(
      `select r.id, r.title, (r.next_due_at at time zone h.timezone)::date::text as date, r.emoji, r.person_id
         from rhythms r join households h on h.id = r.household_id
        where r.household_id = $1 and r.deleted_at is null and r.is_active
          and r.satisfied_by = 'completion' and r.next_due_at is not null
          and (r.next_due_at at time zone h.timezone)::date >= $2::date`,
      [householdId, today]
    )
    for (const r of rhythms.rows) {
      // Prefixed like a birthday's synthetic id: the row isn't a `countdowns` row, so
      // the editing surfaces must never mistake it for one.
      out.push({ id: `rhythm:${r.id}`, title: r.title, date: r.date, daysLeft: daysBetween(today, r.date), source: 'rhythm', emoji: r.emoji ?? '🔁', color: null, personId: r.person_id })
    }
  }

  out.sort((a, b) => a.daysLeft - b.daysLeft || a.title.localeCompare(b.title))
  return out
}

// ---- standalone countdowns: shared by the routes below and the MCP countdown tools ----

const cleanEmoji = (v: unknown) => (v != null && String(v).trim() ? String(v).trim().slice(0, 8) : null)
const cleanColor = (v: unknown) => (v != null && String(v).trim() ? String(v).trim().slice(0, 16) : null)

// Any member may add one (collaborative). Returns the new id.
export async function createCountdown(tenant: Tenant, b: Record<string, unknown>): Promise<string> {
  const title = typeof b.title === 'string' ? b.title.trim() : ''
  const date = typeof b.date === 'string' ? b.date.trim() : ''
  if (!title) throw badRequest('title is required')
  if (!isIsoDate(date)) throw badRequest('date must be YYYY-MM-DD')
  const { rows } = await query<{ id: string }>(
    `insert into countdowns (household_id, title, date, emoji, color, created_by)
       values ($1, $2, $3, $4, $5, $6) returning id`,
    [tenant.householdId, title, date, typeof b.emoji === 'string' ? cleanEmoji(b.emoji) : null, typeof b.color === 'string' ? cleanColor(b.color) : null, tenant.personId ?? null]
  )
  return rows[0].id
}

// false when the countdown isn't this household's.
export async function updateCountdown(householdId: string, id: string, b: Record<string, unknown>): Promise<boolean> {
  const cols: string[] = []
  const vals: unknown[] = []
  let i = 1
  const set = (c: string, v: unknown) => { cols.push(`${c} = $${i++}`); vals.push(v) }
  if (typeof b.title === 'string') { if (!b.title.trim()) throw badRequest('title cannot be empty'); set('title', b.title.trim()) }
  if ('date' in b) { if (!isIsoDate(String(b.date))) throw badRequest('date must be YYYY-MM-DD'); set('date', String(b.date)) }
  if ('emoji' in b) set('emoji', cleanEmoji(b.emoji))
  if ('color' in b) set('color', cleanColor(b.color))
  if (!cols.length) throw badRequest('no updatable fields provided')
  cols.push('updated_at = now()')
  vals.push(householdId, id)
  const { rowCount } = await query(
    `update countdowns set ${cols.join(', ')} where household_id = $${i++} and id = $${i} and deleted_at is null`,
    vals
  )
  return !!rowCount
}

export async function deleteCountdown(householdId: string, id: string): Promise<boolean> {
  const { rowCount } = await query(
    `update countdowns set deleted_at = now() where household_id = $1 and id = $2 and deleted_at is null`,
    [householdId, id]
  )
  return !!rowCount
}

export function registerCountdownRoutes(api: Api): void {
  // Merged list (standalone + flagged events + birthdays) + display prefs.
  api.get('/api/countdowns', tenantRoute(async (tenant: Tenant) => {
    const [countdowns, sleeps, birthdayHorizonDays] = await Promise.all([
      listCountdowns(tenant.householdId, tenant.personId ?? null),
      readSleeps(tenant.householdId),
      readBirthdayHorizonDays(tenant.householdId),
    ])
    return { countdowns, sleeps, birthdayHorizonDays }
  }))

  // Create a standalone countdown (any member — collaborative).
  api.post('/api/countdowns', tenantRoute(async (tenant: Tenant, req: Request, res: Response) => {
    return res.status(201).json({ id: await createCountdown(tenant, (req.body ?? {}) as Record<string, unknown>) })
  }))

  // Edit a standalone countdown.
  api.patch('/api/countdowns/:id', tenantRoute(async (tenant: Tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    if (!isUuid(id)) return res.status(404).json({ error: 'NotFound', message: 'countdown not found' })
    if (!(await updateCountdown(tenant.householdId, id, (req.body ?? {}) as Record<string, unknown>))) {
      return res.status(404).json({ error: 'NotFound', message: 'countdown not found' })
    }
    return { ok: true }
  }))

  // Delete a standalone countdown.
  api.delete('/api/countdowns/:id', tenantRoute(async (tenant: Tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    if (!isUuid(id)) return res.status(404).json({ error: 'NotFound', message: 'countdown not found' })
    if (!(await deleteCountdown(tenant.householdId, id))) return res.status(404).json({ error: 'NotFound', message: 'countdown not found' })
    return res.status(204).send('')
  }))

  // Household-wide countdown display prefs: "N sleeps" vs "N days", and how far ahead
  // birthdays surface. Either field may be sent; each is validated and merged in.
  api.put('/api/countdowns/config', tenantRoute(async (tenant: Tenant, req: Request, res: Response) => {
    const b = (req.body ?? {}) as { sleeps?: unknown; birthdayHorizonDays?: unknown }
    const patch: { sleeps?: boolean; birthdayHorizonDays?: number } = {}
    if ('sleeps' in b) {
      if (typeof b.sleeps !== 'boolean') return res.status(400).json({ error: 'BadRequest', message: 'sleeps must be a boolean' })
      patch.sleeps = b.sleeps
    }
    if ('birthdayHorizonDays' in b) {
      const n = Number(b.birthdayHorizonDays)
      if (!Number.isFinite(n) || n < 1 || n > 366) return res.status(400).json({ error: 'BadRequest', message: 'birthdayHorizonDays must be 1–366' })
      patch.birthdayHorizonDays = Math.round(n)
    }
    if (!('sleeps' in patch) && !('birthdayHorizonDays' in patch)) {
      return res.status(400).json({ error: 'BadRequest', message: 'sleeps (boolean) or birthdayHorizonDays (number) is required' })
    }
    await query(
      `update households
          set settings = coalesce(settings, '{}'::jsonb)
               || jsonb_build_object('countdowns', coalesce(settings->'countdowns', '{}'::jsonb) || $2::jsonb)
        where id = $1`,
      [tenant.householdId, JSON.stringify(patch)]
    )
    return patch
  }))
}
