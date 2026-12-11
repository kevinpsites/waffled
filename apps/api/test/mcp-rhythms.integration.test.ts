// The rhythms MCP tools. Each calls the service its /api/rhythms route uses, so it gets the
// same validation, household scope and module gate; booking also needs calendar:write.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startMcpHarness, bearer, keyed, json, type McpHarness } from './helpers/mcp'
import { localYmd } from '../src/modules/capture/tz'

const TZ = 'America/Chicago'
const UNKNOWN = '11111111-2222-4333-8444-555555555555'
let h: McpHarness
let kevin = ''
let wally = { id: '', token: '' }
let today = ''

const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const ok = (res: { isError?: boolean; content: unknown }) => expect(res.isError, JSON.stringify(res.content)).toBeFalsy()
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

const RHYTHM_TOOLS = [
  'list_rhythms', 'get_rhythm', 'list_rhythm_attention', 'create_rhythm', 'update_rhythm',
  'delete_rhythm', 'complete_rhythm', 'skip_rhythm_period', 'book_rhythm',
]

async function makeRhythm(args: Record<string, unknown>): Promise<string> {
  const res = await h.tool(bearer(kevin), 'create_rhythm', args)
  ok(res)
  return res.structuredContent.rhythm.id
}

beforeAll(async () => {
  h = await startMcpHarness()
  kevin = h.owner
  wally = await h.addMember('Wally', 'kid')
  today = localYmd(new Date(), TZ)
  await setModule('rhythms', true)
})

afterAll(async () => {
  await h?.close()
})

describe('module gate', () => {
  it('hides every rhythms tool while the module is off and refuses a call', async () => {
    await setModule('rhythms', false)
    try {
      const names = await listed(bearer(kevin))
      for (const t of RHYTHM_TOOLS) expect(names, t).not.toContain(t)
      const res = await h.tool(bearer(kevin), 'list_rhythms', {})
      expect(res.isError).toBe(true)
      expect(res.content[0].text).toMatch(/rhythms module is not enabled/)
    } finally {
      await setModule('rhythms', true)
    }
    const names = await listed(bearer(kevin))
    for (const t of RHYTHM_TOOLS) expect(names, t).toContain(t)
  })
})

describe('create_rhythm + list_rhythms + get_rhythm', () => {
  it('creates a completion rhythm and reads it back with where it stands', async () => {
    const res = await h.tool(bearer(kevin), 'create_rhythm', {
      title: 'Change the furnace filter', emoji: '🌬️', satisfiedBy: 'completion', every: '3 months',
      nextDueAt: `${addDays(today, 10)}T12:00:00Z`, leadTime: '7 days',
    })
    ok(res)
    const r = res.structuredContent.rhythm
    expect(r).toMatchObject({ title: 'Change the furnace filter', satisfiedBy: 'completion', isActive: true })
    expect(await lastAudit()).toMatchObject({ tool: 'create_rhythm', outcome: 'ok', target_ids: { created: r.id } })

    const list = await h.tool(bearer(kevin), 'list_rhythms', {})
    ok(list)
    expect(list.structuredContent.items).toContainEqual(expect.objectContaining({ id: r.id, title: 'Change the furnace filter' }))
    expect(list.content[0].text).toMatch(/furnace filter/)

    const one = await h.tool(bearer(kevin), 'get_rhythm', { rhythmId: r.id })
    ok(one)
    expect(one.structuredContent.rhythm).toMatchObject({ id: r.id, every: expect.stringMatching(/3 mon/) })
    expect(one.structuredContent.history).toMatchObject({ total: 0, completions: [] })
  })

  it('creates a scheduling rhythm, and any member may, as in the app', async () => {
    const res = await h.tool(bearer(wally.token), 'create_rhythm', {
      title: 'Date night', satisfiedBy: 'scheduling', every: '1 month', startsOn: today, bookWithin: '7 days',
    })
    ok(res)
    expect(res.structuredContent.rhythm).toMatchObject({ satisfiedBy: 'scheduling', bookWithin: '7 days' })
  })

  it("refuses bad input with the service's own message", async () => {
    for (const args of [
      {},
      { title: 'x', satisfiedBy: 'sometimes', every: '1 week' },
      { title: 'x', satisfiedBy: 'scheduling', every: 'whenever', startsOn: today },
      { title: 'x', satisfiedBy: 'completion', every: '1 week' },
      { title: 'x'.repeat(201), satisfiedBy: 'completion', every: '1 week', nextDueAt: `${today}T00:00:00Z` },
      { title: 'x', satisfiedBy: 'scheduling', every: '1 week', startsOn: 'tomorrow' },
    ]) {
      expect((await h.tool(bearer(kevin), 'create_rhythm', args)).isError, JSON.stringify(args)).toBe(true)
    }
  })

  it('get_rhythm answers not found for an unknown id', async () => {
    const res = await h.tool(bearer(kevin), 'get_rhythm', { rhythmId: UNKNOWN })
    expect(res.isError).toBe(true)
    expect(res.content[0].text).toMatch(/not found/i)
  })
})

describe('update_rhythm (edit, pause, resume)', () => {
  it('changes only the fields passed, and isActive pauses and resumes', async () => {
    const id = await makeRhythm({ title: 'Clean gutters', satisfiedBy: 'completion', every: '6 months', nextDueAt: `${addDays(today, 30)}T12:00:00Z` })
    const res = await h.tool(bearer(kevin), 'update_rhythm', { rhythmId: id, title: 'Clean the gutters', isActive: false })
    ok(res)
    expect(res.structuredContent.rhythm).toMatchObject({ title: 'Clean the gutters', isActive: false, every: expect.stringMatching(/6 mon/) })
    expect(res.content[0].text).toMatch(/paused/i)
    expect(await lastAudit()).toMatchObject({ tool: 'update_rhythm', outcome: 'ok', target_ids: { rhythmId: id } })

    const resumed = await h.tool(bearer(kevin), 'update_rhythm', { rhythmId: id, isActive: true })
    ok(resumed)
    expect(resumed.structuredContent.rhythm.isActive).toBe(true)
  })

  it('refuses an empty patch, a blank title and an unknown id', async () => {
    const id = await makeRhythm({ title: 'Untouched', satisfiedBy: 'completion', every: '1 month', nextDueAt: `${addDays(today, 5)}T12:00:00Z` })
    expect((await h.tool(bearer(kevin), 'update_rhythm', { rhythmId: id })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'update_rhythm', { rhythmId: id, title: '   ' })).isError).toBe(true)
    const missing = await h.tool(bearer(kevin), 'update_rhythm', { rhythmId: UNKNOWN, title: 'x' })
    expect(missing.isError).toBe(true)
    expect(missing.content[0].text).toMatch(/not found/i)
  })
})

describe('complete_rhythm', () => {
  it('records a completion and moves the next due date', async () => {
    const id = await makeRhythm({ title: 'Flip mattress', satisfiedBy: 'completion', every: '3 months', nextDueAt: `${addDays(today, -2)}T12:00:00Z` })
    const res = await h.tool(bearer(kevin), 'complete_rhythm', { rhythmId: id, notes: 'Done with Kelly' })
    ok(res)
    expect(Date.parse(res.structuredContent.rhythm.nextDueAt)).toBeGreaterThan(Date.now())
    const hist = await h.tool(bearer(kevin), 'get_rhythm', { rhythmId: id })
    expect(hist.structuredContent.history).toMatchObject({ total: 1, completions: [expect.objectContaining({ notes: 'Done with Kelly' })] })
    expect(await lastAudit()).toMatchObject({ tool: 'complete_rhythm', outcome: 'ok', target_ids: { rhythmId: id } })
  })

  it('refuses a scheduling rhythm and a future completedAt', async () => {
    const sched = await makeRhythm({ title: 'Haircut', satisfiedBy: 'scheduling', every: '6 weeks', startsOn: today })
    expect((await h.tool(bearer(kevin), 'complete_rhythm', { rhythmId: sched })).isError).toBe(true)
    const comp = await makeRhythm({ title: 'Oil change', satisfiedBy: 'completion', every: '6 months', nextDueAt: `${today}T12:00:00Z` })
    expect((await h.tool(bearer(kevin), 'complete_rhythm', { rhythmId: comp, completedAt: '2999-01-01T00:00:00Z' })).isError).toBe(true)
  })
})

describe('list_rhythm_attention + skip_rhythm_period', () => {
  it('lists an unbooked period, and skipping it takes it off the list', async () => {
    const id = await makeRhythm({ title: 'Family photo day', satisfiedBy: 'scheduling', every: '2 weeks', leadTime: '14 days', startsOn: today })
    const before = await h.tool(bearer(kevin), 'list_rhythm_attention', { to: addDays(today, 7) })
    ok(before)
    const item = before.structuredContent.items.find((i: { rhythmId: string }) => i.rhythmId === id)
    expect(item).toMatchObject({ kind: 'unscheduled', periodStart: today })

    ok(await h.tool(bearer(kevin), 'skip_rhythm_period', { rhythmId: id, periodStart: item.periodStart }))
    expect(await lastAudit()).toMatchObject({ tool: 'skip_rhythm_period', outcome: 'ok', target_ids: { rhythmId: id } })
    const after = await h.tool(bearer(kevin), 'list_rhythm_attention', { to: addDays(today, 7) })
    expect(after.structuredContent.items.some((i: { rhythmId: string }) => i.rhythmId === id)).toBe(false)
  })

  it('validates its arguments', async () => {
    expect((await h.tool(bearer(kevin), 'list_rhythm_attention', { to: 'soon' })).isError).toBe(true)
    const id = await makeRhythm({ title: 'Skip check', satisfiedBy: 'scheduling', every: '1 month', startsOn: today })
    expect((await h.tool(bearer(kevin), 'skip_rhythm_period', { rhythmId: id })).isError).toBe(true)
    expect((await h.tool(bearer(kevin), 'skip_rhythm_period', { rhythmId: id, periodStart: 'nope' })).isError).toBe(true)
  })
})

describe('book_rhythm', () => {
  it('puts a real event on the calendar for the period', async () => {
    const id = await makeRhythm({ title: 'Dentist', satisfiedBy: 'scheduling', every: '6 months', startsOn: today })
    const res = await h.tool(bearer(kevin), 'book_rhythm', { rhythmId: id, startsAt: `${addDays(today, 3)}T15:00:00Z`, endsAt: `${addDays(today, 3)}T16:00:00Z` })
    ok(res)
    const ev = res.structuredContent.event
    expect(ev).toMatchObject({ title: 'Dentist' })
    const rows = await h.sql<{ rhythm_id: string }>(`select rhythm_id from events where id = $1`, [ev.id])
    expect(rows[0].rhythm_id).toBe(id)
    expect(await lastAudit()).toMatchObject({ tool: 'book_rhythm', outcome: 'ok', target_ids: { rhythmId: id, created: ev.id } })
  })

  it('needs calendar:write as well as rhythms:write on a key', async () => {
    const id = await makeRhythm({ title: 'Vet', satisfiedBy: 'scheduling', every: '1 year', startsOn: today })
    const key = await h.mintKey(kevin, 'rhythms only', ['rhythms:write'])
    expect(await listed(keyed(key))).not.toContain('book_rhythm')
    const res = await h.tool(keyed(key), 'book_rhythm', { rhythmId: id, startsAt: `${addDays(today, 3)}T15:00:00Z` })
    expect(res.isError).toBe(true)
    expect(res.content[0].text).toMatch(/calendar:write/)
    expect(await lastAudit()).toMatchObject({ tool: 'book_rhythm', outcome: 'denied' })
  })

  it('refuses a completion rhythm and a bad time', async () => {
    const comp = await makeRhythm({ title: 'Not bookable', satisfiedBy: 'completion', every: '1 month', nextDueAt: `${today}T12:00:00Z` })
    expect((await h.tool(bearer(kevin), 'book_rhythm', { rhythmId: comp, startsAt: `${addDays(today, 3)}T15:00:00Z` })).isError).toBe(true)
    const sched = await makeRhythm({ title: 'Bad time', satisfiedBy: 'scheduling', every: '1 month', startsOn: today })
    expect((await h.tool(bearer(kevin), 'book_rhythm', { rhythmId: sched, startsAt: 'later' })).isError).toBe(true)
  })
})

describe('delete_rhythm', () => {
  it('retires a rhythm (soft) and is marked destructive', async () => {
    const id = await makeRhythm({ title: 'Retire me', satisfiedBy: 'completion', every: '1 month', nextDueAt: `${today}T12:00:00Z` })
    ok(await h.tool(bearer(kevin), 'delete_rhythm', { rhythmId: id }))
    const rows = await h.sql<{ deleted_at: Date | null }>(`select deleted_at from rhythms where id = $1`, [id])
    expect(rows[0].deleted_at).not.toBeNull()
    expect((await h.tool(bearer(kevin), 'delete_rhythm', { rhythmId: id })).isError).toBe(true)
    const tools = json(await h.rpc(bearer(kevin), 'tools/list')).result.tools as Array<{ name: string; annotations?: { destructiveHint?: boolean } }>
    expect(tools.find((t) => t.name === 'delete_rhythm')?.annotations?.destructiveHint).toBe(true)
  })
})

describe('scopes', () => {
  it('a rhythms:read key reads but cannot write', async () => {
    const key = await h.mintKey(kevin, 'rhythms read', ['rhythms:read'])
    ok(await h.tool(keyed(key), 'list_rhythms', {}))
    const res = await h.tool(keyed(key), 'create_rhythm', { title: 'Nope', satisfiedBy: 'completion', every: '1 week', nextDueAt: `${today}T00:00:00Z` })
    expect(res.isError).toBe(true)
    expect(res.content[0].text).toMatch(/rhythms:write/)
  })

  it('a key without any rhythms scope sees none of the tools', async () => {
    const key = await h.mintKey(kevin, 'chores only', ['chores:read'])
    const names = await listed(keyed(key))
    for (const t of RHYTHM_TOOLS) expect(names, t).not.toContain(t)
  })
})
