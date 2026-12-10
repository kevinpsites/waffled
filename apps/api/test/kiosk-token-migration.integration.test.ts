// 0113: before it, a kiosk profile session's first refresh re-keyed it to the plain
// account subject, so live kiosks hold refresh tokens with full account powers and no
// device. The migration revokes the live refresh tokens of every person who has ever
// been claimed on a kiosk (a provider='kiosk' identity) and leaves everyone else alone.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { Client } from 'pg'
import { readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from './helpers/pg'
import { runMigrations } from '../src/migrate'

const MIGRATIONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
const countBefore = () => readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql') && f < '0113_').length

let pg: StartedPostgreSqlContainer
let client: Client
const one = async (text: string, params: unknown[] = []) => (await client.query(text, params)).rows[0]

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16').start()
  const url = pg.getConnectionUri()
  await runMigrations(url, MIGRATIONS_DIR, countBefore())
  client = new Client({ connectionString: url })
  await client.connect()

  const h = (await one(`insert into households (name, timezone) values ('Seinfeld','UTC') returning id`)).id
  const person = async (name: string, email: string) => {
    const a = (await one(`insert into accounts (email) values ($1) returning id`, [email])).id
    const p = (await one(`insert into persons (household_id, name, member_type, account_id) values ($1,$2,'adult',$3) returning id`, [h, name, a])).id
    return { a, p }
  }
  const jerry = await person('Jerry', 'jerry@seinfeld.demo')
  const kramer = await person('Kramer', 'kramer@kramerica.demo')
  await client.query(
    `insert into identities (household_id, person_id, provider, auth0_user_id, email_verified, is_primary) values ($1,$2,'kiosk',$3,false,false)`,
    [h, jerry.p, `kiosk:${jerry.p}`]
  )
  const token = (personId: string, subject: string, hash: string) =>
    client.query(`insert into refresh_tokens (person_id, subject, token_hash, expires_at) values ($1,$2,$3, now() + interval '30 days')`, [personId, subject, hash])
  await token(jerry.p, jerry.a, 'jerry-upgraded-kiosk')   // a kiosk token after one refresh on main
  await token(jerry.p, `kiosk:${jerry.p}`, 'jerry-kiosk')
  await token(kramer.p, kramer.a, 'kramer-phone')         // never on a kiosk

  await runMigrations(url, MIGRATIONS_DIR)
}, 120_000)

afterAll(async () => {
  await client?.end()
  await pg?.stop()
})

describe('0113 kiosk refresh tokens', () => {
  const revoked = async (hash: string) => (await one(`select revoked_at is not null as r from refresh_tokens where token_hash = $1`, [hash])).r

  it('revokes every live refresh token of a person who has been claimed on a kiosk', async () => {
    expect(await revoked('jerry-upgraded-kiosk')).toBe(true)
    expect(await revoked('jerry-kiosk')).toBe(true)
  })

  it('leaves other people signed in', async () => {
    expect(await revoked('kramer-phone')).toBe(false)
  })
})
