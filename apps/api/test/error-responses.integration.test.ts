// Security L-01: a 5xx body names no table, column or library; it carries a request id
// the operator can find in the server log. 4xx messages are unchanged.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from './helpers/pg'
import jwt from 'jsonwebtoken'
import { runMigrations } from '../src/migrate'

let pg: StartedPostgreSqlContainer
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let app: any
let closePool: () => Promise<void>

const SECRET = 'waffled-local-dev-secret-change-me'
const token = jwt.sign({}, SECRET, { algorithm: 'HS256', subject: 'dev|nobody', issuer: 'waffled-local', audience: 'waffled-api', expiresIn: '1h' })

function call(path: string, headers: Record<string, string> = {}) {
  return app.run(
    { httpMethod: 'GET', path, headers, queryStringParameters: {}, body: null, isBase64Encoded: false },
    {}
  ) as Promise<{ statusCode: number; body: string }>
}

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16').start()
  const url = pg.getConnectionUri()
  await runMigrations(url)
  process.env.DATABASE_URL = url
  process.env.LOCAL_JWT_SECRET = SECRET
  delete process.env.AUTH0_DOMAIN
  app = (await import('../src/app')).default
  closePool = (await import('../src/platform/db')).closePool
  app.get('/api/test-boom', async () => {
    throw new Error('relation "secret_table" does not exist')
  })
})

afterAll(async () => {
  await closePool?.()
  await pg?.stop()
})

describe('error responses', () => {
  it('a 5xx returns a generic message and the request id, not the error text', async () => {
    const res = await call('/api/test-boom', { authorization: `Bearer ${token}`, 'x-request-id': 'req-123' })
    expect(res.statusCode).toBe(500)
    const body = JSON.parse(res.body)
    expect(res.body).not.toMatch(/secret_table/)
    expect(body).toEqual({ error: 'InternalError', message: 'Something went wrong on the server.', requestId: 'req-123' })
  })

  it('a bad token is just "Invalid token", without the library reason', async () => {
    const res = await call('/api/household', { authorization: 'Bearer not.a.jwt' })
    expect(res.statusCode).toBe(401)
    expect(JSON.parse(res.body).message).toBe('Invalid token')
  })

  it('leaves 4xx messages as they were', async () => {
    const res = await call('/api/household', {})
    expect(res.statusCode).toBe(401)
    expect(JSON.parse(res.body).message).toBe('Missing Bearer token')
  })
})
