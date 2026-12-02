// The cook log: one row per "Mark cooked", with an optional note and taste / filling /
// cost ratings (1–5, one set per household). recipes.cooked_count stays the counter, so
// a cook logged here also bumps it, and deleting a mistaken one takes it back off.
import type { PoolClient, QueryResultRow } from 'pg'
import { query } from '../../platform/db'
import { badRequest, httpError } from '../../platform/http-error'
import type { Tenant } from '../households/households'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export interface Ratings {
  taste: number | null
  filling: number | null
  cost: number | null
}

export interface CookRow extends QueryResultRow {
  id: string
  recipe_id: string
  cooked_on: string
  note: string | null
  taste: number | null
  filling: number | null
  cost: number | null
  entry_id: string | null
  created_by: string | null
  created_at: string
}

export interface CookInput {
  date?: string
  note?: string | null
  taste?: number | null
  filling?: number | null
  cost?: number | null
}

const COOK_COLS = `id, recipe_id, to_char(cooked_on, 'YYYY-MM-DD') as cooked_on, note, taste, filling, cost, entry_id, created_by, created_at`

export function presentCook(c: CookRow) {
  return {
    id: c.id,
    recipeId: c.recipe_id,
    cookedOn: c.cooked_on,
    note: c.note,
    taste: c.taste,
    filling: c.filling,
    cost: c.cost,
    entryId: c.entry_id,
    createdBy: c.created_by,
    createdAt: c.created_at,
  }
}

function rating(v: unknown, name: string): number | null | undefined {
  if (v === undefined) return undefined
  if (v === null) return null
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 5) throw badRequest(`${name} must be a whole number from 1 to 5`)
  return v
}

// Validate a cook body. Every field is optional; `undefined` means "not mentioned".
export function readCookInput(raw: unknown): CookInput {
  const b = (raw ?? {}) as Record<string, unknown>
  const out: CookInput = {}
  if (b.date !== undefined && b.date !== null) {
    if (typeof b.date !== 'string' || !DATE_RE.test(b.date)) throw badRequest('date must be YYYY-MM-DD')
    out.date = b.date
  }
  if (b.note !== undefined) {
    if (b.note !== null && typeof b.note !== 'string') throw badRequest('note must be text')
    out.note = typeof b.note === 'string' ? b.note.trim() || null : null
  }
  for (const k of ['taste', 'filling', 'cost'] as const) {
    const v = rating(b[k], k)
    if (v !== undefined) out[k] = v
  }
  return out
}

type Runner = Pick<PoolClient, 'query'> | null

async function run<T extends QueryResultRow>(client: Runner, text: string, params: unknown[]) {
  return client ? client.query<T>(text, params) : query<T>(text, params)
}

// Log one cook and bump the recipe's counter. Returns null when the recipe isn't this
// household's. `entryId` ties the cook to the planned night it came from.
export async function logCook(
  tenant: Tenant,
  recipeId: string,
  input: CookInput,
  entryId: string | null = null,
  client: Runner = null
): Promise<CookRow | null> {
  const { rows: bumped } = await run<{ id: string }>(
    client,
    `update recipes set cooked_count = cooked_count + 1,
            last_cooked_at = case
              when $3::date is null or $3::date >= current_date then now()
              else greatest(coalesce(last_cooked_at, $3::date::timestamptz), $3::date::timestamptz) end
      where household_id = $1 and id = $2 and deleted_at is null returning id`,
    [tenant.householdId, recipeId, input.date ?? null]
  )
  if (!bumped[0]) return null
  const { rows } = await run<CookRow>(
    client,
    `insert into recipe_cooks (household_id, recipe_id, cooked_on, note, taste, filling, cost, entry_id, created_by)
     values ($1, $2, coalesce($3::date, current_date), $4, $5, $6, $7, $8, $9)
     returning ${COOK_COLS}`,
    [tenant.householdId, recipeId, input.date ?? null, input.note ?? null, input.taste ?? null, input.filling ?? null, input.cost ?? null, entryId, tenant.personId]
  )
  return rows[0]
}

export async function listCooks(householdId: string, recipeId: string): Promise<CookRow[]> {
  const { rows } = await query<CookRow>(
    `select ${COOK_COLS} from recipe_cooks
      where household_id = $1 and recipe_id = $2
      order by cooked_on desc, created_at desc`,
    [householdId, recipeId]
  )
  return rows
}

export async function updateCook(householdId: string, recipeId: string, cookId: string, patch: CookInput): Promise<CookRow | null> {
  const sets: string[] = []
  const vals: unknown[] = []
  const add = (col: string, v: unknown) => {
    vals.push(v)
    sets.push(`${col} = $${vals.length}`)
  }
  if (patch.date !== undefined) add('cooked_on', patch.date)
  if (patch.note !== undefined) add('note', patch.note)
  for (const k of ['taste', 'filling', 'cost'] as const) if (patch[k] !== undefined) add(k, patch[k])
  vals.push(householdId, recipeId, cookId)
  const n = vals.length
  const { rows } = await query<CookRow>(
    sets.length
      ? `update recipe_cooks set ${sets.join(', ')} where household_id = $${n - 2} and recipe_id = $${n - 1} and id = $${n} returning ${COOK_COLS}`
      : `select ${COOK_COLS} from recipe_cooks where household_id = $${n - 2} and recipe_id = $${n - 1} and id = $${n}`,
    vals
  )
  return rows[0] ?? null
}

export async function deleteCook(householdId: string, recipeId: string, cookId: string): Promise<boolean> {
  const { rowCount } = await query(`delete from recipe_cooks where household_id = $1 and recipe_id = $2 and id = $3`, [householdId, recipeId, cookId])
  if (!rowCount) return false
  await query(
    `update recipes set cooked_count = greatest(cooked_count - 1, 0) where household_id = $1 and id = $2`,
    [householdId, recipeId]
  )
  return true
}

// Each recipe's household rating: per dimension, the most recent cook that rated it.
export async function ratingsFor(householdId: string, recipeIds: string[]): Promise<Map<string, Ratings | null>> {
  const out = new Map<string, Ratings | null>()
  if (!recipeIds.length) return out
  const { rows } = await query<{ recipe_id: string; taste: number | null; filling: number | null; cost: number | null }>(
    `select recipe_id,
            (array_agg(taste order by cooked_on desc, created_at desc) filter (where taste is not null))[1] as taste,
            (array_agg(filling order by cooked_on desc, created_at desc) filter (where filling is not null))[1] as filling,
            (array_agg(cost order by cooked_on desc, created_at desc) filter (where cost is not null))[1] as cost
       from recipe_cooks
      where household_id = $1 and recipe_id = any($2::uuid[])
      group by recipe_id`,
    [householdId, recipeIds]
  )
  for (const r of rows) {
    out.set(r.recipe_id, r.taste == null && r.filling == null && r.cost == null ? null : { taste: r.taste, filling: r.filling, cost: r.cost })
  }
  return out
}

export const cookNotFound = () => httpError(404, 'cook not found', 'NotFound')
