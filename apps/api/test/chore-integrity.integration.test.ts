// M-05: the chore reward economy holds against the members it motivates. A child can't
// mint stars by writing their own reward, can't claim or uncomplete a sibling's chore, and
// can't get another household blob deleted by naming it as a proof photo.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMcpHarness, json, type McpHarness } from './helpers/mcp'

let h: McpHarness
let kevin = ''
let kid = { id: '', token: '' }
let sib = { id: '', token: '' }
let mediaDir = ''

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
).toString('base64')

async function upload(token: string): Promise<string> {
  const res = await h.call('POST', '/api/media', token, { data: PNG, contentType: 'image/png' })
  expect(res.statusCode).toBe(201)
  return json(res).key
}

async function stars(personId: string): Promise<number> {
  return json(await h.call('GET', `/api/persons/${personId}/overview`, kevin)).stars
}

// A one-off chore for today; returns today's instance id for it.
async function choreInstance(token: string, body: Record<string, unknown>): Promise<string> {
  const made = await h.call('POST', '/api/chores', token, { rrule: 'FREQ=DAILY', ...body })
  expect(made.statusCode, made.body).toBe(201)
  const choreId = json(made).chore.id
  const list = json(await h.call('GET', '/api/chore-instances/today', kevin)).instances as Array<{ id: string; choreId: string }>
  return list.find((i) => i.choreId === choreId)!.id
}

beforeAll(async () => {
  mediaDir = mkdtempSync(join(tmpdir(), 'waffled-proofs-'))
  process.env.MEDIA_DIR = mediaDir
  h = await startMcpHarness()
  kevin = h.owner
  kid = await h.addMember('George', 'kid')
  sib = await h.addMember('Elaine', 'kid')
}, 120_000)

afterAll(async () => {
  await h?.close()
})

describe('M-05: rewards are set by managers, within bounds', () => {
  it('a child creating their own chore with a reward is refused, and no stars are minted', async () => {
    const before = await stars(kid.id)
    const res = await h.call('POST', '/api/chores', kid.token, { title: 'Breathe', personId: kid.id, rewardAmount: 50 })
    expect(res.statusCode).toBe(403)
    const huge = await h.call('POST', '/api/chores', kid.token, { title: 'Breathe', personId: kid.id, rewardAmount: 100000 })
    expect([400, 403]).toContain(huge.statusCode)
    expect(await stars(kid.id)).toBe(before)
  })

  it('a child can still add a reward-free chore for themselves and complete it', async () => {
    const id = await choreInstance(kid.token, { title: 'Tidy my desk', personId: kid.id, rewardAmount: 0 })
    const done = await h.call('POST', `/api/chore-instances/${id}/complete`, kid.token)
    expect(done.statusCode).toBe(200)
    expect(json(done).instance.status).toBe('done')
  })

  it('reward amounts must be a whole number from 0 to 1,000, on create and edit', async () => {
    for (const rewardAmount of [-5, 1001, 1.5, 'lots']) {
      const res = await h.call('POST', '/api/chores', kevin, { title: 'Bad reward', personId: kid.id, rewardAmount })
      expect(res.statusCode, String(rewardAmount)).toBe(400)
    }
    const ok = await h.call('POST', '/api/chores', kevin, { title: 'Good reward', personId: kid.id, rewardAmount: 1000 })
    expect(ok.statusCode).toBe(201)
    const choreId = json(ok).chore.id
    expect((await h.call('PATCH', `/api/chores/${choreId}`, kevin, { rewardAmount: 1_000_000 })).statusCode).toBe(400)
    expect((await h.call('PATCH', `/api/chores/${choreId}`, kevin, { rewardAmount: -1 })).statusCode).toBe(400)
    expect((await h.call('PATCH', `/api/chores/${choreId}`, kevin, { rewardAmount: 7 })).statusCode).toBe(200)
  })
})

describe('M-05: claim and uncomplete belong to the assignee or a manager', () => {
  it("a child can claim an up-for-grabs chore for themselves but not for a sibling", async () => {
    const forSib = await choreInstance(kevin, { title: 'Grab bag one', personId: null, rewardAmount: 2 })
    expect((await h.call('POST', `/api/chore-instances/${forSib}/claim`, kid.token, { personId: sib.id })).statusCode).toBe(403)
    const mine = await h.call('POST', `/api/chore-instances/${forSib}/claim`, kid.token, {})
    expect(mine.statusCode).toBe(200)
    expect(json(mine).instance.personId).toBe(kid.id)
  })

  it("a child can't uncomplete a sibling's chore to drain their balance; the sibling and a parent can", async () => {
    const id = await choreInstance(kevin, { title: 'Feed the fish', personId: sib.id, rewardAmount: 5 })
    expect((await h.call('POST', `/api/chore-instances/${id}/complete`, sib.token)).statusCode).toBe(200)
    const earned = await stars(sib.id)

    expect((await h.call('POST', `/api/chore-instances/${id}/uncomplete`, kid.token)).statusCode).toBe(403)
    expect(await stars(sib.id)).toBe(earned)

    expect((await h.call('POST', `/api/chore-instances/${id}/uncomplete`, sib.token)).statusCode).toBe(200)
    expect(await stars(sib.id)).toBe(earned - 5)

    expect((await h.call('POST', `/api/chore-instances/${id}/complete`, sib.token)).statusCode).toBe(200)
    expect((await h.call('POST', `/api/chore-instances/${id}/uncomplete`, kevin)).statusCode).toBe(200)
  })

  it("a child can undo a completion they made themselves on a sibling's chore", async () => {
    const id = await choreInstance(kevin, { title: 'Set the table', personId: sib.id, rewardAmount: 2 })
    expect((await h.call('POST', `/api/chore-instances/${id}/complete`, kid.token)).statusCode).toBe(200)
    expect((await h.call('POST', `/api/chore-instances/${id}/uncomplete`, kid.token)).statusCode).toBe(200)
  })
})

describe('M-05: only proof photos the chore itself holds get deleted', () => {
  it('a family photo key is refused as proof, so uncompleting cannot delete it', async () => {
    const photoKey = await upload(kevin)
    expect((await h.call('POST', '/api/photos', kevin, { storageKey: photoKey, contentType: 'image/png', caption: 'Beach' })).statusCode).toBe(201)
    const id = await choreInstance(kevin, { title: 'Make bed (photo)', personId: kid.id, requiresPhoto: true })

    const res = await h.call('POST', `/api/chore-instances/${id}/complete`, kid.token, { storageKey: photoKey, contentType: 'image/png' })
    expect(res.statusCode).toBe(400)
    expect(existsSync(join(mediaDir, photoKey))).toBe(true)
  })

  it("a sibling's proof key is refused too", async () => {
    const sibProof = await upload(sib.token)
    const sibChore = await choreInstance(kevin, { title: 'Sib photo chore', personId: sib.id, requiresPhoto: true })
    expect((await h.call('POST', `/api/chore-instances/${sibChore}/complete`, sib.token, { storageKey: sibProof, contentType: 'image/png' })).statusCode).toBe(200)

    const mine = await choreInstance(kevin, { title: 'Kid photo chore', personId: kid.id, requiresPhoto: true })
    expect((await h.call('POST', `/api/chore-instances/${mine}/complete`, kid.token, { storageKey: sibProof, contentType: 'image/png' })).statusCode).toBe(400)
    expect(existsSync(join(mediaDir, sibProof))).toBe(true)
  })

  it("the normal flow still works: a child's own fresh proof is kept, then removed on uncomplete", async () => {
    const proof = await upload(kid.token)
    const id = await choreInstance(kevin, { title: 'Brush teeth (photo)', personId: kid.id, requiresPhoto: true })
    const done = await h.call('POST', `/api/chore-instances/${id}/complete`, kid.token, { storageKey: proof, contentType: 'image/png' })
    expect(done.statusCode).toBe(200)
    expect(json(done).instance.proofUrl).toContain(proof)

    expect((await h.call('POST', `/api/chore-instances/${id}/uncomplete`, kid.token)).statusCode).toBe(200)
    await new Promise((r) => setTimeout(r, 50))
    expect(existsSync(join(mediaDir, proof))).toBe(false)
  })

  it('a proof key planted in the database before this fix is not deleted while a photo holds it', async () => {
    const photoKey = await upload(kevin)
    expect((await h.call('POST', '/api/photos', kevin, { storageKey: photoKey, contentType: 'image/png', caption: 'Old' })).statusCode).toBe(201)
    const id = await choreInstance(kevin, { title: 'Legacy proof', personId: kid.id })
    await h.sql(`update chore_instances set status = 'done', proof_storage_key = $2, completed_at = now() where id = $1`, [id, photoKey])

    expect((await h.call('POST', `/api/chore-instances/${id}/uncomplete`, kevin)).statusCode).toBe(200)
    await new Promise((r) => setTimeout(r, 50))
    expect(existsSync(join(mediaDir, photoKey))).toBe(true)
  })
})
