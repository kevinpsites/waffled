import { cookPath, grocerySub } from './planEntry'
import { tonight } from '../cookbook.fixtures'

// Cook mode started from the Plan cooks a NIGHT, so it carries the entry: Mark cooked then logs
// the whole night once instead of each dish on its own.
describe('cookPath', () => {
  it('passes the night to cook mode', () => {
    expect(cookPath(tonight())).toBe('/meals/meal/m-copy/cook?entry=e1')
    expect(cookPath(tonight({ kind: 'recipe', mealId: null, meal: null, recipeId: 'r1', dishes: [] }))).toBe('/meals/recipe/r1/cook?entry=e1')
  })

  it('has no path for a night with nothing to cook', () => {
    expect(cookPath(tonight({ kind: 'leftovers', mealId: null, meal: null, dishes: [] }))).toBeNull()
  })
})

// The narrow Plan's Grocery list row names the week its count belongs to (same words as iOS
// PlanText.grocerySub), since paging the week changes both the count and the list it opens.
describe('grocerySub', () => {
  it('names the viewed week relative to this one', () => {
    expect(grocerySub(12, '2026-11-29', '2026-11-29')).toBe('12 to buy for this week')
    expect(grocerySub(12, '2026-12-06', '2026-11-29')).toBe('12 to buy for next week')
    expect(grocerySub(3, '2026-11-22', '2026-11-29')).toBe('3 to buy for last week')
    expect(grocerySub(3, '2026-12-13', '2026-11-29')).toBe('3 to buy for that week')
  })

  it('says so when nothing is left', () => {
    expect(grocerySub(0, '2026-11-29', '2026-11-29')).toBe('Nothing to buy for this week')
  })
})
