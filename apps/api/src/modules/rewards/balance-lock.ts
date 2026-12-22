// Every spend reads a balance and then writes a debit. Two spends of the same balance at once
// (two approvals, or an approval and a conversion) would both see the old balance. This lock,
// taken before the read, serializes them; it is released when the transaction ends.
import type { PoolClient } from 'pg'

export async function lockBalance(client: PoolClient, householdId: string, personId: string, currency: string): Promise<void> {
  await client.query(`select pg_advisory_xact_lock(hashtext($1))`, [`balance:${householdId}:${personId}:${currency}`])
}
