// The weekly planning MCP tools. They drive the same session the kiosk does, in its order,
// through the services its routes call; a step that writes into another module also needs
// that module's scope and is held to its capability checks.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startMcpHarness, bearer, keyed, json, type McpHarness } from './helpers/mcp'

const UNKNOWN = '11111111-2222-4333-8444-555555555555'
let h: McpHarness
let kevin = ''
let kelly = { id: '', token: '' }
let wally = { id: '', token: '' }

const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const ok = (res: { isError?: boolean; content: unknown }) => expect(res.isError, JSON.stringify(res.content)).toBeFalsy()
const refused = (res: { isError?: boolean; content: Array<{ text: string }> }, pattern: RegExp) => {
  expect(res.isError).toBe(true)
  expect(res.content[0].text).toMatch(pattern)
}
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
const listed = async (headers: Record<string, string>) =>
  (json(await h.rpc(headers, 'tools/list')).result.tools as Array<{ name: string }>).map((t) => t.name)

const PLANNING_TOOLS = [
  'get_weekly_plan', 'get_planning_step', 'start_planning_session', 'go_to_planning_step', 'finish_planning_step',
  'discard_planning_session', 'route_loose_end', 'resolve_loose_end', 'park_planning_note', 'update_planning_note',
  'link_connection_event', 'set_goal_focus', 'set_goal_week_target', 'fill_empty_dinners', 'undo_filled_dinners',
  'set_shopping_trip', 'answer_kid_week', 'repeat_kids_last_week',
]

async function freshSession(): Promise<{ id: string; weekStart: string }> {
  const plan = await h.tool(bearer(kevin), 'get_weekly_plan', {})
  if (plan.structuredContent.session) {
    ok(await h.tool(bearer(kevin), 'discard_planning_session', { sessionId: plan.structuredContent.session.id }))
  }
  const res = await h.tool(bearer(kevin), 'start_planning_session', {})
  ok(res)
  return res.structuredContent.session
}

beforeAll(async () => {
  h = await startMcpHarness()
  kevin = h.owner
  kelly = await h.addMember('Kelly', 'adult')
  wally = await h.addMember('Wally', 'kid')
  await setModule('weeklyPlanning', true)
  await setModule('rhythms', true)
})

afterAll(async () => {
  await h?.close()
})

describe('module gate and scopes', () => {
  it('hides every planning tool while the module is off and refuses a call', async () => {
    await setModule('weeklyPlanning', false)
    try {
      const names = await listed(bearer(kevin))
      for (const t of PLANNING_TOOLS) expect(names, t).not.toContain(t)
      refused(await h.tool(bearer(kevin), 'get_weekly_plan', {}), /weeklyPlanning module is not enabled/)
    } finally {
      await setModule('weeklyPlanning', true)
    }
    const names = await listed(bearer(kevin))
    for (const t of PLANNING_TOOLS) expect(names, t).toContain(t)
  })

  it('a planning:read key reads but cannot start a session', async () => {
    const key = await h.mintKey(kevin, 'planning read', ['planning:read'])
    ok(await h.tool(keyed(key), 'get_weekly_plan', {}))
    refused(await h.tool(keyed(key), 'start_planning_session', {}), /planning:write/)
  })
})

describe('the session: get, start, finish steps in order, complete, discard', () => {
  it('reads the plan before a session exists, in catalog order with availability', async () => {
    const res = await h.tool(bearer(kevin), 'get_weekly_plan', {})
    ok(res)
    const { session, steps, weekStart } = res.structuredContent
    expect(session).toBeNull()
    expect(weekStart).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(steps.map((s: { key: string }) => s.key)).toEqual(['looseEnds', 'calendar', 'horizon', 'familyNight', 'connection', 'goals', 'meals', 'tasks', 'kids', 'recap'])
    expect(steps.find((s: { key: string }) => s.key === 'familyNight').available).toBe(false)
    expect(steps.find((s: { key: string }) => s.key === 'meals').available).toBe(true)
  })

  it('starts a session idempotently at the first available step', async () => {
    const first = await freshSession()
    expect(first).toMatchObject({ currentStep: 'looseEnds', status: 'active' })
    expect(await lastAudit()).toMatchObject({ tool: 'start_planning_session', outcome: 'ok', target_ids: { created: first.id } })
    const again = await h.tool(bearer(kevin), 'start_planning_session', {})
    expect(again.structuredContent.session.id).toBe(first.id)
  })

  it('finishes steps in order, stepping over an unavailable one, and keeps what a step stored', async () => {
    const s = await freshSession()
    ok(await h.tool(bearer(kevin), 'park_planning_note', { note: 'Call the plumber', sessionId: s.id }))
    const parked = (await h.tool(bearer(kevin), 'get_planning_step', { step: 'looseEnds', sessionId: s.id })).structuredContent
    const note = parked.parked.find((i: { title: string }) => i.title === 'Call the plumber')
    ok(await h.tool(bearer(kevin), 'route_loose_end', { sessionId: s.id, kind: 'parked', id: note.id, to: 'tasks', title: note.title }))

    const done = await h.tool(bearer(kevin), 'finish_planning_step', { sessionId: s.id, status: 'done' })
    ok(done)
    expect(done.structuredContent.session.currentStep).toBe('calendar')
    const looseEnds = done.structuredContent.steps.find((x: { key: string }) => x.key === 'looseEnds')
    expect(looseEnds.status).toBe('done')
    const [row] = await h.sql<{ data: { routes?: unknown[] } }>(
      `select data from planning_session_steps where session_id = $1 and step_key = 'looseEnds'`, [s.id])
    expect(row.data.routes).toHaveLength(1)

    ok(await h.tool(bearer(kevin), 'finish_planning_step', { sessionId: s.id, status: 'skipped' }))
    const third = await h.tool(bearer(kevin), 'finish_planning_step', { sessionId: s.id, status: 'done' })
    // horizon → connection: familyNight is off, so the session steps over it.
    expect(third.structuredContent.session.currentStep).toBe('connection')
  })

  it('finishing the last step completes the session, as Save the week does', async () => {
    const s = await freshSession()
    ok(await h.tool(bearer(kevin), 'go_to_planning_step', { sessionId: s.id, step: 'recap' }))
    const res = await h.tool(bearer(kevin), 'finish_planning_step', { sessionId: s.id, status: 'done' })
    ok(res)
    expect(res.structuredContent.session.status).toBe('completed')
    expect(res.content[0].text).toMatch(/saved|complete/i)
  })

  it('go_to_planning_step reopens a completed session', async () => {
    const s = await freshSession()
    ok(await h.tool(bearer(kevin), 'go_to_planning_step', { sessionId: s.id, step: 'recap' }))
    ok(await h.tool(bearer(kevin), 'finish_planning_step', { sessionId: s.id, status: 'done' }))
    const res = await h.tool(bearer(kevin), 'go_to_planning_step', { sessionId: s.id, step: 'meals' })
    ok(res)
    expect(res.structuredContent.session).toMatchObject({ status: 'active', currentStep: 'meals' })
  })

  it('refuses an unavailable or unknown step, a bad status and an unknown session', async () => {
    const s = await freshSession()
    refused(await h.tool(bearer(kevin), 'go_to_planning_step', { sessionId: s.id, step: 'familyNight' }), /not available/)
    expect((await h.tool(bearer(kevin), 'go_to_planning_step', { sessionId: s.id, step: 'dessert' })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'finish_planning_step', { sessionId: s.id, status: 'maybe' })).isError).toBe(true)
    refused(await h.tool(bearer(kevin), 'finish_planning_step', { sessionId: UNKNOWN, status: 'done' }), /not found/i)
    refused(await h.tool(bearer(kevin), 'finish_planning_step', { sessionId: s.id, status: 'done', step: 'familyNight' }), /not available/)
  })

  it('discard drops the session record and is destructive', async () => {
    const s = await freshSession()
    ok(await h.tool(bearer(kevin), 'discard_planning_session', { sessionId: s.id }))
    expect((await h.tool(bearer(kevin), 'get_weekly_plan', {})).structuredContent.session).toBeNull()
    refused(await h.tool(bearer(kevin), 'discard_planning_session', { sessionId: s.id }), /not found/i)
    const tools = json(await h.rpc(bearer(kevin), 'tools/list')).result.tools as Array<{ name: string; annotations?: { destructiveHint?: boolean } }>
    expect(tools.find((t) => t.name === 'discard_planning_session')?.annotations?.destructiveHint).toBe(true)
  })
})

describe('get_planning_step', () => {
  it('reads every available step', async () => {
    const s = await freshSession()
    for (const step of ['looseEnds', 'calendar', 'horizon', 'connection', 'goals', 'meals', 'tasks', 'kids', 'recap']) {
      const res = await h.tool(bearer(kevin), 'get_planning_step', { step, sessionId: s.id })
      ok(res)
      expect(res.structuredContent.step, step).toBe(step)
    }
  })

  it("refuses an unavailable step and a step whose module the grant doesn't cover", async () => {
    refused(await h.tool(bearer(kevin), 'get_planning_step', { step: 'familyNight' }), /not available/)
    const key = await h.mintKey(kevin, 'planning only', ['planning:read'])
    refused(await h.tool(keyed(key), 'get_planning_step', { step: 'meals' }), /meals:read/)
  })

  it('leaves out loose ends from a module the grant does not cover', async () => {
    const [chore] = await h.sql<{ id: string }>(
      `insert into chores (household_id, title, person_id, is_active) values ($1,'Fix the fence',$2,true) returning id`,
      [h.householdId, h.ownerId])
    await h.sql(
      `insert into chore_instances (household_id, chore_id, person_id, due_on, status) values ($1,$2,$3,(now() - interval '5 days')::date,'pending')`,
      [h.householdId, chore.id, h.ownerId])
    const all = await h.tool(bearer(kevin), 'get_planning_step', { step: 'looseEnds' })
    expect(all.structuredContent.notDone.some((i: { title: string }) => i.title === 'Fix the fence')).toBe(true)
    const key = await h.mintKey(kevin, 'planning no chores', ['planning:read'])
    const some = await h.tool(keyed(key), 'get_planning_step', { step: 'looseEnds' })
    ok(some)
    expect(some.structuredContent.notDone.some((i: { kind: string }) => i.kind === 'chore')).toBe(false)
    expect(some.structuredContent.omitted).toContain('chore')
  })
})

describe('loose ends: route, resolve, park, update', () => {
  let instanceId = ''
  beforeAll(async () => {
    const [chore] = await h.sql<{ id: string }>(
      `insert into chores (household_id, title, person_id, is_active) values ($1,'Clean the grill',$2,true) returning id`,
      [h.householdId, h.ownerId])
    const [inst] = await h.sql<{ id: string }>(
      `insert into chore_instances (household_id, chore_id, person_id, due_on, status) values ($1,$2,$3,(now() - interval '3 days')::date,'pending') returning id`,
      [h.householdId, chore.id, h.ownerId])
    instanceId = inst.id
  })

  it('routes an item to a step and undoes it with to: null', async () => {
    const s = await freshSession()
    const res = await h.tool(bearer(kevin), 'route_loose_end', { sessionId: s.id, kind: 'chore', id: instanceId, to: 'tasks', title: 'Clean the grill' })
    ok(res)
    expect(res.structuredContent.routes).toContainEqual(expect.objectContaining({ id: instanceId, to: 'tasks' }))
    expect(await lastAudit()).toMatchObject({ tool: 'route_loose_end', outcome: 'ok', target_ids: { sessionId: s.id, id: instanceId } })
    const undone = await h.tool(bearer(kevin), 'route_loose_end', { sessionId: s.id, kind: 'chore', id: instanceId, to: null })
    expect(undone.structuredContent.routes).toEqual([])
    expect((await h.tool(bearer(kevin), 'route_loose_end', { sessionId: s.id, kind: 'chore', id: instanceId, to: 'nowhere' })).isError).toBe(true)
  })

  it("resolving a chore needs chores:write as well, then completes it in the chores module", async () => {
    const key = await h.mintKey(kevin, 'planning write only', ['planning:write'])
    refused(await h.tool(keyed(key), 'resolve_loose_end', { kind: 'chore', id: instanceId, action: 'done' }), /chores:write/)
    expect(await lastAudit()).toMatchObject({ tool: 'resolve_loose_end', outcome: 'denied' })

    ok(await h.tool(bearer(kevin), 'resolve_loose_end', { kind: 'chore', id: instanceId, action: 'done' }))
    const [row] = await h.sql<{ status: string }>(`select status from chore_instances where id = $1`, [instanceId])
    expect(row.status).toBe('done')
  })

  it('only a parked note can be dropped', async () => {
    refused(await h.tool(bearer(kevin), 'resolve_loose_end', { kind: 'chore', id: instanceId, action: 'drop' }), /cannot be resolved/)
  })

  it('parks a note, fixes it, tags it, and drops it', async () => {
    const parked = await h.tool(bearer(kevin), 'park_planning_note', { note: 'Book the  vet' })
    ok(parked)
    const id = parked.structuredContent.item.id
    expect(await lastAudit()).toMatchObject({ tool: 'park_planning_note', outcome: 'ok', target_ids: { created: id } })
    const fixed = await h.tool(bearer(kevin), 'update_planning_note', { noteId: id, note: 'Book the vet', stepKey: 'calendar' })
    ok(fixed)
    expect(fixed.structuredContent.item).toMatchObject({ note: 'Book the vet', stepKey: 'calendar' })
    ok(await h.tool(bearer(kevin), 'resolve_loose_end', { kind: 'parked', id, action: 'drop' }))
    const [row] = await h.sql<{ status: string }>(`select status from planning_parked_items where id = $1`, [id])
    expect(row.status).toBe('dropped')
  })

  it('validates notes', async () => {
    expect((await h.tool(bearer(kevin), 'park_planning_note', { note: '   ' })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'park_planning_note', { note: 'x', stepKey: 'dessert' })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'update_planning_note', { noteId: UNKNOWN, note: 'x' })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'update_planning_note', { noteId: 'nope', note: 'x' })).isError).toBe(true)
  })
})

describe('goals step', () => {
  let listId = ''
  let goalId = ''
  beforeAll(async () => {
    listId = json(await h.call('POST', '/api/goal-lists', kevin, { name: 'Family', emoji: '🏡', memberIds: [h.ownerId, kelly.id] })).list.id
    goalId = json(await h.call('POST', '/api/goals', kevin, {
      title: 'Walk together', goalListId: listId, goalType: 'count', unit: 'walks', targetValue: 20, trackingMode: 'each_tracks', participantIds: [h.ownerId],
    })).goal.id
  })

  it("sets a group's focus (the goal's pinned flag) and a week target", async () => {
    const s = await freshSession()
    const res = await h.tool(bearer(kevin), 'set_goal_focus', { sessionId: s.id, listId, goalId })
    ok(res)
    const [g] = await h.sql<{ is_featured: boolean }>(`select is_featured from goals where id = $1`, [goalId])
    expect(g.is_featured).toBe(true)
    ok(await h.tool(bearer(kevin), 'set_goal_week_target', { sessionId: s.id, goalId, target: 3 }))
    const rows = await h.sql<{ target: string }>(`select target from planning_goal_week_targets where goal_id = $1`, [goalId])
    expect(Number(rows[0].target)).toBe(3)
    ok(await h.tool(bearer(kevin), 'set_goal_focus', { sessionId: s.id, listId, goalId: null }))
    expect((await h.sql<{ is_featured: boolean }>(`select is_featured from goals where id = $1`, [goalId]))[0].is_featured).toBe(false)
  })

  it('needs goals:write as well as planning:write, and refuses a bad target or unknown list', async () => {
    const s = await freshSession()
    const key = await h.mintKey(kevin, 'planning no goals', ['planning:write'])
    expect(await listed(keyed(key))).not.toContain('set_goal_focus')
    refused(await h.tool(keyed(key), 'set_goal_focus', { sessionId: s.id, listId, goalId }), /goals:write/)
    expect((await h.tool(bearer(kevin), 'set_goal_week_target', { sessionId: s.id, goalId, target: -1 })).isError).toBe(true)
    refused(await h.tool(bearer(kevin), 'set_goal_focus', { sessionId: s.id, listId: UNKNOWN, goalId }), /not found/i)
  })
})

describe('meals step', () => {
  it('fills only the empty dinners with the cards given, and undoes exactly that', async () => {
    const s = await freshSession()
    const date = addDays(s.weekStart, 2)
    const res = await h.tool(bearer(kevin), 'fill_empty_dinners', { sessionId: s.id, cards: [{ date, title: 'Tacos' }] })
    ok(res)
    expect(res.structuredContent.filled).toEqual([expect.objectContaining({ date, title: 'Tacos' })])
    const undo = await h.tool(bearer(kevin), 'undo_filled_dinners', { sessionId: s.id, filled: res.structuredContent.filled })
    ok(undo)
    expect(undo.structuredContent.cleared).toEqual([date])
  })

  it('validates cards and receipts', async () => {
    const s = await freshSession()
    expect((await h.tool(bearer(kevin), 'fill_empty_dinners', { sessionId: s.id, cards: 'tacos' })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'undo_filled_dinners', { sessionId: s.id, filled: [] })).isError).toBe(true)
  })

  it("a kid can't hand the shopping trip to someone else; an adult can", async () => {
    const s = await freshSession()
    const dueOn = addDays(s.weekStart, 5)
    refused(await h.tool(bearer(wally.token), 'set_shopping_trip', { sessionId: s.id, dueOn, personId: kelly.id }), /permission|not allowed|forbidden/i)
    const res = await h.tool(bearer(kevin), 'set_shopping_trip', { sessionId: s.id, dueOn, personId: kelly.id, dueTime: '10:00' })
    ok(res)
    expect(res.structuredContent.shopping).toMatchObject({ dueOn, personId: kelly.id })
    expect((await h.tool(bearer(kevin), 'set_shopping_trip', { sessionId: s.id, dueOn: addDays(s.weekStart, 30) })).isError).toBe(true)
  })

  it('the meals tools are hidden when the meals module is off', async () => {
    await setModule('meals', false)
    try {
      const names = await listed(bearer(kevin))
      for (const t of ['fill_empty_dinners', 'undo_filled_dinners', 'set_shopping_trip']) expect(names, t).not.toContain(t)
    } finally {
      await setModule('meals', true)
    }
  })
})

describe('kids step', () => {
  it("answers a kid's week in words and repeats last week's answers", async () => {
    const s = await freshSession()
    const res = await h.tool(bearer(kevin), 'answer_kid_week', { sessionId: s.id, personId: wally.id, focus: { text: 'Learn to ride a bike' } })
    ok(res)
    const card = res.structuredContent.kids.find((k: { personId: string }) => k.personId === wally.id)
    expect(card.focus).toMatchObject({ label: 'Learn to ride a bike' })
    ok(await h.tool(bearer(kevin), 'repeat_kids_last_week', { sessionId: s.id }))
  })

  it('refuses an adult, an empty answer and an unknown session', async () => {
    const s = await freshSession()
    refused(await h.tool(bearer(kevin), 'answer_kid_week', { sessionId: s.id, personId: kelly.id, focus: { text: 'x' } }), /no card/)
    expect((await h.tool(bearer(kevin), 'answer_kid_week', { sessionId: s.id, personId: wally.id, focus: { text: '  ' } })).isError).toBe(true)
    refused(await h.tool(bearer(kevin), 'repeat_kids_last_week', { sessionId: UNKNOWN }), /not found/i)
  })
})

describe('connection step', () => {
  it('links an event to a pairing without settling the step, and null unlinks', async () => {
    const s = await freshSession()
    const ev = await h.tool(bearer(kevin), 'add_event', { title: 'Kevin + Wally pancakes', startsAt: `${addDays(s.weekStart, 1)}T09:00:00`, endsAt: `${addDays(s.weekStart, 1)}T10:00:00` })
    ok(ev)
    const eventId = ev.structuredContent.event.id
    const personIds = [h.ownerId, wally.id]
    ok(await h.tool(bearer(kevin), 'link_connection_event', { sessionId: s.id, personIds, eventId }))
    const read = async () => (await h.sql<{ status: string; data: { links?: Record<string, string> } }>(
      `select status, data from planning_session_steps where session_id = $1 and step_key = 'connection'`, [s.id]))[0]
    expect(Object.values((await read()).data.links ?? {})).toEqual([eventId])
    expect((await read()).status).toBe('pending')
    ok(await h.tool(bearer(kevin), 'link_connection_event', { sessionId: s.id, personIds, eventId: null }))
    expect((await read()).data.links).toEqual({})
    expect((await h.tool(bearer(kevin), 'link_connection_event', { sessionId: s.id, personIds: [h.ownerId], eventId })).isError).toBe(true)
    refused(await h.tool(bearer(kevin), 'link_connection_event', { sessionId: s.id, personIds, eventId: UNKNOWN }), /not found/i)
  })
})

describe("writes don't show more than the step's read would", () => {
  it('kids answers and connection links need the scopes the kids and connection reads need', async () => {
    const s = await freshSession()
    const key = await h.mintKey(kevin, 'planning only rw', ['planning:write'])
    refused(await h.tool(keyed(key), 'answer_kid_week', { sessionId: s.id, personId: wally.id, focus: null }), /calendar:read/)
    refused(await h.tool(keyed(key), 'repeat_kids_last_week', { sessionId: s.id }), /calendar:read/)
    refused(await h.tool(keyed(key), 'link_connection_event', { sessionId: s.id, personIds: [h.ownerId, wally.id], eventId: UNKNOWN }), /calendar:read/)
  })

  it("route_loose_end leaves out routes for items the grant can't read", async () => {
    const s = await freshSession()
    const [chore] = await h.sql<{ id: string }>(
      `insert into chores (household_id, title, person_id, is_active) values ($1,'Secret chore',$2,true) returning id`, [h.householdId, h.ownerId])
    const [inst] = await h.sql<{ id: string }>(
      `insert into chore_instances (household_id, chore_id, person_id, due_on, status) values ($1,$2,$3,(now() - interval '2 days')::date,'pending') returning id`,
      [h.householdId, chore.id, h.ownerId])
    ok(await h.tool(bearer(kevin), 'route_loose_end', { sessionId: s.id, kind: 'chore', id: inst.id, to: 'tasks', title: 'Secret chore' }))
    const note = (await h.tool(bearer(kevin), 'park_planning_note', { note: 'Plain note', sessionId: s.id })).structuredContent.item
    const key = await h.mintKey(kevin, 'planning rw no chores', ['planning:write'])
    const res = await h.tool(keyed(key), 'route_loose_end', { sessionId: s.id, kind: 'parked', id: note.id, to: 'meals', title: 'Plain note' })
    ok(res)
    expect(JSON.stringify(res.structuredContent)).not.toContain('Secret chore')
    expect(res.structuredContent.routes).toEqual([expect.objectContaining({ kind: 'parked', id: note.id })])
  })

  it('finishing a step keeps data written to it, never replacing it with a stale copy', async () => {
    const s = await freshSession()
    ok(await h.tool(bearer(kevin), 'go_to_planning_step', { sessionId: s.id, step: 'connection' }))
    await h.sql(
      `insert into planning_session_steps (session_id, step_key, status, data) values ($1, 'connection', 'pending', '{"links":{"a-b":"x"}}')`, [s.id])
    ok(await h.tool(bearer(kevin), 'finish_planning_step', { sessionId: s.id, status: 'done' }))
    const [row] = await h.sql<{ status: string; data: Record<string, unknown> }>(
      `select status, data from planning_session_steps where session_id = $1 and step_key = 'connection'`, [s.id])
    expect(row).toMatchObject({ status: 'done', data: { links: { 'a-b': 'x' } } })
  })
})

describe('second review: session state, bounds and scope', () => {
  it('finish_planning_step refuses a completed session and points to go_to_planning_step', async () => {
    const s = await freshSession()
    ok(await h.tool(bearer(kevin), 'go_to_planning_step', { sessionId: s.id, step: 'recap' }))
    ok(await h.tool(bearer(kevin), 'finish_planning_step', { sessionId: s.id, status: 'done' }))
    refused(await h.tool(bearer(kevin), 'finish_planning_step', { sessionId: s.id, status: 'done' }), /go_to_planning_step/)
  })

  it('the meals-step writes refuse a completed session and a past week', async () => {
    const s = await freshSession()
    const date = addDays(s.weekStart, 1)
    ok(await h.tool(bearer(kevin), 'go_to_planning_step', { sessionId: s.id, step: 'recap' }))
    ok(await h.tool(bearer(kevin), 'finish_planning_step', { sessionId: s.id, status: 'done' }))
    refused(await h.tool(bearer(kevin), 'fill_empty_dinners', { sessionId: s.id, cards: [{ date, title: 'Pizza' }] }), /go_to_planning_step|not active/)
    refused(await h.tool(bearer(kevin), 'set_shopping_trip', { sessionId: s.id, dueOn: date }), /go_to_planning_step|not active/)

    const past = addDays(s.weekStart, -28)
    const [old] = await h.sql<{ id: string }>(
      `insert into planning_sessions (household_id, week_start, current_step) values ($1, $2, 'meals') returning id`, [h.householdId, past])
    refused(await h.tool(bearer(kevin), 'fill_empty_dinners', { sessionId: old.id, cards: [{ date: addDays(past, 1), title: 'Pizza' }] }), /past week/)
    refused(await h.tool(bearer(kevin), 'undo_filled_dinners', { sessionId: old.id, filled: [{ date: addDays(past, 1), entryId: UNKNOWN }] }), /past week/)
    refused(await h.tool(bearer(kevin), 'set_shopping_trip', { sessionId: old.id, dueOn: addDays(past, 1) }), /past week/)
    const planned = await h.sql(`select id from meal_plan_entries where household_id = $1 and date = $2 and deleted_at is null`, [h.householdId, addDays(past, 1)])
    expect(planned).toEqual([])
  })

  it('caps dinner cards at 14 and a title at 200 characters', async () => {
    const s = await freshSession()
    const cards = Array.from({ length: 15 }, (_, i) => ({ date: addDays(s.weekStart, i % 7), title: `Dish ${i}` }))
    refused(await h.tool(bearer(kevin), 'fill_empty_dinners', { sessionId: s.id, cards }), /14/)
    refused(await h.tool(bearer(kevin), 'fill_empty_dinners', { sessionId: s.id, cards: [{ date: s.weekStart, title: 'x'.repeat(201) }] }), /200/)
  })

  it('the family night step needs calendar:read', async () => {
    await setModule('familyNight', true)
    try {
      const key = await h.mintKey(kevin, 'planning read fn', ['planning:read'])
      refused(await h.tool(keyed(key), 'get_planning_step', { step: 'familyNight' }), /calendar:read/)
    } finally {
      await setModule('familyNight', false)
    }
  })

  it('start_planning_session audits created only when it creates one', async () => {
    const s = await freshSession()
    const again = await h.tool(bearer(kevin), 'start_planning_session', {})
    ok(again)
    expect(again.structuredContent).toMatchObject({ created: false, session: { id: s.id } })
    const rows = await h.sql<{ target_ids: Record<string, unknown> }>(
      `select target_ids from mcp_audit where household_id = $1 and tool = 'start_planning_session' and target_ids->>'created' = $2`,
      [h.householdId, s.id])
    expect(rows).toHaveLength(1)
  })
})

describe("second review: another household's ids", () => {
  let other = ''
  beforeAll(async () => {
    other = (await h.sql<{ id: string }>(`insert into households (name, timezone) values ('Other','UTC') returning id`))[0].id
  })

  it('a session, a parked note and a goal list from another household are not found', async () => {
    const [theirSession] = await h.sql<{ id: string }>(
      `insert into planning_sessions (household_id, week_start, current_step) values ($1, current_date, 'looseEnds') returning id`, [other])
    for (const [tool, args] of [
      ['finish_planning_step', { status: 'done' }], ['go_to_planning_step', { step: 'meals' }], ['discard_planning_session', {}],
      ['repeat_kids_last_week', {}], ['fill_empty_dinners', {}], ['get_planning_step', { step: 'recap' }],
    ] as const) {
      refused(await h.tool(bearer(kevin), tool, { sessionId: theirSession.id, ...args }), /not found/i)
    }
    expect(await h.sql(`select id from planning_sessions where id = $1`, [theirSession.id])).toHaveLength(1)

    const [theirNote] = await h.sql<{ id: string }>(
      `insert into planning_parked_items (household_id, note) values ($1, 'Their note') returning id`, [other])
    expect((await h.tool(bearer(kevin), 'update_planning_note', { noteId: theirNote.id, note: 'Hijacked' })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'resolve_loose_end', { kind: 'parked', id: theirNote.id, action: 'drop' })).isError).toBe(true)
    expect((await h.sql<{ note: string; status: string }>(`select note, status from planning_parked_items where id = $1`, [theirNote.id]))[0])
      .toEqual({ note: 'Their note', status: 'open' })

    const [theirList] = await h.sql<{ id: string }>(`insert into goal_lists (household_id, name) values ($1, 'Their goals') returning id`, [other])
    const s = await freshSession()
    refused(await h.tool(bearer(kevin), 'set_goal_focus', { sessionId: s.id, listId: theirList.id, goalId: null }), /not found/i)
  })
})

describe('second review: disabled modules, denials and bad input', () => {
  it('the goals-step tools go with the goals module, the shopping trip with chores', async () => {
    await setModule('goals', false)
    try {
      const names = await listed(bearer(kevin))
      expect(names).not.toContain('set_goal_focus')
      expect(names).not.toContain('set_goal_week_target')
      refused(await h.tool(bearer(kevin), 'set_goal_week_target', { sessionId: UNKNOWN, goalId: UNKNOWN, target: 1 }), /goals module is not enabled/)
    } finally {
      await setModule('goals', true)
    }
    await setModule('chores', false)
    try {
      expect(await listed(bearer(kevin))).not.toContain('set_shopping_trip')
      refused(await h.tool(bearer(kevin), 'set_shopping_trip', { sessionId: UNKNOWN, dueOn: null }), /chores module is not enabled/)
    } finally {
      await setModule('chores', true)
    }
  })

  it('the session and note writes need planning:write and valid ids', async () => {
    const s = await freshSession()
    const note = (await h.tool(bearer(kevin), 'park_planning_note', { note: 'Denial check' })).structuredContent.item
    const key = await h.mintKey(kevin, 'planning read only', ['planning:read'])
    for (const [tool, args] of [
      ['go_to_planning_step', { sessionId: s.id, step: 'meals' }],
      ['discard_planning_session', { sessionId: s.id }],
      ['update_planning_note', { noteId: note.id, note: 'x' }],
      ['repeat_kids_last_week', { sessionId: s.id }],
    ] as const) {
      refused(await h.tool(keyed(key), tool, args), /planning:write/)
    }
    const write = await h.mintKey(kevin, 'planning write no meals', ['planning:write'])
    refused(await h.tool(keyed(write), 'undo_filled_dinners', { sessionId: s.id, filled: [{ date: s.weekStart, entryId: UNKNOWN }] }), /meals:write/)

    for (const [tool, args] of [
      ['go_to_planning_step', { sessionId: 'nope', step: 'meals' }],
      ['go_to_planning_step', { sessionId: s.id }],
      ['discard_planning_session', { sessionId: 'nope' }],
      ['discard_planning_session', {}],
      ['update_planning_note', { noteId: note.id }],
      ['update_planning_note', { noteId: note.id, note: 'x'.repeat(501) }],
      ['repeat_kids_last_week', { sessionId: 'nope' }],
      ['undo_filled_dinners', { sessionId: s.id, filled: 'all' }],
      ['undo_filled_dinners', { sessionId: s.id }],
    ] as const) {
      expect((await h.tool(bearer(kevin), tool, args)).isError, `${tool} ${JSON.stringify(args)}`).toBe(true)
    }
    expect(await h.sql(`select id from planning_sessions where id = $1`, [s.id])).toHaveLength(1)
  })
})

describe('third review: a saved or past session is closed to step writes', () => {
  it('every session-bound step write refuses a saved session', async () => {
    const s = await freshSession()
    ok(await h.tool(bearer(kevin), 'go_to_planning_step', { sessionId: s.id, step: 'recap' }))
    ok(await h.tool(bearer(kevin), 'finish_planning_step', { sessionId: s.id, status: 'done' }))
    for (const [tool, args] of [
      ['set_goal_focus', { listId: UNKNOWN, goalId: null }],
      ['set_goal_week_target', { goalId: UNKNOWN, target: 1 }],
      ['answer_kid_week', { personId: wally.id, focus: null }],
      ['repeat_kids_last_week', {}],
      ['link_connection_event', { personIds: [h.ownerId, wally.id], eventId: UNKNOWN }],
      ['route_loose_end', { kind: 'parked', id: UNKNOWN, to: 'meals', title: 'x' }],
      ['park_planning_note', { note: 'late note' }],
    ] as const) {
      refused(await h.tool(bearer(kevin), tool, { sessionId: s.id, ...args }), /go_to_planning_step/)
    }
  })

  it('a past week can be neither reopened nor finished', async () => {
    const s = await freshSession()
    const past = addDays(s.weekStart, -49)
    const [active] = await h.sql<{ id: string }>(
      `insert into planning_sessions (household_id, week_start, current_step) values ($1, $2, 'recap') returning id`, [h.householdId, past])
    refused(await h.tool(bearer(kevin), 'finish_planning_step', { sessionId: active.id, status: 'done' }), /past week/)
    refused(await h.tool(bearer(kevin), 'set_goal_week_target', { sessionId: active.id, goalId: UNKNOWN, target: 1 }), /past week/)
    const [saved] = await h.sql<{ id: string }>(
      `insert into planning_sessions (household_id, week_start, current_step, status, completed_at) values ($1, $2, 'recap', 'completed', now()) returning id`,
      [h.householdId, addDays(past, -7)])
    refused(await h.tool(bearer(kevin), 'go_to_planning_step', { sessionId: saved.id, step: 'meals' }), /past week/)
    expect((await h.sql<{ status: string }>(`select status from planning_sessions where id = $1`, [saved.id]))[0].status).toBe('completed')
  })
})
