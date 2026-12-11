// Pure RRULE expansion — the heart of recurring events. Given a Waffled-native master
// (its rrule/rdate/exdate + timezone) and its per-occurrence overrides, expand the
// series into concrete occurrences within a bounded window. No DB, no I/O — fully
// unit-testable. The expansion.service.ts worker calls this and persists the result
// into event_occurrences; clients never run this.
//
// DST correctness: we expand in the event's IANA timezone using the classic
// "floating then localize" technique. rrule.js works in a tz-naive (UTC-encoded
// wall-clock) domain; we (1) encode the master's local wall time as a floating
// Date, (2) let rrule walk the pattern, (3) re-localize each result back to an
// absolute instant in the master tz via luxon. So "9am daily" stays 9am local
// across a DST change instead of drifting an hour.
import { RRule } from 'rrule'
import { DateTime } from 'luxon'

export interface MasterEvent {
  rrule: string // the RRULE (with or without a leading "RRULE:")
  startsAt: Date // absolute instant of the first occurrence
  endsAt?: Date | null // absolute instant; defines the per-occurrence duration
  timezone: string // IANA, e.g. "America/Chicago"
  allDay?: boolean
  rdate?: Date[] | null // extra one-off occurrence instants
  exdate?: Date[] | null // cancelled occurrence instants (match the original start)
  recurrenceEndAt?: Date | null // hard stop; null = open-ended (bounded by the window)
  personId?: string | null
  title?: string | null
  location?: string | null
}

export interface OverrideRow {
  id: string
  originalStart: Date // which occurrence this overrides (the rule-generated slot)
  isCancelled: boolean
  startsAt?: Date | null // null → inherit the rule-generated start
  endsAt?: Date | null
  title?: string | null
  location?: string | null
}

export interface Occurrence {
  originalStart: Date // stable identity (the rule slot), even if moved by an override
  startsAt: Date // effective start
  endsAt: Date | null
  allDay: boolean
  personId: string | null
  title: string | null
  location: string | null
  overrideId: string | null
}

// Safety rails (security M-01). Expansion stops at MAX_OCCURRENCES instead of
// materialising the window first. rrule.js walks every period from DTSTART until it
// passes the window, and on to year 9999 when nothing matches, so: open-ended rules start
// the walk just before the window (fastForward), and rules that are sub-hourly or match
// rarely or never (unsafeReason) are refused on write and expand to nothing if stored.
export const MAX_OCCURRENCES = 2000
const MAX_COUNT = 1000
const MAX_INTERVAL = 1000
const TOO_FREQUENT = new Set<number>([RRule.SECONDLY, RRule.MINUTELY])
const INVALID_RRULE = 'rrule is not a valid RFC5545 recurrence rule'
// BYMINUTE/BYSECOND lists multiply slots within each hour; 4 keeps the floor at quarter-hourly.
const MAX_SLOTS_PER_HOUR = 4

type RuleOpts = ReturnType<typeof RRule.parseString>
const listSize = (v: number | number[] | null | undefined) => (Array.isArray(v) ? v.length : 1)
const present = (v: unknown) => v != null && !(Array.isArray(v) && v.length === 0)
const SUB_DAILY_OR_DAILY = new Set<number>([RRule.HOURLY, RRule.DAILY, RRule.WEEKLY])
const DAY_MS = 86_400_000

// Matching days in one 400-year Gregorian cycle for a rule's day filters (BYMONTH,
// BYMONTHDAY, BYYEARDAY, BYWEEKNO, BYDAY), counted as a YEARLY rule so the count costs
// 400 periods however rare the match. Capped at DENSITY_CAP; null when unfiltered.
const DENSITY_CAP = 60_000
const dayDensityCache = new Map<string, number>()
function matchingDaysPer400Years(opts: RuleOpts, onlyWeekday?: number): number | null {
  const filters = {
    bymonth: opts.bymonth ?? null,
    bymonthday: opts.bymonthday ?? null,
    byyearday: opts.byyearday ?? null,
    byweekno: opts.byweekno ?? null,
    byweekday: onlyWeekday != null
      ? [onlyWeekday]
      : present(opts.byweekday)
        ? ([] as unknown[]).concat(opts.byweekday).map((w) => (typeof w === 'number' ? w : (w as { weekday: number }).weekday))
        : null,
  }
  if (!Object.values(filters).some(present)) return null
  const key = JSON.stringify(filters)
  const cached = dayDensityCache.get(key)
  if (cached !== undefined) return cached
  // With only BYMONTH, a YEARLY rule would default to DTSTART's day of month; name
  // every weekday so the probe counts each day of those months.
  const dayLevel = [filters.bymonthday, filters.byyearday, filters.byweekno, filters.byweekday].some(present)
  const from = new Date(Date.UTC(2000, 0, 1))
  const probe = new RRule({
    freq: RRule.YEARLY, dtstart: from, wkst: opts.wkst, ...filters,
    byweekday: dayLevel ? filters.byweekday : [0, 1, 2, 3, 4, 5, 6],
  })
  const n = probe.between(from, new Date(Date.UTC(2400, 0, 1)), true, (_d, i) => i < DENSITY_CAP).length
  if (dayDensityCache.size > 1000) dayDensityCache.clear()
  dayDensityCache.set(key, n)
  return n
}

// A COUNT rule can't be fast-forwarded: rrule.js walks from DTSTART until COUNT matches.
// Estimated cost = periods stepped through + slots produced. New rules must stay under
// MAX_COUNT_WALK (~0.1s); a stored one over COUNT_WALK_BACKSTOP expands to nothing.
const PERIODS_PER_DAY: Record<number, number> = { [RRule.HOURLY]: 24, [RRule.DAILY]: 1, [RRule.WEEKLY]: 1 / 7 }
const MAX_COUNT_WALK = 100_000
const COUNT_WALK_BACKSTOP = 1_000_000
const DAYS_PER_400_YEARS = 146_097
// rrule.js pins a WEEKLY rule to DTSTART's weekday when it names no BYDAY, BYMONTHDAY,
// BYYEARDAY or BYWEEKNO. On write that weekday is unknown, so the density is taken as a
// seventh; on expand it is exact.
const pinnedToStartWeekday = (opts: RuleOpts) =>
  opts.freq === RRule.WEEKLY && ![opts.byweekday, opts.bymonthday, opts.byyearday, opts.byweekno].some(present)
function effectiveDays(opts: RuleOpts): number | null {
  const pinned = pinnedToStartWeekday(opts)
  if (pinned && opts.dtstart) return matchingDaysPer400Years(opts, (opts.dtstart.getUTCDay() + 6) % 7)
  const days = matchingDaysPer400Years(opts)
  return days != null && pinned ? days / 7 : days
}
function slotsPerPeriod(opts: RuleOpts): number {
  const perDay = listSize(opts.byhour) * listSize(opts.byminute) * listSize(opts.bysecond)
  if (opts.freq === RRule.HOURLY) return listSize(opts.byminute) * listSize(opts.bysecond)
  if (opts.freq === RRule.WEEKLY) {
    // A 7-day week holds at most one of each listed month day or year day.
    const listed = [opts.bymonthday, opts.byyearday].filter(present).map((v) => listSize(v as number[]))
    const days = present(opts.byweekday) ? listSize(opts.byweekday as number[]) : pinnedToStartWeekday(opts) ? 1 : Math.min(7, ...listed)
    return days * perDay
  }
  return perDay
}
// Periods and slots rrule.js goes through between DTSTART and the window's end.
function windowWalk(opts: RuleOpts, windowEnd?: Date): number {
  if (!windowEnd || !opts.dtstart || opts.freq == null) return Infinity
  const periodMs = (PERIODS_PER_DAY[opts.freq] ? DAY_MS / PERIODS_PER_DAY[opts.freq] : 0)
  if (!periodMs) return 0
  const periods = Math.max(0, (windowEnd.getTime() - opts.dtstart.getTime()) / (periodMs * (opts.interval ?? 1)))
  return periods * (1 + slotsPerPeriod(opts))
}
function countWalk(opts: RuleOpts): number {
  if (opts.count == null || opts.freq == null || !SUB_DAILY_OR_DAILY.has(opts.freq)) return 0
  const days = effectiveDays(opts)
  if (days === 0) return Infinity
  const daysPerMatchingDay = days == null ? 1 : DAYS_PER_400_YEARS / days
  const hoursPerDay = opts.freq === RRule.HOURLY && !present(opts.byhour) ? 24 : listSize(opts.byhour)
  const slotsPerMatchingDay = hoursPerDay * listSize(opts.byminute) * listSize(opts.bysecond)
  return (opts.count / slotsPerMatchingDay) * daysPerMatchingDay * PERIODS_PER_DAY[opts.freq] + opts.count
}

// Why a NEW rule is refused: anything rrule.js would walk for long. Stored rules only get
// the narrower expand-time check (neverMatches), so a series saved before keeps working.
function unsafeReason(opts: RuleOpts): string | null {
  if (opts.freq == null) return INVALID_RRULE
  if (TOO_FREQUENT.has(opts.freq) || listSize(opts.byminute) * listSize(opts.bysecond) > MAX_SLOTS_PER_HOUR) {
    return 'rrule repeats too often; at most hourly, or 4 times an hour with BYMINUTE'
  }
  if (!SUB_DAILY_OR_DAILY.has(opts.freq)) return null
  const interval = opts.interval ?? 1
  if (present(opts.bysetpos)) return 'rrule BYSETPOS is only supported with FREQ=MONTHLY or FREQ=YEARLY'
  const dayFiltered = [opts.bymonth, opts.bymonthday, opts.byyearday, opts.byweekno, opts.byweekday].some(present)
  if (opts.freq === RRule.HOURLY && interval > 1 && (present(opts.byhour) || dayFiltered)) {
    return 'an hourly rrule with BYHOUR or day filters must use INTERVAL=1'
  }
  if (opts.freq === RRule.DAILY && interval % 7 === 0 && present(opts.byweekday)) {
    return 'a daily rrule with BYDAY needs an INTERVAL that is not a multiple of 7; use FREQ=WEEKLY'
  }
  const days = effectiveDays(opts)
  if (days != null && days < 400) return 'rrule matches less than once a year; use FREQ=YEARLY for rare dates'
  if (countWalk(opts) > MAX_COUNT_WALK) return 'rrule COUNT is too large for how rarely the rule matches; lower COUNT or use UNTIL'
  return null
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))
const weekdayOf = (w: unknown) => (typeof w === 'number' ? w : (w as { weekday: number }).weekday)

// What expansion refuses: sub-hourly rules (the M-01 floor), a nonsense INTERVAL, rules
// that provably never match from this DTSTART, and stored COUNT rules too long to walk.
// rrule.js would walk the never-matching ones to year 9999 to return nothing. Anything
// else that matches at all finds its next match within one 400-year cycle.
function neverMatches(opts: RuleOpts, windowEnd?: Date): boolean {
  if (opts.freq == null || TOO_FREQUENT.has(opts.freq)) return true
  const interval = opts.interval ?? 1
  if (interval < 1) return true
  if (!SUB_DAILY_OR_DAILY.has(opts.freq)) return false
  if (present(opts.bysetpos)) {
    const positions = ([] as number[]).concat(opts.bysetpos as number | number[])
    if (positions.every((pos) => Math.abs(pos) > slotsPerPeriod(opts))) return true
  }
  if (opts.dtstart && !reachesHourAndWeekday(opts, opts.dtstart, interval)) return true
  if (effectiveDays(opts) === 0) return true
  return opts.count != null && Math.min(countWalk(opts), windowWalk(opts, windowEnd)) > COUNT_WALK_BACKSTOP
}

// Stepping by INTERVAL hours (or days) from DTSTART only reaches some (hour, weekday)
// pairs; the pattern repeats within a week, so try one week's worth of steps.
function reachesHourAndWeekday(opts: RuleOpts, start: Date, interval: number): boolean {
  const wantHours = present(opts.byhour) ? new Set(([] as number[]).concat(opts.byhour as number | number[])) : null
  const wantDays = present(opts.byweekday) ? new Set(([] as unknown[]).concat(opts.byweekday).map(weekdayOf)) : null
  const stepHours = opts.freq === RRule.HOURLY ? interval : opts.freq === RRule.DAILY ? interval * 24 : 0
  if (!stepHours || (!wantDays && (!wantHours || opts.freq !== RRule.HOURLY))) return true
  const week = 168
  const t0 = ((start.getUTCDay() + 6) % 7) * 24 + start.getUTCHours()
  for (let k = 0; k < week / gcd(stepHours % week || week, week); k++) {
    const t = (t0 + k * stepHours) % week
    const hourOk = opts.freq !== RRule.HOURLY || !wantHours || wantHours.has(t % 24)
    if (hourOk && (!wantDays || wantDays.has(Math.floor(t / 24)))) return true
  }
  return false
}

// Move an open-ended rule's DTSTART forward by whole periods to just before `before`.
// The occurrences from there on are identical: hours, days and weeks are fixed lengths
// in the floating domain, and the Gregorian calendar repeats exactly every 400 years.
// COUNT rules can't move (they count from DTSTART); COUNT <= 1000 bounds them instead.
function fastForward(opts: RuleOpts, before: Date): void {
  const start = opts.dtstart
  const interval = opts.interval ?? 1
  if (!start || opts.count != null || start >= before || interval < 1) return
  const stepMs =
    opts.freq === RRule.HOURLY ? 3_600_000 * interval
    : opts.freq === RRule.DAILY ? DAY_MS * interval
    : opts.freq === RRule.WEEKLY ? 7 * DAY_MS * interval
    : 0
  if (stepMs) {
    const steps = Math.floor((before.getTime() - start.getTime()) / stepMs) - 1
    if (steps > 0) opts.dtstart = new Date(start.getTime() + steps * stepMs)
    return
  }
  const cycleYears = 400 * interval
  const cycles = Math.floor((before.getUTCFullYear() - start.getUTCFullYear()) / cycleYears) - 1
  if (cycles > 0) {
    const moved = new Date(start)
    moved.setUTCFullYear(start.getUTCFullYear() + cycles * cycleYears)
    opts.dtstart = moved
  }
}

const stripPrefix = (rrule: string) => rrule.replace(/^RRULE:/i, '').trim()
const underCap = (_d: Date, i: number) => i < MAX_OCCURRENCES

// Absolute instant → floating Date (UTC fields hold the local wall-clock in tz).
function toFloating(instant: Date, tz: string): Date {
  const dt = DateTime.fromJSDate(instant, { zone: tz })
  const floating = new Date(Date.UTC(2000, dt.month - 1, dt.day, dt.hour, dt.minute, dt.second))
  floating.setUTCFullYear(dt.year) // Date.UTC reads years 0-99 as 1900-1999
  return floating
}

// Floating Date → absolute instant (read the UTC fields as wall-clock in tz).
function fromFloating(floating: Date, tz: string): Date {
  return DateTime.fromObject(
    {
      year: floating.getUTCFullYear(),
      month: floating.getUTCMonth() + 1,
      day: floating.getUTCDate(),
      hour: floating.getUTCHours(),
      minute: floating.getUTCMinutes(),
      second: floating.getUTCSeconds(),
    },
    { zone: tz },
  ).toJSDate()
}

function localDayKey(instant: Date, tz: string): string {
  return DateTime.fromJSDate(instant, { zone: tz }).toISODate() ?? ''
}

/**
 * Expand a recurring master into occurrences whose start falls within
 * [windowStart, windowEnd] (inclusive). Applies rdate/exdate and overrides.
 */
export function expand(master: MasterEvent, overrides: OverrideRow[], windowStart: Date, windowEnd: Date): Occurrence[] {
  const tz = master.timezone || 'UTC'
  const durationMs = master.endsAt ? master.endsAt.getTime() - master.startsAt.getTime() : null

  // Build the rule in the floating domain.
  const opts = RRule.parseString(stripPrefix(master.rrule))
  opts.dtstart = toFloating(master.startsAt, tz)
  // recurrence_end_at clamps the series even if the rule itself is open-ended.
  if (master.recurrenceEndAt) {
    const endFloat = toFloating(master.recurrenceEndAt, tz)
    opts.until = opts.until && opts.until < endFloat ? opts.until : endFloat
  }
  const floatStart = toFloating(windowStart, tz)
  fastForward(opts, floatStart)

  // Walk the pattern across the window (floating), then re-localize each slot.
  const floats = neverMatches(opts, toFloating(windowEnd, tz))
    ? []
    : new RRule(opts).between(floatStart, toFloating(windowEnd, tz), true, underCap)
  const slots = floats.map((f) => fromFloating(f, tz))

  const overrideBy = new Map(overrides.map((o) => [o.originalStart.getTime(), o]))
  const exSet = new Set((master.exdate ?? []).map((d) => d.getTime()))

  const out: Occurrence[] = []
  const seen = new Set<number>()

  const push = (originalStart: Date) => {
    const key = originalStart.getTime()
    if (seen.has(key)) return
    if (exSet.has(key)) return
    const ov = overrideBy.get(key)
    if (ov?.isCancelled) {
      seen.add(key)
      return
    }
    const startsAt = ov?.startsAt ?? originalStart
    const endsAt = ov?.endsAt ?? (durationMs != null ? new Date(startsAt.getTime() + durationMs) : null)
    out.push({
      originalStart,
      startsAt,
      endsAt,
      allDay: master.allDay ?? false,
      personId: master.personId ?? null,
      title: ov?.title ?? master.title ?? null,
      location: ov?.location ?? master.location ?? null,
      overrideId: ov?.id ?? null,
    })
    seen.add(key)
  }

  for (const slot of slots) push(slot)

  // rdate are extra absolute occurrence instants (subject to the same window/overrides).
  for (const r of master.rdate ?? []) {
    if (r >= windowStart && r <= windowEnd) push(r)
  }

  out.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
  return out
}

// Why an RRULE can't be stored, or null if it can: parseable, has a FREQ, repeats no
// more often than hourly, and keeps COUNT/INTERVAL within bounds.
export function rruleProblem(rrule: string): string | null {
  let opts: ReturnType<typeof RRule.parseString>
  try {
    opts = RRule.parseString(stripPrefix(rrule))
  } catch {
    return INVALID_RRULE
  }
  const unsafe = unsafeReason(opts)
  if (unsafe) return unsafe
  if (opts.count != null && opts.count > MAX_COUNT) return `rrule COUNT must be ${MAX_COUNT} or less`
  if (opts.interval != null && (opts.interval < 1 || opts.interval > MAX_INTERVAL)) {
    return `rrule INTERVAL must be between 1 and ${MAX_INTERVAL}`
  }
  return null
}

export function isValidRrule(rrule: string): boolean {
  return rruleProblem(rrule) === null
}

/**
 * The first slot a rule allows at or after `from`, in the given timezone.
 *
 * For picking where a generated series should actually start. An anchor date and a repeat
 * rule are separate answers to separate questions, so nothing stops them disagreeing —
 * anchor a weekly series on a Wednesday under `BYDAY=MO` and the master starts on a day
 * its own rule excludes, which reads as the day picker having been ignored.
 *
 * Walks in the floating domain like `expand`, so a DST boundary between `from` and the
 * slot doesn't shift the wall-clock time.
 *
 * Returns null if the rule can't be parsed or yields nothing — callers should fall back to
 * `from` rather than refusing to book at all.
 */
export function firstSlotOnOrAfter(from: Date, rrule: string, tz: string): Date | null {
  try {
    const opts = RRule.parseString(stripPrefix(rrule))
    const floatFrom = toFloating(from, tz)
    opts.dtstart = floatFrom
    if (neverMatches(opts)) return null
    const slot = new RRule(opts).after(floatFrom, true) // inclusive: `from` itself may qualify
    return slot ? fromFloating(slot, tz) : null
  } catch {
    return null
  }
}

/**
 * Every slot a rule produces in `[from, to)`, given the DTSTART it would be created with.
 *
 * A thinner `expand` for callers that only want the pattern: no overrides, no rdate/exdate,
 * no durations. It exists so the rhythms module can ask the one question a period grid and
 * a repeat rule never agreed on — how many occurrences actually land inside each period —
 * without inventing a second, subtly different walk of the same rule.
 *
 * Walks in the floating domain like `expand`, so a DST boundary inside the range doesn't
 * shift the wall-clock time and quietly move a slot across a period boundary.
 */
export function slotsBetween(rrule: string, dtstart: Date, tz: string, from: Date, to: Date): Date[] {
  const opts = RRule.parseString(stripPrefix(rrule))
  opts.dtstart = toFloating(dtstart, tz)
  if (neverMatches(opts, toFloating(to, tz))) return []
  fastForward(opts, toFloating(from, tz))
  // `to` is exclusive — a period's end boundary is the next period's start, and counting
  // it in both would report a period as filled by an occurrence belonging to the next one.
  return new RRule(opts)
    .between(toFloating(from, tz), toFloating(to, tz), true, underCap)
    .map((f) => fromFloating(f, tz))
    .filter((d) => d >= from && d < to)
}

export { toFloating, fromFloating, localDayKey }
