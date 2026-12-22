import { describe, expect, it } from 'vitest'
import { chipText } from './recipeChips'
import type { RecipeIngredient } from './api'

const flour: RecipeIngredient = { id: 'i1', name: 'flour', amount: 1, unit: 'cup', prepNote: null, display: null, section: null, aisle: null, isStaple: false, sortOrder: null, sub: null }

// The recipe page's step tags: a bare name borrows its row's amount, and a tag that starts
// with its own quantity scales with servings and follows US / Metric (as on iOS).
describe('chipText', () => {
  it('fills a bare ingredient name from its row, scaled and converted', () => {
    expect(chipText('flour', [flour], { ratio: 2, system: 'us' })).toBe('2 cups flour')
    expect(chipText('flour', [flour], { ratio: 1, system: 'metric' })).toBe('235 ml flour')
  })

  it('scales a tag that starts with a quantity', () => {
    expect(chipText('1/2 cup walnuts', [], { ratio: 2, system: 'us' })).toBe('1 cup walnuts')
    expect(chipText('1 1/2 tbsp soy sauce', [], { ratio: 2, system: 'us' })).toBe('3 tbsp soy sauce')
    expect(chipText('½ cup walnuts', [], { ratio: 3, system: 'us' })).toBe('1½ cups walnuts')
  })

  it('scales a count with no unit', () => {
    expect(chipText('4 cloves garlic', [], { ratio: 1.5, system: 'us' })).toBe('6 cloves garlic')
  })

  it('converts a quantity tag to metric', () => {
    expect(chipText('1 cup flour', [], { ratio: 1, system: 'metric' })).toBe('235 ml flour')
    expect(chipText('2 fl oz cream', [], { ratio: 1, system: 'metric' })).toBe('60 ml cream')
  })

  it('leaves a tag as written when nothing changes it', () => {
    expect(chipText('1/2 cup walnuts', [], { ratio: 1, system: 'us' })).toBe('1/2 cup walnuts')
    expect(chipText('4 cloves garlic', [], { ratio: 1, system: 'metric' })).toBe('4 cloves garlic')
    expect(chipText('Half the minced garlic', [], { ratio: 2, system: 'us' })).toBe('Half the minced garlic')
  })
})
