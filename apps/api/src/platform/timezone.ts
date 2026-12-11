// A timezone both the Node side (Intl) and Postgres (at time zone) accept. A household
// timezone feeds nearly every read, so one either side rejects breaks every screen.
import { query } from './db'

export async function isUsableTimezone(tz: unknown): Promise<boolean> {
  if (typeof tz !== 'string' || !tz.trim() || tz.length > 64) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    await query(`select now() at time zone $1`, [tz])
    return true
  } catch {
    return false
  }
}
