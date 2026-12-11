// L-04: login emails and password/PIN status are for admins and for the member themselves.
// A child reading the household settings sees who has a login, not their email or which
// profiles have no PIN.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startMcpHarness, json, type McpHarness } from './helpers/mcp'

let h: McpHarness
let kid = { id: '', token: '' }

type Member = { id: string; hasLogin: boolean; loginEmail?: string | null; hasPassword?: boolean; hasPin?: boolean }

beforeAll(async () => {
  h = await startMcpHarness()
  kid = await h.addMember('George', 'kid')
}, 120_000)

afterAll(async () => {
  await h?.close()
})

describe('L-04: account details in /api/household/settings', () => {
  it("a child sees no adult's login email, password or PIN status", async () => {
    const res = await h.call('GET', '/api/household/settings', kid.token)
    expect(res.statusCode).toBe(200)
    const owner = (json(res).members as Member[]).find((m) => m.id === h.ownerId)!
    expect(owner.hasLogin).toBe(true)
    expect(owner).not.toHaveProperty('loginEmail')
    expect(owner).not.toHaveProperty('hasPassword')
    expect(owner).not.toHaveProperty('hasPin')
  })

  it('a child still sees their own account state', async () => {
    const me = (json(await h.call('GET', '/api/household/settings', kid.token)).members as Member[]).find((m) => m.id === kid.id)!
    expect(me).toHaveProperty('hasPin', false)
    expect(me).toHaveProperty('hasPassword')
    expect(me).toHaveProperty('loginEmail')
  })

  it('an admin sees every member’s email and PIN status', async () => {
    const members = json(await h.call('GET', '/api/household/settings', h.owner)).members as Member[]
    const owner = members.find((m) => m.id === h.ownerId)!
    expect(owner.loginEmail).toBe('kevin@example.com')
    expect(owner.hasPassword).toBe(true)
    expect(members.find((m) => m.id === kid.id)).toHaveProperty('hasPin', false)
  })
})
