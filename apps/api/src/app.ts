// The shared lambda-api app: one routes file, two entrypoints (server.ts, lambda.ts).
import { randomUUID } from 'node:crypto'
import { isUsableTimezone } from './platform/timezone'
import createAPI, { type Request, type Response, type NextFunction } from 'lambda-api'
import { config } from './platform/config'
import { requireAuth } from './platform/auth'
import { query } from './platform/db'
import { log } from './platform/logger'
import { version } from './platform/version'
import { recordHttpRequest } from './platform/telemetry'
import { sensitiveRouteRateLimit } from './platform/rate-limit'
import { clientErrorStatus } from './platform/http-error'
import { registerHealthRoutes } from './modules/health/health'
import { registerUpdateRoutes } from './modules/updates/updates'
import {
  resolveTenant,
  requireTenant,
  requireAdmin,
  requireInstallationOwner,
  getContext,
  createHouseholdForAccount,
  presentHousehold,
  presentPerson,
  isKioskSession,
  type Tenant,
} from './modules/households/households'
import { authenticateApiKey, enforceApiKeyScope, registerApiKeyRoutes } from './modules/api-keys/api-keys'
import { registerPersonRoutes, HEX_COLOR } from './modules/persons/persons'
import { registerListRoutes } from './modules/lists/lists.routes'
import { registerPantryRoutes } from './modules/pantry/pantry'
import { registerChoreRoutes } from './modules/chores/chores.routes'
import { registerRewardRoutes } from './modules/rewards/rewards'
import { registerCurrencyRoutes } from './modules/currencies/currencies'
import { registerMealRoutes } from './modules/meals/meals.routes'
import { registerCookbookRoutes } from './modules/cookbook/cookbook.routes'
import { registerEventRoutes } from './modules/events/events'
import { registerCountdownRoutes } from './modules/countdowns/countdowns'
import { registerFamilyNightRoutes } from './modules/familyNight/familyNight.routes'
import { registerWeeklyPlanningRoutes } from './modules/weeklyPlanning/weeklyPlanning.routes'
import { registerRhythmRoutes } from './modules/rhythms/rhythms.routes'
import { registerCalendarAiRoutes } from './modules/calendar/calendar-ai'
import { registerCalendarRoutes } from './modules/calendar/calendars'
import { registerCalendarSyncRoutes } from './modules/calendar/calendar-sync.routes'
import { registerIcsFeedRoutes } from './modules/calendar/ics-feeds'
import { registerGoalRoutes } from './modules/goals/goals.routes'
import { registerGoalCalendarRoutes } from './modules/goals/goal-calendar'
import { registerOverviewRoutes } from './modules/overview/overview'
import { registerPermissionRoutes } from './modules/permissions/permissions.routes'
import { resolveCapabilities } from './platform/permissions'
import { registerAuthRoutes } from './modules/auth/auth'
import { registerAccountRoutes } from './modules/account/account'
import { listMemberships, pendingInvitesForEmail } from './modules/auth/accounts'
import { registerInviteRoutes } from './modules/auth/invites'
import { registerOidcRoutes } from './modules/auth/oidc'
import { registerKioskRoutes } from './modules/kiosk/kiosk'
import { registerWaffledBiteRoutes } from './modules/waffledBites/waffledBites'
import { registerTodayLayoutRoutes } from './modules/layout/today-layout'
import { registerMobileTodayLayoutRoutes } from './modules/layout/mobile-today-layout'
import { registerPhotoRoutes } from './modules/photos/photos'
import { registerMediaRoutes } from './modules/media/media'
import { registerCaptureRoutes } from './modules/capture/capture'
import { registerWeatherRoutes } from './integrations/weather'
import { registerPowerSyncRoutes } from './modules/powersync/powersync'
import { registerPowerSyncCrudRoutes } from './modules/powersync/powersync-crud'
import { MCP_PATH, registerMcpRoutes } from './modules/mcp/mcp'
import { OAUTH_DISCOVERY_PATHS, registerOAuthMetadataRoutes, wwwAuthenticate } from './modules/oauth/metadata'
import { registerClientRoutes } from './modules/oauth/clients'
import { authenticateMcpGrant, claimsGrant, registerOAuthRoutes } from './modules/oauth/oauth'

const api = createAPI()

// Request context: tag every request with an id + start time, before the auth gate so even
// rejected (401/403) requests are logged. The matching `request` log line is emitted in
// api.finally() — lambda-api's next() isn't awaitable, so timing/status are captured there.
api.use((req: Request, _res: Response, next: NextFunction) => {
  const requestId = (req.headers['x-request-id'] as string) || randomUUID()
  ;(req as Request & { requestId?: string; startTime?: number }).requestId = requestId
  ;(req as Request & { startTime?: number }).startTime = Date.now()
  next()
})

// Bound credential guessing and expensive public flows BEFORE authentication so failed
// attempts consume quota too. Process-local on purpose: the bundled stack runs one API process.
api.use(sensitiveRouteRateLimit)

// Routes that skip auth. /api/auth/keys is the JWKS PowerSync fetches; the Google calendar
// callback arrives as a browser redirect (no Authorization header) and authenticates via its
// one-time OAuth state instead.
const PUBLIC_PATHS = new Set([
  '/healthz',
  '/api/auth/keys',
  '/auth/google/calendar/callback',
  // Microsoft's redirect likewise arrives with no Authorization header; the
  // one-time OAuth state row authenticates it (see calendars.ts).
  '/auth/microsoft/calendar/callback',
  // Built-in auth: setup/login/refresh/status run before a session exists.
  '/api/auth/status',
  '/api/auth/setup',
  '/api/auth/login',
  '/api/auth/refresh',
  '/api/auth/logout',
  // OIDC login dance runs before a session exists (admin config routes stay gated).
  '/api/auth/oidc/start',
  '/api/auth/oidc/callback',
  '/api/auth/oidc/exchange',
  // Kiosk pairing: both authenticate via a code/secret in the body, pre-session.
  '/api/kiosk/pair',
  '/api/kiosk/device/token',
  // Waffled-Bites pairing: same shape, pre-session.
  '/api/waffled-bites/pair',
  '/api/waffled-bites/device/token',
  // OAuth for MCP connectors: discovery, client registration and the token endpoint all
  // run before the connector holds a token. Consent (/api/oauth/authorize*) stays gated.
  ...OAUTH_DISCOVERY_PATHS,
  '/api/oauth/register',
  '/api/oauth/token',
])

// MCP clients configure one `Authorization` header, so /mcp also takes a key as a Bearer.
// Keys are `waffled_…` and never look like a JWT, so the two cannot be confused.
function apiKeyFrom(req: Request): string | null {
  const header = req.headers['x-api-key']
  if (typeof header === 'string' && header) return header
  if (req.path === MCP_PATH && req.auth?.type === 'Bearer' && req.auth.value?.startsWith('waffled_')) return req.auth.value
  return null
}

// Auth gate — authenticates every non-public route. An `x-api-key` header takes the API-key
// path: it resolves to the owning person and is scope-checked centrally here against a
// path-prefix catalog. Central because that is fail-closed by construction — a route absent
// from the catalog is 403, so a new route family cannot accidentally be key-reachable (see
// api-keys.ts). Otherwise the Bearer JWT is verified. Either failure throws AuthError.
api.use(async (req: Request, res: Response, next: NextFunction) => {
  if (req.method === 'OPTIONS' || PUBLIC_PATHS.has(req.path)) return next()
  const apiKey = apiKeyFrom(req)
  if (apiKey) {
    await authenticateApiKey(req, apiKey)
    enforceApiKeyScope(req)
    return next()
  }
  // A connector's grant token is accepted on /mcp alone. Anywhere else it falls to
  // requireAuth, whose audience check refuses it.
  if (req.path === MCP_PATH && req.auth?.type === 'Bearer' && req.auth.value && claimsGrant(req.auth.value)) {
    await authenticateMcpGrant(req, req.auth.value)
    return next()
  }
  await requireAuth(req)
  next()
})

// --- routes ---

// Liveness + a fast DB readiness ping + build info. Stays shallow: it backs the compose
// healthcheck, which only checks for HTTP 200, so a DB blip surfaces in the body's `db`
// field without flapping the container. The deep report is GET /api/health (admin).
api.get('/healthz', async () => {
  let db: 'up' | 'down' = 'up'
  try {
    await query('select 1')
  } catch {
    db = 'down'
  }
  return { ok: true, service: 'waffled-api', authMode: config.auth.mode, version, db }
})

// Who the token says you are (no DB).
api.get('/api/me', async (req: Request) => ({ sub: req.principal?.sub }))

// Your household + person, or { provisioned: false } if you haven't onboarded yet.
api.get('/api/household', async (req: Request) => {
  const tenant = (req as Request & { apiKeyTenant?: Tenant }).apiKeyTenant ?? (await resolveTenant(req.principal!))
  if (!tenant) return { provisioned: false }
  const { household, person } = await getContext(tenant)
  // Capabilities the client can gate UI on (admin ⇒ all; else per-role matrix).
  const capabilities = resolveCapabilities(person.member_type, person.is_admin, household.settings)
// The account's other memberships + pending invites drive the web household switcher /
// invite prompt on any page load. Account-less callers and kiosk profile sessions get empty arrays.
  const acct = await query<{ account_id: string | null; email: string | null }>(
    `select p.account_id, a.email from persons p left join accounts a on a.id = p.account_id and a.deleted_at is null where p.id = $1`,
    [tenant.personId]
  )
  const kiosk = isKioskSession(tenant)
  const accountId = kiosk ? null : (acct.rows[0]?.account_id ?? null)
  const accountEmail = kiosk ? null : (acct.rows[0]?.email ?? null)
  const memberships = accountId ? await listMemberships(accountId) : []
  const pendingInvites = accountEmail ? await pendingInvitesForEmail(accountEmail) : []
  return {
    provisioned: true,
    household: presentHousehold(household),
    person: { ...presentPerson(person), capabilities },
    memberships,
    pendingInvites,
  }
})

// Additional-household creation. The FIRST household comes from the first-run wizard
// (/api/auth/setup); here the installation owner spins up another (becoming its owner),
// linked to their existing account. A household admin is not enough: a new household is
// an instance-level change. Self-serve onboarding is deferred.
api.post('/api/households', async (req: Request, res: Response) => {
  const tenant = await requireTenant(req) // 401 (no token) / 403 (unprovisioned) from upstream/AuthError
  requireAdmin(tenant) // 403 if not admin
  await requireInstallationOwner(tenant)

  const body = (req.body ?? {}) as {
    name?: string
    timezone?: string
    person?: { name?: string; avatarEmoji?: string; colorHex?: string }
  }
  if (!body.name || !body.timezone || !body.person?.name) {
    return res
      .status(400)
      .json({ error: 'BadRequest', message: 'name, timezone, and person.name are required' })
  }
  if (body.person.colorHex != null && !HEX_COLOR.test(String(body.person.colorHex))) {
    return res.status(400).json({ error: 'BadRequest', message: 'person.colorHex must be a #RRGGBB hex color' })
  }
  if (!(await isUsableTimezone(body.timezone))) {
    return res.status(400).json({ error: 'BadRequest', message: 'timezone must be an IANA timezone such as America/Chicago' })
  }

  const ar = await query<{ account_id: string | null }>(
    `select account_id from persons where id = $1`,
    [tenant.personId]
  )
  const accountId = ar.rows[0]?.account_id
  if (!accountId) {
    return res.status(403).json({ error: 'Forbidden', message: 'This session has no account.' })
  }

  const { household, person } = await createHouseholdForAccount(accountId, {
    householdName: body.name,
    timezone: body.timezone,
    person: {
      name: body.person.name,
      avatarEmoji: body.person.avatarEmoji ?? null,
      colorHex: body.person.colorHex ?? null,
    },
  })
  return res
    .status(201)
    .json({ household: presentHousehold(household), person: presentPerson(person) })
})

registerPersonRoutes(api)

registerListRoutes(api)

// Pantry (/api/pantry…) — optional module, gated per household
registerPantryRoutes(api)

registerChoreRoutes(api)

registerRewardRoutes(api)

registerCurrencyRoutes(api)

registerMealRoutes(api)
registerCookbookRoutes(api)

registerEventRoutes(api)

// Countdowns (/api/countdowns…) — core Calendar feature, not a gated module
registerCountdownRoutes(api)

// Family Night (/api/family-night…) — optional module
registerFamilyNightRoutes(api)
registerWeeklyPlanningRoutes(api)

// Rhythms (/api/rhythms…) — optional module
registerRhythmRoutes(api)

registerCalendarAiRoutes(api)

registerCalendarRoutes(api)

registerCalendarSyncRoutes(api)

// ICS feed subscriptions (/api/calendar/feeds…) — read-only URL calendars
registerIcsFeedRoutes(api)

registerGoalRoutes(api)

registerGoalCalendarRoutes(api)

registerAuthRoutes(api)
registerAccountRoutes(api)
registerInviteRoutes(api)
registerOidcRoutes(api)

registerKioskRoutes(api)

registerWaffledBiteRoutes(api)

registerOverviewRoutes(api)

// Role capability matrix (/api/permissions) — admin reads/edits chore+reward gates
registerPermissionRoutes(api)

// Today dashboard card layout (/api/today-layout) — family default + user override
registerTodayLayoutRoutes(api)
// Mobile Today card layout (/api/today-layout/mobile) — phone-specific config
registerMobileTodayLayoutRoutes(api)

registerPhotoRoutes(api)

registerMediaRoutes(api)

registerCaptureRoutes(api)

registerWeatherRoutes(api)

registerPowerSyncRoutes(api)

registerPowerSyncCrudRoutes(api)

// Per-user API keys (/api/api-keys…) — mint/list/revoke; the keys themselves auth
// via the x-api-key header in the gate above.
registerApiKeyRoutes(api)

registerHealthRoutes(api)

registerUpdateRoutes(api)

// MCP endpoint for AI agents (/mcp) — see docs/product/mcp-plan.md.
registerMcpRoutes(api)
// OAuth 2.1 for MCP connectors: discovery, registration, consent, tokens, Connected apps.
registerOAuthMetadataRoutes(api)
registerClientRoutes(api)
registerOAuthRoutes(api)

// One structured access-log line per request, after the response is sent. status & duration
// are read here because lambda-api's next() doesn't return a promise.
api.finally((req: Request, res: Response) => {
  const r = req as Request & { requestId?: string; startTime?: number; tenantHouseholdId?: string }
  const status = (res as Response & { _statusCode?: number })._statusCode
  log.info('request', {
    requestId: r.requestId,
    method: req.method,
    path: req.path,
    status,
    durationMs: r.startTime ? Date.now() - r.startTime : undefined,
    householdId: r.tenantHouseholdId,
  })
  recordHttpRequest({ method: req.method, status }) // OTEL counter (no-op when off)
})

// Error handler — lambda-api treats a 4-arg middleware as the error sink.
api.use(
  (err: Error & { statusCode?: number; details?: Record<string, unknown> }, req: Request, res: Response, _next: NextFunction) => {
    const clientStatus = clientErrorStatus(err)
    const { statusCode } = err
    const status = clientStatus ?? (statusCode && Number.isInteger(statusCode) && statusCode >= 500 && statusCode < 600 ? statusCode : 500)
    // Every 401 from /mcp tells the client where to sign in (RFC 9728 §5.1).
    if (status === 401 && req.path === MCP_PATH) {
      res.header('WWW-Authenticate', wwwAuthenticate(req, !!req.auth?.value))
    }
    // A 5xx body names no table, column or library (security L-01): the detail goes to the
    // log, and the request id lets an operator find it there.
    if (status >= 500) {
      const requestId = (req as Request & { requestId?: string }).requestId
      log.error('unhandled', { err, requestId })
      res.status(status).json({ error: 'InternalError', message: 'Something went wrong on the server.', requestId })
      return
    }
    res.status(status).json({ ...(clientStatus != null ? err.details : undefined), error: err.name || 'Error', message: err.message })
  }
)

export default api
