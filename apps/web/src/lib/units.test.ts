import { beforeEach, describe, expect, it } from 'vitest'
import { convertAmount, formatQuantity, loadUnitSystem, recipeSystem, saveUnitSystem, unitSystemOf } from './units'

describe('unitSystemOf', () => {
  it('knows US volume and weight units, plurals and abbreviations included', () => {
    for (const u of ['tsp', 'teaspoons', 'tbsp', 'Tbsp.', 'tablespoon', 'cup', 'cups', 'c', 'fl oz', 'fl. oz.', 'pint', 'pt', 'quarts', 'qt', 'gallon', 'gal', 'oz', 'ounces', 'lb', 'lbs', 'pounds']) {
      expect(unitSystemOf(u)).toBe('us')
    }
  })

  it('knows metric units', () => {
    for (const u of ['ml', 'mL', 'milliliters', 'millilitres', 'l', 'L', 'liter', 'litres', 'g', 'grams', 'kg', 'kilograms']) {
      expect(unitSystemOf(u)).toBe('metric')
    }
  })

  it('leaves counts and unknown units alone', () => {
    for (const u of [null, '', 'clove', 'cloves', 'pinch', 'can', 'bunch', 'large']) {
      expect(unitSystemOf(u)).toBeNull()
    }
  })
})

describe('convertAmount → metric', () => {
  it('turns US volume into whole millilitres', () => {
    expect(convertAmount(1, 'tsp', 'metric')).toEqual({ amount: 5, unit: 'ml' })
    expect(convertAmount(1, 'tbsp', 'metric')).toEqual({ amount: 15, unit: 'ml' })
    expect(convertAmount(1, 'fl oz', 'metric')).toEqual({ amount: 30, unit: 'ml' })
    expect(convertAmount(1, 'cup', 'metric')).toEqual({ amount: 235, unit: 'ml' })
  })

  it('reads a capital T as tablespoon and a small t as teaspoon', () => {
    expect(convertAmount(2, 'T', 'metric')).toEqual({ amount: 30, unit: 'ml' })
    expect(convertAmount(2, 't', 'metric')).toEqual({ amount: 10, unit: 'ml' })
  })

  it('switches to litres at 1000 ml', () => {
    expect(convertAmount(1, 'quart', 'metric')).toEqual({ amount: 945, unit: 'ml' })
    expect(convertAmount(1, 'gallon', 'metric')).toEqual({ amount: 3.79, unit: 'l' })
    expect(convertAmount(3, 'pints', 'metric')).toEqual({ amount: 1.42, unit: 'l' })
  })

  it('treats oz as weight and fl oz as volume', () => {
    expect(convertAmount(4, 'oz', 'metric')).toEqual({ amount: 115, unit: 'g' })
    expect(convertAmount(4, 'fl oz', 'metric')).toEqual({ amount: 120, unit: 'ml' })
  })

  it('turns pounds into grams, and kilograms from 1000 g', () => {
    expect(convertAmount(1, 'lb', 'metric')).toEqual({ amount: 455, unit: 'g' })
    expect(convertAmount(3, 'lbs', 'metric')).toEqual({ amount: 1.36, unit: 'kg' })
  })

  it('leaves metric and unknown units as written', () => {
    expect(convertAmount(200, 'g', 'metric')).toEqual({ amount: 200, unit: 'g' })
    expect(convertAmount(3, 'cloves', 'metric')).toEqual({ amount: 3, unit: 'cloves' })
    expect(convertAmount(2, null, 'metric')).toEqual({ amount: 2, unit: null })
  })
})

describe('convertAmount → US', () => {
  it('picks teaspoons, tablespoons or cups by size', () => {
    expect(convertAmount(5, 'ml', 'us')).toEqual({ amount: 1, unit: 'tsp' })
    expect(convertAmount(30, 'ml', 'us')).toEqual({ amount: 2, unit: 'tbsp' })
    expect(convertAmount(250, 'ml', 'us')).toEqual({ amount: 1, unit: 'cup' })
    expect(convertAmount(1, 'l', 'us')).toEqual({ amount: 4.25, unit: 'cups' })
  })

  it('snaps to the fractions a US recipe is written in', () => {
    expect(convertAmount(80, 'ml', 'us')).toEqual({ amount: 1 / 3, unit: 'cup' })
    expect(convertAmount(2.5, 'ml', 'us')).toEqual({ amount: 0.5, unit: 'tsp' })
  })

  it('turns grams into ounces, and pounds from a pound up', () => {
    expect(convertAmount(100, 'g', 'us')).toEqual({ amount: 3.5, unit: 'oz' })
    expect(convertAmount(1, 'kg', 'us')).toEqual({ amount: 2.25, unit: 'lb' })
  })

  it('leaves US and unknown units as written', () => {
    expect(convertAmount(2, 'cups', 'us')).toEqual({ amount: 2, unit: 'cups' })
    expect(convertAmount(1, 'pinch', 'us')).toEqual({ amount: 1, unit: 'pinch' })
  })
})

describe('formatQuantity', () => {
  it('scales, then converts, then writes the amount', () => {
    expect(formatQuantity(1, 'cup', { ratio: 2, system: 'us' })).toBe('2 cups')
    expect(formatQuantity(0.5, 'cup', { ratio: 1, system: 'us' })).toBe('½ cup')
    expect(formatQuantity(1, 'cup', { ratio: 2, system: 'metric' })).toBe('475 ml')
  })

  it('makes a written-out unit agree with its amount, and leaves abbreviations alone', () => {
    expect(formatQuantity(2, 'cups', { ratio: 0.25 })).toBe('½ cup')
    expect(formatQuantity(1, 'pound', { ratio: 3 })).toBe('3 pounds')
    expect(formatQuantity(1, 'lb', { ratio: 2 })).toBe('2 lbs')
    expect(formatQuantity(2, 'lbs', { ratio: 0.5 })).toBe('1 lb')
    expect(formatQuantity(1, 'teaspoon', { ratio: 1.5 })).toBe('1½ teaspoons')
    expect(formatQuantity(1, 'tbsp', { ratio: 2 })).toBe('2 tbsp')
    expect(formatQuantity(1, 'oz', { ratio: 2 })).toBe('2 oz')
    expect(formatQuantity(1, 'clove', { ratio: 2 })).toBe('2 clove')
  })

  it('writes metric amounts as decimals, never fractions', () => {
    expect(formatQuantity(1, 'gallon', { system: 'metric' })).toBe('3.79 l')
    expect(formatQuantity(0.5, 'l', { system: 'metric' })).toBe('0.5 l')
  })

  it('is empty when there is no amount', () => {
    expect(formatQuantity(null, 'cup', { system: 'us' })).toBe('')
  })

  it('keeps a count with no unit', () => {
    expect(formatQuantity(2, null, { ratio: 1.5, system: 'metric' })).toBe('3')
  })
})

describe('recipeSystem', () => {
  it('is the system most of the ingredients are written in', () => {
    expect(recipeSystem([{ unit: 'g' }, { unit: 'ml' }, { unit: 'cup' }])).toBe('metric')
    expect(recipeSystem([{ unit: 'cup' }, { unit: 'tbsp' }, { unit: 'g' }])).toBe('us')
  })

  it('defaults to US when nothing is measured', () => {
    expect(recipeSystem([{ unit: 'clove' }, { unit: null }])).toBe('us')
  })
})

describe('the remembered choice', () => {
  beforeEach(() => localStorage.clear())

  it('is unset until someone picks, then remembered on this device', () => {
    expect(loadUnitSystem()).toBeNull()
    saveUnitSystem('metric')
    expect(loadUnitSystem()).toBe('metric')
    saveUnitSystem('us')
    expect(loadUnitSystem()).toBe('us')
  })
})
