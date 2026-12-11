import { createRecipeFromInput, getOverrides, getRecipe, listIngredients, listRecipes, listSteps, planMealSlot, presentEntry, unplanMealSlot, presentIngredient, presentRecipe, weekEntries } from '../../meals/meals.service'
import { countSavedMeals, createMealFromInput, getMeal, listMeals, presentMeal, scheduleMeal } from '../../meals/meal-builder.service'
import type { IngredientInput, StepInput } from '../../meals/meals.types'
import { householdWeekStart, householdWeekStartFor } from '../../lists/lists.service'
import { rankCandidates } from '../../capture/candidate-match'
import { defineTool, ToolInputError } from '../registry'
import { capped, DATE_SCHEMA, ID_SCHEMA, isUuid, optBool, optDate, optEnum, optNumber, optString, optUuid, reqString, reqUuid, truncNote } from '../args'
import { DATA_NOTE, DESTRUCTIVE, READ, WRITE } from './shared'
import { MAX_INGREDIENTS, MAX_MEAL_DISHES, MAX_STEPS, MAX_TAGS } from '../../meals/recipe-limits'

const DEFAULT_RECIPES = 10
const MAX_RECIPES = 25

type Entry = Awaited<ReturnType<typeof weekEntries>>[number]

export function presentEntryForAgent(e: Entry) {
  return {
    id: e.id,
    date: e.date,
    mealType: e.mealType,
    title: e.recipe?.title ?? e.meal?.name ?? e.title,
    recipeId: e.recipeId,
    mealId: e.mealId,
    dishes: e.meal ? e.meal.recipes.map((r) => ({ recipeId: r.recipeId, title: r.title })) : [],
    // A saved meal's shuffle-pool picks for this night: reroll_meal and set_meal_pick take slotId + pickIndex.
    picks: e.dishes.filter((d) => d.source === 'pick').map((d) => ({ slotId: d.slotId, pickIndex: d.pickIndex, recipeId: d.recipeId, title: d.title, locked: d.locked })),
    status: e.status,
    cook: e.cook ? { id: e.cook.personId, name: e.cook.name } : null,
  }
}

defineTool({
  name: 'get_meal_plan',
  description:
    "The meal plan for one household week (breakfast, lunch, dinner, snack per day). week is any date in it (default this week); weekStart in the result is the server's key for that week." +
    DATA_NOTE,
  scope: 'meals:read',
  module: 'meals',
  annotations: { title: 'Get the meal plan', ...READ },
  inputSchema: {
    type: 'object',
    properties: { week: { ...DATE_SCHEMA, description: 'Any day in the week, YYYY-MM-DD (default this week)' } },
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const week = optDate(args, 'week')
    const weekStart = week ? await householdWeekStartFor(tenant.householdId, week) : await householdWeekStart(tenant.householdId)
    const entries = (await weekEntries(tenant.householdId, weekStart, 7)).map(presentEntryForAgent)
    return { data: { weekStart, entries }, summary: `${entries.length} planned meal(s) in the week of ${weekStart}.` }
  },
})

export const MEAL_TYPE_LIST = ['breakfast', 'lunch', 'dinner', 'snack'] as const

defineTool({
  name: 'plan_meal',
  description:
    'Put a meal in a slot of the meal plan (replacing whatever was planned there). Give exactly one of: a recipeId from search_recipes, a mealId from search_meals or create_meal (a combination of recipes; the plan gets its own copy), or a free-text title such as "Leftovers" or "Pizza night". The meal also appears on the calendar.' +
    DATA_NOTE,
  scope: 'meals:write',
  module: 'meals',
  annotations: { title: 'Plan a meal', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: {
      date: { ...DATE_SCHEMA, description: 'The day, YYYY-MM-DD' },
      mealType: { type: 'string', enum: [...MEAL_TYPE_LIST] },
      recipeId: { ...ID_SCHEMA, description: 'A recipe id from search_recipes' },
      mealId: { ...ID_SCHEMA, description: 'A meal id from search_meals or create_meal' },
      title: { type: 'string', description: 'What to show when there is no recipe or meal' },
      cookPersonId: { ...ID_SCHEMA, description: "Who's cooking (from list_family)" },
    },
    required: ['date', 'mealType'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const date = optDate(args, 'date')
    const mealType = optEnum(args, 'mealType', MEAL_TYPE_LIST)
    if (!date || !mealType) throw new ToolInputError('date (YYYY-MM-DD) and mealType are required')
    const recipeId = optUuid(args, 'recipeId')
    const mealId = optUuid(args, 'mealId')
    const title = optString(args, 'title', 200)
    if ([recipeId, mealId, title].filter(Boolean).length !== 1) throw new ToolInputError('give exactly one of recipeId, mealId or title')
    const cookPersonId = optUuid(args, 'cookPersonId')
    if (mealId) {
      const meal = await getMeal(tenant.householdId, mealId)
      if (!meal) throw new ToolInputError('meal not found')
      const { entry } = await scheduleMeal(tenant, meal, { date, mealType, cookPersonId })
      return { data: { entry: presentEntry(entry) }, summary: `Planned ${meal.name} for ${mealType} on ${date}.`, createdId: entry.id }
    }
    const entry = await planMealSlot(tenant, { date, mealType, recipeId, title, cookPersonId })
    return { data: { entry: presentEntry(entry) }, summary: `Planned ${mealType} on ${date}.`, createdId: entry.id }
  },
})


export function presentMealForAgent(m: Awaited<ReturnType<typeof presentMeal>>) {
  return {
    id: m.id,
    name: m.name,
    servings: m.servings,
    isSaved: m.isSaved,
    dishes: m.recipes.map((r) => ({ recipeId: r.recipeId, title: r.title })),
  }
}

defineTool({
  name: 'unplan_meal',
  description:
    "Clear a meal plan slot (date + mealType), as removing a meal in the planner does: the planned meal goes, with its calendar event and prep reminder. The recipe or saved meal itself is kept." +
    DATA_NOTE,
  scope: 'meals:write',
  module: 'meals',
  annotations: { title: 'Unplan a meal', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: {
      date: { ...DATE_SCHEMA, description: 'The day, YYYY-MM-DD' },
      mealType: { type: 'string', enum: [...MEAL_TYPE_LIST] },
    },
    required: ['date', 'mealType'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const date = optDate(args, 'date')
    const mealType = optEnum(args, 'mealType', MEAL_TYPE_LIST)
    if (!date || !mealType) throw new ToolInputError('date (YYYY-MM-DD) and mealType are required')
    if (!(await unplanMealSlot(tenant, date, mealType))) throw new ToolInputError(`nothing planned for ${mealType} on ${date}`)
    return { data: { date, mealType, cleared: true }, summary: `Cleared ${mealType} on ${date}.` }
  },
})

defineTool({
  name: 'search_meals',
  description:
    "Search the household's saved meals — named combinations of recipes, such as \"Taco Tuesday\" = tacos + rice + salad — by the meal's name or any dish's title. librarySize is how many saved meals there are in all. A meal id works with plan_meal and add_recipe_to_grocery_list." +
    DATA_NOTE,
  scope: 'meals:read',
  module: 'meals',
  annotations: { title: 'Search saved meals', ...READ },
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Words to look for; leave out to list the newest meals' },
      limit: { type: 'integer', minimum: 1, maximum: MAX_RECIPES, description: `Default ${DEFAULT_RECIPES}` },
    },
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const q = optString(args, 'query', 200) ?? ''
    const limit = optNumber(args, 'limit') ?? DEFAULT_RECIPES
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_RECIPES) throw new ToolInputError(`limit must be 1–${MAX_RECIPES}`)
    const [meals, librarySize] = await Promise.all([listMeals(tenant.householdId, { q, limit: limit + 1 }), countSavedMeals(tenant.householdId)])
    const items = meals.slice(0, limit).map(presentMealForAgent)
    const truncated = meals.length > limit
    const head = q ? `${items.length}${truncated ? '+' : ''} of ${librarySize} saved meal(s) match "${q}"` : `${librarySize} saved meal(s) in all; showing the ${items.length} newest`
    return {
      data: { query: q, librarySize, items, truncated },
      summary: `${head}${truncated ? ' (more exist; narrow the query)' : ''}.`,
    }
  },
})

defineTool({
  name: 'create_meal',
  description:
    "Combine recipes already in the library (ids from search_recipes, in serving order) into a named meal, such as \"Taco Tuesday\". It is saved to the meal library unless save is false. Plan it with plan_meal, or shop for it with add_recipe_to_grocery_list." +
    DATA_NOTE,
  scope: 'meals:write',
  module: 'meals',
  annotations: { title: 'Create a meal from recipes', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'What the meal is called' },
      recipeIds: { type: 'array', items: ID_SCHEMA, minItems: 1, maxItems: MAX_MEAL_DISHES, description: 'Recipe ids, in order' },
      servings: { type: 'integer', minimum: 1, maximum: 100 },
      save: { type: 'boolean', description: 'Keep it in the meal library (default true)' },
    },
    required: ['name', 'recipeIds'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const name = reqString(args, 'name', 120)
    const ids = args.recipeIds
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_MEAL_DISHES) {
      throw new ToolInputError(`recipeIds must list 1–${MAX_MEAL_DISHES} recipe ids`)
    }
    const bad = ids.findIndex((id) => !isUuid(id))
    if (bad >= 0) throw new ToolInputError(`recipeIds[${bad}] (${JSON.stringify(ids[bad]).slice(0, 60)}) is not a recipe id; use an id from search_recipes`)
    if (new Set(ids).size !== ids.length) throw new ToolInputError('recipeIds lists the same recipe twice')
    const servings = optNumber(args, 'servings')
    if (servings !== undefined && (!Number.isInteger(servings) || servings < 1 || servings > 100)) {
      throw new ToolInputError('servings must be a whole number from 1 to 100')
    }
    const meal = await createMealFromInput(tenant, {
      name,
      servings,
      isSaved: optBool(args, 'save') ?? true,
      recipes: ids.map((recipeId) => ({ recipeId })),
    })
    const presented = presentMealForAgent(await presentMeal(tenant.householdId, meal))
    return { data: { meal: presented }, summary: `Created the meal ${presented.name} with ${presented.dishes.length} dish(es).`, createdId: meal.id }
  },
})


export function optWholeNumber(args: Record<string, unknown>, key: string, min: number, max: number): number | undefined {
  const v = optNumber(args, key)
  if (v !== undefined && (!Number.isInteger(v) || v < min || v > max)) {
    throw new ToolInputError(`${key} must be a whole number from ${min} to ${max}`)
  }
  return v
}

export function readIngredients(raw: unknown): IngredientInput[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw) || raw.length > MAX_INGREDIENTS) throw new ToolInputError(`ingredients must be a list of at most ${MAX_INGREDIENTS}`)
  return raw.map((it, i) => {
    if (!it || typeof it !== 'object' || Array.isArray(it)) throw new ToolInputError(`ingredient ${i + 1} must be an object`)
    const o = it as Record<string, unknown>
    if (typeof o.name !== 'string') throw new ToolInputError(`ingredient ${i + 1} needs a name`)
    const amount = optNumber(o, 'amount')
    if (amount !== undefined && !(amount > 0)) throw new ToolInputError(`ingredient ${i + 1}: amount must be positive`)
    return {
      name: o.name.trim().slice(0, 200),
      amount: amount ?? null,
      unit: optString(o, 'unit', 40) ?? null,
      prepNote: optString(o, 'prepNote', 200) ?? null,
      section: optString(o, 'section', 80) ?? null,
    }
  })
}

export function readSteps(raw: unknown): StepInput[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw) || raw.length > MAX_STEPS || !raw.every((s) => typeof s === 'string' && s.trim())) {
    throw new ToolInputError(`steps must be a list of at most ${MAX_STEPS} non-empty strings`)
  }
  return raw.map((s: string) => ({ instruction: s.trim().slice(0, 2000) }))
}

export function readTags(raw: unknown): string[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw) || raw.length > MAX_TAGS || !raw.every((t) => typeof t === 'string')) {
    throw new ToolInputError(`tags must be a list of at most ${MAX_TAGS} strings`)
  }
  return raw.map((t: string) => t.trim().slice(0, 40)).filter(Boolean)
}

defineTool({
  name: 'create_recipe',
  description:
    'Add a new recipe to the household library: a title plus, ideally, ingredients (name, amount, unit) and steps. To save a recipe from a web page, read the page yourself and pass its contents here. The new recipe id works with plan_meal, create_meal and add_recipe_to_grocery_list.' +
    DATA_NOTE,
  scope: 'meals:write',
  module: 'meals',
  annotations: { title: 'Create a recipe', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      description: { type: 'string', description: 'A sentence or two about the dish' },
      servings: { type: 'integer', minimum: 1, maximum: 100 },
      prepTimeMinutes: { type: 'integer', minimum: 0, maximum: 1440 },
      cookTimeMinutes: { type: 'integer', minimum: 0, maximum: 1440 },
      cuisine: { type: 'string', description: 'e.g. Mexican, Italian' },
      tags: { type: 'array', items: { type: 'string' }, maxItems: MAX_TAGS },
      ingredients: {
        type: 'array',
        maxItems: MAX_INGREDIENTS,
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'e.g. "yellow onion"' },
            amount: { type: 'number', description: 'e.g. 1.5' },
            unit: { type: 'string', description: 'e.g. "cup", "lb"' },
            prepNote: { type: 'string', description: 'e.g. "diced"' },
            section: { type: 'string', description: 'A group within the recipe, e.g. "Sauce"' },
          },
          required: ['name'],
          additionalProperties: false,
        },
      },
      steps: { type: 'array', items: { type: 'string' }, maxItems: MAX_STEPS, description: 'One instruction per step, in order' },
      notes: { type: 'string' },
      sourceName: { type: 'string', description: 'Where it came from, e.g. a cookbook or a site name' },
    },
    required: ['title'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const recipe = await createRecipeFromInput(tenant, {
      title: reqString(args, 'title', 200),
      description: optString(args, 'description', 1000) ?? null,
      servings: optWholeNumber(args, 'servings', 1, 100),
      prepTimeMinutes: optWholeNumber(args, 'prepTimeMinutes', 0, 1440) ?? null,
      cookTimeMinutes: optWholeNumber(args, 'cookTimeMinutes', 0, 1440) ?? null,
      cuisine: optString(args, 'cuisine', 60) ?? null,
      tags: readTags(args.tags),
      ingredients: readIngredients(args.ingredients),
      steps: readSteps(args.steps),
      notes: optString(args, 'notes', 4000) ?? null,
      sourceName: optString(args, 'sourceName', 200) ?? null,
    })
    const r = presentRecipe(recipe)
    return {
      data: { recipe: { id: r.id, title: r.title, servings: r.servings, prepTimeMinutes: r.prepTimeMinutes, cookTimeMinutes: r.cookTimeMinutes, tags: r.tags } },
      summary: `Added the recipe ${r.title}.`,
      createdId: r.id,
    }
  },
})

defineTool({
  name: 'search_recipes',
  description:
    "Search the household's recipe library by words in the title, tags, cuisine or protein, best matches first; leave out query to list the library A–Z. librarySize is how many recipes there are in all. A recipe id works with get_recipe (ingredients and steps), plan_meal, create_meal and add_recipe_to_grocery_list. For combinations of recipes, use search_meals." +
    DATA_NOTE,
  scope: 'meals:read',
  module: 'meals',
  annotations: { title: 'Search recipes', ...READ },
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Words to look for, e.g. "chicken tacos"; leave out to list every recipe A–Z' },
      limit: { type: 'integer', minimum: 1, maximum: MAX_RECIPES, description: `Default ${DEFAULT_RECIPES}` },
    },
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const q = optString(args, 'query', 200)
    const limit = optNumber(args, 'limit') ?? DEFAULT_RECIPES
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_RECIPES) throw new ToolInputError(`limit must be 1–${MAX_RECIPES}`)
    // listRecipes is already in title order, which is the no-query listing.
    const recipes = (await listRecipes(tenant.householdId)).map(presentRecipe)
    const librarySize = recipes.length
    const byId = new Map(recipes.map((r) => [r.id, r]))
    const matched = q
      ? rankCandidates(
          q,
          recipes.map((r) => ({ id: r.id, title: r.title, keywords: [...r.tags, r.cuisine, r.protein, r.category].filter((k): k is string => !!k) }))
        ).map((m) => byId.get(m.id)!)
      : recipes
    const c = capped(
      matched.map((r) => ({ id: r.id, title: r.title, tags: r.tags, cuisine: r.cuisine, prepTimeMinutes: r.prepTimeMinutes, cookTimeMinutes: r.cookTimeMinutes, servings: r.servings, isFavorite: r.isFavorite })),
      limit
    )
    const head = q ? `${c.total} of ${librarySize} recipe(s) match "${q}"` : `${librarySize} recipe(s) in the library`
    return { data: { query: q ?? '', librarySize, ...c }, summary: `${head}${truncNote(c)}.` }
  },
})

defineTool({
  name: 'get_recipe',
  description:
    "One recipe in full: its ingredients (with amounts and the household's substitutions) and its steps (with the household's notes), as the recipe page shows them. recipeId comes from search_recipes, get_meal_plan or search_meals." +
    DATA_NOTE,
  scope: 'meals:read',
  module: 'meals',
  annotations: { title: 'Get a recipe', ...READ },
  inputSchema: {
    type: 'object',
    properties: { recipeId: { ...ID_SCHEMA, description: 'A recipe id from search_recipes, get_meal_plan or search_meals' } },
    required: ['recipeId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const recipeId = reqUuid(args, 'recipeId')
    const row = await getRecipe(tenant.householdId, recipeId)
    if (!row) throw new ToolInputError('recipe not found')
    const ov = getOverrides(row)
    const [ingredients, steps] = await Promise.all([listIngredients(tenant.householdId, recipeId), listSteps(tenant.householdId, recipeId)])
    const r = presentRecipe(row)
    const recipe = {
      id: r.id,
      title: r.title,
      description: r.description,
      servings: r.servings,
      prepTimeMinutes: r.prepTimeMinutes,
      cookTimeMinutes: r.cookTimeMinutes,
      cuisine: r.cuisine,
      tags: r.tags,
      notes: r.notes,
      userNotes: r.userNotes,
      ingredients: ingredients.map((i) => {
        const p = presentIngredient(i)
        return { name: p.name, amount: p.amount, unit: p.unit, prepNote: p.prepNote, display: p.display, section: p.section, sub: ov.subs?.[i.name.trim().toLowerCase()] ?? null }
      }),
      steps: steps.map((s) => ({ stepNumber: s.stepNumber, instruction: s.instruction, timerSeconds: s.timerSeconds, ingredients: s.ingredients, note: ov.stepNotes?.[String(s.stepNumber)] ?? null })),
    }
    return {
      data: { recipe },
      summary: `${r.title}: ${recipe.ingredients.length} ingredient(s), ${recipe.steps.length} step(s)${r.servings ? `, serves ${r.servings}` : ''}.`,
    }
  },
})
