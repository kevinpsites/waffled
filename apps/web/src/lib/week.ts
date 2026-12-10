import type { WeekStart } from './api/persons'

export type { WeekStart }

export function addDays(d: Date, n: number): Date {
  const r = new Date(d)
  r.setDate(d.getDate() + n)
  return r
}

// The household's first weekday as a Date.getDay() index. Sunday while the household
// is still loading — the planner screens' fallback. Code that must NOT guess (grocery
// rebuilds) reads `weekStartOf` instead, which is null until the household is known.
export function firstDayOf(household: { weekStart?: string } | null | undefined): 0 | 1 {
  return household?.weekStart === 'monday' ? 1 : 0
}

export function weekStartOf(household: { weekStart?: string } | null | undefined): WeekStart | null {
  if (!household) return null
  return household.weekStart === 'monday' ? 'monday' : 'sunday'
}

// The day that starts the week containing `d`, cut on the household's own first day
// (0 = Sunday, 1 = Monday). `firstDay` is required rather than defaulted: every caller
// is a week boundary that has to agree with the others, and a silent default is how a
// grid ends up cut one day off from the range that was fetched for it.
export function startOfWeek(d: Date, firstDay: number): Date {
  const back = (d.getDay() - firstDay + 7) % 7
  return addDays(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -back)
}
