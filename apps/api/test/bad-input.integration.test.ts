// M-17: one member's bad input can't break a shared screen. Enums and sizes are checked at
// the route boundary (400, nothing stored), every series and date range is bounded, and a
// bad row that predates the checks is tolerated rather than 500ing the whole list.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { startMcpHarness, bearer, json, type McpHarness } from './helpers/mcp'

let h: McpHarness
let kevin = ''
let kid = { id: '', token: '' }

beforeAll(async () => {
  h = await startMcpHarness()
  kevin = h.owner
  kid = await h.addMember('Kiddo', 'kid')
  expect((await h.call('PATCH', '/api/household/modules', kevin, { rhythms: true })).statusCode).toBe(200)
}, 120_000)

afterAll(async () => {
  await h?.close()
})

const habit = (extra: Record<string, unknown> = {}) => ({
  title: 'Stretch', goalType: 'habit', trackingMode: 'each_tracks', habitTargetPerPeriod: 3, ...extra,
})

describe('M-17: goal enums are checked at the boundary', () => {
  it("a child's goal with a blank or unknown habitPeriod is refused and not stored", async () => {
    for (const habitPeriod of ['', 'fortnight', 7]) {
      const res = await h.call('POST', '/api/goals', kid.token, habit({ habitPeriod, participantIds: [kid.id] }))
      expect(res.statusCode, JSON.stringify(habitPeriod)).toBe(400)
    }
    const rows = await h.sql<{ n: number }>(`select count(*)::int as n from goals where habit_period not in ('day','week','month')`)
    expect(rows[0].n).toBe(0)
  })

  it('PATCH refuses a blank or unknown enum instead of writing it', async () => {
    const id = json(await h.call('POST', '/api/goals', kevin, habit({ habitPeriod: 'week' }))).goal.id
    for (const patch of [{ habitPeriod: '' }, { goalType: '' }, { trackingMode: '' }, { participantMode: '' }, { targetBasis: '' }, { goalType: null }]) {
      expect((await h.call('PATCH', `/api/goals/${id}`, kevin, patch)).statusCode, JSON.stringify(patch)).toBe(400)
    }
    const goal = json(await h.call('GET', `/api/goals/${id}`, kevin)).goal
    expect(goal.habitPeriod).toBe('week')
    expect(goal.goalType).toBe('habit')
  })

  it('a bad habitPeriod row stored before the check does not 500 the goals tab', async () => {
    const good = json(await h.call('POST', '/api/goals', kevin, { title: 'Read', goalType: 'count', trackingMode: 'shared_total' })).goal.id
    const bad = json(await h.call('POST', '/api/goals', kevin, habit({ habitPeriod: 'week' }))).goal.id
    expect((await h.call('POST', `/api/goals/${bad}/log`, kevin, { amount: 1 })).statusCode).toBe(201)
    await h.sql(`update goals set habit_period = '' where id = $1`, [bad])

    const list = await h.call('GET', '/api/goals', kid.token)
    expect(list.statusCode).toBe(200)
    expect(json(list).goals.map((g: { id: string }) => g.id)).toEqual(expect.arrayContaining([good, bad]))
    expect((await h.call('GET', `/api/goals/${bad}`, kevin)).statusCode).toBe(200)
    expect((await h.call('GET', `/api/persons/${h.ownerId}/overview`, kevin)).statusCode).toBe(200)
    expect((await h.call('GET', '/api/family/overview', kevin)).statusCode).toBe(200)
  })
})

describe('M-17: rhythm series are bounded', () => {
  const rhythm = (extra: Record<string, unknown>) => ({ title: 'Gutters', satisfiedBy: 'scheduling', every: '3 months', startsOn: '2026-01-01', ...extra })

  it('refuses a cadence over ten years or a start date outside a sane window', async () => {
    expect((await h.call('POST', '/api/rhythms', kevin, rhythm({ every: '200 years' }))).statusCode).toBe(400)
    expect((await h.call('POST', '/api/rhythms', kevin, rhythm({ every: '100000000 years' }))).statusCode).toBe(400)
    expect((await h.call('POST', '/api/rhythms', kevin, rhythm({ startsOn: '0001-01-01' }))).statusCode).toBe(400)
    expect((await h.call('POST', '/api/rhythms', kevin, rhythm({ startsOn: '9999-01-01' }))).statusCode).toBe(400)
    expect((await h.call('POST', '/api/rhythms', kevin, rhythm({}))).statusCode).toBe(201)
  })

  it('bounds the attention horizon and a skipped period', async () => {
    expect((await h.call('GET', '/api/rhythms/attention?to=9999-12-31', kevin)).statusCode).toBe(400)
    const id = json(await h.call('POST', '/api/rhythms', kevin, rhythm({ title: 'Filters' }))).rhythm.id
    expect((await h.call('POST', `/api/rhythms/${id}/skip`, kevin, { periodStart: '9999-01-01' })).statusCode).toBe(400)
  })

  it('the MCP rhythm tools get the same bounds as the REST routes', async () => {
    const far = await h.tool(bearer(kevin), 'list_rhythm_attention', { to: '9999-12-31' })
    expect(far.isError).toBe(true)
    const id = json(await h.call('POST', '/api/rhythms', kevin, rhythm({ title: 'Smoke alarms' }))).rhythm.id
    const skip = await h.tool(bearer(kevin), 'skip_rhythm_period', { rhythmId: id, periodStart: '9999-01-01' })
    expect(skip.isError).toBe(true)
  })

  it("a planning week past the 100-week limit is refused rather than quietly moved", async () => {
    expect((await h.call('PATCH', '/api/household/modules', kevin, { weeklyPlanning: true })).statusCode).toBe(200)
    expect((await h.call('GET', '/api/weekly-planning/tasks?weekStart=9999-12-26', kevin)).statusCode).toBe(400)
    const inRange = new Date(Date.now() + 60 * 7 * 86_400_000).toISOString().slice(0, 10)
    expect((await h.call('GET', `/api/weekly-planning/tasks?weekStart=${inRange}`, kevin)).statusCode).toBe(200)
  })

  it('a session saved for a far week before the limit still loads its tasks board', async () => {
    const { getTasksBoard } = await import('../src/modules/weeklyPlanning/steps/tasks')
    const board = await getTasksBoard(h.householdId, '2029-06-03')
    expect(board.weekStart).toBe('2029-06-03')
  })
})

describe('M-17: REST recipe and meal creation share the MCP size limits', () => {
  const many = (n: number, f: (i: number) => unknown) => Array.from({ length: n }, (_, i) => f(i))

  it('refuses oversized recipes on create and edit', async () => {
    const cases = [
      { title: 'x'.repeat(301) },
      { title: 'Soup', ingredients: many(101, (i) => ({ name: `thing ${i}` })) },
      { title: 'Soup', steps: many(101, () => ({ instruction: 'stir' })) },
      { title: 'Soup', tags: many(21, (i) => `t${i}`) },
      { title: 'Soup', ingredients: [{ name: 'y'.repeat(501) }] },
      { title: 'Soup', notes: 'z'.repeat(20_001) },
    ]
    for (const body of cases) {
      const res = await h.call('POST', '/api/recipes', kid.token, body)
      expect(res.statusCode, JSON.stringify(body).slice(0, 80)).toBe(400)
    }
    const ok = await h.call('POST', '/api/recipes', kid.token, { title: 'Soup', ingredients: many(100, (i) => ({ name: `thing ${i}` })), tags: many(20, (i) => `t${i}`) })
    expect(ok.statusCode).toBe(201)
    const id = json(ok).recipe.id
    expect((await h.call('PATCH', `/api/recipes/${id}`, kid.token, { ingredients: many(101, (i) => ({ name: `thing ${i}` })) })).statusCode).toBe(400)
    expect((await h.call('PATCH', `/api/recipes/${id}`, kid.token, { title: 'x'.repeat(301) })).statusCode).toBe(400)
  })

  it('refuses an oversized meal', async () => {
    const r = json(await h.call('POST', '/api/recipes', kevin, { title: 'Rice' })).recipe.id
    expect((await h.call('POST', '/api/meals', kid.token, { name: 'x'.repeat(201) })).statusCode).toBe(400)
    expect((await h.call('POST', '/api/meals', kid.token, { name: 'Feast', recipes: many(13, () => ({ recipeId: r })) })).statusCode).toBe(400)
    expect((await h.call('POST', '/api/meals', kid.token, { name: 'Dinner', recipes: [{ recipeId: r }] })).statusCode).toBe(201)
  })
})

describe('M-17: date ranges and the household timezone', () => {
  it('bounds the heads-up range to a month', async () => {
    expect((await h.call('GET', '/api/calendar/heads-up?from=2026-01-01&to=2030-01-01', kevin)).statusCode).toBe(400)
    expect((await h.call('GET', '/api/calendar/heads-up?from=2026-01-01&to=2026-01-07', kevin)).statusCode).toBe(200)
  })

  it('refuses a timezone Postgres does not know', async () => {
    expect((await h.call('PATCH', '/api/household', kevin, { timezone: 'Mars/Olympus_Mons' })).statusCode).toBe(400)
    // Offsets and abbreviations read differently in Node and Postgres (or not at all).
    for (const tz of ['+05:00', 'UTC+3', 'PST']) {
      expect((await h.call('PATCH', '/api/household', kevin, { timezone: tz })).statusCode, tz).toBe(400)
    }
    expect((await h.call('PATCH', '/api/household', kevin, { timezone: 'America/Denver' })).statusCode).toBe(200)
    expect((await h.call('PATCH', '/api/household', kevin, { timezone: 'America/Chicago' })).statusCode).toBe(200)
  })

  it('the repair migration resets a stored bad timezone to UTC', async () => {
    const [other] = await h.sql<{ id: string }>(`insert into households (name, timezone) values ('Broken', 'Not/AZone') returning id`)
    const [abbrev] = await h.sql<{ id: string }>(`insert into households (name, timezone) values ('Abbrev', 'PST') returning id`)
    const dir = join(__dirname, '..', 'migrations')
    const file = readdirSync(dir).find((f) => f.endsWith('_repair_household_timezones.sql'))!
    const up = readFileSync(join(dir, file), 'utf8').split('-- Down Migration')[0]
    await h.sql(up)
    const [row] = await h.sql<{ timezone: string }>(`select timezone from households where id = $1`, [other.id])
    expect(row.timezone).toBe('UTC')
    const [abbrevRow] = await h.sql<{ timezone: string }>(`select timezone from households where id = $1`, [abbrev.id])
    expect(abbrevRow.timezone).toBe('UTC')
    const [mine] = await h.sql<{ timezone: string }>(`select timezone from households where id = $1`, [h.householdId])
    expect(mine.timezone).toBe('America/Chicago')
  })
})
