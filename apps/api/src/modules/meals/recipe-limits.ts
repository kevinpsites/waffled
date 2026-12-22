// Size limits for recipes and meals, shared by the REST routes and the MCP tools so the two
// write paths accept the same shapes.
import { tooLong, tooMany } from '../../platform/validate'

export const MAX_RECIPE_TITLE = 300
export const MAX_INGREDIENTS = 100
export const MAX_INGREDIENT_NAME = 500
export const MAX_STEPS = 100
export const MAX_STEP_TEXT = 10_000
export const MAX_TAGS = 20
export const MAX_TAG = 40
export const MAX_RECIPE_TEXT = 20_000
export const MAX_MEAL_NAME = 200
export const MAX_MEAL_DISHES = 12

// The first size rule a recipe body breaks, or null. Absent fields are skipped, so PATCH
// checks only what it changes.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function recipeSizeError(body: any): string | null {
  if (tooLong(body.title, MAX_RECIPE_TITLE)) return `title must be at most ${MAX_RECIPE_TITLE} characters`
  for (const field of ['description', 'notes', 'userNotes', 'sourceName', 'sourceUrl'] as const) {
    if (tooLong(body[field], MAX_RECIPE_TEXT)) return `${field} must be at most ${MAX_RECIPE_TEXT} characters`
  }
  if (tooMany(body.ingredients, MAX_INGREDIENTS)) return `a recipe has at most ${MAX_INGREDIENTS} ingredients`
  if (Array.isArray(body.ingredients) && body.ingredients.some((it: { name?: unknown }) => tooLong(it?.name, MAX_INGREDIENT_NAME))) {
    return `an ingredient name must be at most ${MAX_INGREDIENT_NAME} characters`
  }
  if (tooMany(body.steps, MAX_STEPS)) return `a recipe has at most ${MAX_STEPS} steps`
  if (Array.isArray(body.steps) && body.steps.some((st: { instruction?: unknown }) => tooLong(st?.instruction, MAX_STEP_TEXT))) {
    return `a step must be at most ${MAX_STEP_TEXT} characters`
  }
  if (tooMany(body.tags, MAX_TAGS)) return `a recipe has at most ${MAX_TAGS} tags`
  if (Array.isArray(body.tags) && body.tags.some((t: unknown) => tooLong(t, MAX_TAG))) return `a tag must be at most ${MAX_TAG} characters`
  return null
}
