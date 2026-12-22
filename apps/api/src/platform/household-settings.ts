// The one reader of households.settings (a free-form jsonb bag owned section by
// section: modules, permissions, ai, pantry, weeklyPlanning, …).
import { query } from './db'
import type { Tenant } from '../modules/households/households'

export type HouseholdSettings = { [section: string]: unknown }

function asSettings(v: unknown): HouseholdSettings {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as HouseholdSettings) : {}
}

// Always fresh. Use this after writing settings, or where there is no request Tenant.
export async function readHouseholdSettings(householdId: string): Promise<HouseholdSettings> {
  const { rows } = await query<{ settings: unknown }>(`select settings from households where id = $1`, [householdId])
  return asSettings(rows[0]?.settings)
}

// Memoised on the request's Tenant, so the module guard, the capability check and the
// handler share one read. Route guards run before the handler, so the memo is never
// older than the request; a handler that writes settings re-reads with readHouseholdSettings.
const perRequest = new WeakMap<Tenant, Promise<HouseholdSettings>>()

export function getHouseholdSettings(tenant: Tenant): Promise<HouseholdSettings> {
  let p = perRequest.get(tenant)
  if (!p) {
    p = readHouseholdSettings(tenant.householdId)
    p.catch(() => perRequest.delete(tenant))
    perRequest.set(tenant, p)
  }
  return p
}
