// M-04: a private goal list and a personal calendar event stay with their members on
// every REST route that names them — single-goal reads and writes, the person and family
// overviews, the goal-calendar recap/suggestion routes, and event writes.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startMcpHarness, bearer, json, type McpHarness } from './helpers/mcp'

let h: McpHarness
let kevin = ''
let kid = { id: '', token: '' }
let privateGoalId = ''
let privateListId = ''
let familyGoalId = ''
let personalEventId = ''
let familyLinkedEventId = ''

const hoursAgo = (n: number) => new Date(Date.now() - n * 3600_000).toISOString()

beforeAll(async () => {
  h = await startMcpHarness()
  kevin = h.owner
  kid = await h.addMember('Kiddo', 'kid')

  privateListId = json(await h.call('POST', '/api/goal-lists', kevin, { name: 'Just Kevin', isPrivate: true, memberIds: [h.ownerId] })).list.id
  const g = await h.call('POST', '/api/goals', kevin, {
    title: 'Secret reading', goalType: 'total', unit: 'hours', targetValue: 100, trackingMode: 'shared_total',
    goalListId: privateListId, participantIds: [h.ownerId], autoFromCalendar: true,
  })
  expect(g.statusCode).toBe(201)
  privateGoalId = json(g).goal.id
  expect((await h.call('POST', `/api/goals/${privateGoalId}/log`, kevin, { amount: 1, personId: h.ownerId, note: 'chapter one' })).statusCode).toBe(201)
  familyGoalId = json(await h.call('POST', '/api/goals', kevin, {
    title: 'Family swim', goalType: 'total', unit: 'hours', targetValue: 10, trackingMode: 'shared_total', autoFromCalendar: true,
  })).goal.id

  // Kevin's personal event (untagged, so it would be a suggestion) and a family event
  // linked to the private goal (so it would sit in the recap queue).
  const [pe] = await h.sql<{ id: string }>(
    `insert into events (household_id, title, starts_at, ends_at, timezone, visibility, owner_person_id, origin, sync_state)
     values ($1, 'Therapy reading session', $2, $3, 'America/Chicago', 'personal', $4, 'manual', 'local_only') returning id`,
    [h.householdId, hoursAgo(26), hoursAgo(25), h.ownerId]
  )
  personalEventId = pe.id
  const fe = await h.call('POST', '/api/events', kevin, { title: 'Book club', startsAt: hoursAgo(30), endsAt: hoursAgo(29), goalId: privateGoalId })
  expect(fe.statusCode).toBe(201)
  familyLinkedEventId = json(fe).event.id
}, 120_000)

afterAll(async () => {
  await h?.close()
})

describe('M-04: a private goal is hidden on every per-goal route', () => {
  it("the goal-list sidebar leaves out a private list the viewer isn't in", async () => {
    const kidLists = json(await h.call('GET', '/api/goal-lists', kid.token)).lists as Array<{ id: string }>
    expect(kidLists.map((l) => l.id)).not.toContain(privateListId)
    const ownerLists = json(await h.call('GET', '/api/goal-lists', kevin)).lists as Array<{ id: string }>
    expect(ownerLists.map((l) => l.id)).toContain(privateListId)
  })

  it('GET /api/goals/:id, /activity and /note-suggestions 404 for a non-member', async () => {
    expect((await h.call('GET', `/api/goals/${privateGoalId}`, kid.token)).statusCode).toBe(404)
    expect((await h.call('GET', `/api/goals/${privateGoalId}/activity`, kid.token)).statusCode).toBe(404)
    expect((await h.call('GET', `/api/goals/${privateGoalId}/note-suggestions`, kid.token)).statusCode).toBe(404)
    // The list member still reads all three.
    expect((await h.call('GET', `/api/goals/${privateGoalId}`, kevin)).statusCode).toBe(200)
    expect((await h.call('GET', `/api/goals/${privateGoalId}/activity`, kevin)).statusCode).toBe(200)
    expect(json(await h.call('GET', `/api/goals/${privateGoalId}/note-suggestions`, kevin)).suggestions).toContain('chapter one')
  })

  it('writes naming a private goal 404 rather than 403, so the id does not confirm it exists', async () => {
    expect((await h.call('PATCH', `/api/goals/${privateGoalId}`, kid.token, { title: 'mine now' })).statusCode).toBe(404)
    expect((await h.call('POST', `/api/goals/${privateGoalId}/log`, kid.token, { amount: 1 })).statusCode).toBe(404)
    expect((await h.call('DELETE', `/api/goals/${privateGoalId}`, kid.token)).statusCode).toBe(404)
    expect(json(await h.call('GET', `/api/goals/${privateGoalId}`, kevin)).goal.title).toBe('Secret reading')
  })

  it("the person and family overviews leave out goals the viewer can't see", async () => {
    const asKid = json(await h.call('GET', `/api/persons/${h.ownerId}/overview`, kid.token))
    expect(asKid.goals.map((g: { id: string }) => g.id)).not.toContain(privateGoalId)
    const asKevin = json(await h.call('GET', `/api/persons/${h.ownerId}/overview`, kevin))
    expect(asKevin.goals.map((g: { id: string }) => g.id)).toContain(privateGoalId)

    const famKid = json(await h.call('GET', '/api/family/overview', kid.token)).people.find((p: { personId: string }) => p.personId === h.ownerId)
    const famKevin = json(await h.call('GET', '/api/family/overview', kevin)).people.find((p: { personId: string }) => p.personId === h.ownerId)
    expect(famKevin.activeGoals).toBe(famKid.activeGoals + 1)
  })
})

describe("M-04: goal-calendar routes respect private goals and other members' personal events", () => {
  it('the recap queue hides items for a private goal from a non-member', async () => {
    const kevinItems = json(await h.call('GET', '/api/goal-calendar/recap', kevin)).items as Array<{ eventId: string }>
    expect(kevinItems.map((i) => i.eventId)).toContain(familyLinkedEventId)
    const kidItems = json(await h.call('GET', '/api/goal-calendar/recap', kid.token)).items as Array<{ eventId: string }>
    expect(kidItems.map((i) => i.eventId)).not.toContain(familyLinkedEventId)
  })

  it("a non-member can't confirm or skip a recap for a private goal", async () => {
    const occurrenceDate = hoursAgo(30).slice(0, 10)
    expect((await h.call('POST', '/api/goal-calendar/recap/skip', kid.token, { eventId: familyLinkedEventId, occurrenceDate })).statusCode).toBe(404)
    expect((await h.call('POST', '/api/goal-calendar/recap/confirm', kid.token, { eventId: familyLinkedEventId, occurrenceDate, amount: 1 })).statusCode).toBe(404)
  })

  it("suggestions never carry another member's personal event or a private goal", async () => {
    const kevinItems = json(await h.call('GET', '/api/goal-calendar/suggestions', kevin)).items as Array<{ eventId: string; goalId: string }>
    expect(kevinItems.map((i) => i.eventId)).toContain(personalEventId)
    const kidItems = json(await h.call('GET', '/api/goal-calendar/suggestions', kid.token)).items as Array<{ eventId: string; goalId: string }>
    expect(kidItems.map((i) => i.eventId)).not.toContain(personalEventId)
    expect(kidItems.map((i) => i.goalId)).not.toContain(privateGoalId)

    const one = json(await h.call('POST', '/api/goal-calendar/suggest-one', kid.token, { title: 'reading time' })).suggestion
    expect(one?.goalId ?? null).not.toBe(privateGoalId)
  })

  it("a non-member can't link, dismiss, or ignore through someone else's private event or goal", async () => {
    expect((await h.call('POST', '/api/goal-calendar/suggestions/link', kid.token, { eventId: personalEventId, goalId: familyGoalId })).statusCode).toBe(404)
    expect((await h.call('POST', '/api/goal-calendar/suggestions/dismiss', kid.token, { eventId: personalEventId })).statusCode).toBe(404)
    expect((await h.call('POST', '/api/goal-calendar/suggestions/ignore', kid.token, { goalId: privateGoalId, words: ['reading'] })).statusCode).toBe(404)
    const kevinItems = json(await h.call('GET', '/api/goal-calendar/suggestions', kevin)).items as Array<{ eventId: string }>
    expect(kevinItems.map((i) => i.eventId)).toContain(personalEventId)
  })
})

describe("M-04: another member's personal event can't be changed over REST", () => {
  it('PATCH and DELETE 404 for a non-owner and leave the event alone', async () => {
    expect((await h.call('GET', `/api/events/${personalEventId}`, kid.token)).statusCode).toBe(404)
    expect((await h.call('PATCH', `/api/events/${personalEventId}`, kid.token, { title: 'renamed' })).statusCode).toBe(404)
    expect((await h.call('DELETE', `/api/events/${personalEventId}`, kid.token)).statusCode).toBe(404)
    const ev = json(await h.call('GET', `/api/events/${personalEventId}`, kevin)).event
    expect(ev.title).toBe('Therapy reading session')
  })
})

describe('M-04: writes by id that skip the REST read', () => {
  it("forgetting matches or removing an ignore word on a private goal 404s for a non-member", async () => {
    expect((await h.call('POST', '/api/goal-calendar/memory/forget', kid.token, { goalId: privateGoalId })).statusCode).toBe(404)
    expect((await h.call('POST', '/api/goal-calendar/ignores/remove', kid.token, { goalId: privateGoalId, word: 'reading' })).statusCode).toBe(404)
    expect((await h.call('POST', '/api/goal-calendar/memory/forget', kevin, { goalId: privateGoalId })).statusCode).toBe(200)
  })

  it("PowerSync uploads can't edit or delete another member's personal event", async () => {
    await h.call('POST', '/api/powersync/crud', kid.token, { ops: [
      { table: 'events', op: 'PATCH', id: personalEventId, data: { title: 'renamed' } },
      { table: 'events', op: 'PUT', id: personalEventId, data: { title: 'overwritten', starts_at: hoursAgo(5), ends_at: hoursAgo(4) } },
      { table: 'events', op: 'DELETE', id: personalEventId },
    ] })
    const [row] = await h.sql<{ title: string; deleted_at: Date | null }>(`select title, deleted_at from events where id = $1`, [personalEventId])
    expect(row.title).toBe('Therapy reading session')
    expect(row.deleted_at).toBeNull()
  })
})

describe('M-04: review follow-ups', () => {
  it("PowerSync can't add or remove people on another member's personal event", async () => {
    const [ep] = await h.sql<{ id: string }>(
      `insert into event_participants (household_id, event_id, person_id) values ($1, $2, $3) returning id`,
      [h.householdId, personalEventId, h.ownerId]
    )
    await h.call('POST', '/api/powersync/crud', kid.token, { ops: [
      { table: 'event_participants', op: 'PUT', id: '7a1e3b52-9c4d-4e8f-a1b2-c3d4e5f60718', data: { event_id: personalEventId, person_id: kid.id } },
      { table: 'event_participants', op: 'DELETE', id: ep.id },
    ] })
    const rows = await h.sql<{ person_id: string; deleted_at: Date | null }>(
      `select person_id, deleted_at from event_participants where event_id = $1`, [personalEventId]
    )
    expect(rows.map((r) => r.person_id)).toEqual([h.ownerId])
    expect(rows[0].deleted_at).toBeNull()
  })

  it("an event can't be linked to a goal the caller can't see", async () => {
    const made = await h.call('POST', '/api/events', kid.token, { title: 'Peek', startsAt: hoursAgo(3), endsAt: hoursAgo(2), goalId: privateGoalId })
    expect(made.statusCode).toBe(400)
    const own = json(await h.call('POST', '/api/events', kid.token, { title: 'Mine', startsAt: hoursAgo(3), endsAt: hoursAgo(2) })).event.id
    expect((await h.call('PATCH', `/api/events/${own}`, kid.token, { goalId: privateGoalId })).statusCode).toBe(400)
    expect((await h.call('PATCH', `/api/events/${own}`, kid.token, { goalId: familyGoalId })).statusCode).toBe(200)
  })

  it("private goals don't use up the recap queue's limit before the viewer's own items", async () => {
    await h.sql(
      `insert into events (household_id, title, starts_at, ends_at, timezone, visibility, origin, sync_state, goal_id)
       select $1, 'Private session ' || n, now() - make_interval(hours => n), now() - make_interval(hours => n) + interval '30 minutes',
              'America/Chicago', 'family', 'manual', 'local_only', $2
         from generate_series(1, 60) n`,
      [h.householdId, privateGoalId]
    )
    const [old] = await h.sql<{ id: string }>(
      `insert into events (household_id, title, starts_at, ends_at, timezone, visibility, origin, sync_state, goal_id)
       values ($1, 'Old family swim', now() - interval '200 hours', now() - interval '199 hours', 'America/Chicago', 'family', 'manual', 'local_only', $2)
       returning id`,
      [h.householdId, familyGoalId]
    )
    const items = json(await h.call('GET', '/api/goal-calendar/recap', kid.token)).items as Array<{ eventId: string }>
    expect(items.map((i) => i.eventId)).toContain(old.id)
  })
})

describe('M-04: goal links only checked when they change', () => {
  let linked = ''
  beforeAll(async () => {
    // A family event Kevin linked to his private goal: the kid can see the event, not the goal.
    linked = json(await h.call('POST', '/api/events', kevin, { title: 'Reading hour', startsAt: hoursAgo(10), endsAt: hoursAgo(9), goalId: privateGoalId })).event.id
  })

  it('a non-member can still edit an event whose hidden goal link they resend unchanged', async () => {
    const res = await h.call('PATCH', `/api/events/${linked}`, kid.token, { location: 'Library', goalId: privateGoalId })
    expect(res.statusCode, res.body).toBe(200)
  })

  it("a goal step on the event's hidden goal can't be set by a non-member", async () => {
    const [step] = await h.sql<{ id: string }>(
      `insert into goal_steps (household_id, goal_id, label, sort_order) values ($1, $2, 'Chapter 2', 0) returning id`,
      [h.householdId, privateGoalId]
    )
    expect((await h.call('PATCH', `/api/events/${linked}`, kid.token, { goalStepId: step.id })).statusCode).toBe(400)
  })

  it("an offline edit that resends a hidden goal link isn't refused, so the device's queue keeps moving", async () => {
    const res = await h.call('POST', '/api/powersync/crud', kid.token, { ops: [
      { table: 'events', op: 'PATCH', id: linked, data: { title: 'Reading hour (moved)', goal_id: privateGoalId } },
    ] })
    expect(res.statusCode, res.body).toBe(200)
    const [row] = await h.sql<{ title: string }>(`select title from events where id = $1`, [linked])
    expect(row.title).toBe('Reading hour (moved)')
  })

  it('an offline op that would link an event to a hidden goal is dropped, not a 400', async () => {
    const own = json(await h.call('POST', '/api/events', kid.token, { title: 'Kid thing', startsAt: hoursAgo(8), endsAt: hoursAgo(7) })).event.id
    const res = await h.call('POST', '/api/powersync/crud', kid.token, { ops: [
      { table: 'events', op: 'PATCH', id: own, data: { goal_id: privateGoalId } },
      { table: 'events', op: 'PATCH', id: personalEventId, data: { goal_id: privateGoalId, title: 'x' } },
    ] })
    expect(res.statusCode, res.body).toBe(200)
    const [row] = await h.sql<{ goal_id: string | null }>(`select goal_id from events where id = $1`, [own])
    expect(row.goal_id).toBeNull()
  })
})

describe('M-04: the MCP goal tools follow the same rule', () => {
  it("a non-member can't read, edit or delete a private goal through MCP", async () => {
    expect((await h.tool(bearer(kid.token), 'get_goal', { goalId: privateGoalId })).isError).toBe(true)
    expect((await h.tool(bearer(kid.token), 'update_goal', { goalId: privateGoalId, title: 'mine' })).isError).toBe(true)
    expect((await h.tool(bearer(kid.token), 'delete_goal', { goalId: privateGoalId })).isError).toBe(true)
    const [g] = await h.sql<{ title: string; deleted_at: Date | null }>(`select title, deleted_at from goals where id = $1`, [privateGoalId])
    expect(g).toMatchObject({ title: 'Secret reading', deleted_at: null })
  })
})

