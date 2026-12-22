// Boots the real app against a throwaway Postgres and drives its HTTP routes — the
// harness the cookbook suites share (older suites inline the same few functions).
import { Client } from 'pg'
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from './pg'
import { runMigrations } from '../../src/migrate'

export interface RunResult {
  statusCode: number
  body: string
}

export interface Harness {
  url: string
  token: string
  personId: string
  householdId: string
  call: (method: string, path: string, body?: unknown, token?: string) => Promise<RunResult>
  sql: <T extends Record<string, unknown> = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>
  stop: () => Promise<void>
}

export function json<T = any>(res: RunResult): T {
  return JSON.parse(res.body) as T
}

export async function startHarness(opts: { timezone?: string } = {}): Promise<Harness> {
  const pg: StartedPostgreSqlContainer = await new PostgreSqlContainer('postgres:16').start()
  const url = pg.getConnectionUri()
  await runMigrations(url)
  process.env.DATABASE_URL = url
  delete process.env.AUTH0_DOMAIN
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const app: any = (await import('../../src/app')).default
  const { closePool } = await import('../../src/platform/db')

  const run = (method: string, path: string, body?: unknown, token?: string): Promise<RunResult> => {
    const headers: Record<string, string> = {}
    if (token) headers.authorization = `Bearer ${token}`
    if (body !== undefined) headers['content-type'] = 'application/json'
    const [rawPath, qs] = path.split('?')
    const queryStringParameters: Record<string, string> = {}
    for (const pair of qs ? qs.split('&') : []) {
      const [k, v] = pair.split('=')
      queryStringParameters[k] = decodeURIComponent(v ?? '')
    }
    return app.run(
      {
        httpMethod: method,
        path: rawPath,
        headers,
        queryStringParameters,
        body: body !== undefined ? JSON.stringify(body) : null,
        isBase64Encoded: false,
      },
      {}
    )
  }

  const setup = await run('POST', '/api/auth/setup', {
    household: { name: 'Cookbook', timezone: opts.timezone ?? 'UTC' },
    admin: { name: 'Jerry', email: 'jerry@example.com', password: 'ownerpass1' },
  })
  if (setup.statusCode !== 201) throw new Error(`setup failed: ${setup.body}`)
  const s = json(setup)

  const sql = async <T extends Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> => {
    const c = new Client({ connectionString: url })
    await c.connect()
    try {
      return (await c.query(text, params)).rows as T[]
    } finally {
      await c.end()
    }
  }

  return {
    url,
    token: s.accessToken,
    personId: s.person.id,
    householdId: s.household.id,
    call: (method, path, body, token) => run(method, path, body, token ?? s.accessToken),
    sql,
    stop: async () => {
      await closePool()
      await pg.stop()
    },
  }
}

// YYYY-MM-DD `n` days from today (UTC) — plan dates in tests.
export function isoDay(n: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
