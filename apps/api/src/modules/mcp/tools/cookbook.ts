// Recipe and meal upkeep past create/plan (tools/meals.ts): edit and delete recipes and
// saved meals, the cook log, collections, a library-shuffle draft, and a planned night's
// pool picks.
import { getRecipe, listIngredients, listSteps, presentRecipe, shuffleMonth, shuffleWeek, softDeleteRecipe, updateRecipe } from '../../meals/meals.service'
import { getMeal, presentMeal, softDeleteMeal, updateMeal } from '../../meals/meal-builder.service'
import type { IngredientInput, StepInput, UpdateRecipeInput } from '../../meals/meals.types'
import { markRecipeCooked, householdToday } from '../../cookbook/cookbook.service'
import { readCookInput } from '../../cookbook/cook-log'
import {
  addItems,
  collectionContents,
  createCollection,
  deleteCollection,
  getCollection,
  listCollections,
  presentCollection,
  removeItems,
  updateCollection,
} from '../../cookbook/collections'
import { loadEntry, markEntryCooked, presentEntryById, rerollEntry, rerollRange, setEntryPick } from '../../cookbook/planned-nights'
import { assertMealInHousehold, assertRecipeInHousehold } from '../../../platform/household-refs'
import { clientErrorStatus } from '../../../platform/http-error'
import { defineTool, ToolInputError } from '../registry'
import { capped, DATE_SCHEMA, ID_SCHEMA, isUuid, optBool, optDate, optEnum, optNumber, optString, reqUuid, truncNote } from '../args'
import { MEAL_TYPE_LIST, optWholeNumber, presentEntryForAgent, presentMealForAgent, readIngredients, readTags } from './meals'
import { DATA_NOTE, DESTRUCTIVE, READ, WRITE } from './shared'

const MAX_COLLECTION_IDS = 100
const MAX_COLLECTION_ROWS = 100

const RATING = { type: 'integer', minimum: 1, maximum: 5 }
const COOK_PROPS = {
  note: { type: 'string', maxLength: 1000 },
  taste: { ...RATING, description: 'How good it was, 1–5' },
  filling: { ...RATING, description: 'How filling, 1–5' },
  cost: { ...RATING, description: 'How pricey, 1–5' },
}

function cookBody(args: Record<string, unknown>) {
  return readCookInput({ date: args.date, note: optString(args, 'note', 1000), taste: args.taste, filling: args.filling, cost: args.cost })
}

// A nullable text field: null clears it, absent leaves it.
function nullableText(args: Record<string, unknown>, key: string, max: number): string | null | undefined {
  if (args[key] === null) return null
  return optString(args, key, max)
}

function nullableWhole(args: Record<string, unknown>, key: string, min: number, max: number): number | null | undefined {
  if (args[key] === null) return null
  return optWholeNumber(args, key, min, max)
}

function idList(args: Record<string, unknown>, key: string): string[] {
  const v = args[key]
  if (v === undefined) return []
  if (!Array.isArray(v) || v.length > MAX_COLLECTION_IDS || !v.every(isUuid)) {
    throw new ToolInputError(`${key} must list at most ${MAX_COLLECTION_IDS} ids`)
  }
  return [...new Set(v as string[])]
}

const MAX_STEPS = 100
const MAX_TIMER_SECONDS = 24 * 3600

const STEP_ITEM = {
  type: 'object',
  properties: {
    instruction: { type: 'string', maxLength: 2000 },
    timerSeconds: { type: ['integer', 'null'], minimum: 1, maximum: MAX_TIMER_SECONDS, description: 'null clears the timer' },
    ingredients: { type: 'array', items: { type: 'string', maxLength: 200 }, maxItems: 30, description: 'Ingredient names this step uses' },
  },
  required: ['instruction'],
  additionalProperties: false,
}

// updateRecipe replaces the whole step list, so a step sent as plain text takes its timer and
// ingredient links from the stored step it matches: the same text, else the same position
// when the count is unchanged. An object's own timerSeconds / ingredients win.
async function readEditedSteps(householdId: string, recipeId: string, raw: unknown): Promise<StepInput[]> {
  if (!Array.isArray(raw) || raw.length > MAX_STEPS) throw new ToolInputError(`steps must be a list of at most ${MAX_STEPS}`)
  const stored = await listSteps(householdId, recipeId)
  const used = new Set<number>()
  return raw.map((item, i) => {
    const o = (typeof item === 'string' ? { instruction: item } : item) as Record<string, unknown> | null
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw new ToolInputError(`step ${i + 1} must be text or { instruction, timerSeconds?, ingredients? }`)
    const instruction = optString(o, 'instruction', 2000)
    if (!instruction) throw new ToolInputError(`step ${i + 1} needs an instruction`)
    let match = stored.findIndex((s, j) => !used.has(j) && s.instruction.trim() === instruction)
    if (match < 0 && raw.length === stored.length && !used.has(i)) match = i
    if (match >= 0) used.add(match)
    const prior = match >= 0 ? stored[match] : undefined
    let timerSeconds = prior?.timerSeconds ?? null
    if (o.timerSeconds !== undefined) {
      if (o.timerSeconds !== null && (!Number.isInteger(o.timerSeconds) || (o.timerSeconds as number) < 1 || (o.timerSeconds as number) > MAX_TIMER_SECONDS)) {
        throw new ToolInputError(`step ${i + 1}: timerSeconds must be a whole number of seconds up to ${MAX_TIMER_SECONDS}, or null`)
      }
      timerSeconds = o.timerSeconds as number | null
    }
    let ingredients = prior?.ingredients ?? []
    if (o.ingredients !== undefined) {
      if (!Array.isArray(o.ingredients) || o.ingredients.length > 30 || !o.ingredients.every((n) => typeof n === 'string')) {
        throw new ToolInputError(`step ${i + 1}: ingredients must be a list of at most 30 names`)
      }
      ingredients = (o.ingredients as string[]).map((n) => n.trim().slice(0, 200)).filter(Boolean)
    }
    return { instruction, timerSeconds, ingredients }
  })
}

// An ingredient whose `display` is not sent keeps the stored one for the same name, so a
// "salt to taste" line survives an edit of the list.
async function keepIngredientDisplay(householdId: string, recipeId: string, raw: unknown[], parsed: IngredientInput[]): Promise<IngredientInput[]> {
  const stored = new Map((await listIngredients(householdId, recipeId)).map((i) => [i.name.trim().toLowerCase(), i.display]))
  return parsed.map((ing, i) => {
    const o = raw[i] as Record<string, unknown>
    const display = o.display === null ? null : optString(o, 'display', 200) ?? stored.get(ing.name.toLowerCase()) ?? null
    return { ...ing, display }
  })
}

const INGREDIENT_ITEM = {
  type: 'object',
  properties: {
    name: { type: 'string', maxLength: 200 },
    amount: { type: 'number' },
    unit: { type: 'string', maxLength: 40 },
    prepNote: { type: 'string', maxLength: 200 },
    section: { type: 'string', maxLength: 80 },
    display: { type: ['string', 'null'], maxLength: 200, description: 'How the line reads, e.g. "salt to taste"; kept when left out' },
  },
  required: ['name'],
  additionalProperties: false,
}

defineTool({
  name: 'update_recipe',
  description:
    "Edit a recipe in the library: pass recipeId (from search_recipes) and only what changes. ingredients or steps, when sent, replace the whole list (read it with get_recipe first and send it back edited). null clears description, prepTimeMinutes, cookTimeMinutes, cuisine, notes or sourceName." +
    DATA_NOTE,
  scope: 'meals:write',
  module: 'meals',
  annotations: { title: 'Edit a recipe', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      recipeId: { ...ID_SCHEMA, description: 'A recipe id from search_recipes' },
      title: { type: 'string', maxLength: 200 },
      description: { type: ['string', 'null'], maxLength: 1000 },
      servings: { type: 'integer', minimum: 1, maximum: 100 },
      prepTimeMinutes: { type: ['integer', 'null'], minimum: 0, maximum: 1440 },
      cookTimeMinutes: { type: ['integer', 'null'], minimum: 0, maximum: 1440 },
      cuisine: { type: ['string', 'null'], maxLength: 60 },
      tags: { type: 'array', items: { type: 'string', maxLength: 40 }, maxItems: 20 },
      isFavorite: { type: 'boolean' },
      ingredients: { type: 'array', maxItems: 100, items: INGREDIENT_ITEM, description: 'The full new ingredient list' },
      steps: {
        type: 'array',
        maxItems: MAX_STEPS,
        items: { anyOf: [{ type: 'string', maxLength: 2000 }, STEP_ITEM] },
        description: 'The full new step list, in order. A plain string keeps the timer and ingredient links of the step it matches (same text, or same position when the count is unchanged); an object sets them.',
      },
      notes: { type: ['string', 'null'], maxLength: 4000 },
      sourceName: { type: ['string', 'null'], maxLength: 200 },
    },
    required: ['recipeId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const recipeId = reqUuid(args, 'recipeId')
    const patch: UpdateRecipeInput = {}
    if (args.title !== undefined) {
      const title = optString(args, 'title', 200)
      if (!title) throw new ToolInputError('title cannot be empty')
      patch.title = title
    }
    const text: Array<[keyof UpdateRecipeInput, number]> = [['description', 1000], ['cuisine', 60], ['notes', 4000], ['sourceName', 200]]
    for (const [key, max] of text) {
      const v = nullableText(args, key, max)
      if (v !== undefined) (patch as Record<string, unknown>)[key] = v
    }
    const servings = optWholeNumber(args, 'servings', 1, 100)
    if (servings !== undefined) patch.servings = servings
    for (const key of ['prepTimeMinutes', 'cookTimeMinutes'] as const) {
      const v = nullableWhole(args, key, 0, 1440)
      if (v !== undefined) patch[key] = v
    }
    const tags = readTags(args.tags)
    if (tags) patch.tags = tags
    const fav = optBool(args, 'isFavorite')
    if (fav !== undefined) patch.isFavorite = fav
    const ingredients = readIngredients(args.ingredients)
    if (ingredients) {
      if (ingredients.some((i) => !i.name)) throw new ToolInputError('every ingredient needs a name')
      patch.ingredients = await keepIngredientDisplay(tenant.householdId, recipeId, args.ingredients as unknown[], ingredients)
    }
    if (args.steps !== undefined) patch.steps = await readEditedSteps(tenant.householdId, recipeId, args.steps)
    if (!Object.keys(patch).length) throw new ToolInputError('pass at least one field to change')
    let row
    try {
      row = await updateRecipe(tenant, recipeId, patch)
    } catch (err) {
      // The route answers any failed update as a 400; a 4xx the service threw keeps its message.
      if (clientErrorStatus(err)) throw err
      throw new ToolInputError('could not update the recipe')
    }
    if (!row) throw new ToolInputError('recipe not found')
    const r = presentRecipe(row)
    return {
      data: { recipe: { id: r.id, title: r.title, servings: r.servings, prepTimeMinutes: r.prepTimeMinutes, cookTimeMinutes: r.cookTimeMinutes, cuisine: r.cuisine, tags: r.tags, isFavorite: r.isFavorite } },
      summary: `Updated the recipe ${r.title}.`,
    }
  },
})

defineTool({
  name: 'delete_recipe',
  description:
    'Permanently delete a recipe from the library, with its ingredients and steps. This cannot be undone from here, so confirm with the person first. Meals already planned keep their slot, and grocery items added from it stay on the list (remove_recipe_from_grocery_list takes them off first).' + DATA_NOTE,
  scope: 'meals:write',
  module: 'meals',
  annotations: { title: 'Delete a recipe', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: { recipeId: { ...ID_SCHEMA, description: 'A recipe id from search_recipes' } },
    required: ['recipeId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const recipeId = reqUuid(args, 'recipeId')
    const row = await getRecipe(tenant.householdId, recipeId)
    if (!row || !(await softDeleteRecipe(tenant, recipeId))) throw new ToolInputError('recipe not found')
    return { data: { recipeId, deleted: true }, summary: `Deleted the recipe ${row.title}.` }
  },
})

defineTool({
  name: 'update_meal',
  description:
    'Edit a saved meal (a named combination of recipes): rename it, set servings, or save: false to take it out of the meal library. mealId comes from search_meals.' + DATA_NOTE,
  scope: 'meals:write',
  module: 'meals',
  annotations: { title: 'Edit a saved meal', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      mealId: { ...ID_SCHEMA, description: 'A meal id from search_meals' },
      name: { type: 'string', maxLength: 120 },
      servings: { type: 'integer', minimum: 1, maximum: 100 },
      save: { type: 'boolean', description: 'Keep it in the meal library' },
    },
    required: ['mealId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const mealId = reqUuid(args, 'mealId')
    const patch: { name?: string; servings?: number; isSaved?: boolean } = {}
    if (args.name !== undefined) {
      const name = optString(args, 'name', 120)
      if (!name) throw new ToolInputError('name cannot be empty')
      patch.name = name
    }
    const servings = optWholeNumber(args, 'servings', 1, 100)
    if (servings !== undefined) patch.servings = servings
    const save = optBool(args, 'save')
    if (save !== undefined) patch.isSaved = save
    if (!Object.keys(patch).length) throw new ToolInputError('pass at least one field to change')
    if (!(await getMeal(tenant.householdId, mealId))) throw new ToolInputError('meal not found')
    const meal = await updateMeal(tenant.householdId, mealId, patch)
    if (!meal) throw new ToolInputError('meal not found')
    const presented = presentMealForAgent(await presentMeal(tenant.householdId, meal))
    return { data: { meal: presented }, summary: `Updated the meal ${presented.name}.` }
  },
})

defineTool({
  name: 'delete_meal',
  description:
    'Permanently delete a saved meal from the meal library, and any night planned with this exact meal. Nights planned from the library keep their own copy. The recipes it combined stay. This cannot be undone from here, so confirm with the person first.' +
    DATA_NOTE,
  scope: 'meals:write',
  module: 'meals',
  annotations: { title: 'Delete a saved meal', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: { mealId: { ...ID_SCHEMA, description: 'A meal id from search_meals' } },
    required: ['mealId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const mealId = reqUuid(args, 'mealId')
    const meal = await getMeal(tenant.householdId, mealId)
    if (!meal) throw new ToolInputError('meal not found')
    if (!meal.is_saved) throw new ToolInputError("this meal is one planned night's own copy, not a library meal; clear the night with unplan_meal")
    if (!(await softDeleteMeal(tenant.householdId, mealId))) throw new ToolInputError('meal not found')
    return { data: { mealId, deleted: true }, summary: `Deleted the meal ${meal.name}.` }
  },
})

defineTool({
  name: 'log_cook',
  description:
    "Log that a recipe was cooked (Mark cooked on the recipe page), with an optional note and 1–5 ratings. date defaults to today in the household's time zone; a cook logged for today also marks today's planned slot for that recipe cooked. For a planned night of several dishes use mark_meal_cooked." +
    DATA_NOTE,
  scope: 'meals:write',
  module: 'meals',
  annotations: { title: 'Log a cook', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: { recipeId: { ...ID_SCHEMA, description: 'A recipe id from search_recipes' }, date: { ...DATE_SCHEMA, description: 'When it was cooked, YYYY-MM-DD' }, ...COOK_PROPS },
    required: ['recipeId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const recipeId = reqUuid(args, 'recipeId')
    const result = await markRecipeCooked(tenant, recipeId, cookBody(args))
    if (!result) throw new ToolInputError('recipe not found')
    return { data: { cook: result.cook }, summary: `Logged a cook of ${result.recipe.title} on ${result.cook.cookedOn}.`, createdId: result.cook.id }
  },
})

defineTool({
  name: 'mark_meal_cooked',
  description:
    "Mark a planned night cooked: every dish on it gets a cook logged (dated the night unless date says otherwise) and the slot shows as cooked. Safe to repeat; a dish already logged for that night is skipped. entryId is an entry id from get_meal_plan." +
    DATA_NOTE,
  scope: 'meals:write',
  module: 'meals',
  annotations: { title: 'Mark a planned meal cooked', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: { entryId: { ...ID_SCHEMA, description: 'An entry id from get_meal_plan' }, date: DATE_SCHEMA, ...COOK_PROPS },
    required: ['entryId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const entry = await loadEntry(tenant.householdId, reqUuid(args, 'entryId'))
    if (!entry) throw new ToolInputError('entry not found')
    const cooks = await markEntryCooked(tenant, entry, cookBody(args))
    const presented = await presentEntryById(tenant.householdId, entry)
    return { data: { cooks, entry: presented && presentEntryForAgent(presented) }, summary: `Marked ${entry.date} cooked; ${cooks.length} dish(es) logged.` }
  },
})

defineTool({
  name: 'list_collections',
  description:
    "The household's recipe collections (\"Seafood\", \"Rice dishes\") with how many recipes and saved meals each holds. Pass collectionId for that collection's recipes and meals (a meal shows when it is in the collection or one of its recipes is)." +
    DATA_NOTE,
  scope: 'meals:read',
  module: 'meals',
  annotations: { title: 'List collections', ...READ },
  inputSchema: {
    type: 'object',
    properties: { collectionId: { ...ID_SCHEMA, description: "Return this collection's recipes and meals" } },
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const collectionId = args.collectionId === undefined ? undefined : reqUuid(args, 'collectionId')
    const items = await listCollections(tenant.householdId)
    if (!collectionId) return { data: { items }, summary: `${items.length} collection(s).` }
    const c = await getCollection(tenant.householdId, collectionId)
    if (!c) throw new ToolInputError('collection not found')
    const contents = await collectionContents(tenant.householdId, c.id, await householdToday(tenant.householdId))
    const recipes = capped(contents.recipes.map((r) => ({ id: r.id, title: r.title })), MAX_COLLECTION_ROWS)
    const meals = capped(contents.meals.map((m) => ({ id: m.id, name: m.title, inherited: m.inherited })), MAX_COLLECTION_ROWS)
    return {
      data: { items, collection: { ...presentCollection(c, { recipes: recipes.total, meals: meals.total }), recipes: recipes.items, meals: meals.items } },
      summary: `${c.name}: ${recipes.total} recipe(s), ${meals.total} saved meal(s)${truncNote(recipes)}.`,
    }
  },
})

const COLLECTION_IDS = { type: 'array', items: ID_SCHEMA, maxItems: MAX_COLLECTION_IDS }

defineTool({
  name: 'create_collection',
  description: 'Make a recipe collection, optionally filled with recipes (from search_recipes) and saved meals (from search_meals).' + DATA_NOTE,
  scope: 'meals:write',
  module: 'meals',
  annotations: { title: 'Create a collection', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: { name: { type: 'string', maxLength: 80 }, emoji: { type: 'string', maxLength: 16 }, recipeIds: COLLECTION_IDS, mealIds: COLLECTION_IDS },
    required: ['name'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const name = optString(args, 'name', 80)
    if (!name) throw new ToolInputError('name is required')
    const items = { recipeIds: idList(args, 'recipeIds'), mealIds: idList(args, 'mealIds') }
    // Checked before the insert, so a foreign id never leaves an empty collection behind.
    for (const id of items.recipeIds) await assertRecipeInHousehold(tenant.householdId, id)
    for (const id of items.mealIds) await assertMealInHousehold(tenant.householdId, id)
    const c = await createCollection(tenant, { name, emoji: optString(args, 'emoji', 16) ?? null })
    if (items.recipeIds.length || items.mealIds.length) await addItems(tenant.householdId, c.id, items)
    return { data: { collection: presentCollection(c, { recipes: items.recipeIds.length, meals: items.mealIds.length }) }, summary: `Created the collection ${c.name}.`, createdId: c.id }
  },
})

defineTool({
  name: 'update_collection',
  description:
    'Rename a collection, change its emoji (null clears it), or add and remove recipes and saved meals. Pass collectionId (from list_collections) and only what changes. Removing a recipe leaves the recipe in the library.' +
    DATA_NOTE,
  scope: 'meals:write',
  module: 'meals',
  annotations: { title: 'Edit a collection', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      collectionId: { ...ID_SCHEMA, description: 'A collection id from list_collections' },
      name: { type: 'string', maxLength: 80 },
      emoji: { type: ['string', 'null'], maxLength: 16 },
      addRecipeIds: COLLECTION_IDS,
      removeRecipeIds: COLLECTION_IDS,
      addMealIds: COLLECTION_IDS,
      removeMealIds: COLLECTION_IDS,
    },
    required: ['collectionId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const collectionId = reqUuid(args, 'collectionId')
    const patch: { name?: string; emoji?: string | null } = {}
    if (args.name !== undefined) {
      const name = optString(args, 'name', 80)
      if (!name) throw new ToolInputError('name cannot be empty')
      patch.name = name
    }
    const emoji = nullableText(args, 'emoji', 16)
    if (emoji !== undefined) patch.emoji = emoji
    const add = { recipeIds: idList(args, 'addRecipeIds'), mealIds: idList(args, 'addMealIds') }
    const remove = { recipeIds: idList(args, 'removeRecipeIds'), mealIds: idList(args, 'removeMealIds') }
    const adds = add.recipeIds.length + add.mealIds.length
    const removes = remove.recipeIds.length + remove.mealIds.length
    if (!Object.keys(patch).length && !adds && !removes) throw new ToolInputError('pass at least one change')
    const c = await getCollection(tenant.householdId, collectionId)
    if (!c) throw new ToolInputError('collection not found')
    // Every step that can refuse (a foreign id, a taken name) runs before any membership
    // change, so a refused call changes nothing.
    for (const id of add.recipeIds) await assertRecipeInHousehold(tenant.householdId, id)
    for (const id of add.mealIds) await assertMealInHousehold(tenant.householdId, id)
    const updated = Object.keys(patch).length ? await updateCollection(tenant.householdId, c.id, patch) : c
    if (!updated) throw new ToolInputError('collection not found')
    if (adds) await addItems(tenant.householdId, c.id, add)
    if (removes) await removeItems(c.id, remove)
    const withCounts = (await listCollections(tenant.householdId)).find((x) => x.id === updated.id) ?? presentCollection(updated)
    return { data: { collection: withCounts }, summary: `Updated the collection ${updated.name}${adds ? `; added ${adds}` : ''}${removes ? `; removed ${removes}` : ''}.` }
  },
})

defineTool({
  name: 'delete_collection',
  description:
    'Permanently delete a collection. The recipes and meals in it stay in the library. This cannot be undone from here, so confirm with the person first.' + DATA_NOTE,
  scope: 'meals:write',
  module: 'meals',
  annotations: { title: 'Delete a collection', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: { collectionId: { ...ID_SCHEMA, description: 'A collection id from list_collections' } },
    required: ['collectionId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const collectionId = reqUuid(args, 'collectionId')
    if (!(await deleteCollection(tenant.householdId, collectionId))) throw new ToolInputError('collection not found')
    return { data: { collectionId, deleted: true }, summary: 'Deleted the collection.' }
  },
})

const RANGES = ['week', 'month'] as const

defineTool({
  name: 'suggest_meal_plan',
  description:
    "Draft meals for the empty slots of a week (start..start+6, one meal type, default dinner) or the empty dinners of start's month (on weekdays, 0=Sunday…6=Saturday, default Mon–Fri), shuffled from the household's own recipe library like Shuffle in the planner. It skips recipes already planned in that window or cooked in the last two weeks. Nothing is written: show the person the draft, then plan the ones they keep with plan_meal. You can also pick recipes yourself with search_recipes." +
    DATA_NOTE,
  scope: 'meals:read',
  module: 'meals',
  annotations: { title: 'Suggest a meal plan', ...READ },
  inputSchema: {
    type: 'object',
    properties: {
      range: { type: 'string', enum: [...RANGES] },
      start: { ...DATE_SCHEMA, description: 'First day of the week, or any day in the month (default today)' },
      mealType: { type: 'string', enum: [...MEAL_TYPE_LIST], description: 'Week only; default dinner' },
      weekdays: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, maxItems: 7, description: 'Month only' },
      cookingFor: { type: 'integer', minimum: 1, maximum: 50, description: 'Servings (default the household size)' },
    },
    required: ['range'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const range = optEnum(args, 'range', RANGES)
    if (!range) throw new ToolInputError('range must be week or month')
    const start = optDate(args, 'start') ?? (await householdToday(tenant.householdId))
    const cookingFor = optWholeNumber(args, 'cookingFor', 1, 50) ?? null
    let draft
    if (range === 'week') {
      draft = await shuffleWeek(tenant, { start, mealType: optEnum(args, 'mealType', MEAL_TYPE_LIST), cookingFor })
    } else {
      const raw = args.weekdays
      if (raw !== undefined && (!Array.isArray(raw) || raw.length > 7 || !raw.every((d) => Number.isInteger(d) && d >= 0 && d <= 6))) {
        throw new ToolInputError('weekdays must list days 0 (Sunday) to 6 (Saturday)')
      }
      draft = await shuffleMonth(tenant, { start, weekdays: raw as number[] | undefined, cookingFor })
    }
    const suggestions = draft.suggestions.map((s) => ({ date: s.date, mealType: s.mealType, recipeId: s.recipeId, title: s.title, minutes: s.minutes, servings: s.servings }))
    const named = suggestions.map((s) => `${s.date} ${s.title}`).join(', ')
    return {
      data: { start: draft.start, mealType: draft.mealType, suggestions },
      summary: suggestions.length ? `Drafted ${suggestions.length} ${draft.mealType}(s), not yet planned: ${named}.` : 'No empty slots to fill, or no eligible recipes in the library.',
    }
  },
})

defineTool({
  name: 'reroll_meal',
  description:
    "Re-pick the shuffle-pool dishes of a saved meal on the plan (a side drawn from a tag, collection or recipe list). Pass entryId (from get_meal_plan) to reroll that night, optionally just one slotId; or start (YYYY-MM-DD) and days (1–45, default 7) to reroll every unlocked pick in that window. Locked picks never change. The calendar and an auto-built grocery list follow." +
    DATA_NOTE,
  scope: 'meals:write',
  module: 'meals',
  annotations: { title: 'Reroll meal picks', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      entryId: { ...ID_SCHEMA, description: 'An entry id from get_meal_plan' },
      slotId: { ...ID_SCHEMA, description: "Only this pool slot (a pick's slotId)" },
      start: DATE_SCHEMA,
      days: { type: 'integer', minimum: 1, maximum: 45 },
    },
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const entryId = args.entryId === undefined ? undefined : reqUuid(args, 'entryId')
    const start = optDate(args, 'start')
    if (!entryId === !start) throw new ToolInputError('give entryId or start (not both)')
    if (start) {
      const days = optWholeNumber(args, 'days', 1, 45) ?? 7
      const rerolled = await rerollRange(tenant, start, days)
      return { data: { start, days, rerolled }, summary: `Rerolled ${rerolled} night(s) from ${start}.` }
    }
    const entry = await loadEntry(tenant.householdId, entryId!)
    if (!entry) throw new ToolInputError('entry not found')
    const slotId = args.slotId === undefined ? undefined : reqUuid(args, 'slotId')
    const changed = await rerollEntry(tenant, entry, { slotId })
    const presented = await presentEntryById(tenant.householdId, entry)
    return { data: { changed, entry: presented && presentEntryForAgent(presented) }, summary: changed ? `Rerolled ${changed} pick(s) on ${entry.date}.` : `Nothing to reroll on ${entry.date} (no unlocked picks).` }
  },
})

defineTool({
  name: 'set_meal_pick',
  description:
    "Swap or lock one shuffle-pool pick on a planned night: entryId from get_meal_plan, slotId and index (pickIndex) from that entry's picks. recipeId swaps in any household recipe for that night only (the saved meal is unchanged); locked true keeps it through rerolls, false frees it." +
    DATA_NOTE,
  scope: 'meals:write',
  module: 'meals',
  annotations: { title: 'Set a meal pick', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      entryId: { ...ID_SCHEMA, description: 'An entry id from get_meal_plan' },
      slotId: ID_SCHEMA,
      index: { type: 'integer', minimum: 0, maximum: 9 },
      recipeId: { ...ID_SCHEMA, description: 'A recipe id from search_recipes' },
      locked: { type: 'boolean' },
    },
    required: ['entryId', 'slotId', 'index'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const entryId = reqUuid(args, 'entryId')
    const slotId = reqUuid(args, 'slotId')
    const index = optNumber(args, 'index')
    if (index === undefined || !Number.isInteger(index) || index < 0) throw new ToolInputError('index must be a pickIndex from get_meal_plan')
    const recipeId = args.recipeId === undefined ? undefined : reqUuid(args, 'recipeId')
    const locked = optBool(args, 'locked')
    if (recipeId === undefined && locked === undefined) throw new ToolInputError('pass recipeId or locked')
    const entry = await loadEntry(tenant.householdId, entryId)
    if (!entry || !entry.meal_id) throw new ToolInputError('entry not found (or it is not a saved meal with picks)')
    const result = await setEntryPick(tenant, entry, { slotId, index, recipeId, locked })
    if (result !== 'ok') throw new ToolInputError(`${result} not found`)
    const presented = await presentEntryById(tenant.householdId, entry)
    return { data: { entry: presented && presentEntryForAgent(presented) }, summary: `Updated the pick on ${entry.date}.` }
  },
})
