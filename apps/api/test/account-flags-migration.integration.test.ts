// 0111 + 0112 on existing data: a login an admin issued (password identity in that
// household, single non-admin membership) becomes household-managed, and a managed
// login starts unconfirmed like a new one would. Everything else stays confirmed.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { Client } from 'pg'
import { readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from './helpers/pg'
import { runMigrations } from '../src/migrate'

const MIGRATIONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
const countBefore = () => readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql') && f < '0111_').length

let pg: StartedPostgreSqlContainer
let client: Client
const one = async (text: string, params: unknown[] = []) => (await client.query(text, params)).rows[0]
const ids: Record<string, string> = {}

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16').start()
  const url = pg.getConnectionUri()
  await runMigrations(url, MIGRATIONS_DIR, countBefore())
  client = new Client({ connectionString: url })
  await client.connect()

  const h = (await one(`insert into households (name, timezone) values ('Seinfeld','UTC') returning id`)).id
  const member = async (key: string, email: string, isAdmin: boolean, passwordIdentity: boolean) => {
    ids[key] = (await one(`insert into accounts (email, password_hash) values ($1, 'scrypt$x$y') returning id`, [email])).id
    const p = (await one(
      `insert into persons (household_id, name, member_type, is_admin, account_id) values ($1,$2,'adult',$3,$4) returning id`,
      [h, key, isAdmin, ids[key]]
    )).id
    if (passwordIdentity) {
      await client.query(
        `insert into identities (household_id, person_id, provider, auth0_user_id, email, email_verified, is_primary, account_id)
         values ($1,$2,'password',$3,$4,true,false,$5)`,
        [h, p, `password:${key}`, email, ids[key]]
      )
    }
  }
  await member('george', 'george@seinfeld.demo', false, true)   // admin-issued login
  await member('jerry', 'jerry@seinfeld.demo', true, true)      // admin: owns their login
  await member('elaine', 'elaine@pendant.demo', false, false)   // joined by invite: no identity here

  await runMigrations(url, MIGRATIONS_DIR)
}, 120_000)

afterAll(async () => {
  await client?.end()
  await pg?.stop()
})

const flags = (key: string) => one(`select managed_by_household_id is not null as managed, email_verified from accounts where id = $1`, [ids[key]])

describe('0111/0112 on existing accounts', () => {
  it('an admin-issued login becomes household-managed and unconfirmed', async () => {
    expect(await flags('george')).toEqual({ managed: true, email_verified: false })
  })
  it('logins people own stay unmanaged and confirmed', async () => {
    expect(await flags('jerry')).toEqual({ managed: false, email_verified: true })
    expect(await flags('elaine')).toEqual({ managed: false, email_verified: true })
  })
})
