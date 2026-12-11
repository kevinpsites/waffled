// A named IANA zone that both Node (Intl) and Postgres know. A household timezone feeds
// nearly every read, so one either side rejects breaks every screen. Offsets ('+05:00',
// 'UTC+3') and abbreviations ('PST') are refused: the two sides read their signs
// differently, or Intl doesn't take them at all.
import { query } from './db'

export async function isUsableTimezone(tz: unknown): Promise<boolean> {
  if (typeof tz !== 'string' || !/^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)*$/.test(tz) || tz.length > 64) return false
  if (tz !== 'UTC' && !tz.includes('/')) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
  } catch {
    return false
  }
  const { rowCount } = await query(`select 1 from pg_timezone_names where name = $1`, [tz])
  return !!rowCount
}
