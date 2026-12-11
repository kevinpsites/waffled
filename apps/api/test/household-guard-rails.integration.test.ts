// L-03: a household can't lock itself out. The owner can't be demoted, the last admin can't
// be demoted or removed, and an invite's member type is checked like a member's.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startMcpHarness, json, type McpHarness } from './helpers/mcp'

let h: McpHarness
let kevin = ''
let kelly = { id: '', token: '' }

beforeAll(async () => {
  h = await startMcpHarness()
  kevin = h.owner
  kelly = await h.addMember('Kelly', 'adult')
  await h.sql(`update persons set is_admin = true where id = $1`, [kelly.id])
}, 120_000)

afterAll(async () => {
  await h?.close()
})

describe('L-03: the owner and the last admin stay admins', () => {
  it("another admin can't demote the owner", async () => {
    const res = await h.call('PATCH', `/api/persons/${h.ownerId}`, kelly.token, { isAdmin: false })
    expect(res.statusCode).toBe(409)
    expect(json(res).message).toMatch(/owner/i)
    expect((await h.call('DELETE', `/api/persons/${h.ownerId}`, kelly.token)).statusCode).toBe(409)
  })

  it('an admin who is not the last one can still be demoted', async () => {
    expect((await h.call('PATCH', `/api/persons/${kelly.id}`, kevin, { isAdmin: false })).statusCode).toBe(200)
    await h.sql(`update persons set is_admin = true where id = $1`, [kelly.id])
  })

  it("the last admin can't be demoted or removed when there is no owner to fall back on", async () => {
    // A household whose owner row was cleared and whose only other admin was demoted.
    await h.sql(`update households set owner_person_id = null where id = $1`, [h.householdId])
    expect((await h.call('PATCH', `/api/persons/${h.ownerId}`, kelly.token, { isAdmin: false })).statusCode).toBe(200)

    const demote = await h.call('PATCH', `/api/persons/${kelly.id}`, kelly.token, { isAdmin: false })
    expect(demote.statusCode).toBe(409)
    expect(json(demote).message).toMatch(/last admin/i)
    expect((await h.call('DELETE', `/api/persons/${kelly.id}`, kelly.token)).statusCode).toBe(409)
    const [row] = await h.sql<{ is_admin: boolean; deleted_at: string | null }>(`select is_admin, deleted_at from persons where id = $1`, [kelly.id])
    expect(row).toEqual({ is_admin: true, deleted_at: null })

    await h.sql(`update persons set is_admin = true where id = $1`, [h.ownerId])
    await h.sql(`update households set owner_person_id = $2 where id = $1`, [h.householdId, h.ownerId])
  })
})

describe('L-03: invites validate memberType', () => {
  it('refuses an unknown member type and accepts a real one', async () => {
    expect((await h.call('POST', '/api/households/invites', kevin, { email: 'odd@example.com', memberType: 'overlord' })).statusCode).toBe(400)
    const ok = await h.call('POST', '/api/households/invites', kevin, { email: 'kid@example.com', memberType: 'kid' })
    expect(ok.statusCode).toBe(201)
    expect(json(ok).invite.memberType).toBe('kid')
  })
})

describe('L-03: boolean member fields must be booleans', () => {
  it("a string or number isAdmin is refused and can't demote the owner", async () => {
    for (const isAdmin of ['false', 0, null, 'no']) {
      const res = await h.call('PATCH', `/api/persons/${h.ownerId}`, kelly.token, { isAdmin })
      expect(res.statusCode, JSON.stringify(isAdmin)).toBe(400)
    }
    const [owner] = await h.sql<{ is_admin: boolean }>(`select is_admin from persons where id = $1`, [h.ownerId])
    expect(owner.is_admin).toBe(true)
  })

  it('showOnKiosk must be a boolean too, on edit and on create', async () => {
    expect((await h.call('PATCH', `/api/persons/${kelly.id}`, kevin, { showOnKiosk: 'yes' })).statusCode).toBe(400)
    expect((await h.call('POST', '/api/persons', kevin, { name: 'Newt', memberType: 'kid', isAdmin: 'true' })).statusCode).toBe(400)
    expect((await h.call('POST', '/api/persons', kevin, { name: 'Newt', memberType: 'kid', showOnKiosk: 1 })).statusCode).toBe(400)
    expect((await h.call('POST', '/api/persons', kevin, { name: 'Newt', memberType: 'kid', isAdmin: false })).statusCode).toBe(201)
  })
})

describe('L-03: instance-level routes', () => {
  it('only the installation owner can create another household', async () => {
    const [acct] = await h.sql<{ id: string }>(`insert into accounts (email, password_hash) values ('kelly@example.com', null) returning id`)
    await h.sql(`update persons set account_id = $1, is_admin = true where id = $2`, [acct.id, kelly.id])
    const body = { name: 'Kelly Cabin', timezone: 'America/Chicago', person: { name: 'Kelly' } }

    const denied = await h.call('POST', '/api/households', kelly.token, body)
    expect(denied.statusCode).toBe(403)
    const [{ n }] = await h.sql<{ n: number }>(`select count(*)::int as n from households where name = 'Kelly Cabin'`)
    expect(n).toBe(0)

    expect((await h.call('POST', '/api/households', kevin, { ...body, name: 'Kevin Cabin' })).statusCode).toBe(201)
  })

  it('/api/health stays open to every household admin', async () => {
    expect((await h.call('GET', '/api/health', kelly.token)).statusCode).toBe(200)
  })
})

