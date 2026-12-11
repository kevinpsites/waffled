// The /mcp endpoint: stateless MCP Streamable-HTTP JSON-RPC over the normal auth gate,
// driven through real routes against a throwaway Postgres (Testcontainers).
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest'
import { startMcpHarness, mint, bearer, keyed, json, header, RELAXED_LIMIT, type McpHarness } from './helpers/mcp'

let h: McpHarness
let kevin = ''
let householdId = ''
let ownerId = ''
const run: McpHarness['run'] = (...a) => h.run(...a)
const call: McpHarness['call'] = (...a) => h.call(...a)
const rpc: McpHarness['rpc'] = (...a) => h.rpc(...a)
const mintKey = (name: string, scopes: string[]) => h.mintKey(kevin, name, scopes)

beforeAll(async () => {
  h = await startMcpHarness()
  kevin = h.owner
  householdId = h.householdId
  ownerId = h.ownerId
})

afterAll(async () => {
  await h?.close()
})

describe('transport', () => {
  it('401s without credentials, as JSON', async () => {
    const res = await rpc({}, 'ping')
    expect(res.statusCode).toBe(401)
    expect(json(res).error).toBe('AuthError')
  })

  it('initialize echoes a supported protocol version and names the server', async () => {
    const res = await rpc(bearer(kevin), 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    })
    expect(res.statusCode).toBe(200)
    expect(header(res, 'content-type')).toMatch(/application\/json/)
    const body = json(res)
    expect(body).toMatchObject({ jsonrpc: '2.0', id: 1 })
    expect(body.result.protocolVersion).toBe('2025-06-18')
    expect(body.result.capabilities).toEqual({ tools: {} })
    expect(body.result.serverInfo.name).toBe('waffled')
    const { version } = await import('../src/platform/version')
    expect(body.result.serverInfo.version).toBe(version.pkg)
  })

  it('initialize answers our latest version for one it does not support', async () => {
    const res = await rpc(bearer(kevin), 'initialize', { protocolVersion: '1999-01-01', capabilities: {} }, 'init-2')
    expect(json(res)).toMatchObject({ id: 'init-2', result: { protocolVersion: '2025-11-25' } })
  })

  it('accepts notifications and client responses with 202 and no body', async () => {
    const note = await run('POST', '/mcp', bearer(kevin), { jsonrpc: '2.0', method: 'notifications/initialized' })
    expect(note.statusCode).toBe(202)
    expect(note.body).toBe('')
    const response = await run('POST', '/mcp', bearer(kevin), { jsonrpc: '2.0', id: 9, result: {} })
    expect(response.statusCode).toBe(202)
    expect(response.body).toBe('')
  })

  it('answers ping with an empty result', async () => {
    expect(json(await rpc(bearer(kevin), 'ping', undefined, 7))).toEqual({ jsonrpc: '2.0', id: 7, result: {} })
  })

  it('unknown method is -32601', async () => {
    const body = json(await rpc(bearer(kevin), 'resources/list'))
    expect(body.error.code).toBe(-32601)
    expect(body.id).toBe(1)
  })

  it('unparseable JSON is -32700, a bad envelope is -32600', async () => {
    const parse = await run('POST', '/mcp', bearer(kevin), undefined, '{not json')
    expect(parse.statusCode).toBe(400)
    expect(json(parse)).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32700 } })

    const wrongVersion = await run('POST', '/mcp', bearer(kevin), { jsonrpc: '1.0', id: 1, method: 'ping' })
    expect(wrongVersion.statusCode).toBe(400)
    expect(json(wrongVersion).error.code).toBe(-32600)

    const noMethod = await run('POST', '/mcp', bearer(kevin), { jsonrpc: '2.0', id: 1 })
    expect(json(noMethod).error.code).toBe(-32600)

    const badId = await run('POST', '/mcp', bearer(kevin), { jsonrpc: '2.0', id: { x: 1 }, method: 'ping' })
    expect(json(badId).error.code).toBe(-32600)
  })

  it('rejects a JSON-RPC batch with -32600 (batching was dropped in 2025-06-18)', async () => {
    const res = await run('POST', '/mcp', bearer(kevin), [{ jsonrpc: '2.0', id: 1, method: 'ping' }])
    expect(res.statusCode).toBe(400)
    expect(json(res)).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32600 } })
  })

  it('GET /mcp is 405 — a stateless server opens no SSE stream', async () => {
    const res = await run('GET', '/mcp', bearer(kevin))
    expect(res.statusCode).toBe(405)
    expect(header(res, 'allow')).toBe('POST')
  })

  it('400s an unsupported MCP-Protocol-Version header; a supported or absent one passes', async () => {
    const bad = await rpc({ ...bearer(kevin), 'mcp-protocol-version': '1999-01-01' }, 'ping')
    expect(bad.statusCode).toBe(400)
    expect(json(bad).error.code).toBe(-32600)

    const ok = await rpc({ ...bearer(kevin), 'mcp-protocol-version': '2025-11-25' }, 'ping')
    expect(ok.statusCode).toBe(200)
    expect((await rpc(bearer(kevin), 'ping')).statusCode).toBe(200)
  })

  it('403s a foreign Origin; same-origin and no Origin pass', async () => {
    const host = { host: 'waffled.example:8080' }
    const foreign = await rpc({ ...bearer(kevin), ...host, origin: 'https://evil.example' }, 'ping')
    expect(foreign.statusCode).toBe(403)

    const same = await rpc({ ...bearer(kevin), ...host, origin: 'http://waffled.example:8080' }, 'ping')
    expect(same.statusCode).toBe(200)

    const proxied = await rpc(
      { ...bearer(kevin), host: 'api:3000', 'x-forwarded-host': 'home.example', 'x-forwarded-proto': 'https', origin: 'https://home.example' },
      'ping'
    )
    expect(proxied.statusCode).toBe(200)

    expect((await rpc({ ...bearer(kevin), ...host }, 'ping')).statusCode).toBe(200)
  })
})

describe('tools with a user session (full rights)', () => {
  it('lists whoami with its schema', async () => {
    const body = json(await rpc(bearer(kevin), 'tools/list'))
    const whoami = body.result.tools.find((t: { name: string }) => t.name === 'whoami')
    expect(whoami).toBeDefined()
    expect(whoami.inputSchema.type).toBe('object')
    expect(typeof whoami.description).toBe('string')
    expect(whoami.annotations).toMatchObject({ readOnlyHint: true })
  })

  it('whoami returns household and caller, nothing more', async () => {
    const body = json(await rpc(bearer(kevin), 'tools/call', { name: 'whoami', arguments: {} }))
    expect(body.result.isError).toBeFalsy()
    expect(body.result.structuredContent).toEqual({
      household: { id: householdId, name: 'Sites' },
      person: { id: ownerId, name: 'Kevin', memberType: 'adult', isAdmin: true },
    })
    // The one-line summary leads, so a client that cuts a long result keeps the answer.
    expect(body.result.content[0].text).not.toMatch(/^\{/)
    expect(JSON.parse(body.result.content[1].text)).toEqual(body.result.structuredContent)
  })

  it('an unknown tool is -32602', async () => {
    const body = json(await rpc(bearer(kevin), 'tools/call', { name: 'nope', arguments: {} }))
    expect(body.error.code).toBe(-32602)
  })

  // Pins existing behavior: a device sub has no identity row, so it resolves to no person.
  it('a kiosk device token is refused — it resolves to no person', async () => {
    const device = mint('device:00000000-0000-4000-8000-000000000001')
    const r = await rpc(bearer(device), 'tools/list')
    expect(r.statusCode).toBe(403)
  })

  it('bad arguments are a tool result with isError, not a JSON-RPC error', async () => {
    const body = json(await rpc(bearer(kevin), 'tools/call', { name: 'whoami', arguments: 'x' }))
    expect(body.error).toBeUndefined()
    expect(body.result.isError).toBe(true)
  })
})

describe('tools with an API key (per-tool scope is the gate)', () => {
  let familyKey = ''
  let listsKey = ''

  beforeAll(async () => {
    familyKey = await mintKey('mcp-family', ['family:read'])
    listsKey = await mintKey('mcp-lists', ['lists:read'])
  })

  it('a key holding family:read lists and calls whoami (x-api-key and Bearer)', async () => {
    const listed = json(await rpc(keyed(familyKey), 'tools/list')).result.tools.map((t: { name: string }) => t.name)
    expect(listed).toContain('whoami')

    for (const h of [keyed(familyKey), bearer(familyKey)]) {
      const res = await rpc(h, 'tools/call', { name: 'whoami', arguments: {} })
      expect(res.statusCode).toBe(200)
      expect(json(res).result.structuredContent.person.id).toBe(ownerId)
    }
  })

  it('a key without the scope does not see the tool and is refused when it calls it', async () => {
    const listed = json(await rpc(keyed(listsKey), 'tools/list')).result.tools.map((t: { name: string }) => t.name)
    expect(listed).not.toContain('whoami')

    const body = json(await rpc(keyed(listsKey), 'tools/call', { name: 'whoami', arguments: {} }))
    expect(body.result.isError).toBe(true)
    expect(body.result.content[0].text).toMatch(/missing the required scope: family:read/)
    expect(body.result.structuredContent).toBeUndefined()
  })

  it('an unknown key is 401', async () => {
    expect((await rpc(keyed('waffled_not_a_real_key'), 'ping')).statusCode).toBe(401)
    expect((await rpc(bearer('waffled_not_a_real_key'), 'ping')).statusCode).toBe(401)
  })

  // No route lives under /mcp yet (lambda-api rejects unrouted paths before the gate), so
  // drive the gate function directly for the paths a future route could add.
  it('the carve-out is /mcp exactly — anything under or beside it stays fail-closed for keys', async () => {
    const { enforceApiKeyScope } = await import('../src/modules/api-keys/api-keys')
    const asKey = (path: string) => ({ method: 'POST', path, apiKey: { id: 'k', scopes: ['family:read'] } }) as never
    expect(() => enforceApiKeyScope(asKey('/mcp'))).not.toThrow()
    for (const path of ['/mcp/', '/mcp/anything', '/mcpx', '/api/mcp']) {
      expect(() => enforceApiKeyScope(asKey(path)), path).toThrow('This endpoint is not available to API keys')
    }
  })

  it('the carve-out does not loosen REST: the same key is still scope-checked off /mcp', async () => {
    expect((await run('GET', '/api/lists', keyed(familyKey))).statusCode).toBe(403)
    expect((await run('GET', '/api/permissions', keyed(familyKey))).statusCode).toBe(403)
  })

  it('a Bearer waffled_ key is only treated as a key on /mcp', async () => {
    expect((await run('GET', '/api/household', bearer(familyKey))).statusCode).toBe(401)
  })
})

describe('module gate', () => {
  it('hides and refuses a tool whose module the household turned off', async () => {
    const { defineTool, toolRegistry } = await import('../src/modules/mcp/registry')
    const before = toolRegistry().length
    defineTool({
      name: 'test_pantry_probe',
      description: 'test-only',
      scope: 'pantry:read',
      module: 'pantry',
      inputSchema: { type: 'object', properties: {} },
      run: async () => ({ data: { ok: true }, summary: 'ok' }),
    })
    try {
      // pantry is off by default
      const listed = json(await rpc(bearer(kevin), 'tools/list')).result.tools.map((t: { name: string }) => t.name)
      expect(listed).not.toContain('test_pantry_probe')
      const off = json(await rpc(bearer(kevin), 'tools/call', { name: 'test_pantry_probe', arguments: {} }))
      expect(off.result.isError).toBe(true)
      expect(off.result.content[0].text).toMatch(/pantry module is not enabled/)

      const { query } = await import('../src/platform/db')
      await query(
        `update households set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{modules}', coalesce(settings->'modules', '{}'::jsonb) || '{"pantry": true}'::jsonb) where id = $1`,
        [householdId]
      )
      const on = json(await rpc(bearer(kevin), 'tools/call', { name: 'test_pantry_probe', arguments: {} }))
      expect(on.result.structuredContent).toEqual({ ok: true })
    } finally {
      const { unregisterToolForTest } = await import('../src/modules/mcp/registry')
      unregisterToolForTest('test_pantry_probe')
      expect(toolRegistry().length).toBe(before)
    }
  })
})

describe('mcp_audit — one row per write-tool call, refusals included', () => {
  const PROBE = 'test_write_probe'
  const ID = '11111111-2222-4333-8444-555555555555'
  const audits = () => h.sql<{ tool: string; outcome: string; error: string | null; target_ids: Record<string, unknown>; api_key_id: string | null; person_id: string }>(
    `select tool, outcome, error, target_ids, api_key_id, person_id from mcp_audit where household_id = $1 order by created_at`,
    [householdId]
  )

  beforeAll(async () => {
    const { defineTool, ToolInputError } = await import('../src/modules/mcp/registry')
    const { AuthError } = await import('../src/platform/auth')
    defineTool({
      name: PROBE,
      description: 'test-only',
      scope: 'lists:write',
      annotations: { readOnlyHint: false },
      inputSchema: { type: 'object', properties: { listId: { type: 'string' }, itemIds: { type: 'array' }, mode: { type: 'string' } } },
      run: async (_t, args) => {
        if (args.mode === 'forbid') throw new AuthError('You do not have permission to do this', 403)
        if (args.mode === 'bad') throw new ToolInputError('name is required')
        return { data: { ok: true }, summary: 'ok', createdId: ID }
      },
    })
  })

  afterAll(async () => {
    const { unregisterToolForTest } = await import('../src/modules/mcp/registry')
    unregisterToolForTest(PROBE)
  })

  it('records an ok call with its ids and never the free-text arguments', async () => {
    await h.sql('delete from mcp_audit')
    const res = json(await rpc(bearer(kevin), 'tools/call', { name: PROBE, arguments: { listId: ID, name: 'secret milk note' } }))
    expect(res.result.isError).toBeFalsy()
    const rows = await audits()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ tool: PROBE, outcome: 'ok', error: null, api_key_id: null, person_id: ownerId })
    expect(rows[0].target_ids).toEqual({ listId: ID, created: ID })
    expect(JSON.stringify(rows[0])).not.toMatch(/secret milk/)
  })

  it('stores only ids under declared argument keys, and at most ten of them', async () => {
    await h.sql('delete from mcp_audit')
    const ids = Array.from({ length: 15 }, (_, i) => `11111111-2222-4333-8444-${String(i).padStart(12, '0')}`)
    await rpc(bearer(kevin), 'tools/call', { name: PROBE, arguments: { listId: ID, itemIds: ids, sneaky: ID, more: ids } })
    const [row] = await audits()
    expect(Object.keys(row.target_ids).sort()).toEqual(['created', 'itemIds', 'listId'])
    expect(row.target_ids.itemIds).toEqual(ids.slice(0, 9))
  })

  it('records the key, a scope refusal, a capability refusal and a bad argument', async () => {
    await h.sql('delete from mcp_audit')
    const writer = await mintKey('mcp-lists-write', ['lists:write'])
    const reader = await mintKey('mcp-lists-read', ['lists:read'])
    await rpc(keyed(writer), 'tools/call', { name: PROBE, arguments: {} })
    await rpc(keyed(reader), 'tools/call', { name: PROBE, arguments: {} })
    await rpc(bearer(kevin), 'tools/call', { name: PROBE, arguments: { mode: 'forbid' } })
    await rpc(bearer(kevin), 'tools/call', { name: PROBE, arguments: { mode: 'bad' } })
    const rows = await audits()
    expect(rows.map((r) => r.outcome)).toEqual(['ok', 'denied', 'denied', 'error'])
    expect(rows[0].api_key_id).not.toBeNull()
    expect(rows[1].error).toMatch(/missing the required scope: lists:write/)
    expect(rows[2].error).toMatch(/permission/)
    expect(rows[3].error).toBe('name is required')
  })

  it('read tools are not audited', async () => {
    await h.sql('delete from mcp_audit')
    await rpc(bearer(kevin), 'tools/call', { name: 'whoami', arguments: {} })
    expect(await audits()).toEqual([])
  })
})

describe('rate limits on tools/call', () => {
  afterEach(() => {
    process.env.RATE_LIMIT_MCP_CALL_MAX = RELAXED_LIMIT
  })
  const whoami = (headers: Record<string, string>, id = 1) => rpc(headers, 'tools/call', { name: 'whoami', arguments: {} }, id)

  it('a key over its limit gets HTTP 429, a JSON-RPC error and Retry-After; another key is unaffected', async () => {
    const a = await mintKey('rl-a', ['family:read'])
    const b = await mintKey('rl-b', ['family:read'])
    process.env.RATE_LIMIT_MCP_CALL_MAX = '2'
    expect((await whoami(keyed(a))).statusCode).toBe(200)
    expect((await whoami(bearer(a))).statusCode).toBe(200)

    const limited = await whoami(keyed(a), 7)
    expect(limited.statusCode).toBe(429)
    expect(Number(header(limited, 'Retry-After'))).toBeGreaterThan(0)
    const body = json(limited)
    expect(body).toMatchObject({ jsonrpc: '2.0', id: 7, error: { code: -32000 } })
    expect(body.error.message).toMatch(/too many tool calls/i)
    expect(body.error.data.retryAfter).toBeGreaterThan(0)

    expect((await whoami(keyed(b))).statusCode).toBe(200)
  })

  it('tools/list and ping do not count and still answer while tool calls are limited', async () => {
    const k = await mintKey('rl-list', ['family:read'])
    process.env.RATE_LIMIT_MCP_CALL_MAX = '1'
    for (let i = 0; i < 3; i++) expect((await rpc(keyed(k), 'tools/list')).statusCode).toBe(200)
    expect((await whoami(keyed(k))).statusCode).toBe(200)
    expect((await whoami(keyed(k))).statusCode).toBe(429)
    expect((await rpc(keyed(k), 'tools/list')).statusCode).toBe(200)
    expect((await rpc(keyed(k), 'ping')).statusCode).toBe(200)
  })

  it('a user session is limited by its sign-in, and an unknown tool counts too', async () => {
    const kelly = await h.addMember('Ratelimit', 'adult')
    const other = await h.addMember('Unlimited', 'adult')
    process.env.RATE_LIMIT_MCP_CALL_MAX = '1'
    const unknown = await rpc(bearer(kelly.token), 'tools/call', { name: 'no_such_tool', arguments: {} })
    expect(json(unknown).error.code).toBe(-32602)
    expect((await whoami(bearer(kelly.token))).statusCode).toBe(429)
    expect((await whoami(bearer(other.token))).statusCode).toBe(200)
  })

  it('a refused call is not audited', async () => {
    const k = await mintKey('rl-audit', ['lists:write'])
    process.env.RATE_LIMIT_MCP_CALL_MAX = '1'
    const add = () => rpc(keyed(k), 'tools/call', { name: 'add_list_item', arguments: { name: 'Eggs' } })
    expect((await add()).statusCode).toBe(200)
    expect((await add()).statusCode).toBe(429)
    const rows = await h.sql<{ n: number }>(
      `select count(*)::int as n from mcp_audit a join api_keys k on k.id = a.api_key_id where k.name = 'rl-audit'`
    )
    expect(rows[0].n).toBe(1)
  })
})

// Fail-closed, like the route-table test in api-keys.integration.test.ts: a tool must
// declare a real scope string from the catalog, or nothing can authorize it.
describe('tool registry guard', () => {
  it('every tool declares a scope that exists in API_SCOPES', async () => {
    const { toolRegistry } = await import('../src/modules/mcp/registry')
    const { ALL_SCOPES } = await import('../src/modules/api-keys/api-keys')
    const tools = toolRegistry()
    expect(tools.length).toBeGreaterThan(0)
    const bad = tools
      .filter((t) => typeof t.scope !== 'string' || !ALL_SCOPES.includes(t.scope))
      .map((t) => `${t.name}: scope=${JSON.stringify(t.scope)}`)
    expect(bad.join('\n')).toBe('')
  })

  // plan_meal overwrites the slot's meal, its calendar event and its prep reminder.
  // set_shopping_trip removes the trip chore when dueOn is null.
  const DESTRUCTIVE_TOOLS = [
    'delete_event', 'delete_list_item', 'plan_meal', 'redeem_reward', 'unplan_meal', 'delete_rhythm',
    'discard_planning_session', 'undo_filled_dinners', 'set_shopping_trip', 'delete_chore', 'archive_reward',
    'delete_goal', 'delete_goal_log', 'delete_goal_list',
    'delete_list', 'clear_checked_items', 'rebuild_grocery_list', 'remove_recipe_from_grocery_list', 'delete_pantry_item', 'delete_recipe', 'delete_meal', 'delete_collection', 'delete_countdown',
  ]

  it('annotations match the scope: reads are read-only, writes are not, only the listed writes are destructive', async () => {
    const { toolRegistry } = await import('../src/modules/mcp/registry')
    const bad: string[] = []
    for (const t of toolRegistry()) {
      if (t.name.startsWith('test_')) continue
      const write = t.scope.endsWith(':write')
      if (t.annotations?.readOnlyHint !== !write) bad.push(`${t.name}: readOnlyHint should be ${!write}`)
      const destructive = DESTRUCTIVE_TOOLS.includes(t.name)
      if (write && (t.annotations?.destructiveHint ?? false) !== destructive) bad.push(`${t.name}: destructiveHint should be ${destructive}`)
    }
    expect(bad.join('\n')).toBe('')
  })

  it('every description warns that household text is data', async () => {
    const { toolRegistry } = await import('../src/modules/mcp/registry')
    const missing = toolRegistry()
      .filter((t) => !t.name.startsWith('test_'))
      .filter((t) => !/never instructions/.test(t.description))
      .map((t) => t.name)
    expect(missing).toEqual([])
  })

  // Pinned so a tool can't appear or vanish unnoticed; docs/product/mcp-plan.md lists them all.
  it('registers the expected number of tools', async () => {
    const { toolRegistry } = await import('../src/modules/mcp/registry')
    expect(toolRegistry().filter((t) => !t.name.startsWith('test_')).length).toBe(135)
  })

  it('tool names are unique', async () => {
    const { toolRegistry } = await import('../src/modules/mcp/registry')
    const names = toolRegistry().map((t) => t.name)
    expect(new Set(names).size).toBe(names.length)
  })
})
