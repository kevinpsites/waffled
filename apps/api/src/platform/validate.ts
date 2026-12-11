// Shared input validators for routes, services and MCP tools.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v)
}

// A real calendar day: shape, then a round trip (JS rolls Feb 31 into March, and
// Postgres rejects it with a 500-producing range error).
export function isIsoDate(v: unknown): v is string {
  if (typeof v !== 'string' || !DATE_RE.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

// A string over `max` characters (non-strings pass; type checks are the caller's).
export function tooLong(v: unknown, max: number): boolean {
  return typeof v === 'string' && v.length > max
}

// An array over `max` items (non-arrays pass).
export function tooMany(v: unknown, max: number): boolean {
  return Array.isArray(v) && v.length > max
}

// Whole days between two YYYY-MM-DD dates (b - a).
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
}
