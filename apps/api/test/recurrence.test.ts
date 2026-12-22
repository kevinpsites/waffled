// Pure unit tests for RRULE expansion (no DB needed). Covers cadence, rdate/exdate,
// overrides (move/cancel), DST correctness, the recurrence_end_at clamp, and the
// open-ended-rule horizon guard.
import { describe, it, expect } from 'vitest'
import { RRule } from 'rrule'
import { expand, isValidRrule, rruleProblem, MAX_OCCURRENCES, type MasterEvent, type OverrideRow } from '../src/modules/calendar/recurrence'

const CHI = 'America/Chicago'
// 2026-01-06 is a Tuesday. 09:00 America/Chicago (CST, UTC-6) = 15:00Z.
const tueStart = new Date('2026-01-06T15:00:00Z')

function master(over: Partial<MasterEvent> = {}): MasterEvent {
  return {
    rrule: 'FREQ=WEEKLY;BYDAY=TU',
    startsAt: tueStart,
    endsAt: new Date('2026-01-06T16:00:00Z'), // 1h
    timezone: CHI,
    title: 'Soccer',
    location: 'Field',
    personId: 'p1',
    ...over,
  }
}

const localTime = (d: Date, tz = CHI) =>
  d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz })

describe('expand', () => {
  it('expands a weekly series within a window (inclusive of dtstart)', () => {
    const occ = expand(master(), [], new Date('2026-01-01T00:00:00Z'), new Date('2026-02-01T00:00:00Z'))
    // Tuesdays in January 2026: 6, 13, 20, 27
    expect(occ).toHaveLength(4)
    expect(occ[0].startsAt.toISOString()).toBe('2026-01-06T15:00:00.000Z')
    expect(occ[3].startsAt.toISOString()).toBe('2026-01-27T15:00:00.000Z')
    // duration carried (1h) + fields inherited from the master
    expect(occ[0].endsAt?.toISOString()).toBe('2026-01-06T16:00:00.000Z')
    expect(occ[0].title).toBe('Soccer')
    expect(occ[0].personId).toBe('p1')
    expect(occ[0].overrideId).toBeNull()
  })

  it('handles INTERVAL (every other week)', () => {
    const occ = expand(
      master({ rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU' }),
      [],
      new Date('2026-01-01T00:00:00Z'),
      new Date('2026-02-15T00:00:00Z'),
    )
    // Jan 6, 20, Feb 3 — every other Tuesday from the 6th
    expect(occ.map((o) => o.startsAt.toISOString())).toEqual([
      '2026-01-06T15:00:00.000Z',
      '2026-01-20T15:00:00.000Z',
      '2026-02-03T15:00:00.000Z',
    ])
  })

  it('expands "last Friday of the month"', () => {
    const start = new Date('2026-01-30T18:00:00Z') // last Fri Jan 2026
    const occ = expand(
      master({ rrule: 'FREQ=MONTHLY;BYDAY=-1FR', startsAt: start, endsAt: null }),
      [],
      new Date('2026-01-01T00:00:00Z'),
      new Date('2026-04-01T00:00:00Z'),
    )
    // Last Fridays: Jan 30, Feb 27, Mar 27
    expect(occ).toHaveLength(3)
    expect(occ[1].startsAt.toISOString()).toBe('2026-02-27T18:00:00.000Z')
    expect(occ[0].endsAt).toBeNull() // no master end → null duration
  })

  it('keeps the local wall-clock time across a DST spring-forward', () => {
    // US DST 2026 starts Sun Mar 8. A daily 9am event must STAY 9am local
    // (the absolute UTC instant shifts from 15:00Z to 14:00Z after the change).
    const occ = expand(
      master({ rrule: 'FREQ=DAILY', endsAt: null }),
      [],
      new Date('2026-03-06T00:00:00Z'),
      new Date('2026-03-11T00:00:00Z'),
    )
    for (const o of occ) expect(localTime(o.startsAt)).toBe('09:00')
    const before = occ.find((o) => o.startsAt < new Date('2026-03-08T08:00:00Z'))!
    const after = occ.find((o) => o.startsAt > new Date('2026-03-09T00:00:00Z'))!
    expect(before.startsAt.toISOString().endsWith('15:00:00.000Z')).toBe(true) // CST
    expect(after.startsAt.toISOString().endsWith('14:00:00.000Z')).toBe(true) // CDT
  })

  it('drops exdate slots and adds rdate slots', () => {
    const occ = expand(
      master({
        exdate: [new Date('2026-01-13T15:00:00Z')], // skip the 13th
        rdate: [new Date('2026-01-09T15:00:00Z')], // add a Friday one-off
      }),
      [],
      new Date('2026-01-01T00:00:00Z'),
      new Date('2026-01-31T00:00:00Z'),
    )
    const iso = occ.map((o) => o.startsAt.toISOString())
    expect(iso).not.toContain('2026-01-13T15:00:00.000Z')
    expect(iso).toContain('2026-01-09T15:00:00.000Z')
    // sorted by start
    expect(iso).toEqual([...iso].sort())
  })

  it('applies a single-occurrence override (moved time) keyed by original start', () => {
    const overrides: OverrideRow[] = [
      {
        id: 'ov1',
        originalStart: new Date('2026-01-13T15:00:00Z'),
        isCancelled: false,
        startsAt: new Date('2026-01-13T17:00:00Z'), // moved 9am → 11am
        title: 'Soccer (rescheduled)',
      },
    ]
    const occ = expand(master(), overrides, new Date('2026-01-01T00:00:00Z'), new Date('2026-01-20T00:00:00Z'))
    const moved = occ.find((o) => o.originalStart.toISOString() === '2026-01-13T15:00:00.000Z')!
    expect(moved.startsAt.toISOString()).toBe('2026-01-13T17:00:00.000Z')
    expect(moved.title).toBe('Soccer (rescheduled)')
    expect(moved.overrideId).toBe('ov1')
  })

  it('removes a cancelled occurrence via an override', () => {
    const overrides: OverrideRow[] = [
      { id: 'ov2', originalStart: new Date('2026-01-20T15:00:00Z'), isCancelled: true },
    ]
    const occ = expand(master(), overrides, new Date('2026-01-01T00:00:00Z'), new Date('2026-02-01T00:00:00Z'))
    expect(occ.map((o) => o.originalStart.toISOString())).not.toContain('2026-01-20T15:00:00.000Z')
    expect(occ).toHaveLength(3)
  })

  it('clamps to recurrence_end_at even for an open-ended rule', () => {
    const occ = expand(
      master({ recurrenceEndAt: new Date('2026-01-20T23:59:59Z') }),
      [],
      new Date('2026-01-01T00:00:00Z'),
      new Date('2026-06-01T00:00:00Z'),
    )
    // Jan 6, 13, 20 only
    expect(occ).toHaveLength(3)
    expect(occ.at(-1)!.startsAt.toISOString()).toBe('2026-01-20T15:00:00.000Z')
  })

  it('an open-ended rule is bounded by the query window (no infinite loop)', () => {
    const occ = expand(master(), [], new Date('2026-01-01T00:00:00Z'), new Date('2027-01-01T00:00:00Z'))
    // ~52 Tuesdays in a year — finite, bounded by the window
    expect(occ.length).toBeGreaterThan(50)
    expect(occ.length).toBeLessThan(54)
  })
})

// Security M-01: one stored rule could hold the API for 30s+ and crash the container.
describe('rrule limits', () => {
  it('refuses rules that repeat every second or minute', () => {
    expect(isValidRrule('FREQ=SECONDLY')).toBe(false)
    expect(isValidRrule('RRULE:FREQ=MINUTELY;INTERVAL=5')).toBe(false)
    expect(rruleProblem('FREQ=SECONDLY')).toMatch(/too often/)
    expect(isValidRrule('FREQ=HOURLY;INTERVAL=4')).toBe(true)
  })

  it('refuses BYMINUTE/BYSECOND lists that make an hourly or daily rule fire every second', () => {
    const everyMinute = Array.from({ length: 60 }, (_, i) => i).join(',')
    expect(rruleProblem(`FREQ=HOURLY;BYMINUTE=${everyMinute};BYSECOND=${everyMinute}`)).toMatch(/too often/)
    expect(rruleProblem(`FREQ=DAILY;BYHOUR=9;BYMINUTE=${everyMinute}`)).toMatch(/too often/)
    expect(isValidRrule('FREQ=HOURLY;BYMINUTE=0,15,30,45')).toBe(true)
    expect(isValidRrule('FREQ=DAILY;BYHOUR=9,17;BYMINUTE=0,30')).toBe(true)
  })

  it('expands a stored every-second BY* rule quickly, up to the occurrence cap', () => {
    const everyMinute = Array.from({ length: 60 }, (_, i) => i).join(',')
    const t0 = performance.now()
    const occ = expand(master({ rrule: `FREQ=HOURLY;BYMINUTE=${everyMinute};BYSECOND=${everyMinute}`, startsAt: new Date('2000-01-01T00:00:00Z'), endsAt: null }), [],
      new Date('2026-01-01T00:00:00Z'), new Date('2026-02-01T00:00:00Z'))
    expect(occ).toHaveLength(MAX_OCCURRENCES)
    expect(performance.now() - t0).toBeLessThan(1000)
  })

  it('expands a stored dense rule with a huge COUNT to nothing instead of walking it', () => {
    const everyMinute = Array.from({ length: 60 }, (_, i) => i).join(',')
    const t0 = performance.now()
    const occ = expand(master({ rrule: `FREQ=HOURLY;BYMINUTE=${everyMinute};BYSECOND=${everyMinute};COUNT=1000000000`, startsAt: new Date('2000-01-01T00:00:00Z'), endsAt: null }), [],
      new Date('2026-01-01T00:00:00Z'), new Date('2026-02-01T00:00:00Z'))
    expect(occ).toEqual([])
    expect(performance.now() - t0).toBeLessThan(500)
  })

  it('caps COUNT and INTERVAL', () => {
    expect(isValidRrule('FREQ=DAILY;COUNT=1000')).toBe(true)
    expect(isValidRrule('FREQ=DAILY;COUNT=1001')).toBe(false)
    expect(isValidRrule('FREQ=WEEKLY;INTERVAL=1000')).toBe(true)
    expect(isValidRrule('FREQ=WEEKLY;INTERVAL=1001')).toBe(false)
    expect(rruleProblem('FREQ=DAILY;COUNT=99999')).toMatch(/COUNT/)
  })

  it('still names an unparseable rule as invalid', () => {
    expect(rruleProblem('NOT A RULE')).toBe('rrule is not a valid RFC5545 recurrence rule')
  })

  it('expands a stored SECONDLY rule to nothing, quickly, instead of walking every second', () => {
    const t0 = Date.now()
    const occ = expand(master({ rrule: 'FREQ=SECONDLY', startsAt: new Date('2020-01-01T00:00:00Z'), endsAt: null }), [],
      new Date('2026-01-01T00:00:00Z'), new Date('2027-01-01T00:00:00Z'))
    expect(occ).toEqual([])
    expect(Date.now() - t0).toBeLessThan(1000)
  })

  it('stops at the occurrence limit rather than materialising the whole window first', () => {
    const t0 = Date.now()
    const occ = expand(master({ rrule: 'FREQ=HOURLY', timezone: 'UTC' }), [], new Date('2026-01-01T00:00:00Z'), new Date('2036-01-01T00:00:00Z'))
    expect(occ).toHaveLength(MAX_OCCURRENCES)
    expect(Date.now() - t0).toBeLessThan(1000)
  })
})

// Expansion cost must not depend on how long ago a series started (lore review of M-01):
// rrule.js walks every slot from DTSTART, so an open-ended rule starting in year 100 used
// to block for ~30s per tick. And a rule that can never match walks on to year 9999.
describe('rrule expansion cost is bounded', () => {
  const DEC = [new Date('2026-12-01T00:00:00Z'), new Date('2026-12-31T23:59:59Z')] as const
  // The oracle is rrule.js itself, walking from the true DTSTART with nothing skipped.
  const oracle = (rule: string, start: string, from = DEC[0], to = DEC[1]) => {
    const o = RRule.parseString(rule)
    o.dtstart = new Date(start)
    return new RRule(o).between(from, to, true).map((d) => d.toISOString())
  }
  const got = (rule: string, start: string, from = DEC[0], to = DEC[1]) =>
    expand(master({ rrule: rule, startsAt: new Date(start), endsAt: null, timezone: 'UTC' }), [], from, to)
      .map((o) => o.originalStart.toISOString())

  it('expands an hourly rule that started in year 100 quickly', () => {
    const t0 = Date.now()
    const occ = got('FREQ=HOURLY;BYMINUTE=0,15,30,45', '0100-01-01T00:00:00Z', DEC[0], new Date('2026-12-02T00:00:00Z'))
    expect(Date.now() - t0).toBeLessThan(500)
    expect(occ).toHaveLength(97)
    expect(occ[0]).toBe('2026-12-01T00:00:00.000Z')
    expect(occ[1]).toBe('2026-12-01T00:15:00.000Z')
  })

  it.each([
    ['FREQ=DAILY;INTERVAL=3', '2016-03-02T09:30:00Z'],
    ['FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH', '2019-01-03T18:00:00Z'],
    ['FREQ=HOURLY;INTERVAL=5', '1990-07-01T02:00:00Z'],
    ['FREQ=MONTHLY', '0400-01-31T12:00:00Z'],
    ['FREQ=MONTHLY;BYDAY=-1FR', '0123-05-01T08:00:00Z'],
    ['FREQ=MONTHLY;INTERVAL=7;BYMONTHDAY=1,15', '1066-10-14T00:00:00Z'],
    ['FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=25', '0104-12-25T00:00:00Z'],
    ['FREQ=DAILY;UNTIL=20261210T000000Z', '0100-01-01T07:00:00Z'],
  ])('%s from %s matches a plain rrule walk', (rule, start) => {
    expect(got(rule, start)).toEqual(oracle(rule, start))
  })

  it('keeps wall-clock time across DST for a weekly series begun years ago', () => {
    const occ = expand(master({ startsAt: new Date('2019-01-08T15:00:00Z') }), [],
      new Date('2026-06-01T00:00:00Z'), new Date('2026-06-30T00:00:00Z'))
    expect(occ.map((o) => o.startsAt.toISOString().slice(0, 10))).toEqual(['2026-06-02', '2026-06-09', '2026-06-16', '2026-06-23'])
    expect(occ.map((o) => localTime(o.startsAt))).toEqual(['09:00', '09:00', '09:00', '09:00'])
  })

  it.each([
    ['FREQ=HOURLY;BYSETPOS=2'],
    ['FREQ=DAILY;BYSETPOS=2'],
    ['FREQ=HOURLY;INTERVAL=2;BYHOUR=5'],
    ['FREQ=DAILY;INTERVAL=7;BYDAY=MO'],
    ['FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30'],
    ['FREQ=DAILY;BYMONTH=2;BYMONTHDAY=29'],
  ])('refuses %s, which rarely or never matches', (rule) => {
    expect(rruleProblem(rule)).not.toBeNull()
    const t0 = Date.now()
    expect(got(rule, '2026-01-06T06:00:00Z')).toEqual([])
    expect(Date.now() - t0).toBeLessThan(500)
  })

  it.each([
    ['FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1'],
    ['FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29'],
    ['FREQ=WEEKLY;BYMONTH=6;BYDAY=MO'],
    ['FREQ=HOURLY;BYHOUR=9,10,11,12;BYDAY=MO,TU,WE,TH,FR'],
    ['FREQ=DAILY;INTERVAL=2;BYDAY=SA,SU'],
  ])('still allows %s', (rule) => {
    expect(rruleProblem(rule)).toBeNull()
  })
})

// Only new writes get the strict checks; a series already stored keeps expanding unless
// it provably never matches (review of the M-01 follow-up).
describe('stored rules the write checks would now refuse', () => {
  const JUN = [new Date('2026-06-01T00:00:00Z'), new Date('2026-06-30T23:59:59Z')] as const
  const got = (rule: string, start: string) =>
    expand(master({ rrule: rule, startsAt: new Date(start), endsAt: null, timezone: 'UTC' }), [], JUN[0], JUN[1])
      .map((o) => o.originalStart.toISOString().slice(0, 13))

  it('still expand when they match', () => {
    expect(rruleProblem('FREQ=DAILY;INTERVAL=7;BYDAY=MO')).not.toBeNull()
    expect(got('FREQ=DAILY;INTERVAL=7;BYDAY=MO', '2026-01-05T09:00:00Z')).toEqual(
      ['2026-06-01T09', '2026-06-08T09', '2026-06-15T09', '2026-06-22T09', '2026-06-29T09'])
    expect(got('FREQ=HOURLY;INTERVAL=2;BYHOUR=8,10', '2026-01-01T08:00:00Z')).toHaveLength(60)
    expect(got('FREQ=WEEKLY;BYDAY=MO,TU;BYSETPOS=1', '2026-01-05T09:00:00Z')).toHaveLength(5)
    expect(got('FREQ=HOURLY;BYMINUTE=0,10,20,30,40,50', '2026-05-31T00:00:00Z').length).toBeGreaterThan(1000)
  })

  it.each([
    ['FREQ=HOURLY;INTERVAL=2;BYHOUR=5', '2026-01-06T06:00:00Z'],
    ['FREQ=HOURLY;BYSETPOS=2', '2026-01-06T06:00:00Z'],
    ['FREQ=DAILY;BYSETPOS=2', '2026-01-06T06:00:00Z'],
    ['FREQ=DAILY;INTERVAL=7;BYDAY=MO', '2026-01-06T06:00:00Z'],
    ['FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30', '2026-01-06T06:00:00Z'],
    ['FREQ=DAILY;INTERVAL=0', '2026-01-06T06:00:00Z'],
  ])('expand to nothing, quickly, when %s can never match', (rule, start) => {
    const t0 = performance.now()
    expect(got(rule, start)).toEqual([])
    expect(performance.now() - t0).toBeLessThan(500)
  })
})

describe('COUNT rules are bounded however old their start', () => {
  it.each([
    ['FREQ=DAILY;BYMONTH=1;BYMONTHDAY=1;COUNT=1000'],
    ['FREQ=HOURLY;BYHOUR=0;BYMONTH=1;BYMONTHDAY=1;COUNT=1000'],
    ['FREQ=HOURLY;BYHOUR=0;BYMONTH=1;COUNT=1000'],
  ])('refuses %s, which would walk centuries to use up its COUNT', (rule) => {
    expect(rruleProblem(rule)).toMatch(/COUNT/)
  })

  it.each([
    ['FREQ=DAILY;COUNT=1000'],
    ['FREQ=WEEKLY;BYDAY=MO;COUNT=1000'],
    ['FREQ=MONTHLY;BYDAY=-1FR;COUNT=1000'],
    ['FREQ=DAILY;BYDAY=MO,WE,FR;COUNT=200'],
    ['FREQ=DAILY;BYMONTH=6;COUNT=1000'],
    ['FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29;COUNT=1000'],
  ])('allows %s', (rule) => {
    expect(rruleProblem(rule)).toBeNull()
  })
})

// Second review of the M-01 follow-up: each stored shape below either never matches
// (expand to nothing at once) or matches and must still expand, all in bounded time.
describe('stored rules: exact never-match checks and bounded walks', () => {
  const JUN = [new Date('2026-06-01T00:00:00Z'), new Date('2026-06-30T23:59:59Z')] as const
  const timed = (rule: string, start: string) => {
    const t0 = performance.now()
    const occ = expand(master({ rrule: rule, startsAt: new Date(start), endsAt: null, timezone: 'UTC' }), [], JUN[0], JUN[1])
    return { n: occ.length, ms: performance.now() - t0 }
  }

  it('keeps expanding a big-COUNT series whose walk to the window is short', () => {
    const r = timed('FREQ=DAILY;COUNT=600000', '2024-01-01T09:00:00Z')
    expect(r.n).toBe(30)
    expect(r.ms).toBeLessThan(500)
  })

  it.each([
    ['FREQ=WEEKLY;BYDAY=MO;BYSETPOS=2', '2026-01-05T09:00:00Z'],
    ['FREQ=HOURLY;INTERVAL=168;BYDAY=TU', '2026-01-05T09:00:00Z'],
    ['FREQ=HOURLY;INTERVAL=48;BYHOUR=9;BYDAY=TU,TH,SA,MO,WE,FR', '2026-01-05T10:00:00Z'],
    ['FREQ=WEEKLY;BYMONTHDAY=1;BYSETPOS=2', '2026-01-05T09:00:00Z'],
    ['FREQ=WEEKLY;BYMONTHDAY=1,2;BYSETPOS=3', '2026-01-05T09:00:00Z'],
  ])('expands %s from %s to nothing at once, because it can never match', (rule, start) => {
    const r = timed(rule, start)
    expect(r.n).toBe(0)
    expect(r.ms).toBeLessThan(300)
  })

  it.each([
    ['FREQ=HOURLY;INTERVAL=168;BYDAY=MO', '2026-01-05T09:00:00Z', 5],
    ['FREQ=HOURLY;INTERVAL=36;BYDAY=TU', '2026-01-05T09:00:00Z', 3],
    ['FREQ=WEEKLY;BYDAY=MO,TU;BYSETPOS=1', '2026-01-05T09:00:00Z', 5],
  ])('still expands %s from %s', (rule, start, n) => {
    expect(timed(rule, start).n).toBe(n)
  })

  it.each([
    ['FREQ=DAILY;BYMONTH=2;BYMONTHDAY=29;BYDAY=MO'],
    ['FREQ=HOURLY;BYMONTH=2;BYMONTHDAY=29;BYDAY=MO'],
    ['FREQ=DAILY;BYYEARDAY=366;BYDAY=SU'],
  ])('bounds a rare stored %s by one 400-year cycle', (rule) => {
    expect(timed(rule, '2026-01-01T00:00:00Z').ms).toBeLessThan(500)
  })

  // rrule.js only pins a BYDAY-less weekly rule to DTSTART's weekday when it has no
  // BYMONTHDAY, BYYEARDAY or BYWEEKNO either; with one of those, any weekday matches.
  it('counts every weekday for a weekly rule with a month-day filter', () => {
    expect(rruleProblem('FREQ=WEEKLY;BYMONTH=1;BYMONTHDAY=1')).toBeNull()
    expect(rruleProblem('FREQ=WEEKLY;BYMONTH=1;BYMONTHDAY=1;COUNT=1000')).toBeNull()
    expect(rruleProblem('FREQ=WEEKLY;BYMONTH=1;COUNT=1000')).toBeNull()
    const occ = (rule: string, start: string, from: string, to: string) =>
      expand(master({ rrule: rule, startsAt: new Date(start), endsAt: null, timezone: 'UTC' }), [], new Date(from), new Date(to))
        .map((o) => o.originalStart.toISOString().slice(0, 10))
    expect(occ('FREQ=WEEKLY;BYWEEKNO=1;BYMONTH=12;BYMONTHDAY=29', '2026-01-06T09:00:00Z', '2031-12-01T00:00:00Z', '2031-12-31T23:59:59Z'))
      .toEqual(['2031-12-29'])
    expect(occ('FREQ=WEEKLY;BYMONTHDAY=1,2;BYSETPOS=2', '2026-01-05T09:00:00Z', '2026-05-25T00:00:00Z', '2026-07-05T00:00:00Z'))
      .toEqual(['2026-06-02', '2026-07-02'])
  })

})
