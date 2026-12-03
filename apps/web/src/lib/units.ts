// US ⇄ metric for the recipe page's unit switch. Only volume and weight convert;
// counts ("2 cloves") and anything unrecognised pass through as written. A unit that is
// already in the target system is left exactly as the author wrote it.
import { fmtAmt } from './amount'

export type UnitSystem = 'us' | 'metric'

type Kind = 'volume' | 'weight'
interface UnitDef {
  system: UnitSystem
  kind: Kind
  base: number // ml or g
}

const ML: Record<string, number> = {
  tsp: 4.92892,
  tbsp: 14.7868,
  floz: 29.5735,
  cup: 236.588,
  pint: 473.176,
  quart: 946.353,
  gallon: 3785.41,
}

const ALIASES: Record<string, UnitDef> = {}
const def = (names: string[], d: UnitDef) => names.forEach((n) => (ALIASES[n] = d))
def(['tsp', 'tsps', 'teaspoon', 'teaspoons'], { system: 'us', kind: 'volume', base: ML.tsp })
def(['tbsp', 'tbsps', 'tbs', 'tbl', 'tablespoon', 'tablespoons'], { system: 'us', kind: 'volume', base: ML.tbsp })
def(['floz', 'fluidounce', 'fluidounces'], { system: 'us', kind: 'volume', base: ML.floz })
def(['c', 'cup', 'cups'], { system: 'us', kind: 'volume', base: ML.cup })
def(['pt', 'pint', 'pints'], { system: 'us', kind: 'volume', base: ML.pint })
def(['qt', 'quart', 'quarts'], { system: 'us', kind: 'volume', base: ML.quart })
def(['gal', 'gallon', 'gallons'], { system: 'us', kind: 'volume', base: ML.gallon })
def(['oz', 'ounce', 'ounces'], { system: 'us', kind: 'weight', base: 28.3495 })
def(['lb', 'lbs', 'pound', 'pounds'], { system: 'us', kind: 'weight', base: 453.592 })
def(['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'], { system: 'metric', kind: 'volume', base: 1 })
def(['l', 'liter', 'liters', 'litre', 'litres'], { system: 'metric', kind: 'volume', base: 1000 })
def(['g', 'gr', 'gram', 'grams'], { system: 'metric', kind: 'weight', base: 1 })
def(['kg', 'kilogram', 'kilograms'], { system: 'metric', kind: 'weight', base: 1000 })

function lookup(unit: string | null | undefined): UnitDef | null {
  if (!unit) return null
  const raw = unit.trim()
  // Recipe shorthand: capital T is a tablespoon, small t a teaspoon. Checked before lowercasing.
  if (raw === 'T') return ALIASES.tbsp
  if (raw === 't') return ALIASES.tsp
  const key = raw.toLowerCase().replace(/[.\s]/g, '')
  return ALIASES[key] ?? null
}

export function unitSystemOf(unit: string | null | undefined): UnitSystem | null {
  return lookup(unit)?.system ?? null
}

// The fractions a US recipe is written in: eighths plus thirds.
const NICE = [0, 1 / 8, 1 / 4, 1 / 3, 3 / 8, 1 / 2, 5 / 8, 2 / 3, 3 / 4, 7 / 8, 1]
function snap(n: number): number {
  const whole = Math.floor(n)
  const frac = n - whole
  const best = NICE.reduce((a, b) => (Math.abs(b - frac) < Math.abs(a - frac) ? b : a))
  const out = whole + best
  return out > 0 ? out : 1 / 8
}

const round = (n: number, step: number) => Math.round(n / step) * step
const twoDp = (n: number) => Math.round(n * 100) / 100

function toMetric(base: number, kind: Kind): { amount: number; unit: string } {
  const [small, big] = kind === 'volume' ? ['ml', 'l'] : ['g', 'kg']
  if (base >= 1000) return { amount: twoDp(base / 1000), unit: big }
  return { amount: base < 50 ? Math.round(base) : round(base, 5), unit: small }
}

function toUs(base: number, kind: Kind): { amount: number; unit: string } {
  if (kind === 'weight') {
    if (base >= 453.592) return { amount: snap(base / 453.592), unit: 'lb' }
    return { amount: snap(base / 28.3495), unit: 'oz' }
  }
  if (base < 15) return { amount: snap(base / ML.tsp), unit: 'tsp' }
  if (base < 60) return { amount: snap(base / ML.tbsp), unit: 'tbsp' }
  const cups = snap(base / ML.cup)
  return { amount: cups, unit: cups > 1 ? 'cups' : 'cup' }
}

export function convertAmount(amount: number, unit: string | null, to: UnitSystem): { amount: number; unit: string | null } {
  const d = lookup(unit)
  if (!d || d.system === to) return { amount, unit }
  const base = amount * d.base
  return to === 'metric' ? toMetric(base, d.kind) : toUs(base, d.kind)
}

// Written-out units and lb/lbs follow the amount ("2 cups", "½ cup"); abbreviations such
// as tsp, oz and g read the same either way, and unknown words ("clove") are left as written.
const SINGULAR_PLURAL: Array<[string, string]> = [
  ['cup', 'cups'], ['pint', 'pints'], ['quart', 'quarts'], ['gallon', 'gallons'],
  ['teaspoon', 'teaspoons'], ['tablespoon', 'tablespoons'], ['ounce', 'ounces'],
  ['pound', 'pounds'], ['lb', 'lbs'], ['gram', 'grams'], ['kilogram', 'kilograms'],
  ['milliliter', 'milliliters'], ['millilitre', 'millilitres'], ['liter', 'liters'], ['litre', 'litres'],
]
const INFLECT = new Map<string, [string, string]>()
for (const pair of SINGULAR_PLURAL) pair.forEach((w) => INFLECT.set(w, pair))

export function inflectUnit(unit: string, amount: number): string {
  const pair = INFLECT.get(unit)
  if (!pair) return unit
  return Math.round(amount * 1000) / 1000 > 1 ? pair[1] : pair[0]
}

// "2 cups", "475 ml", or '' with no amount. Scales first so a conversion rounds once.
export function formatQuantity(amount: number | null, unit: string | null, opts: { ratio?: number; system?: UnitSystem | null } = {}): string {
  if (amount == null) return ''
  const scaled = amount * (opts.ratio ?? 1)
  const out = opts.system ? convertAmount(scaled, unit, opts.system) : { amount: scaled, unit }
  const n = unitSystemOf(out.unit) === 'metric' ? `${twoDp(out.amount)}` : fmtAmt(out.amount)
  return out.unit ? `${n} ${inflectUnit(out.unit, out.amount)}` : n
}

// The system most of a recipe's measured ingredients are written in (US on a tie or none).
export function recipeSystem(ingredients: Array<{ unit: string | null }>): UnitSystem {
  let us = 0
  let metric = 0
  for (const i of ingredients) {
    const s = unitSystemOf(i.unit)
    if (s === 'us') us++
    else if (s === 'metric') metric++
  }
  return metric > us ? 'metric' : 'us'
}

const KEY = 'waffled.recipeUnits'

export function loadUnitSystem(): UnitSystem | null {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'us' || v === 'metric' ? v : null
  } catch {
    return null
  }
}

export function saveUnitSystem(s: UnitSystem): void {
  try {
    localStorage.setItem(KEY, s)
  } catch {
    /* private mode: the choice lasts for this visit only */
  }
}
