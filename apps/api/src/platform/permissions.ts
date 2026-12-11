// Role-based capability model, replacing the binary is_admin gate for chores and rewards with a
// per-role matrix in households.settings.permissions. Admins always have every capability; the
// matrix only governs non-admin members. The defaults are conservative: only adults
// manage/approve out of the box.
import { AuthError } from './auth'
import type { Tenant } from '../modules/households/households'
import { getHouseholdSettings } from './household-settings'

// `planning.manage` is the odd one out: it does not gate RUNNING a weekly planning session —
// anybody in the household can — only the household-wide choices the session offers, currently
// which of your lists its first step asks about. `ai.connect` gates approving an MCP connector
// (OAuth grant); it is re-checked on every refresh and every /mcp call, not only at consent.
export type Capability = 'chore.manage' | 'chore.approve' | 'reward.manage' | 'reward.approve' | 'reward.grant' | 'goal.manage' | 'planning.manage' | 'ai.connect'
export const CAPABILITIES: Capability[] = ['chore.manage', 'chore.approve', 'reward.manage', 'reward.approve', 'reward.grant', 'goal.manage', 'planning.manage', 'ai.connect']

export type MemberRole = 'adult' | 'teen' | 'kid'
export const ROLES: MemberRole[] = ['adult', 'teen', 'kid']

// adult = full rights; teen/kid = nothing until an admin grants it.
export const DEFAULT_PERMISSIONS: Record<MemberRole, Record<Capability, boolean>> = {
  adult: { 'chore.manage': true, 'chore.approve': true, 'reward.manage': true, 'reward.approve': true, 'reward.grant': true, 'goal.manage': true, 'planning.manage': true, 'ai.connect': true },
  teen: { 'chore.manage': false, 'chore.approve': false, 'reward.manage': false, 'reward.approve': false, 'reward.grant': false, 'goal.manage': false, 'planning.manage': false, 'ai.connect': false },
  kid: { 'chore.manage': false, 'chore.approve': false, 'reward.manage': false, 'reward.approve': false, 'reward.grant': false, 'goal.manage': false, 'planning.manage': false, 'ai.connect': false },
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

// Deep-merge stored settings.permissions over the defaults, cell by cell. Unknown
// roles/capabilities and non-boolean values are ignored, so the result is always a complete,
// well-typed matrix regardless of what junk is on file.
export function getPermissions(settings: unknown): Record<MemberRole, Record<Capability, boolean>> {
  const out: Record<MemberRole, Record<Capability, boolean>> = {
    adult: { ...DEFAULT_PERMISSIONS.adult },
    teen: { ...DEFAULT_PERMISSIONS.teen },
    kid: { ...DEFAULT_PERMISSIONS.kid },
  }
  const stored = isObject(settings) ? settings.permissions : undefined
  if (!isObject(stored)) return out
  for (const role of ROLES) {
    const row = stored[role]
    if (!isObject(row)) continue
    for (const cap of CAPABILITIES) {
      if (typeof row[cap] === 'boolean') out[role][cap] = row[cap] as boolean
    }
  }
  return out
}

function asRole(memberType: string): MemberRole | null {
  return (ROLES as string[]).includes(memberType) ? (memberType as MemberRole) : null
}

// Admin ⇒ always allowed. Otherwise look up the role's cell; an unknown role has none.
export function can(memberType: string, isAdmin: boolean, cap: Capability, settings: unknown): boolean {
  if (isAdmin) return true
  const role = asRole(memberType)
  if (!role) return false
  return getPermissions(settings)[role][cap]
}

// The full list of capabilities a person holds (admin ⇒ all). Powers the `capabilities` field on
// /api/household so clients can gate UI without guessing.
export function resolveCapabilities(memberType: string, isAdmin: boolean, settings: unknown): Capability[] {
  if (isAdmin) return [...CAPABILITIES]
  const role = asRole(memberType)
  if (!role) return []
  const perms = getPermissions(settings)[role]
  return CAPABILITIES.filter((cap) => perms[cap])
}

// Acting on yourself is yours to decide; acting on ANOTHER member needs a capability.
// That rule is the whole of the reward-redeem / currency-convert / chore-reassign gate,
// and writing it inline is how it gets forgotten: the capture bar reached the same
// redeem service without it, so a kid could spend a sibling's balance by naming them.
// `actingPersonId` is explicit because callers hold it differently — a route has
// `tenant.personId`, a capture resolver has `ctx.personId`.
export async function assertSelfOrCapability(
  tenant: Tenant,
  actingPersonId: string,
  targetPersonId: string,
  cap: Capability
): Promise<void> {
  if (targetPersonId === actingPersonId) return
  await requireCapability(tenant, cap)
}

// The role model's "adult": an adult member. Teens and kids are both "kids" for the rules below.
export function isAdultMember(tenant: Tenant): boolean {
  return tenant.memberType === 'adult'
}

// Acting for yourself, or as an adult, is allowed; a kid or teen acting for someone else
// needs `cap` (e.g. setting a sibling's "saving toward" needs reward.manage).
export async function assertSelfAdultOrCapability(tenant: Tenant, targetPersonId: string, cap: Capability): Promise<void> {
  if (targetPersonId === tenant.personId || isAdultMember(tenant)) return
  await requireCapability(tenant, cap)
}

// A kid or teen never approves or awards to themselves, even when granted the capability.
export function assertNotSelfDealing(tenant: Tenant, targetPersonId: string, what: string): void {
  if (targetPersonId === tenant.personId && !isAdultMember(tenant)) {
    throw new AuthError(`You do not have permission to ${what} yourself`, 403)
  }
}

// Route guard: admins pass immediately; everyone else is checked against the household's stored
// matrix for their member_type. Throws 403 on a miss.
export async function requireCapability(tenant: Tenant, cap: Capability): Promise<void> {
  if (tenant.isAdmin) return
  if (!can(tenant.memberType, tenant.isAdmin, cap, await getHouseholdSettings(tenant))) {
    throw new AuthError('You do not have permission to do this', 403)
  }
}
