import {
  archiveReward,
  awardSpot,
  balanceFor,
  balancesSummary,
  createReward,
  decideRedemption,
  listArchivedRewards,
  listRedemptions,
  listRewards,
  presentRedemption,
  presentReward,
  restoreReward,
  updateReward,
  type RewardInput,
} from '../../rewards/rewards'
import { applyConversion, getDefaultCurrencyKey, listConversions, listCurrencies, presentConversion } from '../../currencies/currencies'
import { setSavingToward } from '../../persons/persons'
import type { Tenant } from '../../households/households'
import { assertPersonInHousehold } from '../../../platform/household-refs'
import { assertSelfAdultOrCapability, assertSelfOrCapability, requireCapability } from '../../../platform/permissions'
import { defineTool, ToolInputError } from '../registry'
import { capped, ID_SCHEMA, optBool, optEnum, optNumber, optString, optUuid, reqString, reqUuid, truncNote } from '../args'
import { DATA_NOTE, DESTRUCTIVE, READ, WRITE } from './shared'

defineTool({
  name: 'get_reward_balances',
  description: "Each family member's reward balance in every currency the household uses (stars by default)." + DATA_NOTE,
  scope: 'rewards:read',
  module: 'rewards',
  annotations: { title: 'Get reward balances', ...READ },
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  run: async (tenant) => {
    const summary = await balancesSummary(tenant.householdId)
    const people = summary.people.map((p) => ({ personId: p.personId, name: p.name, balances: p.balances }))
    return {
      data: { currencies: summary.currencies.map((c) => c.key), people },
      summary: people.map((p) => `${p.name}: ${p.balances.map((b) => `${b.balance} ${b.currency}`).join(', ')}`).join('; '),
    }
  },
})

const MAX_REWARDS = 200
const MAX_COST = 1_000_000
const MAX_AWARD = 100_000
const MAX_TIMES = 100

const agentReward = (r: Parameters<typeof presentReward>[0]) => {
  const { id, title, emoji, cost, currency, category, requiresApproval } = presentReward(r)
  return { id, title, emoji, cost, currency, category, requiresApproval }
}

defineTool({
  name: 'list_rewards',
  description:
    "The household's reward catalog: what each reward costs and in which currency, and whether redeeming it needs a parent's OK. A reward id works with redeem_reward, update_reward and archive_reward; get_reward_balances says what each member can afford. " +
    "archived: true lists the archived rewards instead (ids for restore_reward; needs a parent's permission)." +
    DATA_NOTE,
  scope: 'rewards:read',
  module: 'rewards',
  annotations: { title: 'List rewards', ...READ },
  inputSchema: {
    type: 'object',
    properties: { archived: { type: 'boolean', description: 'List archived rewards instead of the live catalog' } },
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const archived = optBool(args, 'archived') ?? false
    if (archived) await requireCapability(tenant, 'reward.manage')
    const rows = archived ? await listArchivedRewards(tenant.householdId) : await listRewards(tenant.householdId)
    const c = capped(rows.map(agentReward), MAX_REWARDS)
    const named = c.items.map((r) => `${r.title} (${r.cost} ${r.currency})`).join(', ')
    const noun = archived ? 'archived reward(s)' : 'reward(s)'
    return { data: c, summary: c.total ? `${c.total} ${noun}: ${named}${truncNote(c)}.` : archived ? 'No archived rewards.' : 'No rewards yet.' }
  },
})

async function optCurrency(tenant: Tenant, args: Record<string, unknown>): Promise<string | undefined> {
  const key = optString(args, 'currency', 64)
  if (key === undefined) return undefined
  const known = (await listCurrencies(tenant.householdId)).map((c) => c.key)
  if (!known.includes(key)) throw new ToolInputError(`currency must be one of ${known.join(', ')}`)
  return key
}

function optCost(args: Record<string, unknown>): number | undefined {
  const v = optNumber(args, 'cost')
  if (v !== undefined && (!Number.isInteger(v) || v < 0 || v > MAX_COST)) throw new ToolInputError(`cost must be a whole number from 0 to ${MAX_COST}`)
  return v
}

const REWARD_FIELDS = {
  title: { type: 'string', maxLength: 200 },
  emoji: { type: 'string', maxLength: 16 },
  cost: { type: 'integer', minimum: 0, maximum: MAX_COST, description: 'Price in the currency' },
  currency: { type: 'string', maxLength: 64, description: 'A currency key from get_reward_balances (default: the household default)' },
  category: { type: 'string', maxLength: 64 },
  requiresApproval: { type: 'boolean', description: "Redeeming it needs a parent's OK (default: the household setting)" },
}

defineTool({
  name: 'create_reward',
  description: "Add a reward to the household's catalog. Needs a parent's permission." + DATA_NOTE,
  scope: 'rewards:write',
  module: 'rewards',
  annotations: { title: 'Create a reward', ...WRITE },
  inputSchema: { type: 'object', properties: REWARD_FIELDS, required: ['title', 'cost'], additionalProperties: false },
  run: async (tenant, args) => {
    const input: RewardInput = {
      title: reqString(args, 'title', 200),
      emoji: optString(args, 'emoji', 16) ?? null,
      cost: optCost(args) ?? 0,
      currency: await optCurrency(tenant, args),
      category: optString(args, 'category', 64) ?? null,
      requiresApproval: optBool(args, 'requiresApproval'),
    }
    await requireCapability(tenant, 'reward.manage')
    const reward = await createReward(tenant, input)
    return { data: { reward: agentReward(reward) }, summary: `Added reward "${reward.title}" (${reward.cost} ${reward.currency}).`, createdId: reward.id }
  },
})

defineTool({
  name: 'update_reward',
  description:
    "Edit a reward: rewardId from list_rewards, and only the fields to change. Pass null to clear emoji or category. Needs a parent's permission." + DATA_NOTE,
  scope: 'rewards:write',
  module: 'rewards',
  annotations: { title: 'Edit a reward', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      rewardId: { ...ID_SCHEMA, description: 'A reward id from list_rewards' },
      ...REWARD_FIELDS,
      emoji: { type: ['string', 'null'], maxLength: 16 },
      category: { type: ['string', 'null'], maxLength: 64 },
    },
    required: ['rewardId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const rewardId = reqUuid(args, 'rewardId')
    const input: RewardInput = {}
    if (args.title !== undefined) input.title = reqString(args, 'title', 200)
    if (args.emoji !== undefined) input.emoji = optString(args, 'emoji', 16) ?? null
    if (args.category !== undefined) input.category = optString(args, 'category', 64) ?? null
    const cost = optCost(args)
    if (cost !== undefined) input.cost = cost
    const currency = await optCurrency(tenant, args)
    if (currency !== undefined) input.currency = currency
    const requiresApproval = optBool(args, 'requiresApproval')
    if (requiresApproval !== undefined) input.requiresApproval = requiresApproval
    if (!Object.keys(input).length) throw new ToolInputError('pass at least one field to change')
    await requireCapability(tenant, 'reward.manage')
    const reward = await updateReward(tenant.householdId, rewardId, input)
    return { data: { reward: agentReward(reward) }, summary: `Updated reward "${reward.title}".` }
  },
})

defineTool({
  name: 'archive_reward',
  description:
    "Take a reward off the catalog (rewardId from list_rewards). Past redemptions keep their history, and restore_reward brings it back. Needs a parent's permission." + DATA_NOTE,
  scope: 'rewards:write',
  module: 'rewards',
  annotations: { title: 'Archive a reward', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: { rewardId: { ...ID_SCHEMA, description: 'A reward id from list_rewards' } },
    required: ['rewardId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const rewardId = reqUuid(args, 'rewardId')
    await requireCapability(tenant, 'reward.manage')
    if (!(await archiveReward(tenant.householdId, rewardId))) throw new ToolInputError('reward not found')
    return { data: { ok: true, rewardId }, summary: 'Reward archived.' }
  },
})

defineTool({
  name: 'restore_reward',
  description: "Put an archived reward back on the catalog (rewardId from list_rewards with archived: true). Needs a parent's permission." + DATA_NOTE,
  scope: 'rewards:write',
  module: 'rewards',
  annotations: { title: 'Restore a reward', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: { rewardId: { ...ID_SCHEMA, description: 'An archived reward id' } },
    required: ['rewardId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const rewardId = reqUuid(args, 'rewardId')
    await requireCapability(tenant, 'reward.manage')
    const reward = await restoreReward(tenant.householdId, rewardId)
    if (!reward) throw new ToolInputError('reward not found')
    return { data: { reward: agentReward(reward) }, summary: `Restored reward "${reward.title}".` }
  },
})

const REDEMPTION_STATUSES = ['pending', 'approved', 'denied'] as const

const agentRedemption = (r: ReturnType<typeof presentRedemption>) => ({
  id: r.id,
  rewardId: r.rewardId,
  title: r.title,
  emoji: r.emoji,
  cost: r.cost,
  currency: r.currency,
  status: r.status,
  person: { id: r.personId, name: r.personName },
  requestedAt: r.createdAt,
  decidedAt: r.decidedAt,
})

defineTool({
  name: 'list_redemptions',
  description:
    "Reward redemptions, newest first (up to 100). status 'pending' is the queue waiting for a parent's OK; approve_redemption or deny_redemption takes one of these ids." +
    DATA_NOTE,
  scope: 'rewards:read',
  module: 'rewards',
  annotations: { title: 'List redemptions', ...READ },
  inputSchema: {
    type: 'object',
    properties: { status: { type: 'string', enum: [...REDEMPTION_STATUSES] } },
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const status = optEnum(args, 'status', REDEMPTION_STATUSES)
    const items = (await listRedemptions(tenant.householdId, status)).map(agentRedemption)
    const named = items.slice(0, 10).map((r) => `${r.person.name ?? 'someone'}: ${r.title} (${r.status})`).join('; ')
    return { data: { items, total: items.length }, summary: items.length ? `${items.length} redemption(s): ${named}.` : 'No redemptions.' }
  },
})

function defineDecision(name: 'approve_redemption' | 'deny_redemption', approve: boolean): void {
  defineTool({
    name,
    description: (approve
      ? "Approve a pending redemption (id from list_redemptions with status 'pending'): the cost comes off the member's balance. Refused if they can no longer afford it. Needs a parent's permission."
      : "Deny a pending redemption (id from list_redemptions with status 'pending'): nothing is spent. Needs a parent's permission.") + DATA_NOTE,
    scope: 'rewards:write',
    module: 'rewards',
    annotations: { title: approve ? 'Approve a redemption' : 'Deny a redemption', ...WRITE },
    inputSchema: {
      type: 'object',
      properties: { redemptionId: { ...ID_SCHEMA, description: 'A pending redemption id from list_redemptions' } },
      required: ['redemptionId'],
      additionalProperties: false,
    },
    run: async (tenant, args) => {
      const redemptionId = reqUuid(args, 'redemptionId')
      await requireCapability(tenant, 'reward.approve')
      const result = await decideRedemption(tenant, redemptionId, approve)
      if (result === null) throw new ToolInputError('redemption not found')
      if ('error' in result) throw new ToolInputError(result.error)
      const r = presentRedemption(result.redemption)
      return { data: { redemption: { id: r.id, title: r.title, cost: r.cost, currency: r.currency, status: r.status, personId: r.personId } }, summary: `${approve ? 'Approved' : 'Denied'} "${r.title}".` }
    },
  })
}
defineDecision('approve_redemption', true)
defineDecision('deny_redemption', false)

defineTool({
  name: 'award_balance',
  description:
    "Give a member stars (or another currency) on the spot, not tied to a chore — e.g. 5 stars for helping out. amount is a positive whole number; note says why. Works even when the reward shop is off. Needs a parent's permission." +
    DATA_NOTE,
  scope: 'rewards:write',
  // An earn, not a spend: gated on chores alone, like POST /api/persons/:id/award.
  module: 'chores',
  annotations: { title: 'Award stars', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      personId: { ...ID_SCHEMA, description: 'A member id from list_family' },
      amount: { type: 'integer', minimum: 1, maximum: MAX_AWARD },
      currency: REWARD_FIELDS.currency,
      note: { type: 'string', maxLength: 300, description: 'Why, in a few words' },
    },
    required: ['personId', 'amount'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const personId = reqUuid(args, 'personId')
    const amount = optNumber(args, 'amount')
    if (amount === undefined || !Number.isInteger(amount) || amount < 1 || amount > MAX_AWARD) {
      throw new ToolInputError(`amount must be a whole number from 1 to ${MAX_AWARD}`)
    }
    const note = optString(args, 'note', 300)
    const currency = (await optCurrency(tenant, args)) ?? (await getDefaultCurrencyKey(tenant.householdId))
    await requireCapability(tenant, 'reward.grant')
    await assertPersonInHousehold(tenant.householdId, personId)
    const entry = await awardSpot(tenant, personId, currency, amount, note)
    const balance = await balanceFor(tenant.householdId, personId, currency)
    return { data: { ok: true, personId, amount, currency, balance }, summary: `Awarded ${amount} ${currency}; new balance ${balance}.`, createdId: entry.id }
  },
})

defineTool({
  name: 'set_saving_toward',
  description:
    "Pin the reward a member is saving toward (shown with their progress), or rewardId null to clear it. personId defaults to the signed-in member; setting someone else's needs an adult or a parent's permission." + DATA_NOTE,
  scope: 'rewards:write',
  module: 'rewards',
  annotations: { title: 'Set saving toward', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      personId: { ...ID_SCHEMA, description: 'A member id from list_family (default: the signed-in member)' },
      rewardId: { ...ID_SCHEMA, type: ['string', 'null'], description: 'A reward id from list_rewards, or null to clear' },
    },
    required: ['rewardId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    if (args.rewardId === undefined) throw new ToolInputError('rewardId is required (null clears it)')
    const rewardId = args.rewardId === null ? null : reqUuid(args, 'rewardId')
    const personId = optUuid(args, 'personId') ?? tenant.personId
    await assertSelfAdultOrCapability(tenant, personId, 'reward.manage')
    const person = await setSavingToward(tenant.householdId, personId, rewardId)
    if (!person) throw new ToolInputError('member or reward not found')
    return { data: { ok: true, personId, rewardId }, summary: rewardId ? `${person.name} is now saving toward that reward.` : `Cleared what ${person.name} is saving toward.` }
  },
})

defineTool({
  name: 'list_conversions',
  description: "The household's currency trades, e.g. 5 stars → 10 screen minutes. A conversion id works with apply_conversion." + DATA_NOTE,
  scope: 'rewards:read',
  module: 'rewards',
  annotations: { title: 'List conversions', ...READ },
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  run: async (tenant) => {
    const items = (await listConversions(tenant.householdId)).map(presentConversion).map(({ id, fromCurrency, toCurrency, fromAmount, toAmount }) => ({ id, fromCurrency, toCurrency, fromAmount, toAmount }))
    return {
      data: { items, total: items.length },
      summary: items.length ? items.map((c) => `${c.fromAmount} ${c.fromCurrency} → ${c.toAmount} ${c.toCurrency}`).join('; ') : 'No conversions set up.',
    }
  },
})

defineTool({
  name: 'apply_conversion',
  description:
    "Trade one currency for another with a conversion from list_conversions, times over (default 1). personId defaults to the signed-in member; trading someone else's balance needs a parent's permission. Refused if the balance is too low." +
    DATA_NOTE,
  scope: 'rewards:write',
  module: 'rewards',
  annotations: { title: 'Apply a conversion', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      conversionId: { ...ID_SCHEMA, description: 'A conversion id from list_conversions' },
      personId: { ...ID_SCHEMA, description: 'Whose balance (default: the signed-in member)' },
      times: { type: 'integer', minimum: 1, maximum: MAX_TIMES },
    },
    required: ['conversionId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const conversionId = reqUuid(args, 'conversionId')
    const personId = optUuid(args, 'personId') ?? tenant.personId
    const times = optNumber(args, 'times') ?? 1
    if (!Number.isInteger(times) || times < 1 || times > MAX_TIMES) throw new ToolInputError(`times must be a whole number from 1 to ${MAX_TIMES}`)
    await assertPersonInHousehold(tenant.householdId, personId)
    await assertSelfOrCapability(tenant, tenant.personId, personId, 'reward.manage')
    const result = await applyConversion(tenant, conversionId, personId, times)
    if (!result.ok) throw new ToolInputError(result.error)
    return { data: { from: result.from, to: result.to }, summary: `Traded ${result.from.amount} ${result.from.currency} for ${result.to.amount} ${result.to.currency}.` }
  },
})
