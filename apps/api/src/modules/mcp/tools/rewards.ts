import { balancesSummary, listRewards, presentReward } from '../../rewards/rewards'
import { defineTool } from '../registry'
import { capped, truncNote } from '../args'
import { DATA_NOTE, READ } from './shared'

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

defineTool({
  name: 'list_rewards',
  description:
    "The household's reward catalog: what each reward costs and in which currency, and whether redeeming it needs a parent's OK. A reward id works with redeem_reward; get_reward_balances says what each member can afford." +
    DATA_NOTE,
  scope: 'rewards:read',
  module: 'rewards',
  annotations: { title: 'List rewards', ...READ },
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  run: async (tenant) => {
    const rewards = (await listRewards(tenant.householdId)).map((r) => {
      const { id, title, emoji, cost, currency, category, requiresApproval } = presentReward(r)
      return { id, title, emoji, cost, currency, category, requiresApproval }
    })
    const c = capped(rewards, MAX_REWARDS)
    const named = c.items.map((r) => `${r.title} (${r.cost} ${r.currency})`).join(', ')
    return { data: c, summary: c.total ? `${c.total} reward(s): ${named}${truncNote(c)}.` : 'No rewards yet.' }
  },
})
