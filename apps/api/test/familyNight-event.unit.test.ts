// A failed delete of the linked event must stop the reschedule/unschedule, or the old
// event is left behind with nothing pointing at it.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../src/platform/db', () => ({
  query: vi.fn(async () => ({ rows: [{ today: '2026-12-10', timezone: 'UTC' }] })),
  withTransaction: vi.fn(),
}))
vi.mock('../src/platform/household-settings', () => ({
  readHouseholdSettings: vi.fn(async () => ({ familyNight: { eventId: 'old-event' } })),
}))
vi.mock('../src/modules/events/events', () => ({
  createEvent: vi.fn(async () => ({ id: 'new-event' })),
  softDeleteEvent: vi.fn(),
}))

import { scheduleEvent, unscheduleEvent } from '../src/modules/familyNight/familyNight'
import { createEvent, softDeleteEvent } from '../src/modules/events/events'
import { query } from '../src/platform/db'

const tenant = { sub: 's', personId: 'p', householdId: 'h1', isAdmin: true, memberType: 'adult' } as never

beforeEach(() => {
  vi.mocked(createEvent).mockClear()
  vi.mocked(query).mockClear()
  vi.mocked(softDeleteEvent).mockRejectedValue(new Error('connection reset'))
})

describe('family night linked event', () => {
  it('scheduleEvent does not create a second event when the old one could not be deleted', async () => {
    await expect(scheduleEvent(tenant)).rejects.toThrow('connection reset')
    expect(createEvent).not.toHaveBeenCalled()
  })

  it('unscheduleEvent keeps the link when the event could not be deleted', async () => {
    await expect(unscheduleEvent(tenant)).rejects.toThrow('connection reset')
    const updates = vi.mocked(query).mock.calls.filter(([sql]) => String(sql).includes('update households'))
    expect(updates).toEqual([])
  })
})
