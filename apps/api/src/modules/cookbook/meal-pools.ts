// Pool slots: "pick N from a pool" on a meal, beside its fixed dishes (meal_recipes).
// A pool is a tag, a collection or a hand-picked list. Picks are made when a meal is
// planned (plan decision 10) and live on the night's meal — a scheduled copy of the
// template — so they move with it when the night is dragged elsewhere.
import type { QueryResultRow } from 'pg'
import { getPool, query } from '../../platform/db'
import { badRequest, httpError } from '../../platform/http-error'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ROLES = new Set(['main', 'side', 'extra', 'dessert'])

export type Pool = { kind: 'tag'; tag: string } | { kind: 'collection'; collectionId: string } | { kind: 'recipes'; recipeIds: string[] }

export interface PoolSlotRow extends QueryResultRow {
  id: string
  meal_id: string
  role: string
  sort_order: number
  pick_count: number
  pool_kind: 'tag' | 'collection' | 'recipes'
  pool_tag: string | null
  pool_collection_id: string | null
  pool_recipe_ids: string[]
  avoid_last_pick: boolean
  source_slot_id: string | null
}

export interface PoolSlotInput {
  role?: string
  pickCount?: number
  pool?: Pool
  avoidLastPick?: boolean
  sortOrder?: number
}

export function poolOf(s: PoolSlotRow): Pool {
  if (s.pool_kind === 'tag') return { kind: 'tag', tag: s.pool_tag ?? '' }
  if (s.pool_kind === 'collection') return { kind: 'collection', collectionId: s.pool_collection_id ?? '' }
  return { kind: 'recipes', recipeIds: s.pool_recipe_ids ?? [] }
}

export function readPoolSlotInput(raw: unknown, partial: boolean): PoolSlotInput {
  const b = (raw ?? {}) as Record<string, unknown>
  const out: PoolSlotInput = {}
  if (b.role !== undefined || !partial) {
    const role = typeof b.role === 'string' ? b.role.trim().toLowerCase() : 'side'
    if (!ROLES.has(role)) throw badRequest('role must be main, side, extra or dessert')
    out.role = role
  }
  if (b.pickCount !== undefined) {
    if (typeof b.pickCount !== 'number' || !Number.isInteger(b.pickCount) || b.pickCount < 1 || b.pickCount > 10) {
      throw badRequest('pickCount must be a whole number from 1 to 10')
    }
    out.pickCount = b.pickCount
  }
  if (b.avoidLastPick !== undefined) {
    if (typeof b.avoidLastPick !== 'boolean') throw badRequest('avoidLastPick must be true or false')
    out.avoidLastPick = b.avoidLastPick
  }
  if (typeof b.sortOrder === 'number') out.sortOrder = Math.trunc(b.sortOrder)
  if (b.pool !== undefined || !partial) {
    const p = (b.pool ?? {}) as Record<string, unknown>
    if (p.kind === 'tag' && typeof p.tag === 'string' && p.tag.trim()) out.pool = { kind: 'tag', tag: p.tag.trim().slice(0, 60) }
    else if (p.kind === 'collection' && typeof p.collectionId === 'string' && UUID_RE.test(p.collectionId)) {
      out.pool = { kind: 'collection', collectionId: p.collectionId }
    } else if (p.kind === 'recipes' && Array.isArray(p.recipeIds) && p.recipeIds.every((x) => typeof x === 'string' && UUID_RE.test(x))) {
      out.pool = { kind: 'recipes', recipeIds: [...new Set(p.recipeIds as string[])] }
    } else throw badRequest('pool must be { kind: tag, tag } | { kind: collection, collectionId } | { kind: recipes, recipeIds }')
  }
  return out
}

async function assertPoolRefs(householdId: string, pool: Pool | undefined) {
  if (!pool) return
  if (pool.kind === 'collection') {
    const { rowCount } = await query(`select 1 from collections where household_id = $1 and id = $2 and deleted_at is null`, [householdId, pool.collectionId])
    if (!rowCount) throw httpError(404, 'collection not found', 'NotFound')
  }
  if (pool.kind === 'recipes' && pool.recipeIds.length) {
    const { rows } = await query<{ n: number }>(
      `select count(*)::int as n from recipes where household_id = $1 and id = any($2::uuid[]) and deleted_at is null`,
      [householdId, pool.recipeIds]
    )
    if (rows[0].n !== pool.recipeIds.length) throw httpError(404, 'recipe not found', 'NotFound')
  }
}

// The next free position across BOTH fixed dishes and pool slots.
export async function nextSlotOrder(mealId: string): Promise<number> {
  const { rows } = await query<{ next: number }>(
    `select coalesce(max(o) + 1, 0)::int as next from (
       select sort_order as o from meal_recipes where meal_id = $1
       union all select sort_order from meal_pool_slots where meal_id = $1) s`,
    [mealId]
  )
  return rows[0]?.next ?? 0
}

export async function listPoolSlots(mealIds: string[]): Promise<PoolSlotRow[]> {
  if (!mealIds.length) return []
  const { rows } = await query<PoolSlotRow>(
    `select * from meal_pool_slots where meal_id = any($1::uuid[]) order by meal_id, sort_order, created_at`,
    [mealIds]
  )
  return rows
}

export async function getPoolSlot(mealId: string, slotId: string): Promise<PoolSlotRow | null> {
  if (!UUID_RE.test(slotId)) return null
  const { rows } = await query<PoolSlotRow>(`select * from meal_pool_slots where meal_id = $1 and id = $2`, [mealId, slotId])
  return rows[0] ?? null
}

export async function createPoolSlot(householdId: string, mealId: string, input: PoolSlotInput): Promise<PoolSlotRow> {
  await assertPoolRefs(householdId, input.pool)
  const pool = input.pool!
  const { rows } = await query<PoolSlotRow>(
    `insert into meal_pool_slots (meal_id, role, sort_order, pick_count, pool_kind, pool_tag, pool_collection_id, pool_recipe_ids, avoid_last_pick)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning *`,
    [
      mealId,
      input.role ?? 'side',
      input.sortOrder ?? (await nextSlotOrder(mealId)),
      input.pickCount ?? 1,
      pool.kind,
      pool.kind === 'tag' ? pool.tag : null,
      pool.kind === 'collection' ? pool.collectionId : null,
      pool.kind === 'recipes' ? pool.recipeIds : [],
      input.avoidLastPick ?? true,
    ]
  )
  await fillPicks(householdId, mealId)
  return rows[0]
}

export async function updatePoolSlot(householdId: string, slot: PoolSlotRow, input: PoolSlotInput): Promise<PoolSlotRow> {
  await assertPoolRefs(householdId, input.pool)
  const pool = input.pool
  const { rows } = await query<PoolSlotRow>(
    `update meal_pool_slots set
        role = coalesce($2, role), pick_count = coalesce($3, pick_count),
        avoid_last_pick = coalesce($4, avoid_last_pick), sort_order = coalesce($5, sort_order),
        pool_kind = coalesce($6, pool_kind),
        pool_tag = case when $6::text is null then pool_tag else $7 end,
        pool_collection_id = case when $6::text is null then pool_collection_id else $8::uuid end,
        pool_recipe_ids = case when $6::text is null then pool_recipe_ids else $9::uuid[] end
      where id = $1 returning *`,
    [
      slot.id,
      input.role ?? null,
      input.pickCount ?? null,
      input.avoidLastPick ?? null,
      input.sortOrder ?? null,
      pool?.kind ?? null,
      pool?.kind === 'tag' ? pool.tag : null,
      pool?.kind === 'collection' ? pool.collectionId : null,
      pool?.kind === 'recipes' ? pool.recipeIds : [],
    ]
  )
  // A changed pool invalidates the unlocked picks drawn from the old one.
  if (pool) await query(`delete from meal_pool_picks where slot_id = $1 and not locked`, [slot.id])
  await query(`delete from meal_pool_picks where slot_id = $1 and pick_index >= $2`, [slot.id, rows[0].pick_count])
  await fillPicks(householdId, slot.meal_id)
  return rows[0]
}

export async function deletePoolSlot(slotId: string): Promise<void> {
  await query(`delete from meal_pool_slots where id = $1`, [slotId])
}

// Fixed ↔ Shuffle in the template editor: the slot keeps its role and place. Both
// directions swap a row between two tables, so they run in one transaction.
export async function convertDishToPool(householdId: string, mealId: string, recipeId: string, input: PoolSlotInput): Promise<boolean> {
  if (!UUID_RE.test(recipeId)) return false
  await assertPoolRefs(householdId, input.pool)
  const client = await getPool().connect()
  try {
    await client.query('begin')
    const { rows } = await client.query<{ role: string; sort_order: number }>(
      `delete from meal_recipes where meal_id = $1 and recipe_id = $2 returning role, sort_order`,
      [mealId, recipeId]
    )
    if (!rows[0]) {
      await client.query('rollback')
      return false
    }
    const pool = input.pool!
    await client.query(
      `insert into meal_pool_slots (meal_id, role, sort_order, pick_count, pool_kind, pool_tag, pool_collection_id, pool_recipe_ids, avoid_last_pick)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        mealId,
        input.role ?? rows[0].role,
        rows[0].sort_order,
        input.pickCount ?? 1,
        pool.kind,
        pool.kind === 'tag' ? pool.tag : null,
        pool.kind === 'collection' ? pool.collectionId : null,
        pool.kind === 'recipes' ? pool.recipeIds : [],
        input.avoidLastPick ?? true,
      ]
    )
    await client.query('commit')
  } catch (err) {
    await client.query('rollback')
    throw err
  } finally {
    client.release()
  }
  await fillPicks(householdId, mealId)
  return true
}

export async function convertPoolToDish(householdId: string, slot: PoolSlotRow, recipeId: string): Promise<void> {
  const { rowCount } = await query(
    `select 1 from recipes where household_id = $1 and id = $2 and deleted_at is null`,
    [householdId, UUID_RE.test(recipeId) ? recipeId : null]
  )
  if (!rowCount) throw httpError(404, 'recipe not found', 'NotFound')
  const client = await getPool().connect()
  try {
    await client.query('begin')
    await client.query(`delete from meal_pool_slots where id = $1`, [slot.id])
    // A dish already fixed on the meal just takes the slot's place.
    await client.query(
      `insert into meal_recipes (meal_id, recipe_id, role, sort_order) values ($1, $2, $3, $4)
       on conflict (meal_id, recipe_id) do update set role = excluded.role, sort_order = excluded.sort_order`,
      [slot.meal_id, recipeId, slot.role, slot.sort_order]
    )
    await client.query('commit')
  } catch (err) {
    await client.query('rollback')
    throw err
  } finally {
    client.release()
  }
}

// One order across fixed dishes (by recipe id) and pool slots (by slot id). Ids not on
// the meal are ignored; slots left out keep their relative order after the listed ones.
export async function reorderSlots(mealId: string, ids: string[]): Promise<void> {
  // One transaction holding the meal's row, so a failure or a second reorder never leaves
  // half an order or numbers a slot added in between.
  const client = await getPool().connect()
  try {
    await client.query('begin')
    await client.query(`select 1 from meals where id = $1 for update`, [mealId])
    const { rows } = await client.query<{ id: string; kind: 'fixed' | 'pool' }>(
      `select id, kind from (
         select recipe_id as id, 'fixed' as kind, sort_order from meal_recipes where meal_id = $1
         union all select id, 'pool', sort_order from meal_pool_slots where meal_id = $1) s
       order by sort_order`,
      [mealId]
    )
    const wanted = [...new Set(ids)].filter((id) => rows.some((r) => r.id === id))
    const order = [...wanted, ...rows.map((r) => r.id).filter((id) => !wanted.includes(id))]
    for (const [i, id] of order.entries()) {
      const kind = rows.find((r) => r.id === id)!.kind
      if (kind === 'fixed') await client.query(`update meal_recipes set sort_order = $1 where meal_id = $2 and recipe_id = $3`, [i, mealId, id])
      else await client.query(`update meal_pool_slots set sort_order = $1 where meal_id = $2 and id = $3`, [i, mealId, id])
    }
    await client.query('commit')
  } catch (err) {
    await client.query('rollback')
    throw err
  } finally {
    client.release()
  }
}

// The nights planned from a template, newest first: what each drew and how it went.
export async function templateInstances(householdId: string, templateId: string, limit = 12) {
  const { rows } = await query<{ entry_id: string; date: string; meal_type: string; status: string; note: string | null; taste: number | null }>(
    `select e.id as entry_id, to_char(e.date, 'YYYY-MM-DD') as date, e.meal_type, e.status,
            (select c.note from recipe_cooks c where c.entry_id = e.id and c.note is not null order by c.created_at limit 1) as note,
            (select round(avg(c.taste))::int from recipe_cooks c where c.entry_id = e.id and c.taste is not null) as taste
       from meal_plan_entries e
       join meals m on m.id = e.meal_id and m.template_id = $2 and m.deleted_at is null
      where e.household_id = $1 and e.deleted_at is null
      order by e.date desc, e.created_at desc
      limit $3`,
    [householdId, templateId, limit]
  )
  const { rows: pickRows } = rows.length
    ? await query<{ entry_id: string; recipe_id: string; title: string }>(
        `select d.entry_id, d.recipe_id, r.title from meal_plan_entry_dishes d
           join recipes r on r.id = d.recipe_id
          where d.entry_id = any($1::uuid[]) and d.source = 'pick'
          order by d.pick_index`,
        [rows.map((r) => r.entry_id)]
      )
    : { rows: [] }
  return rows.map((r) => ({
    entryId: r.entry_id,
    date: r.date,
    mealType: r.meal_type,
    status: r.status,
    note: r.note,
    taste: r.taste,
    picks: pickRows.filter((p) => p.entry_id === r.entry_id).map((p) => ({ recipeId: p.recipe_id, title: p.title })),
  }))
}

// The recipes a pool can draw from: household recipes that are kept (not To try).
export async function poolRecipeIds(householdId: string, slot: PoolSlotRow): Promise<string[]> {
  const base = `select r.id from recipes r where r.household_id = $1 and r.deleted_at is null and not r.to_try`
  if (slot.pool_kind === 'tag') {
    const { rows } = await query<{ id: string }>(
      `${base} and exists (select 1 from unnest(recipe_effective_tags(r.tags, r.overrides)) t where lower(t) = lower($2))
       order by r.title`,
      [householdId, slot.pool_tag ?? '']
    )
    return rows.map((r) => r.id)
  }
  if (slot.pool_kind === 'collection') {
    const { rows } = await query<{ id: string }>(
      `${base} and r.id in (select ci.recipe_id from collection_items ci
                               join collections c on c.id = ci.collection_id and c.deleted_at is null
                              where ci.collection_id = $2)
       order by r.title`,
      [householdId, slot.pool_collection_id]
    )
    return rows.map((r) => r.id)
  }
  const { rows } = await query<{ id: string }>(`${base} and r.id = any($2::uuid[])`, [householdId, slot.pool_recipe_ids ?? []])
  const keep = new Set(rows.map((r) => r.id))
  return (slot.pool_recipe_ids ?? []).filter((id) => keep.has(id))
}

export type Rng = () => number

// Draw `count` recipes from `pool`. `exclude` is honored only while it leaves enough to
// choose from, so a small pool still fills (repeating beats an empty slot).
export function choosePicks(pool: string[], count: number, exclude: Set<string>, rng: Rng = Math.random): string[] {
  const out: string[] = []
  const remaining = [...pool]
  for (let i = 0; i < count && remaining.length; i++) {
    const preferred = remaining.filter((id) => !exclude.has(id))
    const from = preferred.length ? preferred : remaining
    const pick = from[Math.floor(rng() * from.length)]
    out.push(pick)
    remaining.splice(remaining.indexOf(pick), 1)
  }
  return out
}

// What this slot picked on the template's most recent earlier night.
async function previousPicks(slot: PoolSlotRow): Promise<Set<string>> {
  if (!slot.avoid_last_pick || !slot.source_slot_id) return new Set()
  const { rows } = await query<{ recipe_id: string }>(
    `with mine as (
       select e.date from meal_plan_entries e where e.meal_id = $2 and e.deleted_at is null order by e.date limit 1),
     prior as (
       select s.id as slot_id, e.date
         from meal_pool_slots s
         join meal_plan_entries e on e.meal_id = s.meal_id and e.deleted_at is null
        where s.source_slot_id = $1 and s.id <> $3
          and e.date < coalesce((select date from mine), 'infinity'::date)
        order by e.date desc limit 1)
     select p.recipe_id from meal_pool_picks p join prior on prior.slot_id = p.slot_id`,
    [slot.source_slot_id, slot.meal_id, slot.id]
  )
  return new Set(rows.map((r) => r.recipe_id))
}

// Top up every pool slot on a meal to its pick_count. Existing picks are never touched,
// so re-saving a night (a cook change, a drag) keeps what it had.
export async function fillPicks(householdId: string, mealId: string, rng: Rng = Math.random): Promise<void> {
  for (const slot of await listPoolSlots([mealId])) {
    const { rows: have } = await query<{ pick_index: number; recipe_id: string }>(
      `select pick_index, recipe_id from meal_pool_picks where slot_id = $1`,
      [slot.id]
    )
    const missing = Array.from({ length: slot.pick_count }, (_, i) => i).filter((i) => !have.some((h) => h.pick_index === i))
    if (!missing.length) continue
    const pool = await poolRecipeIds(householdId, slot)
    const exclude = new Set([...(await previousPicks(slot)), ...have.map((h) => h.recipe_id)])
    const chosen = choosePicks(pool.filter((id) => !have.some((h) => h.recipe_id === id)), missing.length, exclude, rng)
    for (const [i, recipeId] of chosen.entries()) {
      await query(
        `insert into meal_pool_picks (slot_id, pick_index, recipe_id) values ($1, $2, $3) on conflict do nothing`,
        [slot.id, missing[i], recipeId]
      )
    }
  }
}

// Re-pick unlocked picks on a meal (one slot/index, or all). Avoids the current pick and
// the previous night's where the pool allows. Returns how many picks changed.
export async function rerollPicks(
  householdId: string,
  mealId: string,
  target: { slotId?: string; index?: number } = {},
  rng: Rng = Math.random
): Promise<number> {
  let changed = 0
  for (const slot of await listPoolSlots([mealId])) {
    if (target.slotId && slot.id !== target.slotId) continue
    const { rows: have } = await query<{ pick_index: number; recipe_id: string; locked: boolean }>(
      `select pick_index, recipe_id, locked from meal_pool_picks where slot_id = $1 order by pick_index`,
      [slot.id]
    )
    const pool = await poolRecipeIds(householdId, slot)
    const previous = await previousPicks(slot)
    for (let i = 0; i < slot.pick_count; i++) {
      if (target.index !== undefined && i !== target.index) continue
      const cur = have.find((h) => h.pick_index === i)
      if (cur?.locked) continue
      const others = new Set(have.filter((h) => h.pick_index !== i).map((h) => h.recipe_id))
      const candidates = pool.filter((id) => !others.has(id))
      const avoid = new Set([...previous, ...(cur ? [cur.recipe_id] : [])])
      const fresh = candidates.filter((id) => !avoid.has(id))
      const withoutCurrent = candidates.filter((id) => id !== cur?.recipe_id)
      const from = fresh.length ? fresh : withoutCurrent.length ? withoutCurrent : candidates
      if (!from.length) continue
      const pick = from[Math.floor(rng() * from.length)]
      if (pick === cur?.recipe_id) continue
      await query(
        `insert into meal_pool_picks (slot_id, pick_index, recipe_id) values ($1, $2, $3)
         on conflict (slot_id, pick_index) do update set recipe_id = excluded.recipe_id, picked_at = now()`,
        [slot.id, i, pick]
      )
      const h = have.find((x) => x.pick_index === i)
      if (h) h.recipe_id = pick
      else have.push({ pick_index: i, recipe_id: pick, locked: false })
      changed++
    }
  }
  return changed
}

// Lock/unlock a pick, or swap it for that night to any household recipe.
export async function setPick(
  slot: PoolSlotRow,
  index: number,
  patch: { locked?: boolean; recipeId?: string }
): Promise<boolean> {
  if (!Number.isInteger(index) || index < 0 || index >= slot.pick_count) return false
  if (patch.recipeId) {
    await query(
      `insert into meal_pool_picks (slot_id, pick_index, recipe_id, locked) values ($1, $2, $3, coalesce($4, false))
       on conflict (slot_id, pick_index) do update set recipe_id = excluded.recipe_id, picked_at = now(),
                    locked = coalesce($4, meal_pool_picks.locked)`,
      [slot.id, index, patch.recipeId, patch.locked ?? null]
    )
    return true
  }
  if (patch.locked !== undefined) {
    const { rowCount } = await query(`update meal_pool_picks set locked = $3 where slot_id = $1 and pick_index = $2`, [slot.id, index, patch.locked])
    return !!rowCount
  }
  return true
}

// Copy a template's pool slots onto its scheduled copy, remembering where each came from.
export async function copyPoolSlots(sourceMealId: string, targetMealId: string): Promise<void> {
  await query(
    `insert into meal_pool_slots (meal_id, role, sort_order, pick_count, pool_kind, pool_tag, pool_collection_id, pool_recipe_ids, avoid_last_pick, source_slot_id)
     select $2, role, sort_order, pick_count, pool_kind, pool_tag, pool_collection_id, pool_recipe_ids, avoid_last_pick,
            coalesce(source_slot_id, id)
       from meal_pool_slots where meal_id = $1 order by sort_order`,
    [sourceMealId, targetMealId]
  )
}
