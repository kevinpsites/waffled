import { describe, expect, it } from 'vitest'
import { firstDayOf, monthGridStart, startOfWeek, weekStartOf, ymd } from './cal-utils'

describe('firstDayOf', () => {
  it('is 1 for a monday household', () => {
    expect(firstDayOf({ weekStart: 'monday' })).toBe(1)
  })

  it('is 0 for a sunday household', () => {
    expect(firstDayOf({ weekStart: 'sunday' })).toBe(0)
  })

  it('falls back to sunday while the household is unknown', () => {
    expect(firstDayOf(null)).toBe(0)
    expect(firstDayOf(undefined)).toBe(0)
  })
})

describe('weekStartOf', () => {
  it('names the household cut', () => {
    expect(weekStartOf({ weekStart: 'monday' })).toBe('monday')
    expect(weekStartOf({ weekStart: 'sunday' })).toBe('sunday')
  })

  it('is null while the household is unknown, never a guess', () => {
    expect(weekStartOf(null)).toBeNull()
    expect(weekStartOf(undefined)).toBeNull()
  })
})

describe('startOfWeek', () => {
  // 2026-12-10 is a Thursday.
  const thu = new Date(2026, 11, 10, 18, 30)

  it('cuts a sunday week on the Sunday before', () => {
    expect(ymd(startOfWeek(thu, firstDayOf({ weekStart: 'sunday' })))).toBe('2026-12-06')
  })

  it('cuts a monday week on the Monday before', () => {
    expect(ymd(startOfWeek(thu, firstDayOf({ weekStart: 'monday' })))).toBe('2026-12-07')
  })

  it('puts a Sunday at the END of a monday week', () => {
    expect(ymd(startOfWeek(new Date(2026, 11, 13), 1))).toBe('2026-12-07')
    expect(ymd(startOfWeek(new Date(2026, 11, 13), 0))).toBe('2026-12-13')
  })

  it('returns local midnight', () => {
    const s = startOfWeek(thu, 0)
    expect([s.getHours(), s.getMinutes()]).toEqual([0, 0])
  })
})

describe('monthGridStart', () => {
  // 2026-02-01 is a Sunday.
  it('starts on the 1st for a sunday household when the 1st is a Sunday', () => {
    expect(ymd(monthGridStart(2026, 1, 0))).toBe('2026-02-01')
  })

  it('starts on the Monday before for a monday household', () => {
    expect(ymd(monthGridStart(2026, 1, 1))).toBe('2026-01-26')
  })
})
