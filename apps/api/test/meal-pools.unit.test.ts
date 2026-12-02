import { describe, it, expect } from 'vitest'
import { choosePicks } from '../src/modules/cookbook/meal-pools'

// A fixed sequence stands in for Math.random.
const seq = (...xs: number[]) => {
  let i = 0
  return () => xs[i++ % xs.length]
}

describe('choosePicks', () => {
  it('draws without repeats', () => {
    expect(choosePicks(['a', 'b', 'c'], 3, new Set(), seq(0, 0, 0))).toEqual(['a', 'b', 'c'])
  })

  it('prefers recipes outside the exclude set', () => {
    expect(choosePicks(['a', 'b'], 1, new Set(['a']), seq(0))).toEqual(['b'])
  })

  it('falls back to excluded recipes rather than leave the slot short', () => {
    expect(choosePicks(['a', 'b'], 2, new Set(['a']), seq(0, 0))).toEqual(['b', 'a'])
  })

  it('returns fewer picks than asked when the pool is small, and none for an empty pool', () => {
    expect(choosePicks(['a'], 3, new Set(), seq(0.5))).toEqual(['a'])
    expect(choosePicks([], 2, new Set(), seq(0.5))).toEqual([])
  })
})
