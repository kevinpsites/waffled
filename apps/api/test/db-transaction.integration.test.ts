// withTransaction(): the one place a pooled client is checked out, begun, committed or
// rolled back, and released.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from './helpers/pg'
import type { Pool } from 'pg'

let pg: StartedPostgreSqlContainer
let getPool: () => Pool
let closePool: () => Promise<void>
let withTransaction: typeof import('../src/platform/db').withTransaction
let rollback: typeof import('../src/platform/db').rollback

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16').start()
  process.env.DATABASE_URL = pg.getConnectionUri()
  const db = await import('../src/platform/db')
  getPool = db.getPool
  closePool = db.closePool
  withTransaction = db.withTransaction
  rollback = db.rollback
  await getPool().query('create table tx_probe (v text not null)')
})

afterAll(async () => {
  await closePool?.()
  await pg?.stop()
})

const checkedOut = () => getPool().totalCount - getPool().idleCount

async function probeValues(): Promise<string[]> {
  const res = await getPool().query<{ v: string }>('select v from tx_probe order by v')
  return res.rows.map((r) => r.v)
}

describe('withTransaction', () => {
  it('commits on success and returns what fn returned', async () => {
    const out = await withTransaction(async (client) => {
      await client.query(`insert into tx_probe (v) values ('committed')`)
      return 42
    })
    expect(out).toBe(42)
    expect(await probeValues()).toEqual(['committed'])
    expect(checkedOut()).toBe(0)
  })

  it('rolls back on throw, rethrows the original error, and persists nothing', async () => {
    const boom = new Error('boom')
    await expect(
      withTransaction(async (client) => {
        await client.query(`insert into tx_probe (v) values ('rolled-back')`)
        throw boom
      })
    ).rejects.toBe(boom)
    expect(await probeValues()).toEqual(['committed'])
    expect(checkedOut()).toBe(0)
  })

  it('rolls back without throwing when fn returns rollback(value), resolving to that value', async () => {
    const out = await withTransaction(async (client) => {
      await client.query(`insert into tx_probe (v) values ('early-exit')`)
      return rollback({ error: 'nope' })
    })
    expect(out).toEqual({ error: 'nope' })
    expect(await probeValues()).toEqual(['committed'])
    expect(checkedOut()).toBe(0)
  })

  it('runs fn inside one transaction on one connection', async () => {
    const pids = await withTransaction(async (client) => {
      const a = await client.query<{ pid: number; xid: string }>('select pg_backend_pid() as pid, txid_current()::text as xid')
      const b = await client.query<{ pid: number; xid: string }>('select pg_backend_pid() as pid, txid_current()::text as xid')
      return [a.rows[0], b.rows[0]]
    })
    expect(pids[0]).toEqual(pids[1])
  })

  it('still surfaces the original error and releases the client when rollback itself fails', async () => {
    const original = new Error('original')
    await expect(
      withTransaction(async (client) => {
        const realQuery = client.query.bind(client) as (...a: unknown[]) => unknown
        ;(client as unknown as { query: (...a: unknown[]) => unknown }).query = (...args: unknown[]) =>
          args[0] === 'rollback' ? Promise.reject(new Error('rollback failed')) : realQuery(...args)
        throw original
      })
    ).rejects.toBe(original)
    expect(checkedOut()).toBe(0)
    // The client whose rollback failed must not go back into the pool for reuse.
    const res = await withTransaction((client) => client.query<{ ok: number }>('select 1 as ok'))
    expect(res.rows[0].ok).toBe(1)
  })
})
