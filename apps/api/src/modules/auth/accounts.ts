// Account/membership helpers (P2.2 of the multi-household identity refactor,
// docs/design/multi-household-identity.md §5.3). An `account` is the global human
// login (keyed by email); a `person` is that account's membership in one household.
// Password login authenticates the account, then these helpers enumerate its
// memberships and pick which household to land on.
import { query, withTransaction } from '../../platform/db'

export interface Membership {
  householdId: string
  householdName: string
  personId: string
  isAdmin: boolean
  memberType: string
}

// All of an account's memberships (one per household it belongs to), ordered by
// household name for a stable switcher.
export async function listMemberships(accountId: string): Promise<Membership[]> {
  const { rows } = await query<{
    household_id: string
    household_name: string
    person_id: string
    is_admin: boolean
    member_type: string
  }>(
    `select p.household_id, h.name as household_name, p.id as person_id, p.is_admin, p.member_type
       from persons p
       join households h on h.id = p.household_id and h.deleted_at is null
      where p.account_id = $1 and p.deleted_at is null
      order by h.name`,
    [accountId]
  )
  return rows.map((r) => ({
    householdId: r.household_id,
    householdName: r.household_name,
    personId: r.person_id,
    isAdmin: r.is_admin,
    memberType: r.member_type,
  }))
}

// Land the account on its last-active household if that membership still exists,
// else the first membership. Callers guarantee a non-empty membership list.
export async function pickActiveHousehold(
  accountId: string,
  memberships: Membership[]
): Promise<string> {
  const { rows } = await query<{ last_household_id: string | null }>(
    `select last_household_id from accounts where id = $1`,
    [accountId]
  )
  const last = rows[0]?.last_household_id
  if (last && memberships.some((m) => m.householdId === last)) return last
  return memberships[0].householdId
}

export async function setLastHousehold(accountId: string, householdId: string): Promise<void> {
  await query(`update accounts set last_household_id = $1 where id = $2`, [householdId, accountId])
}

// Active account for an email (case-insensitive). Null when none exists.
export async function findAccountByEmail(
  email: string
): Promise<{
  id: string
  email: string
  lastHouseholdId: string | null
  emailVerified: boolean
  hasPassword: boolean
  managedByHouseholdId: string | null
} | null> {
  const { rows } = await query<{
    id: string
    email: string
    last_household_id: string | null
    email_verified: boolean
    has_password: boolean
    managed_by_household_id: string | null
  }>(
    `select id, email, last_household_id, email_verified, password_hash is not null as has_password, managed_by_household_id
       from accounts
      where lower(email) = lower($1) and deleted_at is null limit 1`,
    [email]
  )
  const r = rows[0]
  return r
    ? {
        id: r.id,
        email: r.email,
        lastHouseholdId: r.last_household_id,
        emailVerified: r.email_verified,
        hasPassword: r.has_password,
        managedByHouseholdId: r.managed_by_household_id,
      }
    : null
}

// An unverified login is verified by the person's first SSO sign-in only when it is an
// email-only login a household gave out and still manages alone: nobody else can hold a
// password to it, so the IdP-verified email proves it is theirs.
export function ssoCanVerify(
  account: { emailVerified: boolean; hasPassword: boolean; managedByHouseholdId: string | null },
  memberships: Membership[]
): boolean {
  if (account.emailVerified) return true
  return (
    !account.hasPassword &&
    account.managedByHouseholdId !== null &&
    memberships.length === 1 &&
    memberships[0].householdId === account.managedByHouseholdId
  )
}

// SQL predicate (alias hi) for an invite that can still be accepted.
export const INVITE_PENDING = 'hi.accepted_at is null and hi.revoked_at is null and hi.expires_at > now()'

// Whether any household holds a live invite for this email. Email changes to such an
// address are refused, so a changed email can never be used to claim the invite.
export async function hasPendingInvite(email: string, client: { query: typeof query } = { query }): Promise<boolean> {
  const { rows } = await client.query(
    `select 1 from household_invites hi where lower(hi.email) = lower($1) and ${INVITE_PENDING} limit 1`,
    [email]
  )
  return rows.length > 0
}

// Return the id of an active SSO-only account for this email, creating one
// (password_hash = null) if none. Same select-for-update-in-a-txn pattern as
// ensureAccountForLogin to avoid racing the partial unique index. Does NOT set
// last_household_id — the membership creation / login picks it.
export async function ensureSsoAccount(email: string): Promise<string> {
  return withTransaction(async (client) => {
    const existing = await client.query<{ id: string }>(
      `select id from accounts where lower(email) = lower($1) and deleted_at is null for update`,
      [email]
    )
    let accountId: string
    if (existing.rows[0]) {
      accountId = existing.rows[0].id
    } else {
      const ins = await client.query<{ id: string }>(
        `insert into accounts (email, password_hash) values ($1, null) returning id`,
        [email]
      )
      accountId = ins.rows[0].id
    }
    return accountId
  })
}

// Backfill a legacy email-only person onto an account (only if not already linked).
export async function linkPersonAccount(personId: string, accountId: string): Promise<void> {
  await query(`update persons set account_id = $1 where id = $2 and account_id is null`, [accountId, personId])
}

// An account with no household (its last login was removed) gets back in only by an
// invite to its verified email. SSO has just proven the email, so it takes the earliest
// invite, as a brand-new SSO account does. A password sign-in accepts one only when the
// choice is obvious and harmless: exactly one live invite, and not an admin one.
export async function membershipsOrClaimInvite(
  account: { id: string; email: string; emailVerified: boolean },
  via: 'password' | 'sso'
): Promise<{ memberships: Membership[]; waiting: Array<{ isAdmin: boolean }> }> {
  const memberships = await listMemberships(account.id)
  if (memberships.length || !account.emailVerified) return { memberships, waiting: [] }
  const invites = await pendingInvitesForEmail(account.email)
  const pick = via === 'sso' ? invites[0] : invites.length === 1 && !invites[0].isAdmin ? invites[0] : undefined
  if (!pick) return { memberships, waiting: invites }
  await createMembershipFromInvite(account.id, account.email, pick)
  return { memberships: await listMemberships(account.id), waiting: [] }
}

export function noHouseholdMessage(emailVerified: boolean, waiting: Array<{ isAdmin: boolean }>): string {
  if (!emailVerified) {
    return "This login isn't part of any household, and its email has not been confirmed, so it can't join one by invite. Ask your server operator to add it with ./waffled admin add-member."
  }
  if (waiting.length > 1) {
    return `This login isn't part of any household and has ${waiting.length} invites waiting. Signing in can accept only one: ask the households to cancel all but one.`
  }
  if (waiting.length === 1) {
    return "This login isn't part of any household. Signing in can't accept an admin invite: ask the household to send a member invite instead, then make you an admin."
  }
  return "This login isn't part of any household. Ask a household admin to invite you as a member."
}

// Earliest pending (un-accepted, un-revoked) invite for an email, or null.
export async function firstPendingInviteForEmail(
  email: string
): Promise<{ id: string; householdId: string; memberType: string; isAdmin: boolean } | null> {
  const { rows } = await query<{ id: string; household_id: string; member_type: string; is_admin: boolean }>(
    `select id, household_id, member_type, is_admin from household_invites hi
      where lower(email) = lower($1) and ${INVITE_PENDING}
      order by created_at limit 1`,
    [email]
  )
  const r = rows[0]
  return r ? { id: r.id, householdId: r.household_id, memberType: r.member_type, isAdmin: r.is_admin } : null
}

// Create the membership for an accepted invite + mark it accepted, atomically.
// Idempotent: if the account is already an active member of the target household,
// just mark the invite accepted and return that person with created:false. Else
// derive a display name (the account's canonical person name, else the email
// local-part), insert the person, and return created:true.
export async function createMembershipFromInvite(
  accountId: string,
  accountEmail: string,
  invite: { id: string; householdId: string; memberType: string; isAdmin: boolean }
): Promise<{ personId: string; householdId: string; memberType: string; isAdmin: boolean; created: boolean }> {
  return withTransaction(async (client) => {
    const existing = await client.query<{ id: string; member_type: string; is_admin: boolean }>(
      `select id, member_type, is_admin from persons
        where household_id = $1 and account_id = $2 and deleted_at is null
        order by created_at limit 1`,
      [invite.householdId, accountId]
    )
    if (existing.rows[0]) {
      await client.query(`update household_invites set accepted_at = now() where id = $1`, [invite.id])
      const m = existing.rows[0]
      return { personId: m.id, householdId: invite.householdId, memberType: m.member_type, isAdmin: m.is_admin, created: false }
    }
    // A second household means the human now owns this login, not the household that made it.
    await client.query(`update accounts set managed_by_household_id = null where id = $1`, [accountId])
    const nameRow = await client.query<{ name: string }>(
      `select name from persons where account_id = $1 and deleted_at is null order by created_at limit 1`,
      [accountId]
    )
    const name = nameRow.rows[0]?.name ?? accountEmail.split('@')[0]
    const personRow = await client.query<{ id: string }>(
      `insert into persons (household_id, name, member_type, is_admin, account_id)
       values ($1, $2, $3, $4, $5) returning id`,
      [invite.householdId, name, invite.memberType, invite.isAdmin, accountId]
    )
    await client.query(`update household_invites set accepted_at = now() where id = $1`, [invite.id])
    return { personId: personRow.rows[0].id, householdId: invite.householdId, memberType: invite.memberType, isAdmin: invite.isAdmin, created: true }
  })
}

// Pending (un-accepted, un-revoked) invites for an email, enriched with the
// household name so callers (login response, GET /api/auth/invites) can render them.
export async function pendingInvitesForEmail(
  email: string
): Promise<Array<{ id: string; householdId: string; householdName: string; memberType: string; isAdmin: boolean }>> {
  const { rows } = await query<{
    id: string
    household_id: string
    household_name: string
    member_type: string
    is_admin: boolean
  }>(
    `select hi.id, hi.household_id, h.name as household_name, hi.member_type, hi.is_admin
       from household_invites hi join households h on h.id = hi.household_id
      where lower(hi.email) = lower($1) and ${INVITE_PENDING}
        and not exists (
          select 1 from accounts a where lower(a.email) = lower($1) and a.deleted_at is null and not a.email_verified
        )
      order by hi.created_at`,
    [email]
  )
  return rows.map((r) => ({
    id: r.id,
    householdId: r.household_id,
    householdName: r.household_name,
    memberType: r.member_type,
    isAdmin: r.is_admin,
  }))
}
