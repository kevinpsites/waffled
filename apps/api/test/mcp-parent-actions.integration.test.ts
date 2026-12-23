// The parent-action MCP tools: chore delete / undo / send back, the reward catalog, the
// redemption queue, awards, saving toward, conversions, and goal + goal-list + recap writes.
// Each calls the service its route uses, so it is held to the same capability checks,
// validation and household scope; another household's id reads as not found.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startMcpHarness, bearer, keyed, json, type McpHarness } from './helpers/mcp'
import { localYmd } from '../src/modules/capture/tz'

const TZ = 'America/Chicago'
const UNKNOWN = '11111111-2222-4333-8444-555555555555'
let h: McpHarness
let kevin = ''
let kelly = { id: '', token: '' }
let wally = { id: '', token: '' }
let otherHousehold = ''
let today = ''

type Result = Awaited<ReturnType<McpHarness['tool']>>
const ok = (res: Result) => expect(res.isError, JSON.stringify(res.content)).toBeFalsy()
const refused = (res: Result, re: RegExp) => {
  expect(res.isError, JSON.stringify(res.content)).toBe(true)
  expect(res.content[0].text).toMatch(re)
}
const DENIED = /permission/i
const NOT_FOUND = /not found/i
const lastAudit = async () =>
  (await h.sql<{ tool: string; outcome: string; target_ids: Record<string, unknown> }>(
    `select tool, outcome, target_ids from mcp_audit where household_id = $1 order by created_at desc limit 1`,
    [h.householdId]
  ))[0]
const setModule = (module: string, on: boolean) =>
  h.sql(
    `update households set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{modules}', coalesce(settings->'modules', '{}'::jsonb) || jsonb_build_object($2::text, $3::boolean)) where id = $1`,
    [h.householdId, module, on]
  )
const setRewards = (on: boolean) =>
  h.sql(
    `update households set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{chores}', coalesce(settings->'chores', '{}'::jsonb) || jsonb_build_object('rewards', $2::boolean)) where id = $1`,
    [h.householdId, on]
  )
const listed = async (headers: Record<string, string>) =>
  (json(await h.rpc(headers, 'tools/list')).result.tools as Array<{ name: string }>).map((t) => t.name)

const CHORE_TOOLS = ['delete_chore', 'undo_chore', 'reject_chore']
const REWARD_TOOLS = [
  'create_reward', 'update_reward', 'archive_reward', 'restore_reward', 'list_redemptions', 'approve_redemption',
  'deny_redemption', 'set_saving_toward', 'list_conversions', 'apply_conversion',
]
const GOAL_TOOLS = [
  'get_goal', 'create_goal', 'update_goal', 'delete_goal', 'set_goal_step', 'update_goal_log', 'delete_goal_log',
  'list_goal_lists', 'create_goal_list', 'update_goal_list', 'delete_goal_list', 'list_goal_recap',
  'confirm_goal_recap', 'skip_goal_recap',
]

async function makeChore(args: Record<string, unknown>): Promise<{ choreId: string; instanceId: string }> {
  const res = await h.tool(bearer(kevin), 'create_chore', args)
  ok(res)
  const choreId = res.structuredContent.chore.id
  const day = await h.tool(bearer(kevin), 'list_chores', { date: (args.dueOn as string) ?? today })
  const inst = day.structuredContent.items.find((i: { choreId: string }) => i.choreId === choreId)
  return { choreId, instanceId: inst.id }
}

async function makeReward(args: Record<string, unknown> = {}): Promise<string> {
  const res = await h.tool(bearer(kevin), 'create_reward', { title: 'Ice cream', cost: 5, ...args })
  ok(res)
  return res.structuredContent.reward.id
}

async function makeGoal(token: string, args: Record<string, unknown>): Promise<string> {
  const res = await h.tool(bearer(token), 'create_goal', args)
  ok(res)
  return res.structuredContent.goal.id
}

beforeAll(async () => {
  h = await startMcpHarness()
  kevin = h.owner
  kelly = await h.addMember('Kelly', 'adult')
  wally = await h.addMember('Wally', 'kid')
  today = localYmd(new Date(), TZ)
  otherHousehold = (await h.sql<{ id: string }>(`insert into households (name, timezone) values ('Other','UTC') returning id`))[0].id
})

afterAll(async () => {
  await h?.close()
})

describe('module gates', () => {
  it('hides the chore and goal tools while their module is off', async () => {
    await setModule('chores', false)
    await setModule('goals', false)
    try {
      const names = await listed(bearer(kevin))
      for (const t of [...CHORE_TOOLS, ...REWARD_TOOLS, 'award_balance', ...GOAL_TOOLS]) expect(names, t).not.toContain(t)
      refused(await h.tool(bearer(kevin), 'undo_chore', { id: UNKNOWN }), /chores module is not enabled/)
      refused(await h.tool(bearer(kevin), 'list_goal_lists', {}), /goals module is not enabled/)
    } finally {
      await setModule('chores', true)
      await setModule('goals', true)
    }
    const names = await listed(bearer(kevin))
    for (const t of [...CHORE_TOOLS, ...REWARD_TOOLS, 'award_balance', ...GOAL_TOOLS]) expect(names, t).toContain(t)
  })

  it('hides the reward shop tools when rewards are off, but award_balance stays (it is an earn)', async () => {
    await setRewards(false)
    try {
      const names = await listed(bearer(kevin))
      for (const t of REWARD_TOOLS) expect(names, t).not.toContain(t)
      expect(names).toContain('award_balance')
      refused(await h.tool(bearer(kevin), 'create_reward', { title: 'x', cost: 1 }), /Rewards are turned off/)
    } finally {
      await setRewards(true)
    }
  })

  it('a read-only key sees none of the writes', async () => {
    const key = await h.mintKey(kevin, 'readonly', ['chores:read', 'rewards:read', 'goals:read'])
    const names = await listed(keyed(key))
    expect(names).toEqual(expect.arrayContaining(['list_redemptions', 'list_conversions', 'get_goal', 'list_goal_lists', 'list_goal_recap']))
    for (const t of ['delete_chore', 'create_reward', 'award_balance', 'create_goal', 'confirm_goal_recap']) expect(names, t).not.toContain(t)
  })
})

describe('delete_chore', () => {
  it('deletes a chore through the route service and audits it', async () => {
    const { choreId } = await makeChore({ title: 'Wash the car' })
    const res = await h.tool(bearer(kevin), 'delete_chore', { choreId })
    ok(res)
    expect(await lastAudit()).toMatchObject({ tool: 'delete_chore', outcome: 'ok', target_ids: { choreId } })
    const [row] = await h.sql<{ deleted_at: string | null }>(`select deleted_at from chores where id = $1`, [choreId])
    expect(row.deleted_at).not.toBeNull()
  })

  it("deletes just one occurrence of a recurring chore with scope 'this'", async () => {
    const { choreId, instanceId } = await makeChore({ title: 'Feed the fish', rrule: 'FREQ=DAILY' })
    ok(await h.tool(bearer(kevin), 'delete_chore', { choreId, scope: 'this', instanceId }))
    const [chore] = await h.sql<{ deleted_at: string | null }>(`select deleted_at from chores where id = $1`, [choreId])
    expect(chore.deleted_at).toBeNull()
    const [inst] = await h.sql<{ deleted_at: string | null }>(`select deleted_at from chore_instances where id = $1`, [instanceId])
    expect(inst.deleted_at).not.toBeNull()
  })

  it('needs chore.manage, validates scope, and 404s another household', async () => {
    const { choreId, instanceId } = await makeChore({ title: 'Sweep' })
    refused(await h.tool(bearer(wally.token), 'delete_chore', { choreId }), DENIED)
    expect(await lastAudit()).toMatchObject({ tool: 'delete_chore', outcome: 'denied' })
    refused(await h.tool(bearer(kevin), 'delete_chore', { choreId, scope: 'this' }), /instanceId/)
    refused(await h.tool(bearer(kevin), 'delete_chore', { choreId, instanceId }), /scope/)
    refused(await h.tool(bearer(kevin), 'delete_chore', { choreId: 'nope' }), /id/)
    const [theirs] = await h.sql<{ id: string }>(`insert into chores (household_id, title) values ($1, 'Theirs') returning id`, [otherHousehold])
    refused(await h.tool(bearer(kevin), 'delete_chore', { choreId: theirs.id }), NOT_FOUND)
  })
})

describe('undo_chore and reject_chore', () => {
  it('undo reopens a done chore and takes its stars back', async () => {
    const { instanceId } = await makeChore({ title: 'Make the bed', personId: wally.id, rewardAmount: 3 })
    ok(await h.tool(bearer(wally.token), 'complete_chore', { id: instanceId }))
    const before = await h.sql<{ sum: string }>(`select coalesce(sum(amount),0) as sum from ledger_entries where person_id = $1`, [wally.id])
    const res = await h.tool(bearer(kevin), 'undo_chore', { id: instanceId })
    ok(res)
    expect(res.structuredContent.chore.status).toBe('pending')
    const after = await h.sql<{ sum: string }>(`select coalesce(sum(amount),0) as sum from ledger_entries where person_id = $1`, [wally.id])
    expect(Number(after[0].sum)).toBe(Number(before[0].sum) - 3)
    expect(await lastAudit()).toMatchObject({ tool: 'undo_chore', outcome: 'ok', target_ids: { id: instanceId } })
  })

  it('reject sends an awaiting chore back to pending; it needs chore.approve', async () => {
    const { instanceId } = await makeChore({ title: 'Clean room', personId: wally.id, requiresApproval: true })
    ok(await h.tool(bearer(wally.token), 'complete_chore', { id: instanceId }))
    refused(await h.tool(bearer(wally.token), 'reject_chore', { id: instanceId }), DENIED)
    const res = await h.tool(bearer(kevin), 'reject_chore', { id: instanceId })
    ok(res)
    expect(res.structuredContent.chore.status).toBe('pending')
    refused(await h.tool(bearer(kevin), 'reject_chore', { id: instanceId }), /not awaiting/)
  })

  it("404s another household's occurrence and refuses a bad id", async () => {
    const [c] = await h.sql<{ id: string }>(`insert into chores (household_id, title) values ($1, 'Theirs') returning id`, [otherHousehold])
    const [i] = await h.sql<{ id: string }>(
      `insert into chore_instances (household_id, chore_id, due_on, status, title_snapshot) values ($1, $2, current_date, 'done', 'Theirs') returning id`,
      [otherHousehold, c.id]
    )
    refused(await h.tool(bearer(kevin), 'undo_chore', { id: i.id }), NOT_FOUND)
    refused(await h.tool(bearer(kevin), 'reject_chore', { id: i.id }), /not awaiting|not found/i)
    refused(await h.tool(bearer(kevin), 'undo_chore', {}), /required/)
  })
})

describe('reward catalog', () => {
  it('creates, edits, archives and restores a reward', async () => {
    const res = await h.tool(bearer(kevin), 'create_reward', { title: '  Pick dinner ', emoji: '🍕', cost: 20, requiresApproval: true })
    ok(res)
    const id = res.structuredContent.reward.id
    expect(res.structuredContent.reward).toMatchObject({ title: 'Pick dinner', cost: 20, currency: 'stars', requiresApproval: true })
    expect(await lastAudit()).toMatchObject({ tool: 'create_reward', outcome: 'ok', target_ids: { created: id } })

    const edit = await h.tool(bearer(kevin), 'update_reward', { rewardId: id, cost: 25, emoji: null })
    ok(edit)
    expect(edit.structuredContent.reward).toMatchObject({ title: 'Pick dinner', cost: 25, emoji: null })

    ok(await h.tool(bearer(kevin), 'archive_reward', { rewardId: id }))
    const live = await h.tool(bearer(kevin), 'list_rewards', {})
    expect(live.structuredContent.items.map((r: { id: string }) => r.id)).not.toContain(id)
    const archived = await h.tool(bearer(kevin), 'list_rewards', { archived: true })
    expect(archived.structuredContent.items.map((r: { id: string }) => r.id)).toContain(id)

    ok(await h.tool(bearer(kevin), 'restore_reward', { rewardId: id }))
    const back = await h.tool(bearer(kevin), 'list_rewards', {})
    expect(back.structuredContent.items.map((r: { id: string }) => r.id)).toContain(id)
  })

  it('needs reward.manage for every catalog write and for the archive', async () => {
    const id = await makeReward()
    refused(await h.tool(bearer(wally.token), 'create_reward', { title: 'Free candy', cost: 0 }), DENIED)
    refused(await h.tool(bearer(wally.token), 'update_reward', { rewardId: id, cost: 0 }), DENIED)
    refused(await h.tool(bearer(wally.token), 'archive_reward', { rewardId: id }), DENIED)
    refused(await h.tool(bearer(wally.token), 'restore_reward', { rewardId: id }), DENIED)
    refused(await h.tool(bearer(wally.token), 'list_rewards', { archived: true }), DENIED)
  })

  it('refuses bad input: blank title, negative or huge cost, unknown currency, empty edit, long text', async () => {
    const id = await makeReward()
    for (const args of [
      { title: '   ', cost: 1 },
      { title: 'x', cost: -1 },
      { title: 'x', cost: 1.5 },
      { title: 'x', cost: 10_000_000 },
      { title: 'x', cost: 1, currency: 'doubloons' },
      { title: 'x'.repeat(201), cost: 1 },
    ]) {
      expect((await h.tool(bearer(kevin), 'create_reward', args)).isError, JSON.stringify(args)).toBe(true)
    }
    refused(await h.tool(bearer(kevin), 'update_reward', { rewardId: id }), /at least one/)
  })

  it("404s another household's reward", async () => {
    const [r] = await h.sql<{ id: string }>(`insert into rewards (household_id, title, cost, currency) values ($1, 'Theirs', 1, 'stars') returning id`, [otherHousehold])
    refused(await h.tool(bearer(kevin), 'update_reward', { rewardId: r.id, cost: 2 }), NOT_FOUND)
    refused(await h.tool(bearer(kevin), 'archive_reward', { rewardId: r.id }), NOT_FOUND)
    await h.sql(`update rewards set deleted_at = now() where id = $1`, [r.id])
    refused(await h.tool(bearer(kevin), 'restore_reward', { rewardId: r.id }), NOT_FOUND)
  })
})

describe('award_balance', () => {
  it('awards stars to a member with a note, and audits who got them', async () => {
    const res = await h.tool(bearer(kevin), 'award_balance', { personId: wally.id, amount: 40, note: 'Helped with groceries' })
    ok(res)
    expect(res.structuredContent.balance).toBe(await h.sql<{ s: string }>(`select coalesce(sum(amount),0)::int as s from ledger_entries where person_id = $1 and currency = 'stars'`, [wally.id]).then((r) => Number(r[0].s)))
    expect(await lastAudit()).toMatchObject({ tool: 'award_balance', outcome: 'ok', target_ids: { personId: wally.id } })
  })

  it('needs reward.grant, a positive whole amount, a real currency and a member of this household', async () => {
    refused(await h.tool(bearer(wally.token), 'award_balance', { personId: wally.id, amount: 5 }), DENIED)
    for (const args of [
      { personId: wally.id, amount: 0 },
      { personId: wally.id, amount: -5 },
      { personId: wally.id, amount: 2.5 },
      { personId: wally.id, amount: 1_000_000 },
      { personId: wally.id, amount: 5, currency: 'doubloons' },
      { personId: wally.id, amount: 5, note: 'x'.repeat(301) },
    ]) {
      expect((await h.tool(bearer(kevin), 'award_balance', args)).isError, JSON.stringify(args)).toBe(true)
    }
    const [stranger] = await h.sql<{ id: string }>(`insert into persons (household_id, name, member_type) values ($1, 'Stranger', 'kid') returning id`, [otherHousehold])
    expect((await h.tool(bearer(kevin), 'award_balance', { personId: stranger.id, amount: 5 })).isError).toBe(true)
    expect(await h.sql(`select 1 from ledger_entries where person_id = $1`, [stranger.id])).toHaveLength(0)
  })
})

describe('redemptions', () => {
  it('lists pending redemptions; approve pays out, deny does not', async () => {
    const rewardId = await makeReward({ title: 'Movie night', cost: 10, requiresApproval: true })
    ok(await h.tool(bearer(kevin), 'award_balance', { personId: wally.id, amount: 30 }))
    const r1 = await h.tool(bearer(wally.token), 'redeem_reward', { id: rewardId })
    ok(r1)
    refused(await h.tool(bearer(wally.token), 'redeem_reward', { id: rewardId }), /already waiting/)
    const otherId = await makeReward({ title: 'Game night', cost: 10, requiresApproval: true })
    const r2 = await h.tool(bearer(wally.token), 'redeem_reward', { id: otherId })
    ok(r2)

    const pending = await h.tool(bearer(wally.token), 'list_redemptions', { status: 'pending' })
    ok(pending)
    const mine = pending.structuredContent.items.filter((r: { rewardId: string }) => [rewardId, otherId].includes(r.rewardId))
    expect(mine).toHaveLength(2)
    expect(mine[0]).toMatchObject({ status: 'pending', person: { id: wally.id, name: 'Wally' }, cost: 10 })

    refused(await h.tool(bearer(wally.token), 'approve_redemption', { redemptionId: mine[0].id }), DENIED)
    const approved = await h.tool(bearer(kevin), 'approve_redemption', { redemptionId: mine[0].id })
    ok(approved)
    expect(approved.structuredContent.redemption.status).toBe('approved')
    expect(await lastAudit()).toMatchObject({ tool: 'approve_redemption', outcome: 'ok', target_ids: { redemptionId: mine[0].id } })
    const denied = await h.tool(bearer(kevin), 'deny_redemption', { redemptionId: mine[1].id })
    ok(denied)
    expect(denied.structuredContent.redemption.status).toBe('denied')
    refused(await h.tool(bearer(kevin), 'deny_redemption', { redemptionId: mine[1].id }), /already decided/)
  })

  it("refuses a bad status, and 404s another household's redemption", async () => {
    expect((await h.tool(bearer(kevin), 'list_redemptions', { status: 'lost' })).isError).toBe(true)
    const [r] = await h.sql<{ id: string }>(`insert into rewards (household_id, title, cost, currency) values ($1, 'Theirs', 1, 'stars') returning id`, [otherHousehold])
    const [p] = await h.sql<{ id: string }>(`insert into persons (household_id, name, member_type) values ($1, 'Them', 'kid') returning id`, [otherHousehold])
    const [red] = await h.sql<{ id: string }>(
      `insert into reward_redemptions (household_id, reward_id, person_id, title, cost, currency, status) values ($1,$2,$3,'Theirs',1,'stars','pending') returning id`,
      [otherHousehold, r.id, p.id]
    )
    refused(await h.tool(bearer(kevin), 'approve_redemption', { redemptionId: red.id }), NOT_FOUND)
    const list = await h.tool(bearer(kevin), 'list_redemptions', {})
    expect(list.structuredContent.items.map((x: { id: string }) => x.id)).not.toContain(red.id)
  })
})

describe('set_saving_toward', () => {
  it('pins and clears what a member is saving toward (default the caller)', async () => {
    const rewardId = await makeReward({ title: 'Lego set', cost: 100 })
    const res = await h.tool(bearer(wally.token), 'set_saving_toward', { rewardId })
    ok(res)
    const [p] = await h.sql<{ saving_toward_reward_id: string | null }>(`select saving_toward_reward_id from persons where id = $1`, [wally.id])
    expect(p.saving_toward_reward_id).toBe(rewardId)
    ok(await h.tool(bearer(wally.token), 'set_saving_toward', { rewardId: null }))
    const [q] = await h.sql<{ saving_toward_reward_id: string | null }>(`select saving_toward_reward_id from persons where id = $1`, [wally.id])
    expect(q.saving_toward_reward_id).toBeNull()
  })

  it("refuses an archived or foreign reward, a foreign member, and a missing rewardId", async () => {
    const archivedId = await makeReward({ title: 'Gone' })
    ok(await h.tool(bearer(kevin), 'archive_reward', { rewardId: archivedId }))
    refused(await h.tool(bearer(kevin), 'set_saving_toward', { personId: wally.id, rewardId: archivedId }), NOT_FOUND)
    const [p] = await h.sql<{ id: string }>(`insert into persons (household_id, name, member_type) values ($1, 'Them', 'kid') returning id`, [otherHousehold])
    refused(await h.tool(bearer(kevin), 'set_saving_toward', { personId: p.id, rewardId: null }), NOT_FOUND)
    refused(await h.tool(bearer(kevin), 'set_saving_toward', {}), /rewardId/)
  })
})

describe('conversions', () => {
  let conversionId = ''
  beforeAll(async () => {
    const cur = await h.call('POST', '/api/currencies', kevin, { label: 'Screen minutes' })
    const key = json(cur).currency.key
    const conv = await h.call('POST', '/api/conversions', kevin, { fromCurrency: 'stars', toCurrency: key, fromAmount: 5, toAmount: 10 })
    conversionId = json(conv).conversion.id
  })

  it('lists conversions and applies one to your own balance', async () => {
    const list = await h.tool(bearer(wally.token), 'list_conversions', {})
    ok(list)
    expect(list.structuredContent.items).toContainEqual(expect.objectContaining({ id: conversionId, fromAmount: 5, toAmount: 10 }))
    ok(await h.tool(bearer(kevin), 'award_balance', { personId: wally.id, amount: 10 }))
    const res = await h.tool(bearer(wally.token), 'apply_conversion', { conversionId, times: 2 })
    ok(res)
    expect(res.structuredContent).toMatchObject({ from: { currency: 'stars', amount: 10 }, to: { amount: 20 } })
    expect(await lastAudit()).toMatchObject({ tool: 'apply_conversion', outcome: 'ok', target_ids: { conversionId } })
  })

  it("trading someone else's balance needs reward.manage; too little, bad times and unknown ids are refused", async () => {
    refused(await h.tool(bearer(wally.token), 'apply_conversion', { conversionId, personId: kelly.id }), DENIED)
    refused(await h.tool(bearer(kelly.token), 'apply_conversion', { conversionId, times: 50 }), /not enough/)
    expect((await h.tool(bearer(wally.token), 'apply_conversion', { conversionId, times: 0 })).isError).toBe(true)
    expect((await h.tool(bearer(wally.token), 'apply_conversion', { conversionId, times: 101 })).isError).toBe(true)
    refused(await h.tool(bearer(wally.token), 'apply_conversion', { conversionId: UNKNOWN }), NOT_FOUND)
  })
})

describe('goals: create, edit, delete', () => {
  it('a kid creates their own goal; assigning someone else needs goal.manage', async () => {
    const id = await makeGoal(wally.token, { title: 'Read 10 books', goalType: 'count', unit: 'books', targetValue: 10 })
    expect(await lastAudit()).toMatchObject({ tool: 'create_goal', outcome: 'ok', target_ids: { created: id } })
    const [part] = await h.sql<{ person_id: string }>(`select person_id from goal_participants where goal_id = $1 and deleted_at is null`, [id])
    expect(part.person_id).toBe(wally.id)
    refused(await h.tool(bearer(wally.token), 'create_goal', { title: 'Mow', goalType: 'habit', participantIds: [kelly.id] }), DENIED)
  })

  it("validates with the route's own rules", async () => {
    for (const args of [
      { title: '', goalType: 'count' },
      { title: 'x', goalType: 'vibes' },
      { title: 'x', goalType: 'count', targetValue: 2.5 },
      { title: 'x', goalType: 'habit', habitPeriod: 'year' },
      { title: 'x', goalType: 'count', deadline: 'soon' },
      { title: 'x'.repeat(201), goalType: 'count' },
      { title: 'x', goalType: 'checklist', steps: Array.from({ length: 101 }, (_, i) => ({ label: `s${i}` })) },
      { title: 'x', goalType: 'count', participantIds: [UNKNOWN] },
    ]) {
      expect((await h.tool(bearer(kevin), 'create_goal', args)).isError, JSON.stringify(args)).toBe(true)
    }
  })

  it('edits and deletes a shared goal as a parent; a kid may only touch their own', async () => {
    const shared = await makeGoal(kevin, { title: 'Family hikes', goalType: 'count', targetValue: 12, participantIds: [h.ownerId, kelly.id] })
    const edit = await h.tool(bearer(kevin), 'update_goal', { goalId: shared, title: 'Family hikes 2026', targetValue: 20, deadline: `${today.slice(0, 4)}-12-31` })
    ok(edit)
    expect(edit.structuredContent.goal).toMatchObject({ title: 'Family hikes 2026', deadline: `${today.slice(0, 4)}-12-31` })
    refused(await h.tool(bearer(wally.token), 'update_goal', { goalId: shared, title: 'Mine now' }), DENIED)
    refused(await h.tool(bearer(wally.token), 'delete_goal', { goalId: shared }), DENIED)
    refused(await h.tool(bearer(kevin), 'update_goal', { goalId: shared }), /at least one/)
    ok(await h.tool(bearer(kevin), 'delete_goal', { goalId: shared }))
    refused(await h.tool(bearer(kevin), 'get_goal', { goalId: shared }), NOT_FOUND)

    const own = await makeGoal(wally.token, { title: 'Practice piano', goalType: 'habit', habitPeriod: 'week', habitTargetPerPeriod: 3 })
    ok(await h.tool(bearer(wally.token), 'update_goal', { goalId: own, habitTargetPerPeriod: 4 }))
    ok(await h.tool(bearer(wally.token), 'delete_goal', { goalId: own }))
  })

  it("404s another household's goal everywhere", async () => {
    const [g] = await h.sql<{ id: string }>(`insert into goals (household_id, title, goal_type, tracking_mode) values ($1, 'Theirs', 'count', 'shared_total') returning id`, [otherHousehold])
    refused(await h.tool(bearer(kevin), 'get_goal', { goalId: g.id }), NOT_FOUND)
    refused(await h.tool(bearer(kevin), 'update_goal', { goalId: g.id, title: 'x' }), NOT_FOUND)
    refused(await h.tool(bearer(kevin), 'delete_goal', { goalId: g.id }), NOT_FOUND)
    refused(await h.tool(bearer(kevin), 'set_goal_step', { goalId: g.id, stepId: UNKNOWN, done: true }), NOT_FOUND)
    refused(await h.tool(bearer(kevin), 'delete_goal_log', { goalId: g.id, logId: UNKNOWN }), NOT_FOUND)
  })
})

describe('goals: steps and logs', () => {
  it('ticks and unticks a checklist step', async () => {
    const goalId = await makeGoal(kevin, { title: 'Plan the trip', goalType: 'checklist', steps: [{ label: 'Book flights' }, { label: 'Hotel' }] })
    const detail = await h.tool(bearer(kevin), 'get_goal', { goalId })
    ok(detail)
    const step = detail.structuredContent.goal.steps[0]
    expect(step).toMatchObject({ label: 'Book flights', done: false })
    const res = await h.tool(bearer(kevin), 'set_goal_step', { goalId, stepId: step.id, done: true })
    ok(res)
    expect(res.structuredContent.goal.steps[0].done).toBe(true)
    expect(await lastAudit()).toMatchObject({ tool: 'set_goal_step', outcome: 'ok', target_ids: { goalId, stepId: step.id } })
    ok(await h.tool(bearer(kevin), 'set_goal_step', { goalId, stepId: step.id, done: false }))
    refused(await h.tool(bearer(kevin), 'set_goal_step', { goalId, stepId: UNKNOWN, done: true }), NOT_FOUND)
    expect((await h.tool(bearer(kevin), 'set_goal_step', { goalId, stepId: step.id })).isError).toBe(true)
  })

  it('edits and deletes a logged entry; a shared goal needs goal.manage', async () => {
    const goalId = await makeGoal(kevin, { title: 'Miles run', goalType: 'total', unit: 'miles', targetValue: 100, participantIds: [h.ownerId, wally.id] })
    ok(await h.tool(bearer(kevin), 'log_goal', { id: goalId, amount: 3 }))
    const log = (await h.tool(bearer(kevin), 'get_goal', { goalId })).structuredContent.goal.recent[0]
    expect(log).toMatchObject({ amount: 3, editable: true })

    refused(await h.tool(bearer(wally.token), 'update_goal_log', { goalId, logId: log.id, amount: 30 }), DENIED)
    const edit = await h.tool(bearer(kevin), 'update_goal_log', { goalId, logId: log.id, amount: 4, note: 'Long run', loggedOn: today })
    ok(edit)
    expect(edit.structuredContent.goal.totalProgress).toBe(4)
    expect((await h.tool(bearer(kevin), 'update_goal_log', { goalId, logId: log.id, amount: 0 })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'update_goal_log', { goalId, logId: log.id, loggedOn: 'yesterday' })).isError).toBe(true)
    refused(await h.tool(bearer(kevin), 'update_goal_log', { goalId, logId: log.id }), /at least one/)

    const newId = edit.structuredContent.goal.recent[0].id
    refused(await h.tool(bearer(wally.token), 'delete_goal_log', { goalId, logId: newId }), DENIED)
    const del = await h.tool(bearer(kevin), 'delete_goal_log', { goalId, logId: newId })
    ok(del)
    expect(del.structuredContent.goal.totalProgress).toBe(0)
    refused(await h.tool(bearer(kevin), 'delete_goal_log', { goalId, logId: newId }), NOT_FOUND)
  })
})

describe('goal lists', () => {
  it('any member creates a list; editing and deleting need goal.manage', async () => {
    const res = await h.tool(bearer(wally.token), 'create_goal_list', { name: ' Wally stuff ', emoji: '🦖', memberIds: [wally.id] })
    ok(res)
    const listId = res.structuredContent.list.id
    expect(await lastAudit()).toMatchObject({ tool: 'create_goal_list', outcome: 'ok', target_ids: { created: listId } })
    const lists = await h.tool(bearer(wally.token), 'list_goal_lists', {})
    expect(lists.structuredContent.items).toContainEqual(expect.objectContaining({ id: listId, name: 'Wally stuff' }))

    refused(await h.tool(bearer(wally.token), 'update_goal_list', { listId, name: 'Mine' }), DENIED)
    refused(await h.tool(bearer(wally.token), 'delete_goal_list', { listId }), DENIED)
    ok(await h.tool(bearer(kevin), 'update_goal_list', { listId, name: 'Wally goals', memberIds: [wally.id, kelly.id] }))
    const after = await h.tool(bearer(kevin), 'list_goal_lists', {})
    expect(after.structuredContent.items.find((l: { id: string }) => l.id === listId)).toMatchObject({ name: 'Wally goals' })
    ok(await h.tool(bearer(kevin), 'delete_goal_list', { listId }))
    refused(await h.tool(bearer(kevin), 'delete_goal_list', { listId }), NOT_FOUND)
  })

  it("hides a private list from non-members, refuses bad input, and 404s another household's list", async () => {
    const priv = await h.tool(bearer(kevin), 'create_goal_list', { name: 'Us two', isPrivate: true, memberIds: [h.ownerId, kelly.id] })
    ok(priv)
    const seen = await h.tool(bearer(wally.token), 'list_goal_lists', {})
    expect(seen.structuredContent.items.map((l: { id: string }) => l.id)).not.toContain(priv.structuredContent.list.id)
    expect((await h.tool(bearer(kevin), 'create_goal_list', { name: '  ' })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'create_goal_list', { name: 'x', memberIds: [UNKNOWN] })).isError).toBe(true)
    refused(await h.tool(bearer(kevin), 'update_goal_list', { listId: priv.structuredContent.list.id }), /at least one/)
    const [l] = await h.sql<{ id: string }>(`insert into goal_lists (household_id, name) values ($1, 'Theirs') returning id`, [otherHousehold])
    refused(await h.tool(bearer(kevin), 'update_goal_list', { listId: l.id, name: 'x' }), NOT_FOUND)
    refused(await h.tool(bearer(kevin), 'delete_goal_list', { listId: l.id }), NOT_FOUND)
  })
})

describe('goal recap', () => {
  async function linkedPastEvent(goalId: string, hoursAgo: number): Promise<string> {
    const start = new Date(Date.now() - hoursAgo * 3600_000)
    const end = new Date(start.getTime() + 90 * 60_000)
    const r = await h.call('POST', '/api/events', kevin, { title: 'Swim practice', startsAt: start.toISOString(), endsAt: end.toISOString(), participantIds: [h.ownerId], goalId })
    expect(r.statusCode).toBe(201)
    return json(r).event.id
  }

  it('lists what the calendar says happened, confirms one with its suggested amount, skips another', async () => {
    const goalId = await makeGoal(kevin, { title: 'Swim hours', goalType: 'total', unit: 'hours', targetValue: 50 })
    await h.sql(`update goals set auto_from_calendar = true where id = $1`, [goalId])
    const e1 = await linkedPastEvent(goalId, 30)
    const e2 = await linkedPastEvent(goalId, 54)

    const queue = await h.tool(bearer(kevin), 'list_goal_recap', { goalId })
    ok(queue)
    expect(queue.structuredContent.items).toHaveLength(2)
    const item = queue.structuredContent.items.find((i: { eventId: string }) => i.eventId === e1)
    expect(item).toMatchObject({ goalId, suggestedAmount: 1.5, occurrenceDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })

    const res = await h.tool(bearer(kevin), 'confirm_goal_recap', { eventId: e1, occurrenceDate: item.occurrenceDate })
    ok(res)
    expect(res.structuredContent.status).toBe('logged')
    expect(await lastAudit()).toMatchObject({ tool: 'confirm_goal_recap', outcome: 'ok', target_ids: { eventId: e1 } })
    const progress = (await h.tool(bearer(kevin), 'get_goal', { goalId })).structuredContent.goal.totalProgress
    expect(progress).toBe(1.5)

    const other = queue.structuredContent.items.find((i: { eventId: string }) => i.eventId === e2)
    ok(await h.tool(bearer(kevin), 'skip_goal_recap', { eventId: e2, occurrenceDate: other.occurrenceDate }))
    expect((await h.tool(bearer(kevin), 'list_goal_recap', { goalId })).structuredContent.items).toHaveLength(0)
  })

  it('refuses bad input and an event of another household', async () => {
    expect((await h.tool(bearer(kevin), 'confirm_goal_recap', { eventId: UNKNOWN, occurrenceDate: 'today' })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'confirm_goal_recap', { eventId: UNKNOWN, occurrenceDate: today, amount: 0 })).isError).toBe(true)
    refused(await h.tool(bearer(kevin), 'confirm_goal_recap', { eventId: UNKNOWN, occurrenceDate: today, amount: 1 }), NOT_FOUND)
    refused(await h.tool(bearer(kevin), 'confirm_goal_recap', { eventId: UNKNOWN, occurrenceDate: today }), /amount|not found/i)
    refused(await h.tool(bearer(kevin), 'skip_goal_recap', { eventId: UNKNOWN, occurrenceDate: today }), NOT_FOUND)
    const [g] = await h.sql<{ id: string }>(`insert into goals (household_id, title, goal_type, tracking_mode, auto_from_calendar) values ($1, 'Theirs', 'count', 'shared_total', true) returning id`, [otherHousehold])
    const [e] = await h.sql<{ id: string }>(
      `insert into events (household_id, title, starts_at, ends_at, timezone, goal_id) values ($1, 'Theirs', now() - interval '2 days', now() - interval '47 hours', 'UTC', $2) returning id`,
      [otherHousehold, g.id]
    )
    refused(await h.tool(bearer(kevin), 'skip_goal_recap', { eventId: e.id, occurrenceDate: today }), NOT_FOUND)
    refused(await h.tool(bearer(kevin), 'confirm_goal_recap', { eventId: e.id, occurrenceDate: today, amount: 1 }), NOT_FOUND)
  })
})

describe('weekly planning goal focus (review carry-over from the parity PR)', () => {
  it("set_goal_focus and set_goal_week_target refuse a teen on a parent's goal, allow their own", async () => {
    await setModule('weeklyPlanning', true)
    const teen = await h.addMember('Tess', 'teen')
    const listRes = await h.tool(bearer(kevin), 'create_goal_list', { name: 'Everyone', memberIds: [h.ownerId, teen.id] })
    const listId = listRes.structuredContent.list.id
    const parents = await makeGoal(kevin, { title: 'Save for a car', goalType: 'total', targetValue: 5000, goalListId: listId, participantIds: [h.ownerId] })
    const hers = await makeGoal(teen.token, { title: 'Run a 5k', goalType: 'count', targetValue: 3, goalListId: listId })
    const plan = await h.tool(bearer(kevin), 'start_planning_session', {})
    ok(plan)
    const sessionId = plan.structuredContent.session.id

    refused(await h.tool(bearer(teen.token), 'set_goal_focus', { sessionId, listId, goalId: parents }), DENIED)
    refused(await h.tool(bearer(teen.token), 'set_goal_week_target', { sessionId, goalId: parents, target: 100 }), DENIED)
    const [g] = await h.sql<{ is_featured: boolean }>(`select is_featured from goals where id = $1`, [parents])
    expect(g.is_featured).toBe(false)

    ok(await h.tool(bearer(teen.token), 'set_goal_focus', { sessionId, listId, goalId: hers }))
    ok(await h.tool(bearer(teen.token), 'set_goal_week_target', { sessionId, goalId: hers, target: 1 }))
    ok(await h.tool(bearer(kevin), 'set_goal_focus', { sessionId, listId, goalId: parents }))
    ok(await h.tool(bearer(kevin), 'discard_planning_session', { sessionId }))
  })
})

describe('review fixes', () => {
  async function pastEvent(goalId: string, title: string): Promise<string> {
    const start = new Date(Date.now() - 30 * 3600_000)
    const r = await h.call('POST', '/api/events', kevin, { title, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 3600_000).toISOString(), goalId })
    expect(r.statusCode).toBe(201)
    return json(r).event.id
  }

  it('confirm_goal_recap ticks a checklist step with no amount passed', async () => {
    const goalId = await makeGoal(kevin, { title: 'Garden prep', goalType: 'checklist', steps: [{ label: 'Buy seeds' }] })
    await h.sql(`update goals set auto_from_calendar = true where id = $1`, [goalId])
    const stepId = (await h.tool(bearer(kevin), 'get_goal', { goalId })).structuredContent.goal.steps[0].id
    const eventId = await pastEvent(goalId, 'Garden centre')
    await h.sql(`update events set goal_step_id = $2 where id = $1`, [eventId, stepId])
    const item = (await h.tool(bearer(kevin), 'list_goal_recap', { goalId })).structuredContent.items[0]
    ok(await h.tool(bearer(kevin), 'confirm_goal_recap', { eventId, occurrenceDate: item.occurrenceDate }))
    expect((await h.tool(bearer(kevin), 'get_goal', { goalId })).structuredContent.goal.steps[0].done).toBe(true)
  })

  it("refuses to confirm or skip a recap on a private list's goal for a non-member", async () => {
    const list = await h.tool(bearer(kevin), 'create_goal_list', { name: 'Parents only', isPrivate: true, memberIds: [h.ownerId, kelly.id] })
    const goalId = await makeGoal(kevin, { title: 'Anniversary trips', goalType: 'count', targetValue: 2, goalListId: list.structuredContent.list.id })
    await h.sql(`update goals set auto_from_calendar = true where id = $1`, [goalId])
    const eventId = await pastEvent(goalId, 'Weekend away')
    const item = (await h.tool(bearer(kevin), 'list_goal_recap', { goalId })).structuredContent.items[0]
    expect((await h.tool(bearer(wally.token), 'list_goal_recap', { goalId })).structuredContent.items).toHaveLength(0)
    refused(await h.tool(bearer(wally.token), 'confirm_goal_recap', { eventId, occurrenceDate: item.occurrenceDate, amount: 1 }), NOT_FOUND)
    refused(await h.tool(bearer(wally.token), 'skip_goal_recap', { eventId, occurrenceDate: item.occurrenceDate }), NOT_FOUND)
    expect((await h.tool(bearer(kevin), 'list_goal_recap', { goalId })).structuredContent.items).toHaveLength(1)
  })

  it('POST /api/rewards keeps a numeric-string cost and 400s a junk one', async () => {
    const res = await h.call('POST', '/api/rewards', kevin, { title: 'String price', cost: '20' })
    expect(res.statusCode).toBe(201)
    expect(json(res).reward.cost).toBe(20)
    expect((await h.call('POST', '/api/rewards', kevin, { title: 'Junk price', cost: 'lots' })).statusCode).toBe(400)
    expect((await h.call('PATCH', `/api/rewards/${json(res).reward.id}`, kevin, { cost: '25' })).statusCode).toBe(200)
  })

  it('the consent screen copy names the parent actions', async () => {
    const { SCOPE_DESCRIPTIONS } = await import('../src/modules/oauth/metadata')
    expect(SCOPE_DESCRIPTIONS['rewards:write']).toMatch(/approve/i)
    expect(SCOPE_DESCRIPTIONS['goals:write']).toMatch(/delete/i)
    expect(SCOPE_DESCRIPTIONS['chores:write']).toMatch(/delete/i)
  })
})

describe('concurrent spends never take a balance below zero', () => {
  const starsOf = async (personId: string) =>
    Number((await h.sql<{ s: string }>(`select coalesce(sum(amount),0) as s from ledger_entries where person_id = $1 and currency = 'stars' and deleted_at is null`, [personId]))[0].s)

  async function freshKid(name: string, stars: number) {
    const kid = await h.addMember(name, 'kid')
    if (stars) ok(await h.tool(bearer(kevin), 'award_balance', { personId: kid.id, amount: stars }))
    return kid
  }

  it('two approvals racing for one balance: one wins, one is refused', async () => {
    const kid = await freshKid('Racer', 10)
    const rewardId = await makeReward({ title: 'Big treat', cost: 10, requiresApproval: true })
    const otherId = await makeReward({ title: 'Other big treat', cost: 10, requiresApproval: true })
    const a = await h.tool(bearer(kid.token), 'redeem_reward', { id: rewardId })
    const b = await h.tool(bearer(kid.token), 'redeem_reward', { id: otherId })
    ok(a)
    ok(b)
    const ids = (await h.tool(bearer(kevin), 'list_redemptions', { status: 'pending' })).structuredContent.items
      .filter((r: { person: { id: string } }) => r.person.id === kid.id)
      .map((r: { id: string }) => r.id)
    const results = await Promise.all(ids.map((redemptionId: string) => h.tool(bearer(kevin), 'approve_redemption', { redemptionId })))
    expect(results.filter((r) => !r.isError)).toHaveLength(1)
    expect(await starsOf(kid.id)).toBe(0)
  })

  it('an approval racing a conversion: the balance never goes negative', async () => {
    const kid = await freshKid('Trader', 10)
    const cur = await h.call('POST', '/api/currencies', kevin, { label: `Tokens ${Date.now()}` })
    const conv = await h.call('POST', '/api/conversions', kevin, { fromCurrency: 'stars', toCurrency: json(cur).currency.key, fromAmount: 10, toAmount: 1 })
    const rewardId = await makeReward({ title: 'Another treat', cost: 10, requiresApproval: true })
    ok(await h.tool(bearer(kid.token), 'redeem_reward', { id: rewardId }))
    const [pending] = (await h.tool(bearer(kevin), 'list_redemptions', { status: 'pending' })).structuredContent.items
      .filter((r: { person: { id: string } }) => r.person.id === kid.id)
    await Promise.all([
      h.tool(bearer(kevin), 'approve_redemption', { redemptionId: pending.id }),
      h.tool(bearer(kid.token), 'apply_conversion', { conversionId: json(conv).conversion.id }),
    ])
    expect(await starsOf(kid.id)).toBe(0)
  })

  it('two instant redemptions racing: only one is paid for', async () => {
    const kid = await freshKid('Grabber', 10)
    const rewardId = await makeReward({ title: 'Instant treat', cost: 10, requiresApproval: false })
    const results = await Promise.all([1, 2].map(() => h.tool(bearer(kid.token), 'redeem_reward', { id: rewardId })))
    expect(results.filter((r) => !r.isError)).toHaveLength(1)
    expect(await starsOf(kid.id)).toBe(0)
  })
})

describe('numbers too big for their column are a clear error, not a 500', () => {
  it('caps habitTargetPerPeriod on create and edit, and a log amount', async () => {
    refused(await h.tool(bearer(kevin), 'create_goal', { title: 'Too many', goalType: 'habit', habitPeriod: 'day', habitTargetPerPeriod: 1e12 }), /habitTargetPerPeriod/)
    const goalId = await makeGoal(kevin, { title: 'Pushups', goalType: 'total', unit: 'reps', targetValue: 1000 })
    refused(await h.tool(bearer(kevin), 'update_goal', { goalId, habitTargetPerPeriod: 1e12 }), /habitTargetPerPeriod/)
    ok(await h.tool(bearer(kevin), 'log_goal', { id: goalId, amount: 5 }))
    const logId = (await h.tool(bearer(kevin), 'get_goal', { goalId })).structuredContent.goal.recent[0].id
    refused(await h.tool(bearer(kevin), 'update_goal_log', { goalId, logId, amount: 1e15 }), /amount/)
  })

  it('refuses a conversion whose total would overflow, over REST and MCP', async () => {
    const cur = await h.call('POST', '/api/currencies', kevin, { label: `Huge ${Date.now()}` })
    const conv = await h.call('POST', '/api/conversions', kevin, { fromCurrency: 'stars', toCurrency: json(cur).currency.key, fromAmount: 1, toAmount: 2_000_000_000 })
    const conversionId = json(conv).conversion.id
    ok(await h.tool(bearer(kevin), 'award_balance', { personId: kelly.id, amount: 10 }))
    refused(await h.tool(bearer(kelly.token), 'apply_conversion', { conversionId, times: 2 }), /too much/)
    const rest = await h.call('POST', `/api/conversions/${conversionId}/apply`, kelly.token, { times: 3 })
    expect(rest.statusCode).toBe(409)
  })
})

describe('confirm_goal_recap on an item already resolved', () => {
  it("answers duplicate, even when amount is passed without personIds", async () => {
    const goalId = await makeGoal(kevin, { title: 'Bike rides', goalType: 'count', targetValue: 20 })
    await h.sql(`update goals set auto_from_calendar = true where id = $1`, [goalId])
    const start = new Date(Date.now() - 30 * 3600_000)
    const ev = await h.call('POST', '/api/events', kevin, { title: 'Ride', startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 3600_000).toISOString(), goalId })
    const eventId = json(ev).event.id
    const item = (await h.tool(bearer(kevin), 'list_goal_recap', { goalId })).structuredContent.items[0]
    ok(await h.tool(bearer(kevin), 'confirm_goal_recap', { eventId, occurrenceDate: item.occurrenceDate }))
    const again = await h.tool(bearer(kevin), 'confirm_goal_recap', { eventId, occurrenceDate: item.occurrenceDate, amount: 1 })
    ok(again)
    expect(again.structuredContent.status).toBe('duplicate')
    expect((await h.tool(bearer(kevin), 'get_goal', { goalId })).structuredContent.goal.totalProgress).toBe(1)
  })
})

describe("Kevin's permission rules (REST and MCP alike)", () => {
  const grant = (role: string, caps: Record<string, boolean>) =>
    h.sql(
      `update households set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{permissions}', coalesce(settings->'permissions', '{}'::jsonb) || jsonb_build_object($2::text, $3::jsonb)) where id = $1`,
      [h.householdId, role, JSON.stringify(caps)]
    )
  let teen = { id: '', token: '' }
  let kid2 = { id: '', token: '' }
  beforeAll(async () => {
    teen = await h.addMember('Tara', 'teen')
    kid2 = await h.addMember('Kit', 'kid')
  })

  describe('saving toward: yourself, or an adult / reward.manage for someone else', () => {
    it('a kid sets their own; another kid or a teen cannot set it for them', async () => {
      const rewardId = await makeReward({ title: 'Scooter', cost: 50 })
      ok(await h.tool(bearer(kid2.token), 'set_saving_toward', { rewardId }))
      expect((await h.call('POST', `/api/persons/${kid2.id}/saving-toward`, kid2.token, { rewardId: null })).statusCode).toBe(200)
      refused(await h.tool(bearer(wally.token), 'set_saving_toward', { personId: kid2.id, rewardId }), DENIED)
      refused(await h.tool(bearer(teen.token), 'set_saving_toward', { personId: kid2.id, rewardId }), DENIED)
      expect((await h.call('POST', `/api/persons/${kid2.id}/saving-toward`, wally.token, { rewardId })).statusCode).toBe(403)
      expect((await h.call('POST', `/api/persons/${kid2.id}/saving-toward`, teen.token, { rewardId })).statusCode).toBe(403)
    })

    it("an adult can set a kid's, and so can a kid granted reward.manage", async () => {
      const rewardId = await makeReward({ title: 'Kite', cost: 15 })
      ok(await h.tool(bearer(kelly.token), 'set_saving_toward', { personId: kid2.id, rewardId }))
      expect((await h.call('POST', `/api/persons/${kid2.id}/saving-toward`, kevin, { rewardId })).statusCode).toBe(200)
      await grant('kid', { 'reward.manage': true })
      try {
        ok(await h.tool(bearer(wally.token), 'set_saving_toward', { personId: kid2.id, rewardId }))
      } finally {
        await grant('kid', { 'reward.manage': false })
      }
    })
  })

  describe("undo a chore: its own person, or chore.approve", () => {
    async function doneChoreFor(person: { id: string; token: string }, title: string): Promise<string> {
      const { instanceId } = await makeChore({ title, personId: person.id, rewardAmount: 2 })
      ok(await h.tool(bearer(person.token), 'complete_chore', { id: instanceId }))
      return instanceId
    }

    it("a kid undoes their own chore, but not a sibling's", async () => {
      const mine = await doneChoreFor(kid2, 'Kit feeds the dog')
      ok(await h.tool(bearer(kid2.token), 'undo_chore', { id: mine }))
      const theirs = await doneChoreFor(kid2, 'Kit sets the table')
      refused(await h.tool(bearer(wally.token), 'undo_chore', { id: theirs }), DENIED)
      expect((await h.call('POST', `/api/chore-instances/${theirs}/uncomplete`, wally.token)).statusCode).toBe(403)
      expect((await h.call('POST', `/api/chore-instances/${mine}/uncomplete`, kid2.token)).statusCode).toBe(200)
    })

    it('a parent (chore.approve) undoes anyone\'s; an unknown id is still not found', async () => {
      const inst = await doneChoreFor(kid2, 'Kit folds laundry')
      ok(await h.tool(bearer(kelly.token), 'undo_chore', { id: inst }))
      const inst2 = await doneChoreFor(kid2, 'Kit waters plants')
      expect((await h.call('POST', `/api/chore-instances/${inst2}/uncomplete`, kevin)).statusCode).toBe(200)
      refused(await h.tool(bearer(wally.token), 'undo_chore', { id: UNKNOWN }), NOT_FOUND)
    })
  })

  describe('no self-dealing for kids and teens, even with the capability', () => {
    it("a teen granted reward.approve can't approve their own redemption, but can a sibling's", async () => {
      await grant('teen', { 'reward.approve': true })
      try {
        const rewardId = await makeReward({ title: 'Concert', cost: 5, requiresApproval: true })
        ok(await h.tool(bearer(kevin), 'award_balance', { personId: teen.id, amount: 10 }))
        ok(await h.tool(bearer(kevin), 'award_balance', { personId: kid2.id, amount: 10 }))
        ok(await h.tool(bearer(teen.token), 'redeem_reward', { id: rewardId }))
        ok(await h.tool(bearer(kid2.token), 'redeem_reward', { id: rewardId }))
        const pending = (await h.tool(bearer(kevin), 'list_redemptions', { status: 'pending' })).structuredContent.items.filter((r: { rewardId: string }) => r.rewardId === rewardId)
        const own = pending.find((r: { person: { id: string } }) => r.person.id === teen.id)
        const sibling = pending.find((r: { person: { id: string } }) => r.person.id === kid2.id)
        refused(await h.tool(bearer(teen.token), 'approve_redemption', { redemptionId: own.id }), DENIED)
        expect((await h.call('POST', `/api/redemptions/${own.id}/approve`, teen.token)).statusCode).toBe(403)
        ok(await h.tool(bearer(teen.token), 'approve_redemption', { redemptionId: sibling.id }))
        ok(await h.tool(bearer(kevin), 'approve_redemption', { redemptionId: own.id }))
      } finally {
        await grant('teen', { 'reward.approve': false })
      }
    })

    it("a kid granted reward.grant can't award themselves; an adult can", async () => {
      await grant('kid', { 'reward.grant': true })
      try {
        refused(await h.tool(bearer(wally.token), 'award_balance', { personId: wally.id, amount: 5 }), DENIED)
        expect((await h.call('POST', `/api/persons/${wally.id}/award`, wally.token, { amount: 5 })).statusCode).toBe(403)
        ok(await h.tool(bearer(wally.token), 'award_balance', { personId: kid2.id, amount: 1 }))
        ok(await h.tool(bearer(kelly.token), 'award_balance', { personId: kelly.id, amount: 1 }))
        expect((await h.call('POST', `/api/persons/${h.ownerId}/award`, kevin, { amount: 1 })).statusCode).toBe(201)
      } finally {
        await grant('kid', { 'reward.grant': false })
      }
    })
  })
})

describe('second review of the role rules', () => {
  const grantRole = (role: string, caps: Record<string, boolean>) =>
    h.sql(
      `update households set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{permissions}', coalesce(settings->'permissions', '{}'::jsonb) || jsonb_build_object($2::text, $3::jsonb)) where id = $1`,
      [h.householdId, role, JSON.stringify(caps)]
    )

  it('a kid can undo an up-for-grabs chore they completed themselves', async () => {
    const { instanceId } = await makeChore({ title: 'Grab: empty the dishwasher' })
    ok(await h.tool(bearer(wally.token), 'complete_chore', { id: instanceId }))
    ok(await h.tool(bearer(wally.token), 'undo_chore', { id: instanceId }))
  })

  it("a teen granted chore.approve can't approve their own chore, REST or MCP", async () => {
    const teen = await h.addMember('Toby', 'teen')
    await grantRole('teen', { 'chore.approve': true })
    try {
      const { instanceId } = await makeChore({ title: 'Toby mows', personId: teen.id, requiresApproval: true, rewardAmount: 5 })
      ok(await h.tool(bearer(teen.token), 'complete_chore', { id: instanceId }))
      refused(await h.tool(bearer(teen.token), 'approve_chore', { id: instanceId }), DENIED)
      expect((await h.call('POST', `/api/chore-instances/${instanceId}/approve`, teen.token)).statusCode).toBe(403)
      ok(await h.tool(bearer(kevin), 'approve_chore', { id: instanceId }))
    } finally {
      await grantRole('teen', { 'chore.approve': false })
    }
  })

  it('huge numbers on goal create, log and REST recap confirm are a 400, not a 500', async () => {
    const goal = await h.call('POST', '/api/goals', kevin, { title: 'Huge', goalType: 'total', trackingMode: 'shared_total', targetValue: 1e300 })
    expect(goal.statusCode).toBe(400)
    const ok2 = await h.call('POST', '/api/goals', kevin, { title: 'Normal', goalType: 'total', trackingMode: 'shared_total', targetValue: 10 })
    const goalId = json(ok2).goal.id
    expect((await h.call('POST', `/api/goals/${goalId}/log`, kevin, { amount: 1e300 })).statusCode).toBe(400)
    expect((await h.call('POST', `/api/goals/${goalId}/log`, kevin, { hours: 1e12 })).statusCode).toBe(400)
    expect((await h.call('POST', '/api/goal-calendar/recap/confirm', kevin, { eventId: UNKNOWN, occurrenceDate: today, amount: 1e300 })).statusCode).toBe(400)
  })
})
