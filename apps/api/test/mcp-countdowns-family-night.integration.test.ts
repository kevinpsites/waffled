// Countdowns (calendar scopes; a core calendar feature, no module) and family night (its own
// familyNight scope, hidden when the module is off). Both run the routes' services.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startMcpHarness, bearer, keyed, json, type McpHarness } from './helpers/mcp'
import { localYmd, zonedToUtc } from '../src/modules/capture/tz'

const TZ = 'America/Chicago'
const UNKNOWN = '11111111-2222-4333-8444-555555555555'
let h: McpHarness
let kevin = ''
let wally = { id: '', token: '' }
let other = ''
let today = ''

const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const ok = (res: { isError?: boolean; content: unknown }) => expect(res.isError, JSON.stringify(res.content)).toBeFalsy()
const refused = (res: { isError?: boolean; content: Array<{ text: string }> }, re: RegExp) => {
  expect(res.isError, JSON.stringify(res.content)).toBe(true)
  expect(res.content[0].text).toMatch(re)
}
const lastAudit = async () =>
  (await h.sql<{ tool: string; outcome: string; target_ids: Record<string, unknown> }>(
    `select tool, outcome, target_ids from mcp_audit where household_id = $1 order by created_at desc limit 1`,
    [h.householdId]
  ))[0]
const setModules = (mods: Record<string, boolean>) => h.call('PATCH', '/api/household/modules', kevin, mods)

beforeAll(async () => {
  h = await startMcpHarness()
  kevin = h.owner
  wally = await h.addMember('Wally', 'kid')
  today = localYmd(new Date(), TZ)
  other = (await h.sql<{ id: string }>(`insert into households (name, timezone) values ('Other','UTC') returning id`))[0].id
})

afterAll(async () => {
  await h?.close()
})

describe('countdowns', () => {
  it('add, list (with birthdays), edit and delete', async () => {
    await h.sql(`update persons set birthday = $1 where id = $2`, [`2015-${addDays(today, 10).slice(5)}`, wally.id])
    const added = await h.tool(bearer(wally.token), 'add_countdown', { title: 'Disney trip', date: addDays(today, 20), emoji: '🏰' })
    ok(added)
    const id = added.structuredContent.countdown.id
    expect(await lastAudit()).toMatchObject({ tool: 'add_countdown', outcome: 'ok', target_ids: { created: id } })
    const listed = await h.tool(bearer(kevin), 'list_countdowns', {})
    ok(listed)
    expect(listed.structuredContent.items).toContainEqual(expect.objectContaining({ id, title: 'Disney trip', daysLeft: 20, source: 'standalone', editable: true }))
    expect(listed.structuredContent.items).toContainEqual(expect.objectContaining({ title: "Wally's birthday", daysLeft: 10, source: 'birthday', editable: false }))
    ok(await h.tool(bearer(kevin), 'update_countdown', { countdownId: id, title: 'Disney World', emoji: null }))
    const [row] = await h.sql<{ title: string; emoji: string | null; date: string }>(`select title, emoji, date::text from countdowns where id = $1`, [id])
    expect(row).toEqual({ title: 'Disney World', emoji: null, date: addDays(today, 20) })
    ok(await h.tool(bearer(kevin), 'delete_countdown', { countdownId: id }))
    expect((await h.sql(`select 1 from countdowns where id = $1 and deleted_at is null`, [id])).length).toBe(0)
  })

  it('shows birthdays only with family:read and rhythms only with rhythms:read', async () => {
    await setModules({ rhythms: true })
    const rhythm = json(await h.call('POST', '/api/rhythms', kevin, { title: 'Furnace filter', satisfiedBy: 'completion', every: '3 months', nextDueAt: addDays(today, 5) }))
    expect(rhythm.rhythm?.id, JSON.stringify(rhythm)).toBeTruthy()
    const sources = async (scopes: string[]) => {
      const res = await h.tool(keyed(await h.mintKey(kevin, `cd-${scopes.join('-')}`, scopes)), 'list_countdowns', {})
      ok(res)
      return new Set(res.structuredContent.items.map((i: { source: string }) => i.source))
    }
    const calOnly = await sources(['calendar:read'])
    expect(calOnly.has('birthday')).toBe(false)
    expect(calOnly.has('rhythm')).toBe(false)
    const all = await sources(['calendar:read', 'family:read', 'rhythms:read'])
    expect(all.has('birthday')).toBe(true)
    expect(all.has('rhythm')).toBe(true)
  })

  it('needs calendar scopes and refuses foreign ids and bad input', async () => {
    const readKey = await h.mintKey(kevin, 'cal-read', ['calendar:read'])
    ok(await h.tool(keyed(readKey), 'list_countdowns', {}))
    refused(await h.tool(keyed(readKey), 'add_countdown', { title: 'x', date: today }), /calendar:write/)
    const [theirs] = await h.sql<{ id: string }>(`insert into countdowns (household_id, title, date) values ($1, 'Theirs', current_date + 5) returning id`, [other])
    refused(await h.tool(bearer(kevin), 'update_countdown', { countdownId: theirs.id, title: 'Mine' }), /not found/)
    refused(await h.tool(bearer(kevin), 'delete_countdown', { countdownId: theirs.id }), /not found/)
    refused(await h.tool(bearer(kevin), 'delete_countdown', { countdownId: `birthday:${wally.id}` }), /id/)
    refused(await h.tool(bearer(kevin), 'add_countdown', { title: ' ', date: today }), /title/)
    refused(await h.tool(bearer(kevin), 'add_countdown', { title: 'x'.repeat(201), date: today }), /longer/)
    refused(await h.tool(bearer(kevin), 'add_countdown', { title: 'Soon', date: 'next week' }), /YYYY-MM-DD/)
    refused(await h.tool(bearer(kevin), 'update_countdown', { countdownId: UNKNOWN }), /at least one/)
  })
})

describe('family night', () => {
  it('is hidden while the module is off and needs familyNight scopes', async () => {
    await setModules({ familyNight: false })
    const listed = json(await h.rpc(bearer(kevin), 'tools/list')).result.tools.map((t: { name: string }) => t.name)
    expect(listed).not.toContain('get_family_night')
    expect(listed).not.toContain('plan_family_night')
    refused(await h.tool(bearer(kevin), 'get_family_night', {}), /familyNight module is not enabled/)
    await setModules({ familyNight: true })
    const key = await h.mintKey(kevin, 'fn-read', ['familyNight:read'])
    ok(await h.tool(keyed(key), 'get_family_night', {}))
    refused(await h.tool(keyed(key), 'plan_family_night', { theme: 'x' }), /familyNight:write/)
  })

  it('lists members only with family:read', async () => {
    const without = await h.tool(keyed(await h.mintKey(kevin, 'fn-only', ['familyNight:read'])), 'get_family_night', {})
    ok(without)
    expect(without.structuredContent.members).toBeUndefined()
    const withFamily = await h.tool(keyed(await h.mintKey(kevin, 'fn-family', ['familyNight:read', 'family:read'])), 'get_family_night', {})
    expect(withFamily.structuredContent.members.length).toBeGreaterThan(0)
  })

  it('shows the next family night with suggested parts', async () => {
    const res = await h.tool(bearer(kevin), 'get_family_night', {})
    ok(res)
    const next = res.structuredContent.next
    expect(next.date >= today).toBe(true)
    expect(next.parts.map((p: { partId: string }) => p.partId)).toEqual(['activity', 'treat', 'checkin'])
  })

  it('plans it: theme, a part with a person and a detail, and the calendar event in the household zone', async () => {
    const res = await h.tool(bearer(wally.token), 'plan_family_night', {
      theme: 'Game night',
      notes: 'Bring snacks',
      parts: [{ partId: 'activity', personId: wally.id, detail: 'Uno' }, { partId: 'treat', detail: 'Popcorn' }],
      addToCalendar: { time: '18:30', durationMin: 90 },
    })
    ok(res)
    const next = res.structuredContent.next
    expect(next).toMatchObject({ theme: 'Game night', notes: 'Bring snacks', eventId: expect.any(String) })
    expect(next.parts.find((p: { partId: string }) => p.partId === 'activity')).toMatchObject({ personId: wally.id, detail: 'Uno', suggested: false })
    expect(next.parts.find((p: { partId: string }) => p.partId === 'treat')).toMatchObject({ detail: 'Popcorn' })
    const [ev] = await h.sql<{ title: string; starts_at: Date; ends_at: Date }>(`select title, starts_at, ends_at from events where id = $1`, [next.eventId])
    expect(ev.title).toBe('🏡 Game night')
    expect(ev.starts_at.toISOString()).toBe(new Date(zonedToUtc(`${next.date}T18:30`, TZ)).toISOString())
    expect(ev.ends_at.getTime() - ev.starts_at.getTime()).toBe(90 * 60_000)
    expect(await lastAudit()).toMatchObject({ tool: 'plan_family_night', outcome: 'ok' })
  })

  it('the calendar event needs calendar:write too', async () => {
    const key = await h.mintKey(kevin, 'fn-write', ['familyNight:read', 'familyNight:write'])
    ok(await h.tool(keyed(key), 'plan_family_night', { notes: 'ok' }))
    refused(await h.tool(keyed(key), 'plan_family_night', { addToCalendar: {} }), /calendar:write/)
  })

  it('validates parts, people, dates and status', async () => {
    const outsider = (await h.sql<{ id: string }>(`insert into persons (household_id, name, member_type) values ($1, 'Stranger', 'adult') returning id`, [other]))[0].id
    refused(await h.tool(bearer(kevin), 'plan_family_night', { parts: [{ partId: 'karaoke', detail: 'x' }] }), /partId/)
    refused(await h.tool(bearer(kevin), 'plan_family_night', { parts: [{ partId: 'activity', personId: outsider }] }), /not|member|person/i)
    refused(await h.tool(bearer(kevin), 'plan_family_night', { date: 'friday' }), /YYYY-MM-DD/)
    refused(await h.tool(bearer(kevin), 'plan_family_night', { status: 'maybe' }), /status/)
    refused(await h.tool(bearer(kevin), 'plan_family_night', { theme: 'x'.repeat(201) }), /longer/)
    refused(await h.tool(bearer(kevin), 'plan_family_night', {}), /at least one/)
    refused(await h.tool(bearer(kevin), 'plan_family_night', { addToCalendar: { time: '7pm' } }), /time/)
  })
})
