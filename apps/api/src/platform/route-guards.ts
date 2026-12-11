// Composable per-route auth guards. These WRAP a handler rather than chaining as lambda-api
// middleware, which does support both `api.use(path, mw)` and `api.get(path, mw, handler)`.
// That is a PREFERENCE, not a constraint: the wrapper just passes the tenant as a typed
// first argument, so no call site needs a cast. Thrown AuthErrors flow to the 4-arg error
// handler in app.ts unchanged — these wrappers add no try/catch.
//
// Routes that don't fit the common shape (public, device-token, dual self-or-admin, or
// conditional carve-outs) stay hand-written and call `requireCapability` inline.
import type { Request, Response } from 'lambda-api'
import { requireTenant, requireAdmin, type Tenant } from '../modules/households/households'
import { requireCapability, type Capability } from './permissions'
import { AuthError } from './auth'
import { moduleEnabled, rewardsEnabled, type ModuleKey } from './modules'
import { getHouseholdSettings } from './household-settings'

// A guarded handler receives the resolved tenant first, then the usual req/res. Return
// contract is lambda-api's: return a value (auto-JSON) or drive res.* yourself.
export type TenantHandler = (tenant: Tenant, req: Request, res: Response) => unknown | Promise<unknown>

// Stash the household id on the request so the request logger can attribute a line to it.
function attach(req: Request, tenant: Tenant): void {
  ;(req as Request & { tenantHouseholdId?: string }).tenantHouseholdId = tenant.householdId
}

// One check run against the resolved tenant; throws an AuthError to refuse.
export type Guard = (tenant: Tenant) => void | Promise<void>

export const admin: Guard = (tenant) => requireAdmin(tenant)
export const cap = (c: Capability): Guard => (tenant) => requireCapability(tenant, c)
export const moduleOn = (key: ModuleKey): Guard => (tenant) => requireModule(tenant, key)

// Resolve the tenant, run the guards in order, then the handler:
//   guarded(moduleOn('meals'), cap('meal.manage'))(handler)
export function guarded(...guards: Guard[]) {
  return (handler: TenantHandler) => async (req: Request, res: Response) => {
    const tenant = await requireTenant(req)
    attach(req, tenant)
    for (const guard of guards) await guard(tenant)
    return handler(tenant, req, res)
  }
}

// Any signed-in member of a household. (~85 routes.)
export const tenantRoute = guarded()

// Admin-only mutations. (~30 routes.)
export const adminRoute = guarded(admin)

// Gated by a specific capability (admin always passes): `capRoute('chore.manage', (tenant) => …)`.
export function capRoute(c: Capability, handler: TenantHandler) {
  return guarded(cap(c))(handler)
}

// 403 unless the household has the given optional module enabled. Checked BEFORE
// admin/capability, so a disabled module reads as "module off" regardless of role.
export async function requireModule(tenant: Tenant, key: ModuleKey): Promise<void> {
  if (!moduleEnabled(await getHouseholdSettings(tenant), key)) throw new AuthError(`The ${key} module is not enabled`, 403)
}

// A whole route file gates itself on a module by swapping its guard import for one call:
//   const { tenantRoute, adminRoute, capRoute } = moduleRoutes('meals')
export function moduleRoutes(key: ModuleKey) {
  return scopedRoutes(moduleOn(key))
}

// Rewards isn't a module of its own — it's the spend half of the chores economy, so its
// routes require chores enabled AND the sub-flag on.
const rewardsOn: Guard = async (tenant) => {
  const settings = await getHouseholdSettings(tenant)
  if (!moduleEnabled(settings, 'chores')) throw new AuthError('The chores module is not enabled', 403)
  if (!rewardsEnabled(settings)) throw new AuthError('Rewards are turned off', 403)
}

export function rewardsRoutes() {
  return scopedRoutes(rewardsOn)
}

function scopedRoutes(scope: Guard) {
  return {
    tenantRoute: guarded(scope),
    adminRoute: guarded(scope, admin),
    capRoute: (c: Capability, handler: TenantHandler) => guarded(scope, cap(c))(handler),
  }
}
