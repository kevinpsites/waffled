// The sync rules decide which columns reach every signed-in device, a child's kiosk
// included. This runs each `data:` query from the shipped sync-config.yaml against a
// migrated database, the way PowerSync evaluates it for one household bucket, and
// asserts that only the columns the web and iOS schemas declare come out.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Client } from 'pg'
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from './helpers/pg'
import { runMigrations } from '../src/migrate'

const SYNC_CONFIG = resolve(__dirname, '../../../infra/compose/powersync/sync-config.yaml')
const WEB_SCHEMA = resolve(__dirname, '../../web/src/lib/powersync/schema.ts')

let pg: StartedPostgreSqlContainer
let db: Client
let householdId = ''

function dataQueries(): string[] {
  return readFileSync(SYNC_CONFIG, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^- SELECT /i.test(l))
    .map((l) => l.slice(2))
}

function queryFor(table: string): string {
  const q = dataQueries().find((s) => new RegExp(`\\bFROM ${table}\\b`, 'i').test(s))
  if (!q) throw new Error(`no sync query for ${table}`)
  return q
}

// Columns the web client declares for a table (`id` is implicit in PowerSync).
function webColumns(table: string): string[] {
  const src = readFileSync(WEB_SCHEMA, 'utf8')
  const m = src.match(new RegExp(`const ${table} = new Table\\(\\{([\\s\\S]*?)\\}\\)`))
  if (!m) throw new Error(`no web schema for ${table}`)
  return [...m[1].matchAll(/(\w+): column\./g)].map((x) => x[1])
}

async function rowsFor(table: string): Promise<Record<string, unknown>[]> {
  const sql = queryFor(table).replace(/bucket\.household_id/g, '$1')
  return (await db.query(sql, [householdId])).rows
}

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16').start()
  await runMigrations(pg.getConnectionUri())
  db = new Client({ connectionString: pg.getConnectionUri() })
  await db.connect()
  const hh = await db.query<{ id: string }>(
    `insert into households (name, timezone, settings) values ('Seinfeld', 'America/New_York', '{"x":1}') returning id`
  )
  householdId = hh.rows[0].id
  const acct = await db.query<{ id: string }>(
    `insert into accounts (email) values ('jerry@seinfeld.demo') returning id`
  )
  await db.query(
    `insert into persons (household_id, name, member_type, is_admin, pin_hash, account_id, birthday, dietary_notes)
     values ($1, 'Jerry', 'adult', true, 'scrypt$abc$def', $2, '1954-04-29', 'no cereal')`,
    [householdId, acct.rows[0].id]
  )
  await db.query(`insert into persons (household_id, name, member_type) values ($1, 'George', 'kid')`, [householdId])
})

afterAll(async () => {
  await db?.end()
  await pg?.stop()
})

describe('powersync sync-config column allowlist', () => {
  it('a household sync stream carries no PIN hash or account id', async () => {
    const rows = await rowsFor('persons')
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row).not.toHaveProperty('pin_hash')
      expect(row).not.toHaveProperty('pin_failed_count')
      expect(row).not.toHaveProperty('pin_locked_until')
      expect(row).not.toHaveProperty('account_id')
    }
  })

  it.each(['persons', 'households'])('%s syncs exactly the columns the clients declare', async (table) => {
    const rows = await rowsFor(table)
    expect(rows.length).toBeGreaterThan(0)
    expect(Object.keys(rows[0]).sort()).toEqual(['id', ...webColumns(table)].sort())
  })
})
