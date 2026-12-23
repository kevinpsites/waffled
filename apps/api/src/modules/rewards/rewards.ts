// Rewards domain — the "spend" half of the stars loop. A rewards catalog
// (admin-curated) + redemption requests with a parent-approval gate. Approving a
// redemption writes a negative ledger entry (reason 'reward_redeemed'), so the
// ledger remains the single source of truth for every balance.
import createAPI, { type Request, type Response } from 'lambda-api'
import type { QueryResultRow } from 'pg'
import { query, withTransaction, rollback } from '../../platform/db'
import { type Tenant } from '../households/households'
import { rewardsRoutes, moduleRoutes } from '../../platform/route-guards'
import { registerRewardCaptureTarget } from './rewards-capture'
import { lockBalance } from './balance-lock'
import { listCurrencies, getDefaultCurrencyKey, presentCurrency } from '../currencies/currencies'
import { assertPersonInHousehold } from '../../platform/household-refs'
import { requireCapability, assertSelfOrCapability, assertNotSelfDealing } from '../../platform/permissions'
import { isUuid } from '../../platform/validate'
import { badRequest, httpError } from '../../platform/http-error'

type Api = ReturnType<typeof createAPI>
// Rewards is the spend half of the chores economy: these routes require the chores
// module on AND its rewards sub-toggle (settings.chores.rewards) enabled.
const { tenantRoute, capRoute } = rewardsRoutes()
// A spot-award is an *earn* action, not a shop action — it must work even when the
// rewards shop sub-toggle is off. So it gates on the plain chores module, not the
// rewards-shop gate above.
const { capRoute: choresCapRoute } = moduleRoutes('chores')

interface RewardRow extends QueryResultRow {
  id: string
  title: string
  emoji: string | null
  cost: number
  currency: string
  category: string | null
  sort_order: number
  requires_approval: boolean
}

interface RedemptionRow extends QueryResultRow {
  id: string
  reward_id: string
  person_id: string
  title: string
  emoji: string | null
  cost: number
  currency: string
  status: string
  requested_by: string | null
  decided_by: string | null
  decided_at: string | null
  created_at: string
}

export function presentReward(r: RewardRow) {
  return { id: r.id, title: r.title, emoji: r.emoji, cost: r.cost, currency: r.currency, category: r.category, sortOrder: r.sort_order, requiresApproval: r.requires_approval }
}

export function presentRedemption(r: RedemptionRow & { person_name?: string | null; avatar_emoji?: string | null; color_hex?: string | null }) {
  return {
    id: r.id,
    rewardId: r.reward_id,
    personId: r.person_id,
    personName: r.person_name ?? null,
    personAvatar: r.avatar_emoji ?? null,
    personColor: r.color_hex ?? null,
    title: r.title,
    emoji: r.emoji,
    cost: r.cost,
    currency: r.currency,
    status: r.status,
    decidedAt: r.decided_at,
    createdAt: r.created_at,
  }
}

export async function listRewards(householdId: string): Promise<RewardRow[]> {
  const { rows } = await query<RewardRow>(
    `select * from rewards where household_id=$1 and deleted_at is null order by sort_order, lower(title)`,
    [householdId]
  )
  return rows
}

export interface RewardInput { title?: unknown; emoji?: unknown; cost?: unknown; currency?: unknown; category?: unknown; requiresApproval?: unknown }

const rewardNotFound = () => httpError(404, 'reward not found', 'NotFound')

function rewardCost(v: unknown): number {
  const n = Number(v)
  if (!Number.isFinite(n)) throw badRequest('cost must be a number')
  return Math.max(0, Math.round(n))
}

// Create a catalog reward (the caller checks reward.manage). A reward with no explicit
// requiresApproval inherits the household default.
export async function createReward(tenant: Tenant, body: RewardInput): Promise<RewardRow> {
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  if (!title) throw badRequest('title is required')
  const currency = (typeof body.currency === 'string' && body.currency.trim()) || (await getDefaultCurrencyKey(tenant.householdId))
  const category = (typeof body.category === 'string' && body.category.trim()) || null
  const requiresApproval = typeof body.requiresApproval === 'boolean'
    ? body.requiresApproval
    : await getRewardsRequireApproval(tenant.householdId)
  const cost = body.cost == null ? 0 : rewardCost(body.cost)
  const { rows } = await query<RewardRow>(
    `insert into rewards (household_id, title, emoji, cost, currency, category, requires_approval)
     values ($1,$2,$3,$4,$5,$6,$7) returning *`,
    [tenant.householdId, title, body.emoji ?? null, cost, currency, category, requiresApproval]
  )
  return rows[0]
}

// Edit a reward; only the fields present change.
export async function updateReward(householdId: string, id: string, body: RewardInput): Promise<RewardRow> {
  const sets: string[] = []
  const vals: unknown[] = []
  let i = 1
  if (typeof body.title === 'string') {
    if (!body.title.trim()) throw badRequest('title cannot be empty')
    sets.push(`title = $${i++}`); vals.push(body.title.trim())
  }
  if ('emoji' in body) { sets.push(`emoji = $${i++}`); vals.push(body.emoji ?? null) }
  if (body.cost != null) { sets.push(`cost = $${i++}`); vals.push(rewardCost(body.cost)) }
  if (typeof body.currency === 'string' && body.currency.trim()) { sets.push(`currency = $${i++}`); vals.push(body.currency.trim()) }
  if ('category' in body) { sets.push(`category = $${i++}`); vals.push((typeof body.category === 'string' && body.category.trim()) || null) }
  if (typeof body.requiresApproval === 'boolean') { sets.push(`requires_approval = $${i++}`); vals.push(body.requiresApproval) }
  if (sets.length === 0) throw badRequest('no updatable fields')
  vals.push(householdId, id)
  const { rows } = await query<RewardRow>(
    `update rewards set ${sets.join(', ')} where household_id = $${i++} and id = $${i} and deleted_at is null returning *`,
    vals
  )
  if (!rows[0]) throw rewardNotFound()
  return rows[0]
}

// Archiving is a soft delete: redemption history and ledger rows snapshot title and cost,
// so they are untouched and the reward can be restored.
export async function archiveReward(householdId: string, id: string): Promise<boolean> {
  const { rowCount } = await query(
    `update rewards set deleted_at=now() where household_id=$1 and id=$2 and deleted_at is null`,
    [householdId, id]
  )
  return !!rowCount
}

export async function listArchivedRewards(householdId: string): Promise<RewardRow[]> {
  const { rows } = await query<RewardRow>(
    `select * from rewards where household_id=$1 and deleted_at is not null order by deleted_at desc`,
    [householdId]
  )
  return rows
}

export async function restoreReward(householdId: string, id: string): Promise<RewardRow | null> {
  const { rows } = await query<RewardRow>(
    `update rewards set deleted_at=null where household_id=$1 and id=$2 and deleted_at is not null returning *`,
    [householdId, id]
  )
  return rows[0] ?? null
}

// The newest 100 redemptions, optionally of one status, with who they're for.
export async function listRedemptions(householdId: string, status?: string | null) {
  const params: unknown[] = [householdId]
  let where = `r.household_id=$1 and r.deleted_at is null`
  if (status) { params.push(status); where += ` and r.status=$${params.length}` }
  const { rows } = await query<RedemptionRow & { person_name: string | null; avatar_emoji: string | null; color_hex: string | null }>(
    // The persons join carries the household predicate so a row that somehow
    // holds a foreign person_id resolves to nulls, never a stranger's profile.
    `select r.*, p.name as person_name, p.avatar_emoji, p.color_hex
       from reward_redemptions r
       left join persons p on p.id = r.person_id and p.household_id = r.household_id
      where ${where} order by r.created_at desc limit 100`,
    params
  )
  return rows.map(presentRedemption)
}

// Household default applied to *new* rewards (households.settings.rewards.requireApproval).
// Defaults to true. Per-reward `requires_approval` is the actual gate at redeem time; this
// is just the value a freshly created reward inherits (overridable per reward). A parent
// sets it in Settings → Chores & rewards.
export async function getRewardsRequireApproval(householdId: string): Promise<boolean> {
  const { rows } = await query<{ v: boolean | null }>(
    `select (settings #>> '{rewards,requireApproval}')::boolean as v from households where id=$1`,
    [householdId]
  )
  return rows[0]?.v ?? true
}

export async function balanceFor(householdId: string, personId: string, currency = 'stars'): Promise<number> {
  const { rows } = await query<{ balance: string | null }>(
    `select coalesce(sum(amount),0) as balance from ledger_entries
       where household_id=$1 and person_id=$2 and currency=$3 and deleted_at is null`,
    [householdId, personId, currency]
  )
  return Number(rows[0]?.balance ?? 0)
}

// Ad-hoc "spot-award": a parent hands a person stars on the spot ("5 stars for
// being so helpful"), not tied to any chore. A single positive ledger entry
// (reason 'spot_award', null ref) — no transaction/balance guard, since it only
// ever adds. `note` is the optional free-text reason ("being so helpful today").
export async function awardSpot(
  tenant: Tenant,
  personId: string,
  currency: string | undefined,
  amount: number,
  note?: string | null
): Promise<{ id: string }> {
  assertNotSelfDealing(tenant, personId, 'award stars to')
  const cur = currency?.trim() || (await getDefaultCurrencyKey(tenant.householdId))
  const { rows } = await query<{ id: string }>(
    `insert into ledger_entries (household_id, person_id, currency, amount, reason, ref_type, ref_id, note, created_by)
     values ($1,$2,$3,$4,'spot_award',null,null,$5,$6) returning id`,
    [tenant.householdId, personId, cur, amount, note?.trim() || null, tenant.personId]
  )
  return rows[0]
}

// Per-person balances (per currency) + recent earn/spend history. Returns the
// currency catalog too so the kiosk can render symbols/labels without a second
// fetch. `stars` is kept as the default-currency total for older consumers.
export async function balancesSummary(householdId: string) {
  const currencies = await listCurrencies(householdId)
  const defaultKey = currencies.find((c) => c.is_default)?.key ?? currencies[0]?.key ?? 'stars'
  const people = await query<{ id: string; name: string | null; avatar_emoji: string | null; color_hex: string | null }>(
    `select id, name, avatar_emoji, color_hex from persons where household_id=$1 and deleted_at is null order by sort_order, created_at`,
    [householdId]
  )
  const balances = await query<{ person_id: string; currency: string; balance: string }>(
    `select person_id, currency, sum(amount) as balance from ledger_entries
       where household_id=$1 and deleted_at is null group by person_id, currency`,
    [householdId]
  )
  const recent = await query<{ person_id: string; amount: number; reason: string; currency: string; created_at: string }>(
    `select person_id, amount, reason, currency, created_at from ledger_entries
       where household_id=$1 and deleted_at is null order by created_at desc limit 50`,
    [householdId]
  )
  const byPerson = new Map<string, Map<string, number>>()
  for (const b of balances.rows) {
    if (!byPerson.has(b.person_id)) byPerson.set(b.person_id, new Map())
    byPerson.get(b.person_id)!.set(b.currency, Number(b.balance))
  }
  return {
    currencies: currencies.map(presentCurrency),
    people: people.rows.map((p) => {
      const m = byPerson.get(p.id) ?? new Map<string, number>()
      return {
        personId: p.id,
        name: p.name,
        avatarEmoji: p.avatar_emoji,
        colorHex: p.color_hex,
        stars: m.get(defaultKey) ?? 0,
        // one entry per catalog currency, so zero balances still render as chips
        balances: currencies.map((c) => ({ currency: c.key, balance: m.get(c.key) ?? 0 })),
        recent: recent.rows
          .filter((e) => e.person_id === p.id)
          .slice(0, 8)
          .map((e) => ({ amount: e.amount, reason: e.reason, currency: e.currency, createdAt: e.created_at })),
      }
    }),
  }
}

// A kid redeems a reward (snapshots cost/title). When the *reward* requires approval
// this is a *pending* request a parent must OK; otherwise it's auto-approved and the debit
// is written immediately — but a balance guard still applies, so a kid can never redeem
// what they haven't earned. Returns the redemption row, an `{ error }` (can't afford the
// auto path, or this person's request for it is still pending), or null (reward not found).
export async function requestRedemption(tenant: Tenant, rewardId: string, personId: string): Promise<RedemptionRow | { error: string } | null> {
  const { rows } = await query<RewardRow>(
    `select * from rewards where household_id=$1 and id=$2 and deleted_at is null`,
    [tenant.householdId, rewardId]
  )
  const reward = rows[0]
  if (!reward) return null

  // This reward needs a parent → a pending request for the approval queue.
  if (reward.requires_approval) {
    return withTransaction(async (client) => {
      await lockBalance(client, tenant.householdId, personId, reward.currency)
      const waiting = await client.query(
        `select 1 from reward_redemptions
          where household_id=$1 and reward_id=$2 and person_id=$3 and status='pending' and deleted_at is null limit 1`,
        [tenant.householdId, rewardId, personId]
      )
      if (waiting.rows.length) return rollback({ error: 'This reward is already waiting for approval.' })
      const { rows: ins } = await client.query<RedemptionRow>(
        `insert into reward_redemptions
           (household_id, reward_id, person_id, title, emoji, cost, currency, status, requested_by)
         values ($1,$2,$3,$4,$5,$6,$7,'pending',$8) returning *`,
        [tenant.householdId, rewardId, personId, reward.title, reward.emoji, reward.cost, reward.currency, tenant.personId]
      )
      return ins[0]
    })
  }

  // Gate off → auto-approve: insert as approved + write the debit, transactionally, so a
  // redemption never lands without its matching ledger row. `decided_by` stays null (no
  // parent decided — the household opted into instant redemption).
  return withTransaction(async (client) => {
    await lockBalance(client, tenant.householdId, personId, reward.currency)
    const bal = await client.query<{ balance: string | null }>(
      `select coalesce(sum(amount),0) as balance from ledger_entries
         where household_id=$1 and person_id=$2 and currency=$3 and deleted_at is null`,
      [tenant.householdId, personId, reward.currency]
    )
    if (Number(bal.rows[0]?.balance ?? 0) < reward.cost) {
      return rollback({ error: 'not enough stars' })
    }
    const ins = await client.query<RedemptionRow>(
      `insert into reward_redemptions
         (household_id, reward_id, person_id, title, emoji, cost, currency, status, requested_by, decided_at)
       values ($1,$2,$3,$4,$5,$6,$7,'approved',$8, now()) returning *`,
      [tenant.householdId, rewardId, personId, reward.title, reward.emoji, reward.cost, reward.currency, tenant.personId]
    )
    const red = ins.rows[0]
    const led = await client.query<{ id: string }>(
      `insert into ledger_entries (household_id, person_id, currency, amount, reason, ref_type, ref_id, created_by)
       values ($1,$2,$3,$4,'reward_redeemed','reward_redemption',$5,$6) returning id`,
      [tenant.householdId, personId, reward.currency, -reward.cost, red.id, tenant.personId]
    )
    const upd = await client.query<RedemptionRow>(
      `update reward_redemptions set ledger_id=$1 where id=$2 returning *`,
      [led.rows[0].id, red.id]
    )
    return upd.rows[0]
  })
}

// Parent approves → write the debit ledger entry and link it. Transactional so a
// redemption never approves without its matching ledger row.
export async function decideRedemption(tenant: Tenant, id: string, approve: boolean): Promise<{ redemption: RedemptionRow } | { error: string } | null> {
  return withTransaction(async (client) => {
    const cur = await client.query<RedemptionRow>(
      `select * from reward_redemptions where household_id=$1 and id=$2 and deleted_at is null for update`,
      [tenant.householdId, id]
    )
    const red = cur.rows[0]
    if (!red) { return rollback(null) }
    if (red.status !== 'pending') { return rollback({ error: 'already decided' }) }
    if (approve) assertNotSelfDealing(tenant, red.person_id, 'approve a redemption for')

    if (!approve) {
      const upd = await client.query<RedemptionRow>(
        `update reward_redemptions set status='denied', decided_by=$1, decided_at=now() where id=$2 returning *`,
        [tenant.personId, id]
      )
      return { redemption: upd.rows[0] }
    }

    await lockBalance(client, tenant.householdId, red.person_id, red.currency)
    const bal = await client.query<{ balance: string | null }>(
      `select coalesce(sum(amount),0) as balance from ledger_entries
         where household_id=$1 and person_id=$2 and currency=$3 and deleted_at is null`,
      [tenant.householdId, red.person_id, red.currency]
    )
    if (Number(bal.rows[0]?.balance ?? 0) < red.cost) {
      return rollback({ error: 'not enough stars' })
    }
    const led = await client.query<{ id: string }>(
      `insert into ledger_entries (household_id, person_id, currency, amount, reason, ref_type, ref_id, created_by)
       values ($1,$2,$3,$4,'reward_redeemed','reward_redemption',$5,$6) returning id`,
      [tenant.householdId, red.person_id, red.currency, -red.cost, id, tenant.personId]
    )
    const upd = await client.query<RedemptionRow>(
      `update reward_redemptions set status='approved', decided_by=$1, decided_at=now(), ledger_id=$2 where id=$3 returning *`,
      [tenant.personId, led.rows[0].id, id]
    )
    return { redemption: upd.rows[0] }
  })
}

export function registerRewardRoutes(api: Api): void {
  // Catalog
  api.get('/api/rewards', tenantRoute(async (tenant) => {
    return { rewards: (await listRewards(tenant.householdId)).map(presentReward) }
  }))

  api.post('/api/rewards', capRoute('reward.manage', async (tenant, req: Request, res: Response) => {
    const reward = await createReward(tenant, (req.body ?? {}) as RewardInput)
    return res.status(201).json({ reward: presentReward(reward) })
  }))

  // Edit a reward (title / emoji / cost / currency / requiresApproval).
  api.patch('/api/rewards/:id', capRoute('reward.manage', async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    if (!isUuid(id)) return res.status(404).json({ error: 'NotFound', message: 'reward not found' })
    return { reward: presentReward(await updateReward(tenant.householdId, id, (req.body ?? {}) as RewardInput)) }
  }))

  api.delete('/api/rewards/:id', capRoute('reward.manage', async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    if (!isUuid(id)) return res.status(404).json({ error: 'NotFound', message: 'reward not found' })
    if (!(await archiveReward(tenant.householdId, id))) return res.status(404).json({ error: 'NotFound', message: 'reward not found' })
    return res.status(204).send('')
  }))

  // Archived (soft-deleted) rewards — admin only; powers the collapsed "Archived"
  // section. Deleting is a soft archive, so redemption history + ledger entries
  // (which snapshot title/cost) are untouched and a reward can be restored.
  api.get('/api/rewards/archived', capRoute('reward.manage', async (tenant) => {
    return { rewards: (await listArchivedRewards(tenant.householdId)).map(presentReward) }
  }))

  // Restore an archived reward to the catalog (admin).
  api.post('/api/rewards/:id/restore', capRoute('reward.manage', async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    if (!isUuid(id)) return res.status(404).json({ error: 'NotFound', message: 'reward not found' })
    const reward = await restoreReward(tenant.householdId, id)
    if (!reward) return res.status(404).json({ error: 'NotFound', message: 'reward not found' })
    return { reward: presentReward(reward) }
  }))

  // Balances + history
  api.get('/api/balances', tenantRoute(async (tenant) => {
    return balancesSummary(tenant.householdId)
  }))

  // Spot-award: a parent grants a person stars on the spot (not tied to a chore).
  // Guarded by the reward.grant capability and the plain chores module — so it
  // works even when the rewards shop sub-toggle is off (it's an *earn*, not a spend).
  api.post('/api/persons/:id/award', choresCapRoute('reward.grant', async (tenant, req: Request, res: Response) => {
    const personId = req.params.id ?? ''
    if (!isUuid(personId)) return res.status(404).json({ error: 'NotFound', message: 'person not found' })
    // The ledger row is stamped with the CALLER's household but the id from the URL —
    // without this, an admin could credit (and so alter the Today board of) a person
    // in someone else's household.
    await assertPersonInHousehold(tenant.householdId, personId)
    const body = (req.body ?? {}) as { amount?: number; currency?: string; note?: string }
    const amount = Math.round(Number(body.amount))
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'BadRequest', message: 'amount must be a positive number' })
    }
    const entry = await awardSpot(tenant, personId, body.currency, amount, body.note)
    return res.status(201).json({ id: entry.id })
  }))

  // Redemptions
  api.get('/api/redemptions', tenantRoute(async (tenant, req: Request) => {
    const status = (req.query?.status as string | undefined)?.trim()
    return { redemptions: await listRedemptions(tenant.householdId, status) }
  }))

  api.post('/api/rewards/:id/redeem', tenantRoute(async (tenant, req: Request, res: Response) => {
    const id = req.params.id ?? ''
    if (!isUuid(id)) return res.status(404).json({ error: 'NotFound', message: 'reward not found' })
    const body = (req.body ?? {}) as { personId?: string }
    const personId = body.personId?.trim() || tenant.personId
    if (!isUuid(personId)) return res.status(400).json({ error: 'BadRequest', message: 'valid personId required' })
    await assertPersonInHousehold(tenant.householdId, personId)
    // Spending your own balance is yours to decide; spending someone else's is a
    // parent action — the same rule POST /api/conversions/:id/apply enforces.
    await assertSelfOrCapability(tenant, tenant.personId, personId, 'reward.manage')
    const red = await requestRedemption(tenant, id, personId)
    if (red === null) return res.status(404).json({ error: 'NotFound', message: 'reward not found' })
    if ('error' in red) return res.status(409).json({ error: 'Conflict', message: red.error })
    return res.status(201).json({ redemption: presentRedemption(red) })
  }))

  // Reward-approval policy (households.settings.rewards.requireApproval). GET for any
  // member (so the redeem UI can phrase itself); PUT is admin-only.
  api.get('/api/rewards/settings', tenantRoute(async (tenant) => {
    return { requireApproval: await getRewardsRequireApproval(tenant.householdId) }
  }))

  api.put('/api/rewards/settings', capRoute('reward.manage', async (tenant, req: Request, res: Response) => {
    const body = (req.body ?? {}) as { requireApproval?: boolean }
    if (typeof body.requireApproval !== 'boolean') {
      return res.status(400).json({ error: 'BadRequest', message: 'requireApproval must be a boolean' })
    }
    await query(
      `update households set settings = coalesce(settings, '{}'::jsonb)
         || jsonb_build_object('rewards', jsonb_build_object('requireApproval', $2::boolean))
       where id = $1`,
      [tenant.householdId, body.requireApproval]
    )
    return { requireApproval: body.requireApproval }
  }))

  api.post('/api/redemptions/:id/approve', capRoute('reward.approve', async (tenant, req: Request, res: Response) => {
    return decide(tenant, req, res, true)
  }))

  api.post('/api/redemptions/:id/deny', capRoute('reward.approve', async (tenant, req: Request, res: Response) => {
    return decide(tenant, req, res, false)
  }))

  async function decide(tenant: Tenant, req: Request, res: Response, approve: boolean) {
    const id = req.params.id ?? ''
    if (!isUuid(id)) return res.status(404).json({ error: 'NotFound', message: 'redemption not found' })
    const result = await decideRedemption(tenant, id, approve)
    if (result === null) return res.status(404).json({ error: 'NotFound', message: 'redemption not found' })
    if ('error' in result) return res.status(409).json({ error: 'Conflict', message: result.error })
    return res.status(200).json({ redemption: presentRedemption(result.redemption) })
  }

  // Register the reward capture target (Tier 2 mutate: redeem) into the capture
  // registry so /api/capture/{resolve,commit} can dispatch to it.
  registerRewardCaptureTarget()
}
