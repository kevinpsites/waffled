// The MCP tools that close the audit gaps (lists, events, chore approval, rewards, recipes).
// Each goes through the service its route uses, so it is held to the same household scope,
// validation and permissions; another household's id reads as not found.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startMcpHarness, bearer, keyed, json, type McpHarness } from './helpers/mcp'
import { localYmd, zonedToUtc } from '../src/modules/capture/tz'

const TZ = 'America/Chicago'
const UNKNOWN = '11111111-2222-4333-8444-555555555555'
let h: McpHarness
let kevin = ''
let kelly = { id: '', token: '' }
let wally = { id: '', token: '' }
let otherHousehold = ''
let tomorrow = ''

const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const lastAudit = async () =>
  (await h.sql<{ tool: string; outcome: string; target_ids: Record<string, unknown>; person_id: string }>(
    `select tool, outcome, target_ids, person_id from mcp_audit where household_id = $1 order by created_at desc limit 1`,
    [h.householdId]
  ))[0]
const ok = (res: { isError?: boolean; content: unknown }) => expect(res.isError, JSON.stringify(res.content)).toBeFalsy()
const notFound = (res: { isError?: boolean; content: Array<{ text: string }> }) => {
  expect(res.isError).toBe(true)
  expect(res.content[0].text).toMatch(/not found/i)
}

beforeAll(async () => {
  h = await startMcpHarness()
  kevin = h.owner
  kelly = await h.addMember('Kelly', 'adult')
  wally = await h.addMember('Wally', 'kid')
  tomorrow = addDays(localYmd(new Date(), TZ), 1)
  otherHousehold = (await h.sql<{ id: string }>(`insert into households (name, timezone) values ('Other','UTC') returning id`))[0].id
})

afterAll(async () => {
  await h?.close()
})

describe('create_list', () => {
  it('creates a custom list through the same path as POST /api/lists, and list_lists shows it', async () => {
    const res = await h.tool(bearer(kevin), 'create_list', { name: '  Lake trip packing ', emoji: '🏕️' })
    ok(res)
    const list = res.structuredContent.list
    expect(list).toMatchObject({ name: 'Lake trip packing', emoji: '🏕️', listType: 'custom' })
    expect(await lastAudit()).toMatchObject({ tool: 'create_list', outcome: 'ok', target_ids: { created: list.id } })
    const lists = await h.tool(bearer(kevin), 'list_lists', {})
    expect(lists.structuredContent.items).toContainEqual(expect.objectContaining({ id: list.id, name: 'Lake trip packing', openItems: 0 }))
    ok(await h.tool(bearer(kevin), 'add_list_item', { listId: list.id, name: 'Sunscreen' }))
  })

  it('any member may create a list, as in the app', async () => {
    const res = await h.tool(bearer(wally.token), 'create_list', { name: "Wally's birthday wishes" })
    ok(res)
    expect(res.structuredContent.list.emoji).toBeNull()
  })

  it('needs lists:write on a key', async () => {
    const key = await h.mintKey(kevin, 'read-only', ['lists:read'])
    const res = await h.tool(keyed(key), 'create_list', { name: 'Nope' })
    expect(res.isError).toBe(true)
    expect(res.content[0].text).toMatch(/lists:write/)
  })

  it('validates its arguments', async () => {
    for (const args of [{}, { name: '   ' }, { name: 'x'.repeat(201) }, { name: 'Ok', emoji: 5 }]) {
      expect((await h.tool(bearer(kevin), 'create_list', args)).isError, JSON.stringify(args)).toBe(true)
    }
  })
})

describe('update_list', () => {
  const listRow = async (id: string) =>
    (await h.sql<{ name: string; emoji: string | null }>(`select name, emoji from lists where id = $1`, [id]))[0]

  it('renames a list and leaves the emoji alone', async () => {
    const id = json(await h.call('POST', '/api/lists', kevin, { name: 'Target run', emoji: '🎯' })).list.id
    const res = await h.tool(bearer(kevin), 'update_list', { listId: id, name: 'Costco run' })
    ok(res)
    expect(res.structuredContent.list).toMatchObject({ id, name: 'Costco run', emoji: '🎯' })
    expect(await listRow(id)).toEqual({ name: 'Costco run', emoji: '🎯' })
    expect(await lastAudit()).toMatchObject({ tool: 'update_list', outcome: 'ok', target_ids: { listId: id } })
  })

  it('changes only the emoji, and null clears it', async () => {
    const id = json(await h.call('POST', '/api/lists', kevin, { name: 'Hardware', emoji: '🔨' })).list.id
    ok(await h.tool(bearer(kevin), 'update_list', { listId: id, emoji: '🪛' }))
    expect(await listRow(id)).toEqual({ name: 'Hardware', emoji: '🪛' })
    ok(await h.tool(bearer(kevin), 'update_list', { listId: id, emoji: null }))
    expect(await listRow(id)).toEqual({ name: 'Hardware', emoji: null })
  })

  it("refuses another household's list and an unknown id as not found", async () => {
    const [theirs] = await h.sql<{ id: string }>(
      `insert into lists (household_id, name, list_type, is_auto_built) values ($1, 'Their list', 'custom', false) returning id`,
      [otherHousehold]
    )
    notFound(await h.tool(bearer(kevin), 'update_list', { listId: theirs.id, name: 'Hijacked' }))
    expect((await listRow(theirs.id)).name).toBe('Their list')
    notFound(await h.tool(bearer(kevin), 'update_list', { listId: UNKNOWN, name: 'x' }))
  })

  it('validates its arguments', async () => {
    const id = json(await h.call('POST', '/api/lists', kevin, { name: 'Untouched' })).list.id
    for (const args of [{}, { listId: 'nope', name: 'x' }, { listId: id }, { listId: id, name: '  ' }, { listId: id, name: 7 }]) {
      expect((await h.tool(bearer(kevin), 'update_list', args)).isError, JSON.stringify(args)).toBe(true)
    }
    expect((await listRow(id)).name).toBe('Untouched')
  })
})

describe('update_list_item', () => {
  const itemRow = async (id: string) =>
    (await h.sql<{ name: string; quantity: string | null; category: string | null; store: string | null; assigned_to: string | null; priority: number; checked: boolean }>(
      `select name, quantity, category, store, assigned_to, priority, checked from list_items where id = $1`,
      [id]
    ))[0]
  const addItem = async (body: Record<string, unknown>) =>
    (await h.tool(bearer(kevin), 'add_list_item', body)).structuredContent.item.id as string

  it('edits only the fields given, through the same path as PATCH /api/list-items/:id', async () => {
    const id = await addItem({ name: 'Apples', quantity: '6', section: 'Produce', store: 'Costco', assignedTo: kelly.id, priority: 2 })
    const res = await h.tool(bearer(kevin), 'update_list_item', { itemId: id, quantity: '12', priority: 5 })
    ok(res)
    expect(res.structuredContent.item).toMatchObject({ id, name: 'Apples', quantity: '12' })
    expect(await itemRow(id)).toMatchObject({ name: 'Apples', quantity: '12', category: 'Produce', store: 'Costco', assigned_to: kelly.id, priority: 5, checked: false })
    expect(await lastAudit()).toMatchObject({ tool: 'update_list_item', outcome: 'ok', target_ids: { itemId: id } })
  })

  it('renames, unchecks a checked item, and null clears the assignee, quantity, section and store', async () => {
    const id = await addItem({ name: 'Bananna', quantity: '1 bunch', section: 'Produce', store: 'Target', assignedTo: kelly.id })
    ok(await h.tool(bearer(kevin), 'complete_list_item', { id }))
    expect((await itemRow(id)).checked).toBe(true)
    ok(await h.tool(bearer(kevin), 'update_list_item', { itemId: id, name: 'Bananas', checked: false }))
    ok(await h.tool(bearer(kevin), 'update_list_item', { itemId: id, assignedTo: null, quantity: null, section: null, store: null }))
    expect(await itemRow(id)).toMatchObject({ name: 'Bananas', checked: false, assigned_to: null, quantity: null, category: null, store: null })
  })

  it("refuses another household's item, and an assignee from another household", async () => {
    const [list] = await h.sql<{ id: string }>(
      `insert into lists (household_id, name, list_type, is_auto_built) values ($1, 'Theirs', 'custom', false) returning id`,
      [otherHousehold]
    )
    const [theirs] = await h.sql<{ id: string }>(
      `insert into list_items (household_id, list_id, name) values ($1, $2, 'Their item') returning id`,
      [otherHousehold, list.id]
    )
    notFound(await h.tool(bearer(kevin), 'update_list_item', { itemId: theirs.id, name: 'Hijacked' }))
    expect((await itemRow(theirs.id)).name).toBe('Their item')
    notFound(await h.tool(bearer(kevin), 'update_list_item', { itemId: UNKNOWN, name: 'x' }))

    const [stranger] = await h.sql<{ id: string }>(
      `insert into persons (household_id, name, member_type, is_admin) values ($1, 'Stranger', 'adult', false) returning id`,
      [otherHousehold]
    )
    const mine = await addItem({ name: 'Cereal' })
    expect((await h.tool(bearer(kevin), 'update_list_item', { itemId: mine, assignedTo: stranger.id })).isError).toBe(true)
    expect((await itemRow(mine)).assigned_to).toBeNull()
  })

  it('validates its arguments', async () => {
    const id = await addItem({ name: 'Yogurt' })
    const bad = [
      {},
      { itemId: 'nope', name: 'x' },
      { itemId: id },
      { itemId: id, name: '  ' },
      { itemId: id, priority: 9 },
      { itemId: id, priority: 2.5 },
      { itemId: id, checked: 'yes' },
      { itemId: id, assignedTo: 'not-an-id' },
    ]
    for (const args of bad) {
      expect((await h.tool(bearer(kevin), 'update_list_item', args)).isError, JSON.stringify(args)).toBe(true)
    }
    expect(await itemRow(id)).toMatchObject({ name: 'Yogurt', priority: 3, checked: false })
  })
})

describe('update_event', () => {
  const eventRow = async (id: string) =>
    (await h.sql<{ title: string; location: string | null; description: string | null; person_id: string | null; starts_at: Date; ends_at: Date | null; rrule: string | null }>(
      `select title, location, description, person_id, starts_at, ends_at, rrule from events where id = $1`,
      [id]
    ))[0]
  const addEvent = async (body: Record<string, unknown>) =>
    (await h.tool(bearer(kevin), 'add_event', body)).structuredContent.event as { id: string; seriesId: string }

  it('edits only the fields given, through the same path as PATCH /api/events/:id', async () => {
    const ev = await addEvent({ title: 'Dentist', startsAt: `${tomorrow}T09:00`, endsAt: `${tomorrow}T10:00`, location: 'Main St', personId: kelly.id })
    const res = await h.tool(bearer(kevin), 'update_event', { eventId: ev.seriesId, title: 'Dentist (Kelly)', description: 'Bring the insurance card' })
    ok(res)
    expect(res.structuredContent.event).toMatchObject({ id: ev.id, title: 'Dentist (Kelly)', location: 'Main St' })
    expect(await eventRow(ev.id)).toMatchObject({
      title: 'Dentist (Kelly)', description: 'Bring the insurance card', location: 'Main St', person_id: kelly.id,
    })
    expect((await eventRow(ev.id)).starts_at.toISOString()).toBe(zonedToUtc(`${tomorrow}T09:00`, TZ))
    expect(await lastAudit()).toMatchObject({ tool: 'update_event', outcome: 'ok', target_ids: { eventId: ev.id } })
  })

  it('moves the times as household-local, and null clears location and person', async () => {
    const ev = await addEvent({ title: 'Book club', startsAt: `${tomorrow}T18:00`, endsAt: `${tomorrow}T19:00`, location: 'Library', personId: kelly.id })
    ok(await h.tool(bearer(kevin), 'update_event', { eventId: ev.id, startsAt: `${tomorrow}T19:00`, endsAt: `${tomorrow}T20:30`, location: null, personId: null }))
    const row = await eventRow(ev.id)
    expect(row.starts_at.toISOString()).toBe(zonedToUtc(`${tomorrow}T19:00`, TZ))
    expect(row.ends_at!.toISOString()).toBe(zonedToUtc(`${tomorrow}T20:30`, TZ))
    expect(row).toMatchObject({ title: 'Book club', location: null, person_id: null })
  })

  it('edits a whole recurring series by its seriesId', async () => {
    const ev = await addEvent({ title: 'Swim lessons', startsAt: `${tomorrow}T16:00`, rrule: 'FREQ=WEEKLY' })
    const window = { from: tomorrow, to: addDays(tomorrow, 14) }
    const before = (await h.tool(bearer(kevin), 'list_events', window)).structuredContent.items.filter((e: { seriesId: string }) => e.seriesId === ev.seriesId)
    expect(before.length).toBeGreaterThanOrEqual(2)
    ok(await h.tool(bearer(kevin), 'update_event', { eventId: ev.seriesId, title: 'Swim team' }))
    const after = (await h.tool(bearer(kevin), 'list_events', window)).structuredContent.items.filter((e: { seriesId: string }) => e.seriesId === ev.seriesId)
    expect(after.map((e: { title: string }) => e.title)).toEqual(before.map(() => 'Swim team'))
  })

  it("refuses new times on a recurring series, which would drop the occurrences before them", async () => {
    const ev = await addEvent({ title: 'Soccer', startsAt: `${tomorrow}T16:00`, rrule: 'FREQ=WEEKLY' })
    const startBefore = (await eventRow(ev.seriesId)).starts_at.toISOString()
    for (const args of [{ startsAt: `${addDays(tomorrow, 14)}T17:00` }, { endsAt: `${tomorrow}T18:00` }, { allDay: true }]) {
      const res = await h.tool(bearer(kevin), 'update_event', { eventId: ev.seriesId, ...args })
      expect(res.isError, JSON.stringify(args)).toBe(true)
      expect(res.content[0].text).toMatch(/reschedule_event/)
    }
    expect((await eventRow(ev.seriesId)).starts_at.toISOString()).toBe(startBefore)
  })

  it("refuses another household's event, an unknown id and a feed event", async () => {
    const [theirs] = await h.sql<{ id: string }>(
      `insert into events (household_id, title, starts_at, timezone) values ($1, 'Their event', now(), 'UTC') returning id`,
      [otherHousehold]
    )
    notFound(await h.tool(bearer(kevin), 'update_event', { eventId: theirs.id, title: 'Hijacked' }))
    expect((await eventRow(theirs.id)).title).toBe('Their event')
    notFound(await h.tool(bearer(kevin), 'update_event', { eventId: UNKNOWN, title: 'x' }))

    // Someone else's personal event is hidden from list_events, so it can't be edited either.
    const personal = await addEvent({ title: 'Kelly therapy', startsAt: `${tomorrow}T13:00` })
    await h.sql(`update events set visibility = 'personal', owner_person_id = $2 where id = $1`, [personal.id, kelly.id])
    notFound(await h.tool(bearer(kevin), 'update_event', { eventId: personal.id, title: 'Renamed' }))
    expect((await eventRow(personal.id)).title).toBe('Kelly therapy')
    ok(await h.tool(bearer(kelly.token), 'update_event', { eventId: personal.id, location: 'Downtown' }))

    const feed = await addEvent({ title: 'School holiday', startsAt: `${tomorrow}T08:00` })
    await h.sql(`update events set origin = 'ics' where id = $1`, [feed.id])
    const ro = await h.tool(bearer(kevin), 'update_event', { eventId: feed.id, title: 'Renamed' })
    expect(ro.isError).toBe(true)
    expect(ro.content[0].text).toMatch(/feed/i)
    expect((await eventRow(feed.id)).title).toBe('School holiday')
  })

  it('validates its arguments', async () => {
    const ev = await addEvent({ title: 'Haircut', startsAt: `${tomorrow}T11:00`, endsAt: `${tomorrow}T11:30` })
    const bad = [
      {},
      { eventId: 'nope', title: 'x' },
      { eventId: ev.id },
      { eventId: ev.id, title: '  ' },
      { eventId: ev.id, startsAt: 'tomorrow at noon' },
      { eventId: ev.id, endsAt: `${tomorrow}T10:00` },
      { eventId: ev.id, rrule: 'NOT A RULE' },
      { eventId: ev.id, participantIds: ['nope'] },
      { eventId: ev.id, personId: UNKNOWN },
    ]
    for (const args of bad) {
      expect((await h.tool(bearer(kevin), 'update_event', args)).isError, JSON.stringify(args)).toBe(true)
    }
    expect(await eventRow(ev.id)).toMatchObject({ title: 'Haircut', person_id: null })
  })
})

describe('approve_chore', () => {
  const awaitingChore = async (title: string) => {
    expect((await h.call('POST', '/api/chores', kevin, { title, personId: wally.id, requiresApproval: true, rewardAmount: 4 })).statusCode).toBe(201)
    const listed = await h.tool(bearer(kevin), 'list_chores', { personId: wally.id })
    const inst = listed.structuredContent.items.find((i: { title: string }) => i.title === title)
    ok(await h.tool(bearer(wally.token), 'complete_chore', { id: inst.id }))
    const awaiting = await h.tool(bearer(kevin), 'list_chores', { personId: wally.id, status: 'awaiting' })
    expect(awaiting.structuredContent.items.map((i: { id: string }) => i.id)).toContain(inst.id)
    return inst.id as string
  }
  const stars = async (personId: string) =>
    Number((await h.sql<{ n: string }>(`select coalesce(sum(amount), 0) as n from ledger_entries where person_id = $1`, [personId]))[0].n)

  it("a parent approves a submitted chore: it is done and the stars are paid", async () => {
    const id = await awaitingChore('Clean the hamster cage')
    const before = await stars(wally.id)
    const res = await h.tool(bearer(kevin), 'approve_chore', { id })
    ok(res)
    expect(res.structuredContent.chore).toMatchObject({ id, status: 'done' })
    expect(await stars(wally.id)).toBe(before + 4)
    expect(await lastAudit()).toMatchObject({ tool: 'approve_chore', outcome: 'ok', target_ids: { id } })
  })

  it("needs the chore.approve permission, like the app's approve", async () => {
    const id = await awaitingChore('Fold towels')
    const res = await h.tool(bearer(wally.token), 'approve_chore', { id })
    expect(res.isError).toBe(true)
    expect(await lastAudit()).toMatchObject({ tool: 'approve_chore', outcome: 'denied', person_id: wally.id })
    const [row] = await h.sql<{ status: string }>(`select status from chore_instances where id = $1`, [id])
    expect(row.status).toBe('awaiting')
  })

  it('refuses a chore that is not awaiting approval, so it cannot skip the submission', async () => {
    expect((await h.call('POST', '/api/chores', kevin, { title: 'Rake leaves', personId: wally.id, requiresApproval: true })).statusCode).toBe(201)
    const listed = await h.tool(bearer(kevin), 'list_chores', { personId: wally.id })
    const pending = listed.structuredContent.items.find((i: { title: string }) => i.title === 'Rake leaves')
    const res = await h.tool(bearer(kevin), 'approve_chore', { id: pending.id })
    expect(res.isError).toBe(true)
    expect(res.content[0].text).toMatch(/awaiting/i)
    const [row] = await h.sql<{ status: string }>(`select status from chore_instances where id = $1`, [pending.id])
    expect(row.status).toBe('pending')
  })

  it("refuses another household's chore, an unknown id and a malformed one", async () => {
    const [chore] = await h.sql<{ id: string }>(`insert into chores (household_id, title) values ($1, 'Theirs') returning id`, [otherHousehold])
    const [theirs] = await h.sql<{ id: string }>(
      `insert into chore_instances (household_id, chore_id, due_on, status) values ($1, $2, current_date, 'awaiting') returning id`,
      [otherHousehold, chore.id]
    )
    notFound(await h.tool(bearer(kevin), 'approve_chore', { id: theirs.id }))
    const [row] = await h.sql<{ status: string }>(`select status from chore_instances where id = $1`, [theirs.id])
    expect(row.status).toBe('awaiting')
    notFound(await h.tool(bearer(kevin), 'approve_chore', { id: UNKNOWN }))
    expect((await h.tool(bearer(kevin), 'approve_chore', { id: 'nope' })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'approve_chore', {})).isError).toBe(true)
  })
})

describe('list_rewards', () => {
  it('lists the reward catalog with costs; ids work with redeem_reward', async () => {
    expect((await h.call('POST', '/api/rewards', kevin, { title: 'Movie pick', emoji: '🎬', cost: 10, requiresApproval: true })).statusCode).toBe(201)
    expect((await h.call('POST', '/api/rewards', kevin, { title: 'Stay up late', cost: 15, requiresApproval: false })).statusCode).toBe(201)
    await h.sql(`insert into rewards (household_id, title, cost, currency) values ($1, 'Their reward', 1, 'stars')`, [otherHousehold])
    const res = await h.tool(bearer(wally.token), 'list_rewards', {})
    ok(res)
    const items = res.structuredContent.items as Array<{ id: string; title: string; cost: number; currency: string; requiresApproval: boolean }>
    expect(items.map((r) => r.title).sort()).toEqual(['Movie pick', 'Stay up late'])
    expect(items.find((r) => r.title === 'Movie pick')).toMatchObject({ emoji: '🎬', cost: 10, currency: 'stars', requiresApproval: true })
    expect(res.content[0].text).toMatch(/Movie pick/)
  })

  it('both new reads are marked read-only', async () => {
    const tools = json(await h.rpc(bearer(kevin), 'tools/list')).result.tools as Array<{ name: string; annotations?: { readOnlyHint?: boolean } }>
    expect(tools.find((t) => t.name === 'list_rewards')?.annotations?.readOnlyHint).toBe(true)
    expect(tools.find((t) => t.name === 'get_recipe')?.annotations?.readOnlyHint).toBe(true)
  })
})

describe('get_recipe', () => {
  it('returns a recipe with its ingredients and steps', async () => {
    const made = await h.tool(bearer(kevin), 'create_recipe', {
      title: 'Weeknight chili',
      servings: 4,
      cookTimeMinutes: 40,
      ingredients: [{ name: 'ground beef', amount: 1, unit: 'lb' }, { name: 'yellow onion', amount: 1, prepNote: 'diced' }],
      steps: ['Brown the beef.', 'Add the onion and simmer.'],
    })
    ok(made)
    const id = made.structuredContent.recipe.id
    const res = await h.tool(bearer(kevin), 'get_recipe', { recipeId: id })
    ok(res)
    const r = res.structuredContent.recipe
    expect(r).toMatchObject({ id, title: 'Weeknight chili', servings: 4, cookTimeMinutes: 40 })
    expect(r.ingredients).toEqual([
      expect.objectContaining({ name: 'ground beef', amount: 1, unit: 'lb' }),
      expect.objectContaining({ name: 'yellow onion', prepNote: 'diced' }),
    ])
    expect(r.steps.map((s: { instruction: string }) => s.instruction)).toEqual(['Brown the beef.', 'Add the onion and simmer.'])
    expect(res.content[0].text).toMatch(/Weeknight chili/)
  })

  it("refuses another household's recipe, an unknown id and a malformed one", async () => {
    const [theirs] = await h.sql<{ id: string }>(`insert into recipes (household_id, title) values ($1, 'Secret sauce') returning id`, [otherHousehold])
    notFound(await h.tool(bearer(kevin), 'get_recipe', { recipeId: theirs.id }))
    notFound(await h.tool(bearer(kevin), 'get_recipe', { recipeId: UNKNOWN }))
    expect((await h.tool(bearer(kevin), 'get_recipe', { recipeId: 'nope' })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'get_recipe', {})).isError).toBe(true)
  })
})
