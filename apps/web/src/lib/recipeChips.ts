import { fmtAmt, parseAmt } from './amount'
import type { RecipeIngredient } from './api'
import { formatQuantity, unitSystemOf, type UnitSystem } from './units'

// Ticked ingredients are a set of keys. A step names its ingredients as free text
// ("4 cloves garlic") while the recipe's list holds rows with ids, so the two views
// are tied together by the longest ingredient name the chip actually contains — the
// same longest-name-wins rule the editor uses to parse a pasted recipe. A chip that
// matches no row ("a pinch of salt") keys off its own text: still tickable, just not
// tied to a row. Ticks are for the session only — like step position, nothing is
// written to the server.
// Does `name` appear in `text` starting where a word starts? Plain containment was
// too eager: it matched a name buried inside a longer word — "oil" inside "boiling",
// "ice" inside "rice" — so a step chip struck an ingredient the step never named.
// The END is deliberately left unchecked, which is what keeps a plural matching its
// singular ("onion" in "2 onions"). Both sides are already lowercased.
// Mirrored by `namesWordIn` in CookSession.swift — keep the two in step.
function nameStartsAWord(text: string, name: string): boolean {
  for (let i = text.indexOf(name); i !== -1; i = text.indexOf(name, i + 1)) {
    if (i === 0 || !/[\p{L}\p{N}]/u.test(text[i - 1])) return true
  }
  return false
}

export function ingredientKey(chip: string, ingredients: RecipeIngredient[]): string {
  const lc = chip.trim().toLowerCase()
  const match = ingredients
    .map((ing) => ({ ing, name: ing.name.trim().toLowerCase() }))
    .filter(({ name }) => name && nameStartsAWord(lc, name))
    .sort((a, b) => b.name.length - a.name.length)[0]
  return match ? match.ing.id : `text:${lc}`
}

// "3 tbsp", or '' when the row has no parsed amount.
export function amountText(ing: RecipeIngredient): string {
  return ing.amount != null ? `${fmtAmt(ing.amount)}${ing.unit ? ` ${ing.unit}` : ''}` : ''
}

// The editor writes a picked ingredient with no per-step amount as its bare NAME, so a chip
// that IS a row's name borrows that row's measurement. Anything else ("Half the minced
// garlic", "4 cloves garlic") is the author's own words and stays as written.
// `amountOf` lets the recipe page pass its scaled, unit-converted amount.
export function chipLabel(chip: string, ingredients: RecipeIngredient[], amountOf: (ing: RecipeIngredient) => string = amountText): string {
  const text = chip.trim()
  const lc = text.toLowerCase()
  const row = ingredients.find((ing) => ing.name.trim().toLowerCase() === lc)
  const amt = row ? amountOf(row) : ''
  return amt ? `${amt} ${text}` : chip
}


// A tag's own leading quantity: "1 1/2", "1/2", "1½", "½" or "2.5", then the rest.
const LEAD = /^(\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d*\s*[¼½¾⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]|\d+(?:\.\d+)?)(?=\s|$)\s*(.*)$/

// A unit right after the quantity, two words first ("fl oz"), with any trailing comma dropped.
function leadingUnit(rest: string): { unit: string; after: string } | null {
  const words = rest.split(/\s+/)
  for (const n of [2, 1]) {
    if (words.length < n) continue
    const unit = words.slice(0, n).join(' ').replace(/,$/, '')
    if (unitSystemOf(unit)) return { unit, after: words.slice(n).join(' ') }
  }
  return null
}

// The recipe page's step tag: a bare ingredient name borrows its row's amount; a tag that
// starts with its own quantity scales with servings and follows US / Metric. Text left
// unchanged by both stays exactly as the author wrote it.
export function chipText(chip: string, ingredients: RecipeIngredient[], opts: { ratio: number; system: UnitSystem }): string {
  const named = chipLabel(chip, ingredients, (ing) => formatQuantity(ing.amount, ing.unit, opts))
  if (named !== chip) return named
  const m = chip.trim().match(LEAD)
  const amount = m ? parseAmt(m[1]) : null
  if (!m || amount == null) return chip
  const u = leadingUnit(m[2])
  if (u) {
    if (opts.ratio === 1 && unitSystemOf(u.unit) === opts.system) return chip
    return [formatQuantity(amount, u.unit, opts), u.after].filter(Boolean).join(' ')
  }
  if (opts.ratio === 1) return chip
  return [formatQuantity(amount, null, opts), m[2]].filter(Boolean).join(' ')
}
