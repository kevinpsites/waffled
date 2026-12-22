import { describe, it, expect } from 'vitest'
import { isIsoDate, isUuid } from '../src/platform/validate'

describe('isUuid', () => {
  it('accepts a uuid in either case', () => {
    expect(isUuid('3f2b8c1e-9d4a-4b6e-8f1a-2c3d4e5f6a7b')).toBe(true)
    expect(isUuid('3F2B8C1E-9D4A-4B6E-8F1A-2C3D4E5F6A7B')).toBe(true)
  })

  it('rejects non-strings and near misses', () => {
    for (const v of [undefined, null, 42, '', 'abc', '3f2b8c1e9d4a4b6e8f1a2c3d4e5f6a7b', '3f2b8c1e-9d4a-4b6e-8f1a-2c3d4e5f6a7bz']) {
      expect(isUuid(v)).toBe(false)
    }
  })
})

describe('isIsoDate', () => {
  it('accepts real calendar days', () => {
    expect(isIsoDate('2026-02-28')).toBe(true)
    expect(isIsoDate('2028-02-29')).toBe(true)
    expect(isIsoDate('2026-12-31')).toBe(true)
  })

  it('rejects days the calendar does not have', () => {
    for (const v of ['2026-02-31', '2026-02-29', '2026-13-01', '2026-00-10', '2026-04-31']) {
      expect(isIsoDate(v)).toBe(false)
    }
  })

  it('rejects other shapes', () => {
    for (const v of [undefined, null, 20260101, '', 'soon', '2026-1-01', '2026-01-01T00:00:00Z', ' 2026-01-01']) {
      expect(isIsoDate(v)).toBe(false)
    }
  })
})
