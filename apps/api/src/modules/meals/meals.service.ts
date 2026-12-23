// Meals & recipes — data access + business logic (incl. AI "Plan my week").
// Routes live in meals.routes.ts; shared types in meals.types.ts.
import type { PoolClient, QueryResultRow } from 'pg'
import { recipeSizeError } from './recipe-limits'
import { query, rollback, withTransaction } from '../../platform/db'
import { type Tenant } from '../households/households'
import { completeJson } from '../../platform/llm'
import { aisleFor, isStaple } from '../lists/aisles'
import { getBlobStore, mediaKeyBelongsToHousehold, mediaUrl } from '../../platform/storage'
import { badRequest } from '../../platform/http-error'
import { assertMealInHousehold, assertPersonInHousehold, assertRecipeInHousehold } from '../../platform/household-refs'
import { removeMealEventForEntry, removePrepReminderForEntry, syncMealEventForEntry, syncPrepReminderForEntry } from './meal-events'
import { joinNamedCollection, replaceRecipeCollections } from '../cookbook/collection-join'
import { fillPicks } from '../cookbook/meal-pools'
import type {
  RecipeRow,
  CreateRecipeInput,
  UpdateRecipeInput,
  RecipeIngredientRow,
  IngredientInput,
  StepInput,
  RecipeOverrides,
  PlanCard,
  PlanWeekInput,
  PlanMonthInput,
} from './meals.types'
import { isIsoDate, isUuid } from '../../platform/validate'
import { log } from '../../platform/logger'

// Build a verbatim "display" line for an ingredient the user entered as structured
// parts (so recipe detail + grocery still have the original-style string to fall
// back on, matching what the markdown importer stores).
function ingredientDisplay(it: IngredientInput): string {
  if (it.display && it.display.trim()) return it.display.trim()
  const qty = [it.amount != null ? String(it.amount) : '', it.unit ?? ''].filter(Boolean).join(' ')
  const namePart = it.prepNote ? `${it.name}, ${it.prepNote}` : it.name
  return [qty, namePart].filter(Boolean).join(' ').trim()
}

async function insertIngredients(
  client: PoolClient,
  householdId: string,
  recipeId: string,
  items: IngredientInput[]
): Promise<void> {
  for (const [i, it] of items.entries()) {
    const name = it.name.trim()
    const display = ingredientDisplay(it)
    await client.query(
      `insert into recipe_ingredients
         (household_id, recipe_id, name, amount, unit, prep_note, display, section, aisle, is_staple, sort_order)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        householdId,
        recipeId,
        name || display,
        it.amount ?? null,
        it.unit ?? null,
        it.prepNote ?? null,
        display,
        it.section ?? null,
        aisleFor(name || display, it.unit),
        isStaple(name || display),
        it.sortOrder ?? i,
      ]
    )
  }
}

async function insertSteps(
  client: PoolClient,
  householdId: string,
  recipeId: string,
  steps: StepInput[]
): Promise<void> {
  let n = 1
  for (const s of steps) {
    const text = s.instruction.trim()
    if (!text) continue
    await client.query(
      `insert into recipe_steps (household_id, recipe_id, step_number, instruction, ingredients, timer_seconds)
       values ($1,$2,$3,$4,$5,$6)`,
      [householdId, recipeId, n++, text, JSON.stringify((s.ingredients ?? []).map((x) => x.trim()).filter(Boolean)), s.timerSeconds ?? null]
    )
  }
}

// The checks POST /api/recipes and the create_recipe tool share.
export async function createRecipeFromInput(tenant: Tenant, body: Partial<CreateRecipeInput>): Promise<RecipeRow> {
  if (typeof body.title !== 'string' || !body.title.trim()) throw badRequest('title is required')
  const sizeError = recipeSizeError(body)
  if (sizeError) throw badRequest(sizeError)
  if (body.storageKey != null && !mediaKeyBelongsToHousehold(body.storageKey, tenant.householdId)) {
    throw badRequest('invalid uploaded image key')
  }
  if (Array.isArray(body.ingredients) && body.ingredients.some((it) => !it?.name || !String(it.name).trim())) {
    throw badRequest('every ingredient needs a name')
  }
  assertCourse(body.course)
  assertCollectionIds(body.collectionIds)
  return createRecipe(tenant, { ...body, title: body.title.trim() } as CreateRecipeInput)
}

export const COURSES = new Set(['main', 'side', 'dessert', 'snack'])

function assertCourse(course: unknown): void {
  if (course != null && (typeof course !== 'string' || !COURSES.has(course))) {
    throw badRequest('course must be main, side, dessert or snack')
  }
}

// Writers that predate course (seed, import scripts, Android) still send only mealType.
export function courseFromMealType(mealType: string | null | undefined): string {
  const mt = (mealType ?? '').trim().toLowerCase()
  return mt === 'side' || mt === 'dessert' || mt === 'snack' ? mt : 'main'
}

function assertCollectionIds(ids: unknown): void {
  if (ids === undefined) return
  if (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string' || !isUuid(x))) {
    throw badRequest('collectionIds must be a list of collection ids')
  }
}

async function writeCollections(client: PoolClient, householdId: string, recipeId: string, ids: string[] | undefined) {
  if (ids === undefined) return
  if (!(await replaceRecipeCollections(client, householdId, recipeId, ids))) throw badRequest('unknown collection')
}

const META_OVERRIDE_KEYS = ['mealType', 'protein', 'base', 'cuisine', 'effort', 'cookMethod', 'flavorProfile'] as const

// presentRecipe lays overrides over the columns, so a column the edit writes must drop the
// override that would otherwise hide it. Null when nothing needs stripping.
function strippedOverrides(current: RecipeOverrides, patch: UpdateRecipeInput): RecipeOverrides | null {
  const out: RecipeOverrides = { ...current, meta: { ...(current.meta ?? {}) } }
  let changed = false
  if (patch.tags !== undefined && (out.addedTags || out.removedTags)) {
    delete out.addedTags
    delete out.removedTags
    changed = true
  }
  if (patch.dietary !== undefined && out.dietary) {
    delete out.dietary
    changed = true
  }
  for (const k of META_OVERRIDE_KEYS) {
    if (patch[k] !== undefined && out.meta && k in out.meta) {
      delete out.meta[k]
      changed = true
    }
  }
  if (out.meta && !Object.keys(out.meta).length) delete out.meta
  return changed ? out : null
}

// Create a recipe + its ingredients/steps in one transaction. In-app recipes are
// `source_type='manual'` (the column default) so the dev/seed importer never touches
// them.
export async function createRecipe(tenant: Tenant, input: CreateRecipeInput): Promise<RecipeRow> {
  return withTransaction(async (client) => {
    const { rows } = await client.query<RecipeRow>(
      `insert into recipes
         (household_id, title, emoji, description, category, tags,
          prep_time_minutes, cook_time_minutes, servings, image_url, storage_key, content_type, source_name, source_url, notes,
          meal_type, protein, base, cuisine, effort, cook_method, flavor_profile, dietary, vegetables, collection,
          course, to_try)
       values ($1,$2,$3,$4,$5,$6,$7,$8, coalesce($9,4), $10,$11,$12,$13,$14,$15,
               $16,$17,$18,$19,$20,$21,$22,$23,$24,$25, coalesce($26,'main'), coalesce($27,false))
       returning *`,
      [
        tenant.householdId,
        input.title,
        input.emoji ?? null,
        input.description ?? null,
        input.category ?? null,
        input.tags ?? null,
        input.prepTimeMinutes ?? null,
        input.cookTimeMinutes ?? null,
        input.servings ?? null,
        input.imageUrl ?? null,
        input.storageKey ?? null,
        input.contentType ?? null,
        input.sourceName ?? null,
        input.sourceUrl ?? null,
        input.notes ?? null,
        input.mealType ?? null,
        input.protein ?? null,
        input.base ?? null,
        input.cuisine ?? null,
        input.effort ?? null,
        input.cookMethod ?? null,
        input.flavorProfile ?? null,
        input.dietary ?? null,
        input.vegetables ?? null,
        input.collection ?? null,
        input.course ?? courseFromMealType(input.mealType),
        input.toTry ?? null,
      ]
    )
    const recipe = rows[0]
    await joinNamedCollection(client, tenant.householdId, recipe.id, input.collection)
    await writeCollections(client, tenant.householdId, recipe.id, input.collectionIds)
    if (input.ingredients?.length) await insertIngredients(client, tenant.householdId, recipe.id, input.ingredients)
    if (input.steps?.length) await insertSteps(client, tenant.householdId, recipe.id, input.steps)
    return recipe
  })
}

// camelCase input field → recipes column, for the partial scalar/metadata update.
const RECIPE_UPDATE_COLUMNS: Array<[keyof UpdateRecipeInput, string]> = [
  ['emoji', 'emoji'],
  ['description', 'description'],
  ['category', 'category'],
  ['servings', 'servings'],
  ['imageUrl', 'image_url'],
  ['storageKey', 'storage_key'],
  ['contentType', 'content_type'],
  ['sourceName', 'source_name'],
  ['notes', 'notes'],
  ['tags', 'tags'],
  ['course', 'course'],
  ['toTry', 'to_try'],
  ['prepTimeMinutes', 'prep_time_minutes'],
  ['cookTimeMinutes', 'cook_time_minutes'],
  ['mealType', 'meal_type'],
  ['protein', 'protein'],
  ['base', 'base'],
  ['cuisine', 'cuisine'],
  ['effort', 'effort'],
  ['cookMethod', 'cook_method'],
  ['flavorProfile', 'flavor_profile'],
  ['dietary', 'dietary'],
  ['vegetables', 'vegetables'],
  ['collection', 'collection'],
]

// Update a recipe: any subset of scalar/metadata fields, plus an optional full
// replace of ingredients/steps. A structural edit (ingredients or steps present)
// detaches an imported recipe from its markdown source (source_type → 'manual') so
// the dev/seed importer no longer overwrites it. Returns the updated row, or null if
// no such recipe (or nothing to update).
export async function updateRecipe(
  tenant: Tenant,
  id: string,
  patch: UpdateRecipeInput
): Promise<RecipeRow | null> {
  const cols: string[] = []
  const vals: unknown[] = []
  const set = (col: string, val: unknown) => { cols.push(`${col} = $${cols.length + 1}`); vals.push(val) }
  assertCourse(patch.course)
  assertCollectionIds(patch.collectionIds)
  if (patch.toTry !== undefined && typeof patch.toTry !== 'boolean') throw badRequest('toTry must be true or false')

  if (typeof patch.isFavorite === 'boolean') set('is_favorite', patch.isFavorite)
  if (typeof patch.title === 'string' && patch.title.trim()) set('title', patch.title.trim())
  if (typeof patch.userNotes === 'string') set('user_notes', patch.userNotes.trim() || null)
  const patchOverrides = patch.overrides && typeof patch.overrides === 'object' ? cleanOverrides(patch.overrides) : null
  for (const [key, col] of RECIPE_UPDATE_COLUMNS) {
    if (patch[key] !== undefined) set(col, patch[key] ?? null)
  }

  const replaceIngredients = Array.isArray(patch.ingredients)
  const replaceSteps = Array.isArray(patch.steps)
  // A structural edit detaches an imported recipe; harmless on an already-manual one.
  if (replaceIngredients || replaceSteps) set('source_type', 'manual')

  if (cols.length === 0 && !patchOverrides && !replaceIngredients && !replaceSteps && patch.collectionIds === undefined) return null

  // When the image is being changed, remember the OLD stored key so we can drop its
  // blob after a successful commit (only if it's actually being replaced/removed).
  const replacingImage = patch.storageKey !== undefined
  let oldStorageKey: string | null = null

  const recipe = await withTransaction(async (client) => {
    if (replacingImage) {
      const { rows } = await client.query<{ storage_key: string | null }>(
        `select storage_key from recipes where household_id = $1 and id = $2 and deleted_at is null`,
        [tenant.householdId, id]
      )
      oldStorageKey = rows[0]?.storage_key ?? null
    }
    // Join the named collection only when the name changes, so an edit that echoes the
    // same string doesn't undo removing the recipe from that collection.
    let joinCollection: string | null = null
    if (typeof patch.collection === 'string') {
      const { rows } = await client.query<{ collection: string | null }>(
        `select collection from recipes where household_id = $1 and id = $2 and deleted_at is null`,
        [tenant.householdId, id]
      )
      if ((rows[0]?.collection ?? '').trim().toLowerCase() !== patch.collection.trim().toLowerCase()) joinCollection = patch.collection
    }
    {
      const { rows } = await client.query<{ overrides: RecipeOverrides | null }>(
        `select overrides from recipes where household_id = $1 and id = $2 and deleted_at is null for update`,
        [tenant.householdId, id]
      )
      const base = patchOverrides ?? rows[0]?.overrides ?? {}
      const next = strippedOverrides(base, patch) ?? patchOverrides
      if (next) set('overrides', JSON.stringify(next))
    }
    let recipe: RecipeRow | undefined
    if (cols.length > 0) {
      const { rows } = await client.query<RecipeRow>(
        `update recipes set ${cols.join(', ')} where household_id = $${cols.length + 1} and id = $${cols.length + 2} and deleted_at is null returning *`,
        [...vals, tenant.householdId, id]
      )
      recipe = rows[0]
    } else {
      const { rows } = await client.query<RecipeRow>(
        `select * from recipes where household_id = $1 and id = $2 and deleted_at is null`,
        [tenant.householdId, id]
      )
      recipe = rows[0]
    }
    if (!recipe) return rollback(null)

    if (replaceIngredients) {
      await client.query(`delete from recipe_ingredients where household_id = $1 and recipe_id = $2`, [tenant.householdId, id])
      await insertIngredients(client, tenant.householdId, id, patch.ingredients!)
    }
    if (replaceSteps) {
      await client.query(`delete from recipe_steps where household_id = $1 and recipe_id = $2`, [tenant.householdId, id])
      await insertSteps(client, tenant.householdId, id, patch.steps!)
    }
    if (joinCollection) await joinNamedCollection(client, tenant.householdId, id, joinCollection)
    await writeCollections(client, tenant.householdId, id, patch.collectionIds)
    return recipe
  })
  if (!recipe) return null

  // Best-effort: drop the replaced blob (only when the key actually changed).
  if (oldStorageKey && oldStorageKey !== ((recipe as { storage_key?: string | null }).storage_key ?? null)) {
    try {
      await getBlobStore().delete(oldStorageKey)
    } catch {
      // ignore — an orphaned blob is harmless.
    }
  }
  return recipe
}

// Soft-delete a recipe and its ingredient/step rows. Returns true if a recipe was
// deleted. Planned-meal entries that referenced it simply lose the join (reads filter
// on recipes.deleted_at).
export async function softDeleteRecipe(tenant: Tenant, id: string): Promise<boolean> {
  const deleted = await withTransaction(async (client) => {
    const { rows } = await client.query<{ storage_key: string | null }>(
      `update recipes set deleted_at = now() where household_id = $1 and id = $2 and deleted_at is null returning storage_key`,
      [tenant.householdId, id]
    )
    if (!rows.length) return rollback(null)
    const storageKey = rows[0].storage_key
    await client.query(`update recipe_ingredients set deleted_at = now() where household_id = $1 and recipe_id = $2 and deleted_at is null`, [tenant.householdId, id])
    await client.query(`update recipe_steps set deleted_at = now() where household_id = $1 and recipe_id = $2 and deleted_at is null`, [tenant.householdId, id])
    return { storageKey }
  })
  if (!deleted) return false
  const { storageKey } = deleted
  // Best-effort: drop the backing blob. Failure must not fail the delete.
  if (storageKey) {
    try {
      await getBlobStore().delete(storageKey)
    } catch {
      // ignore — an orphaned blob is harmless.
    }
  }
  return true
}

// Record that a person opened a recipe. One row per (person, recipe) whose timestamp
// moves, so a recipe opened fifty times stays one entry — see migration 0096.
// Returns false when the recipe isn't this household's (or is deleted), so the route
// can 404 without leaking whether the id exists elsewhere.
export async function recordRecipeView(tenant: Tenant, recipeId: string): Promise<boolean> {
  const { rows } = await query<{ id: string }>(
    `insert into recipe_views (household_id, person_id, recipe_id)
     select $1, $2, r.id from recipes r
      where r.id = $3 and r.household_id = $1 and r.deleted_at is null
     on conflict (person_id, recipe_id) do update set viewed_at = now()
     returning id`,
    [tenant.householdId, tenant.personId, recipeId]
  )
  return rows.length > 0
}

// Recently-opened recipes, newest first. `personId` null = the whole household's
// history, collapsed to one row per recipe at its latest view (so a recipe both
// parents opened appears once, at the newer time).
//
// Soft-deleted recipes are filtered here rather than cleaned up on delete: the FK's
// ON DELETE CASCADE never fires for a soft delete, and a deleted recipe reappearing
// in a "recently viewed" rail would be a dead link.
export async function listRecentlyViewedRecipes(
  householdId: string,
  personId: string | null,
  limit: number
): Promise<RecipeRow[]> {
  const { rows } = await query<RecipeRow>(
    `select r.*, max(v.viewed_at) as last_viewed_at
       from recipe_views v
       join recipes r on r.id = v.recipe_id
      where v.household_id = $1
        and r.household_id = $1
        and r.deleted_at is null
        and ($2::uuid is null or v.person_id = $2)
      group by r.id
      order by max(v.viewed_at) desc
      limit $3`,
    [householdId, personId, limit]
  )
  return rows
}

export async function listRecipes(householdId: string): Promise<RecipeRow[]> {
  const { rows } = await query<RecipeRow>(
    `select * from recipes where household_id = $1 and deleted_at is null order by title`,
    [householdId]
  )
  return rows
}

export async function getRecipe(householdId: string, id: string): Promise<RecipeRow | null> {
  const { rows } = await query<RecipeRow>(
    `select * from recipes where household_id = $1 and id = $2 and deleted_at is null`,
    [householdId, id]
  )
  return rows[0] ?? null
}

export async function addIngredients(
  tenant: Tenant,
  recipeId: string,
  items: IngredientInput[]
): Promise<RecipeIngredientRow[]> {
  const out: RecipeIngredientRow[] = []
  for (const [i, it] of items.entries()) {
    const name = it.name.trim()
    const display = ingredientDisplay(it)
    const { rows } = await query<RecipeIngredientRow>(
      `insert into recipe_ingredients
         (household_id, recipe_id, name, amount, unit, prep_note, display, section, aisle, is_staple, sort_order)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`,
      [
        tenant.householdId,
        recipeId,
        name || display,
        it.amount ?? null,
        it.unit ?? null,
        it.prepNote ?? null,
        display,
        it.section ?? null,
        aisleFor(name || display, it.unit),
        isStaple(name || display),
        it.sortOrder ?? i,
      ]
    )
    out.push(rows[0])
  }
  return out
}

export async function listIngredients(
  householdId: string,
  recipeId: string
): Promise<RecipeIngredientRow[]> {
  const { rows } = await query<RecipeIngredientRow>(
    `select * from recipe_ingredients
       where household_id = $1 and recipe_id = $2 and deleted_at is null
       order by sort_order nulls last, created_at`,
    [householdId, recipeId]
  )
  return rows
}

export function presentIngredient(i: RecipeIngredientRow) {
  return {
    id: i.id,
    name: i.name,
    amount: i.amount == null ? null : Number(i.amount),
    unit: i.unit,
    prepNote: i.prep_note,
    display: i.display,
    section: i.section,
    aisle: (i as { aisle?: string | null }).aisle ?? null,
    isStaple: (i as { is_staple?: boolean }).is_staple ?? false,
    sortOrder: i.sort_order,
  }
}

export async function listSteps(
  householdId: string,
  recipeId: string
): Promise<Array<{ stepNumber: number; instruction: string; ingredients: string[]; timerSeconds: number | null }>> {
  const { rows } = await query<{ step_number: number; instruction: string; ingredients: string[] | null; timer_seconds: number | null }>(
    `select step_number, instruction, ingredients, timer_seconds from recipe_steps
       where household_id = $1 and recipe_id = $2 and deleted_at is null
       order by step_number`,
    [householdId, recipeId]
  )
  return rows.map((r) => ({ stepNumber: r.step_number, instruction: r.instruction, ingredients: r.ingredients ?? [], timerSeconds: r.timer_seconds ?? null }))
}

export function getOverrides(r: RecipeRow): RecipeOverrides {
  return cleanOverrides(((r as { overrides?: unknown }).overrides ?? {}) as RecipeOverrides)
}

// overrides is free-form JSON. The tag lists are read here and by recipe_effective_tags in
// SQL, and both need arrays of strings: one bad value there breaks the household's browse.
function cleanOverrides(ov: RecipeOverrides): RecipeOverrides {
  const out = { ...ov }
  for (const k of ['addedTags', 'removedTags'] as const) {
    if (!(k in out)) continue
    const list: unknown = out[k]
    if (Array.isArray(list)) out[k] = list.filter((t): t is string => typeof t === 'string')
    else delete out[k]
  }
  return out
}

// Merge user overrides over the markdown source — overrides win, so in-app edits
// survive a re-import (which only rewrites the source columns).
export function presentRecipe(r: RecipeRow) {
  const ov = getOverrides(r)
  const m = ov.meta ?? {}
  const src = r as Record<string, unknown>
  const sourceTags = (r.tags ?? []) as string[]
  const removed = new Set((ov.removedTags ?? []).map((t) => t.toLowerCase()))
  return {
    id: r.id,
    title: r.title,
    emoji: r.emoji,
    description: r.description,
    category: r.category,
    tags: [...new Set([...sourceTags, ...(ov.addedTags ?? [])])].filter((t) => !removed.has(t.toLowerCase())),
    prepTimeMinutes: r.prep_time_minutes,
    cookTimeMinutes: r.cook_time_minutes,
    servings: r.servings,
    // A stored blob (storage_key) wins; otherwise fall back to the external link.
    imageUrl: mediaUrl((src.storage_key as string | null) ?? null) ?? r.image_url,
    // Exposed so the editor can distinguish an uploaded blob from an external URL and
    // re-send the same key on an edit that doesn't touch the image (else it'd be wiped).
    storageKey: (src.storage_key as string | null) ?? null,
    sourceName: r.source_name,
    isFavorite: r.is_favorite,
    course: (src.course as string | null) ?? 'main',
    toTry: !!src.to_try,
    cookedCount: r.cooked_count,
    lastCookedAt: (src.last_cooked_at as string | null) ?? null,
    // metadata: override ?? markdown source
    mealType: m.mealType ?? (src.meal_type as string | null) ?? null,
    protein: m.protein ?? (src.protein as string | null) ?? null,
    base: m.base ?? (src.base as string | null) ?? null,
    cuisine: m.cuisine ?? (src.cuisine as string | null) ?? null,
    effort: m.effort ?? (src.effort as string | null) ?? null,
    cookMethod: m.cookMethod ?? (src.cook_method as string | null) ?? null,
    flavorProfile: m.flavorProfile ?? (src.flavor_profile as string | null) ?? null,
    dietary: ov.dietary ?? (src.dietary as string[] | null) ?? [],
    vegetables: (src.vegetables as string[] | null) ?? [],
    collection: (src.collection as string | null) ?? null,
    notes: (src.notes as string | null) ?? null,
    userNotes: (src.user_notes as string | null) ?? null,
    addedTags: ov.addedTags ?? [],
    overrides: ov,
  }
}

// ── AI metadata auto-fill (6.3-edit) ─────────────────────────────────────────
// Infer a recipe's taxonomy (cuisine / meal type / protein / base / effort / cook
// method / flavor) + the vegetables it uses and a few tags from the title +
// ingredients + steps, so the cook only types the recipe itself. Vegetables are
// pulled ONLY from the listed ingredients (never invented); scalar fields reuse the
// household's existing values where they fit so library filters stay consistent.

export interface SuggestMetadataInput {
  title: string
  ingredients: string[]
  steps: string[]
}

export interface RecipeMetadataSuggestion {
  cuisine: string | null
  mealType: string | null
  protein: string | null
  base: string | null
  effort: string | null
  cookMethod: string | null
  flavorProfile: string | null
  dietary: string[]
  vegetables: string[]
  tags: string[]
}

const SUGGEST_META_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    cuisine: { type: ['string', 'null'], description: 'e.g. Italian, Thai, Mexican' },
    mealType: { type: ['string', 'null'], description: 'dinner | breakfast | lunch | side | dessert | snack' },
    protein: { type: ['string', 'null'], description: 'main protein, e.g. chicken, beef, tofu, none' },
    base: { type: ['string', 'null'], description: 'starch/base, e.g. pasta, rice, potato, none' },
    effort: { type: ['string', 'null'], description: 'weeknight | weekend' },
    cookMethod: { type: ['string', 'null'], description: 'e.g. stovetop, oven, sheet-pan, grill, slow-cooker' },
    flavorProfile: { type: ['string', 'null'], description: 'e.g. savory, spicy, fresh, comforting' },
    dietary: { type: 'array', items: { type: 'string' }, description: 'e.g. vegetarian, vegan, gluten-free — only if clearly true' },
    vegetables: { type: 'array', items: { type: 'string' }, description: 'vegetables that appear in the ingredient list ONLY — do not invent' },
    tags: { type: 'array', items: { type: 'string' }, description: 'up to 3 short free-form tags (e.g. quick, one-pot, kid-friendly)' },
  },
  required: ['cuisine', 'mealType', 'protein', 'base', 'effort', 'cookMethod', 'flavorProfile', 'dietary', 'vegetables', 'tags'],
}

async function distinctMeta(householdId: string): Promise<Record<string, string[]>> {
  const cols = ['cuisine', 'protein', 'base', 'meal_type', 'effort', 'cook_method'] as const
  const out: Record<string, string[]> = {}
  for (const c of cols) {
    const { rows } = await query<{ v: string }>(
      `select distinct ${c} as v from recipes where household_id = $1 and deleted_at is null and ${c} is not null and ${c} <> '' order by v limit 40`,
      [householdId]
    )
    out[c] = rows.map((r) => r.v)
  }
  return out
}

export async function suggestRecipeMetadata(
  tenant: Tenant,
  input: SuggestMetadataInput
): Promise<{ suggestion: RecipeMetadataSuggestion; via: string }> {
  const existing = await distinctMeta(tenant.householdId)
  const system = [
    'You label a cooking recipe with structured metadata for a family recipe app.',
    'Infer each field from the title, ingredients, and steps. Use null for a field you cannot confidently infer; never guess wildly.',
    'VEGETABLES: list only vegetables that actually appear in the ingredient list — do NOT invent any.',
    'Keep values short and canonical (a word or two). PREFER reusing one of the existing values listed below when it fits, so filters stay consistent.',
    'Only mark a dietary tag (vegetarian/vegan/gluten-free/…) when the ingredients clearly support it. Return JSON only.',
  ].join('\n')
  const user = JSON.stringify({
    title: input.title,
    ingredients: input.ingredients.slice(0, 40),
    steps: input.steps.slice(0, 25),
    existingValues: {
      cuisine: existing.cuisine,
      protein: existing.protein,
      base: existing.base,
      mealType: existing.meal_type,
      effort: existing.effort,
      cookMethod: existing.cook_method,
    },
  })

  const { data, via } = await completeJson(tenant.householdId, {
    system,
    user,
    schema: SUGGEST_META_SCHEMA,
    schemaName: 'recipe_metadata',
    maxTokens: 500,
    timeoutMs: 60_000,
  })

  const d = (data ?? {}) as Record<string, unknown>
  const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() && v.trim().toLowerCase() !== 'none' ? v.trim() : null)
  const arr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()) : [])
  // Vegetables must be grounded in the listed ingredients (defense-in-depth on the prompt).
  const ingHay = input.ingredients.join(' ').toLowerCase()
  const vegetables = arr(d.vegetables).filter((v) => ingHay.includes(v.toLowerCase()))
  return {
    suggestion: {
      cuisine: str(d.cuisine),
      mealType: str(d.mealType),
      protein: str(d.protein),
      base: str(d.base),
      effort: str(d.effort),
      cookMethod: str(d.cookMethod),
      flavorProfile: str(d.flavorProfile),
      dietary: arr(d.dietary),
      vegetables,
      tags: arr(d.tags).slice(0, 3),
    },
    via,
  }
}

export const MEAL_TYPES = new Set(['breakfast', 'lunch', 'dinner', 'snack'])

export function todayDate(): string {
  return new Date().toISOString().slice(0, 10)
}

interface PlanRow extends QueryResultRow {
  id: string
}

export async function getOrCreateActivePlan(tenant: Tenant): Promise<PlanRow> {
  const found = await query<PlanRow>(
    `select * from meal_plans where household_id=$1 and status='active' and deleted_at is null
     order by created_at limit 1`,
    [tenant.householdId]
  )
  if (found.rows[0]) return found.rows[0]
  const created = await query<PlanRow>(
    `insert into meal_plans (household_id, start_date, end_date, created_by)
     values ($1, current_date, current_date + 6, $2) returning *`,
    [tenant.householdId, tenant.personId]
  )
  return created.rows[0]
}

export interface EntryRow extends QueryResultRow {
  id: string
  date: string
  meal_type: string
  recipe_id: string | null
  meal_id: string | null
  title: string | null
  kind: EntryKind
  detail: string | null
  cook_person_id: string | null
}

export const ENTRY_KINDS = ['recipe', 'meal', 'leftovers', 'eating_out', 'try_new', 'note'] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]

// A client that doesn't send a kind (older apps, MCP) gets it from the title, with the
// same patterns as the web's MealsColumn.tsx and migration 0110.
export function inferEntryKind(e: { recipeId: string | null; mealId?: string | null; title: string | null }): EntryKind {
  if (e.recipeId) return 'recipe'
  if (e.mealId) return 'meal'
  const t = e.title ?? ''
  if (/^\s*leftovers\s*$/i.test(t)) return 'leftovers'
  if (/\b(eating|eat|dining|going)\s*out|take\s*-?out|order(ing)?\s+in|delivery|takeaway\b/i.test(t)) return 'eating_out'
  if (/try something new|try new/i.test(t)) return 'try_new'
  return 'note'
}

// A slot holds EITHER a recipe or a Meal Builder plate — never both — so the upsert
// always writes both columns and one of them is NULL. (Leaving the loser behind would
// make a slot that flipped type still look like the old one to the grocery build and
// the calendar.) A write that doesn't mention `detail` keeps it while the kind is unchanged.
export async function upsertEntry(
  planId: string,
  tenant: Tenant,
  input: {
    date: string
    mealType: string
    recipeId: string | null
    mealId?: string | null
    title: string | null
    cookPersonId: string | null
    kind?: EntryKind
    detail?: string | null
  }
): Promise<EntryRow> {
  const kind = input.recipeId ? 'recipe' : input.mealId ? 'meal' : (input.kind ?? inferEntryKind(input))
  const { rows } = await query<EntryRow>(
    `insert into meal_plan_entries (household_id, meal_plan_id, date, meal_type, recipe_id, meal_id, title, cook_person_id, kind, detail)
     values ($1,$2,$3,$4,$5,$8,$6,$7,$9,$11)
     on conflict (meal_plan_id, date, meal_type)
     do update set recipe_id = excluded.recipe_id, meal_id = excluded.meal_id, title = excluded.title,
                   cook_person_id = excluded.cook_person_id, deleted_at = null, kind = excluded.kind,
                   detail = case when $10::boolean then excluded.detail
                                 when meal_plan_entries.kind = excluded.kind and meal_plan_entries.deleted_at is null
                                   then meal_plan_entries.detail
                                 else null end
     returning id, to_char(date,'YYYY-MM-DD') as date, meal_type, recipe_id, meal_id, title, kind, detail, cook_person_id`,
    [
      tenant.householdId, planId, input.date, input.mealType, input.recipeId, input.title, input.cookPersonId,
      input.mealId ?? null, kind, input.detail !== undefined, input.detail ?? null,
    ]
  )
  // Every writer (plan slot, schedule, Weekly Planning, MCP) passes through here, so this
  // is where a planned meal's pool slots get their picks. Existing picks are kept.
  if (input.mealId) await fillPicks(tenant.householdId, input.mealId)
  return rows[0]
}

export interface PlanSlotBody {
  date?: string
  mealType?: string
  recipeId?: string
  mealId?: string
  title?: string
  kind?: string
  detail?: string | null
  cookPersonId?: string
}

// POST /api/meals/plan and the MCP plan_meal tool: validate, write the slot, then mirror
// it onto the calendar. recipeId is optional (null = leftovers/takeout). A slot points at
// ONE thing — a recipe or a Meal Builder plate — and no CHECK constraint enforces that,
// so it is refused here. Re-planning with a plate moves it (a planner drag); it is not a
// copy, which is POST /api/meals/:id/schedule's job.
export async function planMealSlot(tenant: Tenant, body: PlanSlotBody): Promise<EntryRow> {
  if (!body.date || !isIsoDate(body.date) || !body.mealType || !MEAL_TYPES.has(body.mealType)) {
    throw badRequest('date (YYYY-MM-DD) and mealType are required')
  }
  let recipeId: string | null = null
  if (body.recipeId != null && body.recipeId !== '') {
    if (!isUuid(body.recipeId)) throw badRequest('recipeId must be a uuid')
    recipeId = body.recipeId
    await assertRecipeInHousehold(tenant.householdId, recipeId)
  }
  if (recipeId && body.mealId != null && body.mealId !== '') {
    throw badRequest('a slot takes recipeId or mealId, not both')
  }
  let mealId: string | null = null
  if (body.mealId != null && body.mealId !== '') {
    if (!isUuid(body.mealId)) throw badRequest('mealId must be a uuid')
    mealId = body.mealId
    await assertMealInHousehold(tenant.householdId, mealId)
  }
  let cookPersonId: string | null = null
  if (body.cookPersonId != null && body.cookPersonId !== '') {
    if (!isUuid(body.cookPersonId)) throw badRequest('cookPersonId must be a uuid')
    cookPersonId = body.cookPersonId
    await assertPersonInHousehold(tenant.householdId, cookPersonId)
  }
  if (body.kind != null && !(ENTRY_KINDS as readonly string[]).includes(body.kind)) {
    throw badRequest(`kind must be one of ${ENTRY_KINDS.join(', ')}`)
  }
  if (body.detail != null && typeof body.detail !== 'string') throw badRequest('detail must be text')
  const plan = await getOrCreateActivePlan(tenant)
  const entry = await upsertEntry(plan.id, tenant, {
    date: body.date,
    mealType: body.mealType,
    recipeId,
    mealId,
    title: body.title ?? null,
    cookPersonId,
    kind: (body.kind as EntryKind | undefined) ?? undefined,
    detail: body.detail === undefined ? undefined : body.detail?.trim().slice(0, 200) || null,
  })
  // Never fail the plan write if the calendar sync hiccups.
  await syncMealEventForEntry(tenant, entry.id).catch((err) => log.warn('meal event sync failed', { err }))
  await syncPrepReminderForEntry(tenant, entry.id).catch((err) => log.warn('prep reminder sync failed', { err }))
  return entry
}

// Unplan a slot (DELETE /api/meals/plan and the unplan_meal tool): drop its calendar event
// and prep reminder first, then clear it. False when nothing was planned there.
export async function unplanMealSlot(tenant: Tenant, date: string, mealType: string): Promise<boolean> {
  const existing = await query<{ id: string }>(
    `select id from meal_plan_entries where household_id=$1 and date=$2 and meal_type=$3 and deleted_at is null`,
    [tenant.householdId, date, mealType]
  )
  if (existing.rows[0]) {
    await removeMealEventForEntry(tenant.householdId, existing.rows[0].id).catch((err) => log.warn('meal event remove failed', { err }))
    await removePrepReminderForEntry(tenant.householdId, existing.rows[0].id).catch((err) => log.warn('prep reminder remove failed', { err }))
  }
  return clearEntry(tenant, date, mealType)
}

// Soft-clear a slot in the active plan. Returns true if a row was cleared.
export async function clearEntry(tenant: Tenant, date: string, mealType: string): Promise<boolean> {
  const { rowCount } = await query(
    `update meal_plan_entries set deleted_at = now()
       where household_id = $1 and date = $2 and meal_type = $3 and deleted_at is null`,
    [tenant.householdId, date, mealType]
  )
  return (rowCount ?? 0) > 0
}

interface WeekEntryRow extends QueryResultRow {
  id: string
  date: string
  meal_type: string
  title: string | null
  recipe_id: string | null
  meal_id: string | null
  meal_name: string | null
  meal_servings: number | null
  meal_template_id: string | null
  kind: EntryKind
  detail: string | null
  status: string
  recipe_title: string | null
  recipe_emoji: string | null
  prep_time_minutes: number | null
  cook_time_minutes: number | null
  servings: number | null
  image_url: string | null
  storage_key: string | null
  category: string | null
  cook_person_id: string | null
  cook_name: string | null
  cook_avatar: string | null
  cook_color: string | null
}

export interface EntryDish {
  recipeId: string
  title: string | null
  emoji: string | null
  imageUrl: string | null
  course: string | null
  role: string
  source: 'recipe' | 'fixed' | 'pick'
  slotId: string | null
  pickIndex: number | null
  locked: boolean
}

// meal_plan_entry_dishes, joined to the recipes, keyed by entry.
export async function entryDishes(entryIds: string[]): Promise<Map<string, EntryDish[]>> {
  const out = new Map<string, EntryDish[]>()
  if (!entryIds.length) return out
  const { rows } = await query<{
    entry_id: string; recipe_id: string; role: string; source: EntryDish['source']; slot_id: string | null
    pick_index: number | null; locked: boolean; title: string | null; emoji: string | null
    image_url: string | null; storage_key: string | null; course: string | null
  }>(
    `select d.entry_id, d.recipe_id, d.role, d.source, d.slot_id, d.pick_index, d.locked,
            r.title, r.emoji, r.image_url, r.storage_key, r.course
       from meal_plan_entry_dishes d
       left join recipes r on r.id = d.recipe_id and r.deleted_at is null
      where d.entry_id = any($1::uuid[])
      order by d.entry_id, d.sort_order, d.source, d.pick_index nulls first`,
    [entryIds]
  )
  for (const d of rows) {
    const list = out.get(d.entry_id) ?? out.set(d.entry_id, []).get(d.entry_id)!
    list.push({
      recipeId: d.recipe_id,
      title: d.title,
      emoji: d.emoji,
      imageUrl: mediaUrl(d.storage_key) ?? d.image_url,
      course: d.course,
      role: d.role,
      source: d.source,
      slotId: d.slot_id,
      pickIndex: d.pick_index,
      locked: d.locked,
    })
  }
  return out
}

// `days` (default 7) is the window length — the month grid asks for ~42 days at
// once so it doesn't fan out a request per week.
export async function weekEntries(householdId: string, start: string, days = 7) {
  const span = Math.max(1, Math.min(45, Math.floor(days)))
  const { rows } = await query<WeekEntryRow>(
    `select mpe.id, to_char(mpe.date,'YYYY-MM-DD') as date, mpe.meal_type, mpe.title, mpe.recipe_id,
            mpe.kind, mpe.detail, mpe.status,
            mpe.meal_id, ml.name as meal_name, ml.servings as meal_servings, ml.template_id as meal_template_id,
            r.title as recipe_title, r.emoji as recipe_emoji, r.category,
            r.prep_time_minutes, r.cook_time_minutes, r.servings, r.image_url, r.storage_key,
            mpe.cook_person_id, p.name as cook_name, p.avatar_emoji as cook_avatar, p.color_hex as cook_color
       from meal_plan_entries mpe
       left join recipes r on r.id = mpe.recipe_id and r.deleted_at is null
       left join meals ml on ml.id = mpe.meal_id and ml.deleted_at is null
       left join persons p on p.id = mpe.cook_person_id and p.deleted_at is null
      where mpe.household_id = $1 and mpe.deleted_at is null
        and mpe.date >= $2::date and mpe.date < ($2::date + $3::int)
      order by mpe.date, mpe.meal_type`,
    [householdId, start, span]
  )
  // A slot backed by a Meal Builder plate carries its dishes, so the week grid /
  // kiosk card can render "BBQ Sunday · 4 dishes" instead of an empty slot.
  const mealIds = [...new Set(rows.map((r) => r.meal_id).filter((id): id is string => !!id))]
  const dishesByMeal = new Map<string, Array<{ recipeId: string; title: string | null; emoji: string | null; role: string; sortOrder: number }>>()
  if (mealIds.length) {
    const { rows: dishes } = await query<{ meal_id: string; recipe_id: string; title: string | null; emoji: string | null; role: string; sort_order: number }>(
      `select mr.meal_id, mr.recipe_id, r.title, r.emoji, mr.role, mr.sort_order
         from meal_recipes mr
         left join recipes r on r.id = mr.recipe_id and r.deleted_at is null
        where mr.meal_id = any($1::uuid[])
        order by mr.sort_order`,
      [mealIds]
    )
    for (const d of dishes) {
      const list = dishesByMeal.get(d.meal_id) ?? dishesByMeal.set(d.meal_id, []).get(d.meal_id)!
      list.push({ recipeId: d.recipe_id, title: d.title, emoji: d.emoji, role: d.role, sortOrder: d.sort_order })
    }
  }
  const expanded = await entryDishes(rows.map((r) => r.id))
  return rows.map((e) => ({
    id: e.id,
    date: e.date,
    mealType: e.meal_type,
    title: e.title,
    kind: e.kind,
    detail: e.detail,
    status: e.status,
    recipeId: e.recipe_id,
    mealId: e.meal_id,
    meal: e.meal_id
      ? {
          id: e.meal_id,
          name: e.meal_name,
          servings: e.meal_servings,
          templateId: e.meal_template_id,
          recipes: dishesByMeal.get(e.meal_id) ?? [],
        }
      : null,
    // The night expanded into recipes: a direct recipe, or the meal's fixed dishes + picks.
    dishes: expanded.get(e.id) ?? [],
    cook: e.cook_person_id
      ? { personId: e.cook_person_id, name: e.cook_name, avatarEmoji: e.cook_avatar, colorHex: e.cook_color }
      : null,
    recipe: e.recipe_id
      ? {
          title: e.recipe_title,
          emoji: e.recipe_emoji,
          category: e.category,
          prepTimeMinutes: e.prep_time_minutes,
          cookTimeMinutes: e.cook_time_minutes,
          servings: e.servings,
          imageUrl: mediaUrl(e.storage_key) ?? e.image_url,
        }
      : null,
  }))
}

// A month's already-planned night as a read-only review card. A plate night keeps its
// mealId, or a client re-writing an edited card would flatten the plate into a bare title.
type WeekEntry = Awaited<ReturnType<typeof weekEntries>>[number]
function existingCard(e: WeekEntry, mealType: string, cookingFor: number | null | undefined): PlanCard {
  return {
    date: e.date,
    mealType,
    title: e.recipe?.title ?? e.meal?.name ?? e.title ?? 'Planned',
    recipeId: e.recipeId,
    mealId: e.mealId ?? null,
    emoji: e.recipe?.emoji ?? null,
    minutes: e.recipe?.cookTimeMinutes ?? null,
    servings: e.recipe?.servings ?? (cookingFor && cookingFor > 0 ? cookingFor : 4),
    note: null,
  }
}

export function presentEntry(e: EntryRow) {
  return {
    id: e.id,
    date: e.date,
    mealType: e.meal_type,
    recipeId: e.recipe_id,
    // A Meal Builder plate in this slot (mutually exclusive with recipeId).
    mealId: e.meal_id ?? null,
    title: e.title,
    kind: e.kind,
    detail: e.detail,
    cookPersonId: e.cook_person_id,
  }
}

// ── AI "Plan my week" (6.3) ──────────────────────────────────────────────────
// Draft a meal for each requested day from the family's "guardrails" (meal type,
// days, who's cooking for, ingredients to use up, free-text notes) + recipe library
// + dietary notes, via the household's chosen LLM (src/llm.ts). Returns rich cards
// for review (emoji, time, serves, a one-line reason) — applied via /api/meals/plan,
// never auto-saved. Supports reshuffle/swap by passing explicit dates + avoidTitles.

const PLAN_WEEK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    suggestions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD — exactly one of the requested dates' },
          title: { type: 'string', description: 'short dish name (no "for dinner")' },
          recipeId: { type: ['string', 'null'], description: 'id of a library recipe to reuse, or null for a new dish' },
          emoji: { type: ['string', 'null'], description: 'one food emoji for the dish' },
          minutes: { type: ['integer', 'null'], description: 'rough total cook time in minutes' },
          note: { type: ['string', 'null'], description: 'one very short reason (e.g. "Meatless Wednesday", "Uses chicken in freezer")' },
        },
        required: ['date', 'title'],
      },
    },
  },
  required: ['suggestions'],
}

export async function planWeek(tenant: Tenant, input: PlanWeekInput): Promise<{ start: string; mealType: string; suggestions: PlanCard[]; via: string }> {
  const start = input.start
  const mealType = input.mealType && MEAL_TYPES.has(input.mealType) ? input.mealType : 'dinner'

  const entries = await weekEntries(tenant.householdId, start)
  const filledForType = new Set<string>()
  const plannedTitles: string[] = []
  for (const e of entries) {
    const t = e.recipe?.title ?? e.title
    if (t) plannedTitles.push(t)
    if (e.mealType === mealType) filledForType.add(e.date)
  }

  // Window dates (Sun..+6 from start), then the target set.
  const base = new Date(`${start}T00:00:00Z`)
  const windowDates: string[] = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(base)
    d.setUTCDate(d.getUTCDate() + i)
    windowDates.push(d.toISOString().slice(0, 10))
  }
  const inWindow = new Set(windowDates)
  const targetDates = (input.dates && input.dates.length ? input.dates.filter((d) => inWindow.has(d)) : windowDates.filter((d) => !filledForType.has(d)))
  if (targetDates.length === 0) return { start, mealType, suggestions: [], via: 'none' }

  const recipes = await listRecipes(tenant.householdId)
  const lib = recipes.slice(0, 60).map((r) => ({ id: r.id, title: r.title, course: r.course ?? 'main', category: r.category, tags: (r.tags ?? []).slice(0, 4) }))
  const recipeById = new Map(recipes.map((r) => [r.id, r]))
  // Small models reliably echo a library title but drop the recipeId — so match
  // titles back to recipes to relink them (normalize: lowercase, alphanumeric only).
  const normTitle = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
  const recipeByTitle = new Map(recipes.map((r) => [normTitle(r.title), r]))
  const { rows: people } = await query<{ name: string; dietary_notes: string | null }>(
    `select name, dietary_notes from persons where household_id = $1 and deleted_at is null order by sort_order, created_at`,
    [tenant.householdId]
  )
  const dietary = people.filter((p) => p.dietary_notes?.trim()).map((p) => `${p.name}: ${p.dietary_notes!.trim()}`)
  const servings = input.cookingFor && input.cookingFor > 0 ? input.cookingFor : Math.max(1, people.length)

  const dayLabel = (iso: string) =>
    new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })
  const wantToTry = (input.wantToTry ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 12)
  const trySomethingNew = input.trySomethingNew === true
  const system = [
    `You plan family ${mealType.toUpperCase()}S for a household meal planner — cooking for ${servings}.`,
    'Propose exactly one dish for EACH requested date. Vary the cuisine and do not repeat a dish already planned or listed to avoid.',
    "Prefer reusing a recipe from the family's library when it fits (return its recipeId); otherwise suggest a new dish with a short title and recipeId null.",
    `Each library recipe has a course; a ${mealType} needs a dish that stands alone (a ${mealType === 'snack' ? 'snack' : 'main'}), never just a side or a dessert.`,
    'If ingredients are listed to "use up", try to feature them. Honor every dietary note and any "keep in mind" guidance (e.g. busy nights → quick meals).',
    // "Try New Recipe" steering — nudge the plan toward novelty (new dishes come
    // back as recipeId:null; the pipeline already resolves those as new suggestions).
    ...(wantToTry.length
      ? ['The family listed dishes in "wantToTry" they specifically want to try — schedule each of those as a NEW dish (a fresh title with recipeId null), one per date where it fits, before filling the rest.']
      : []),
    ...(trySomethingNew
      ? ['The family wants to try something new this week — include AT LEAST ONE brand-new dish with recipeId null even if the library could have filled that slot.']
      : []),
    'Give each a single food emoji, a rough total time in minutes, and ONE very short reason. Keep titles short. Return JSON only.',
  ].join('\n')
  const user = JSON.stringify({
    mealType,
    cookingFor: servings,
    datesToPlan: targetDates.map((d) => ({ date: d, day: dayLabel(d) })),
    useUpFirst: input.useUp ?? [],
    keepInMind: input.keepInMind ?? '',
    dietaryNotes: dietary,
    alreadyPlannedThisWeek: plannedTitles,
    avoid: input.avoidTitles ?? [],
    wantToTry,
    trySomethingNew,
    recipeLibrary: lib,
  })

  const { data, via } = await completeJson(tenant.householdId, {
    system,
    user,
    schema: PLAN_WEEK_SCHEMA,
    schemaName: 'meal_plan',
    maxTokens: 1200,
    timeoutMs: 120_000, // multi-dish draft on a local model can be slow (cold load)
  })

  const rawList = ((data as { suggestions?: unknown[] })?.suggestions ?? []) as Array<Record<string, unknown>>
  const libIds = new Set(lib.map((r) => r.id))
  const wanted = new Set(targetDates)
  const seen = new Set<string>()
  const suggestions: PlanCard[] = []
  for (const s of rawList) {
    const date = String(s.date ?? '')
    const title = String(s.title ?? '').trim()
    if (!wanted.has(date) || seen.has(date) || !title) continue // only requested days, once each
    seen.add(date)
    // Resolve to a library recipe by id, else by matching title — so a dish the
    // model copied from the library gets linked (viewable) even with a null id.
    let recipe = typeof s.recipeId === 'string' && libIds.has(s.recipeId) ? recipeById.get(s.recipeId) : undefined
    if (!recipe) recipe = recipeByTitle.get(normTitle(title))
    const finalTitle = recipe ? recipe.title : title
    // Prefer the library recipe's own emoji/time when it's one of ours.
    const emoji = recipe?.emoji ?? (typeof s.emoji === 'string' && s.emoji ? s.emoji : null)
    const minutes = recipe?.cook_time_minutes ?? (typeof s.minutes === 'number' ? Math.round(s.minutes) : null)
    suggestions.push({ date, mealType, title: finalTitle, recipeId: recipe?.id ?? null, emoji, minutes, servings, note: typeof s.note === 'string' ? s.note : null })
  }
  suggestions.sort((a, b) => (a.date < b.date ? -1 : 1))
  return { start, mealType, suggestions, via }
}

// A shuffled slot holds one dish, so it takes the course that stands alone there (a snack
// for a snack slot, else a main) before anything else, then a recipe whose category names
// the slot. Stable, so the caller's shuffle decides order within each band.
function rankForSlot<T extends RecipeRow>(recipes: T[], mealType: string): T[] {
  const want = mealType === 'snack' ? 'snack' : 'main'
  const score = (r: T) =>
    ((r.course ?? 'main') === want ? 2 : 0) + ((r.category ?? '').toLowerCase() === mealType ? 1 : 0)
  return [...recipes].sort((a, b) => score(b) - score(a))
}

// ── No-AI "Shuffle my week" ──────────────────────────────────────────────────
// The fallback when the household has no LLM provider configured: fill the EMPTY
// slots for the target week/mealType with random recipes from the library instead
// of erroring. It skips anything already planned this week and anything cooked in
// the last ~14 days (recipes.last_cooked_at OR a 'cooked' meal_plan_entries row), so
// a shuffle stays fresh. Already-filled slots are left untouched. Degrades
// gracefully: if fewer eligible recipes than empty slots, it fills what it can.
export async function shuffleWeek(tenant: Tenant, input: PlanWeekInput): Promise<{ start: string; mealType: string; suggestions: PlanCard[]; via: string }> {
  const start = input.start
  const mealType = input.mealType && MEAL_TYPES.has(input.mealType) ? input.mealType : 'dinner'
  const householdId = tenant.householdId

  // Which slots this week are already filled (per meal type) + which recipes are
  // already on the plan this week (so we don't suggest a dupe of a planned dish).
  const entries = await weekEntries(householdId, start)
  const filledForType = new Set<string>()
  const plannedRecipeIds = new Set<string>()
  for (const e of entries) {
    if (e.recipeId) plannedRecipeIds.add(e.recipeId)
    if (e.mealType === mealType) filledForType.add(e.date)
  }

  // Window (start..+6), then the empty target dates for this meal type.
  const base = new Date(`${start}T00:00:00Z`)
  const windowDates: string[] = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(base)
    d.setUTCDate(d.getUTCDate() + i)
    windowDates.push(d.toISOString().slice(0, 10))
  }
  const inWindow = new Set(windowDates)
  const targetDates = (input.dates && input.dates.length ? input.dates.filter((d) => inWindow.has(d)) : windowDates.filter((d) => !filledForType.has(d)))
  if (targetDates.length === 0) return { start, mealType, suggestions: [], via: 'shuffle' }

  // Recipes to exclude as "recently cooked": last_cooked_at within 14 days, OR a
  // meal_plan_entries row marked 'cooked' dated within the last 14 days.
  const { rows: cookedRows } = await query<{ id: string }>(
    `select r.id
       from recipes r
      where r.household_id = $1 and r.deleted_at is null
        and (
          r.last_cooked_at >= now() - interval '14 days'
          or exists (
            select 1 from meal_plan_entries mpe
             where mpe.recipe_id = r.id and mpe.household_id = r.household_id
               and mpe.deleted_at is null and mpe.status = 'cooked'
               and mpe.date >= current_date - interval '14 days'
          )
        )`,
    [householdId]
  )
  const recentlyCooked = new Set(cookedRows.map((r) => r.id))

  const { rows: people } = await query<{ id: string }>(
    `select id from persons where household_id = $1 and deleted_at is null`,
    [householdId]
  )
  const servings = input.cookingFor && input.cookingFor > 0 ? input.cookingFor : Math.max(1, people.length)

  // Eligible = library MINUS planned-this-week MINUS recently-cooked.
  const recipes = await listRecipes(householdId)
  const eligible = recipes.filter((r) => !plannedRecipeIds.has(r.id) && !recentlyCooked.has(r.id))

  // Fisher–Yates (Math.random is fine here — this is a UI convenience, not crypto).
  const shuffle = <T>(arr: T[]): T[] => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[arr[i], arr[j]] = [arr[j], arr[i]]
    }
    return arr
  }
  const ordered = rankForSlot(shuffle(eligible), mealType)

  // Assign one distinct recipe per empty date (in date order); stop when the pool
  // runs dry — leaving remaining empty slots unfilled rather than repeating/crashing.
  const dates = [...targetDates].sort()
  const suggestions: PlanCard[] = []
  for (let i = 0; i < dates.length && i < ordered.length; i++) {
    const r = ordered[i]
    suggestions.push({
      date: dates[i],
      mealType,
      title: r.title,
      recipeId: r.id,
      emoji: r.emoji ?? null,
      minutes: r.cook_time_minutes ?? null,
      servings,
      note: 'Shuffled',
    })
  }
  suggestions.sort((a, b) => (a.date < b.date ? -1 : 1))
  return { start, mealType, suggestions, via: 'shuffle' }
}

// ── AI "Plan my month" (rotation) ────────────────────────────────────────────
// The LLM drafts a POOL of dinners; the server lays them across the month's chosen
// nights honoring repeat gap, weekday themes, weeknight effort, and leftovers — so
// a month is one cheap LLM call (a rotation) rather than ~30 unique drafts.

// Weekday theme keys → label + an LLM hint. `special` themes consume no pool dish:
// 'takeout' becomes an eating-out night; 'leftovers' reuses the previous cook.
export const MONTH_THEMES: Record<string, { label: string; hint: string; special?: 'takeout' | 'leftovers' }> = {
  meatless: { label: 'Meatless', hint: 'vegetarian, no meat' },
  tacos: { label: 'Taco night', hint: 'tacos / Mexican' },
  pizza: { label: 'Pizza night', hint: 'pizza' },
  pasta: { label: 'Pasta night', hint: 'a pasta dish' },
  seafood: { label: 'Seafood', hint: 'fish or seafood' },
  soup: { label: 'Soup & salad', hint: 'a soup or big salad' },
  breakfast: { label: 'Breakfast for dinner', hint: 'breakfast-for-dinner' },
  grill: { label: 'Grill night', hint: 'grilled mains' },
  takeout: { label: 'Takeout', hint: '', special: 'takeout' },
  leftovers: { label: 'Leftovers', hint: '', special: 'leftovers' },
}

// Which themes a recipe fits, derived from its title/category/tags — far more
// reliable than a weak model's self-tagging (which mislabels, e.g. pasta as grill).
const THEME_RE: Record<string, RegExp> = {
  tacos: /\b(taco|burrito|enchilada|quesadilla|fajita|nacho|mexican|carnitas|al pastor)\b/i,
  pizza: /\b(pizza|flatbread|calzone)\b/i,
  pasta: /\b(pasta|spaghetti|linguine|penne|lasagn|noodle|macaroni|risotto|gnocchi|fettuccine|ravioli|orzo|carbonara|bolognese|pad thai|ramen|udon)\b/i,
  seafood: /\b(salmon|shrimp|fish|tuna|cod|crab|seafood|prawn|scallop|tilapia|halibut|mussel|clam|lobster)\b/i,
  soup: /\b(soup|stew|chili|chowder|bisque|broth)\b/i,
  breakfast: /\b(pancake|waffle|egg|omelet|omelette|frittata|breakfast|french toast|scramble|hash)\b/i,
  grill: /\b(grill|grilled|bbq|barbecue|barbeque|skewer|kebab|kabob|kabab|burger|char-?grilled)\b/i,
}
const VEG_RE = /\b(vegetarian|vegan|veggie|tofu|paneer|lentil|chickpea|falafel|halloumi|eggplant|cauliflower)\b/i

function recipeThemes(recipe: { title?: string | null; category?: string | null; tags?: string[] | null }): string[] {
  const hay = `${recipe.title ?? ''} ${recipe.category ?? ''} ${(recipe.tags ?? []).join(' ')}`
  const out = new Set<string>()
  for (const [key, re] of Object.entries(THEME_RE)) if (re.test(hay)) out.add(key)
  if (VEG_RE.test(hay) || /vegetarian|vegan/i.test(recipe.category ?? '')) out.add('meatless')
  return [...out]
}

const PLAN_MONTH_POOL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    pool: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: { type: 'string', description: 'short dish name' },
          recipeId: { type: ['string', 'null'], description: 'id of a library recipe to reuse, or null' },
          emoji: { type: ['string', 'null'], description: 'one food emoji' },
          minutes: { type: ['integer', 'null'], description: 'rough total cook time' },
          effort: { type: ['string', 'null'], description: '"quick" or "involved"' },
          themes: { type: ['array', 'null'], items: { type: 'string' }, description: 'theme keys this dish fits' },
        },
        required: ['title'],
      },
    },
  },
  required: ['pool'],
}

const ymdUTC = (d: Date): string => d.toISOString().slice(0, 10)
const daysBetween = (a: string, b: string): number =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)

type PoolDish = { title: string; recipeId: string | null; emoji: string | null; minutes: number | null; effort: 'quick' | 'involved'; themes: string[] }

export async function planMonth(tenant: Tenant, input: PlanMonthInput): Promise<{ start: string; mealType: string; suggestions: PlanCard[]; via: string; error?: string; existing?: PlanCard[] }> {
  const mealType = 'dinner'
  const base = new Date(`${input.start}T00:00:00Z`)
  const year = base.getUTCFullYear()
  const month = base.getUTCMonth()
  const first = new Date(Date.UTC(year, month, 1))
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const monthStartStr = ymdUTC(first)

  // Existing dinners this month — fill only empty nights, and avoid repeating them.
  const entries = await weekEntries(tenant.householdId, monthStartStr, daysInMonth)
  const filled = new Set<string>()
  const plannedTitles: string[] = []
  for (const e of entries) {
    if (e.mealType !== mealType) continue
    filled.add(e.date)
    const t = e.recipe?.title ?? e.title
    if (t) plannedTitles.push(t)
  }
  // The month's already-planned dinners, surfaced so the review shows the whole
  // month (existing nights read-only) instead of just the newly-drafted ones.
  const existing: PlanCard[] = entries
    .filter((e) => e.mealType === mealType)
    .map((e) => existingCard(e, mealType, input.cookingFor))
    .sort((a, b) => (a.date < b.date ? -1 : 1))

  const weekdays = new Set(input.weekdays && input.weekdays.length ? input.weekdays : [1, 2, 3, 4, 5])
  const skip = new Set(input.skipDates ?? [])
  const themes = input.weekdayThemes ?? {}

  // Target nights: explicit dates (reshuffle) or the month's chosen weekdays minus
  // skipped/already-filled.
  let targetDates: string[]
  if (input.dates && input.dates.length) {
    targetDates = input.dates.filter((d) => new Date(`${d}T00:00:00Z`).getUTCMonth() === month)
  } else {
    targetDates = []
    for (let day = 1; day <= daysInMonth; day++) {
      const dt = new Date(Date.UTC(year, month, day))
      const iso = ymdUTC(dt)
      if (!weekdays.has(dt.getUTCDay()) || skip.has(iso) || filled.has(iso)) continue
      targetDates.push(iso)
    }
  }
  targetDates.sort()
  if (targetDates.length === 0) return { start: monthStartStr, mealType, suggestions: [], via: 'none', existing }

  const recipes = await listRecipes(tenant.householdId)
  const lib = recipes.slice(0, 60).map((r) => ({ id: r.id, title: r.title, course: r.course ?? 'main', category: r.category, tags: (r.tags ?? []).slice(0, 4), minutes: r.cook_time_minutes }))
  const recipeById = new Map(recipes.map((r) => [r.id, r]))
  const normTitle = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
  const recipeByTitle = new Map(recipes.map((r) => [normTitle(r.title), r]))
  const { rows: people } = await query<{ name: string; dietary_notes: string | null }>(
    `select name, dietary_notes from persons where household_id = $1 and deleted_at is null order by sort_order, created_at`,
    [tenant.householdId]
  )
  const dietary = people.filter((p) => p.dietary_notes?.trim()).map((p) => `${p.name}: ${p.dietary_notes!.trim()}`)
  const servings = input.cookingFor && input.cookingFor > 0 ? input.cookingFor : Math.max(1, people.length)

  // Nights that need a real dish (takeout/leftovers themed nights don't).
  const cookNights = targetDates.filter((d) => {
    const tk = themes[String(new Date(`${d}T00:00:00Z`).getUTCDay())]
    return !(tk && MONTH_THEMES[tk]?.special)
  })
  const activeThemeKeys = [...new Set(Object.values(themes))].filter((k) => MONTH_THEMES[k] && !MONTH_THEMES[k].special)
  // The plan only ever schedules recipes the family actually has — never invented
  // dishes (those have no ingredients/steps and can't build a grocery list). So the
  // pool is capped by the library size; if it's small, repeats are unavoidable.
  if (lib.length === 0) {
    return { start: monthStartStr, mealType, suggestions: [], via: 'none', error: 'Add some recipes to your library first — the month planner only schedules recipes you have.', existing }
  }
  const allowRepeats = input.allowRepeats !== false // default on for a month
  // Aim for one distinct library recipe per night (bounded by the library) so the
  // month is as varied as the library allows — repeats only when there genuinely
  // aren't enough recipes. The pool is topped up from the library after the LLM
  // picks, so a weak model under-selecting doesn't force a repetitive month.
  const targetPool = Math.min(lib.length, Math.max(1, cookNights.length))
  const poolSize = Math.min(lib.length, Math.max(targetPool, activeThemeKeys.length + 6))

  const themeList = activeThemeKeys.map((k) => `${k} (${MONTH_THEMES[k].hint})`)
  const system = [
    `You plan a month of family DINNERS for a household meal planner — cooking for ${servings}.`,
    `Choose a ROTATION POOL of up to ${poolSize} dinners to spread across the month.`,
    `CRITICAL: only choose dishes that are in the family's recipe library below — return the recipeId for every dish. NEVER invent a dish that is not in the library.`,
    `Favor variety: pick as many DIFFERENT library recipes as fit (spanning cuisines/proteins) so the month doesn't feel repetitive. Do not list the same recipe twice.`,
    'Each library recipe has a course; pick mains, never a side or a dessert on its own.',
    'Honor every dietary note and any "keep in mind" guidance when choosing.',
    input.weeknightMaxMin
      ? `Prefer QUICK library recipes (<= ${input.weeknightMaxMin} min) for weeknights and more involved ones for weekends.`
      : 'Mix quick and more involved library recipes.',
    themeList.length ? `Some nights have themes — pick library recipes that fit each and tag them with the theme keys: ${themeList.join(', ')}.` : '',
    'For each chosen recipe return: recipeId (required), title, emoji, minutes, effort ("quick" or "involved"), and themes (array of theme keys, may be empty). Return JSON only.',
  ].filter(Boolean).join('\n')
  const user = JSON.stringify({
    poolSize,
    cookingFor: servings,
    useUpFirst: input.useUp ?? [],
    keepInMind: input.keepInMind ?? '',
    dietaryNotes: dietary,
    themes: themeList,
    weeknightMaxMin: input.weeknightMaxMin ?? null,
    alreadyPlannedThisMonth: plannedTitles,
    avoid: input.avoidTitles ?? [],
    recipeLibrary: lib,
  })

  const { data, via } = await completeJson(tenant.householdId, {
    system,
    user,
    schema: PLAN_MONTH_POOL_SCHEMA,
    schemaName: 'meal_pool',
    maxTokens: 2200, // room for a larger distinct pool
    timeoutMs: 120_000,
  })

  // Effort from cook time vs the weeknight ceiling (default involved when unknown).
  const effortOf = (minutes: number | null, hint?: string): 'quick' | 'involved' => {
    if (hint && /involv|long|big|slow/i.test(hint)) return 'involved'
    if (hint && /quick|fast|easy|simple/i.test(hint)) return 'quick'
    if (minutes != null && input.weeknightMaxMin) return minutes <= input.weeknightMaxMin ? 'quick' : 'involved'
    return 'involved'
  }

  // Normalize the pool — LIBRARY ONLY: every dish must resolve to a real recipe
  // (by id, else by title). Invented dishes are dropped so we never plan something
  // the family can't actually cook / build a grocery list for.
  const libIds = new Set(lib.map((r) => r.id))
  const rawPool = ((data as { pool?: unknown[] })?.pool ?? []) as Array<Record<string, unknown>>
  const pool: PoolDish[] = []
  const seenTitles = new Set<string>()
  for (const d of rawPool) {
    const title0 = String(d.title ?? '').trim()
    let recipe = typeof d.recipeId === 'string' && libIds.has(d.recipeId) ? recipeById.get(d.recipeId) : undefined
    if (!recipe && title0) recipe = recipeByTitle.get(normTitle(title0))
    if (!recipe) continue // invented → discard
    const nt = normTitle(recipe.title)
    if (seenTitles.has(nt)) continue
    seenTitles.add(nt)
    const minutes = recipe.cook_time_minutes ?? null
    pool.push({ title: recipe.title, recipeId: recipe.id, emoji: recipe.emoji ?? null, minutes, effort: effortOf(minutes, typeof d.effort === 'string' ? d.effort : undefined), themes: recipeThemes(recipe) })
  }
  // Top up from the library with recipes the model didn't pick, up to one distinct
  // recipe per night. So a rich library yields a varied (often fully unique) month
  // even when a weak model under-selects — repeats only happen when the library is
  // genuinely smaller than the month. The LLM's themed/smart picks stay first.
  if (pool.length < targetPool) {
    // Top up theme-matching recipes FIRST so themed nights have real options within
    // the capped pool (otherwise a grilled recipe late in the library never makes it
    // in, and grill nights fall back to non-grill dishes).
    const activeSet = new Set(activeThemeKeys)
    const themed = activeSet.size
      ? [...recipes].sort((a, b) => Number(recipeThemes(b).some((t) => activeSet.has(t))) - Number(recipeThemes(a).some((t) => activeSet.has(t))))
      : recipes
    const isMain = (r: RecipeRow) => Number((r.course ?? 'main') === 'main')
    const order = [...themed].sort((a, b) => isMain(b) - isMain(a))
    for (const r of order) {
      if (pool.length >= targetPool) break
      const nt = normTitle(r.title)
      if (seenTitles.has(nt)) continue
      seenTitles.add(nt)
      pool.push({ title: r.title, recipeId: r.id, emoji: r.emoji ?? null, minutes: r.cook_time_minutes ?? null, effort: effortOf(r.cook_time_minutes ?? null), themes: recipeThemes(r) })
    }
  }
  if (pool.length === 0) return { start: monthStartStr, mealType, suggestions: [], via, existing }

  // Lay the pool across the nights.
  const repeatGap = allowRepeats ? Math.max(1, input.repeatGapDays ?? 7) : Number.POSITIVE_INFINITY
  const weeknightMax = input.weeknightMaxMin ?? null
  const lastUsed: Record<string, string> = {}
  const usedOnce = new Set<string>()
  const key = (d: PoolDish) => normTitle(d.title)
  const dowOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()
  const lru = (arr: PoolDish[]) => arr.slice().sort((a, b) => Date.parse(lastUsed[key(a)] ?? '1970-01-01') - Date.parse(lastUsed[key(b)] ?? '1970-01-01'))

  // Pre-pass: reserve a DISTINCT theme-matching recipe for each themed night (in
  // date order), so themed nights aren't starved by regular nights eating the few
  // theme recipes first. When a theme runs out of distinct recipes, those nights
  // get no reservation and are filled with variety below (no repeat, no label).
  const reserved: Record<string, PoolDish> = {}
  for (const date of targetDates) {
    const tk = themes[String(dowOf(date))]
    if (!tk || MONTH_THEMES[tk]?.special) continue
    const matches = lru(pool.filter((d) => !usedOnce.has(key(d)) && d.themes.includes(tk)))
    if (matches.length) {
      reserved[date] = matches[0]
      usedOnce.add(key(matches[0]))
      lastUsed[key(matches[0])] = date
    }
  }

  const suggestions: PlanCard[] = []
  let lastCooked: PoolDish | null = null

  for (const date of targetDates) {
    const dow = dowOf(date)
    const themeKey = themes[String(dow)]
    const theme = themeKey ? MONTH_THEMES[themeKey] : undefined
    const isWeekend = dow === 0 || dow === 6

    if (theme?.special === 'takeout') {
      suggestions.push({ date, mealType, title: 'Eating out', recipeId: null, emoji: '🍴', minutes: null, servings, note: theme.label })
      lastCooked = null
      continue
    }
    const wantLeftover = theme?.special === 'leftovers' || (input.leftovers && !theme && lastCooked?.effort === 'involved')
    if (wantLeftover && lastCooked) {
      suggestions.push({ date, mealType, title: lastCooked.title, recipeId: lastCooked.recipeId, emoji: lastCooked.emoji, minutes: lastCooked.minutes, servings, note: 'Leftovers' })
      lastCooked = null // a leftover night doesn't itself spawn another leftover
      continue
    }

    let pick: PoolDish
    let themeSatisfied = false
    if (reserved[date]) {
      pick = reserved[date]
      themeSatisfied = true
    } else {
      // No theme (or its recipes ran out) → favor a brand-new recipe for variety;
      // only repeat (gap-respecting) as a last resort.
      const fresh = (d: PoolDish) => !usedOnce.has(key(d))
      const gapOk = (d: PoolDish) => {
        if (!allowRepeats) return !usedOnce.has(key(d))
        const last = lastUsed[key(d)]
        return !last || daysBetween(last, date) >= repeatGap
      }
      const weeknightOk = (d: PoolDish) => isWeekend || !weeknightMax || d.minutes == null || d.minutes <= weeknightMax
      const tiers: Array<(d: PoolDish) => boolean> = [
        (d) => fresh(d) && weeknightOk(d),
        (d) => fresh(d),
        (d) => gapOk(d),
        () => true,
      ]
      let cands: PoolDish[] = []
      for (const t of tiers) {
        cands = pool.filter(t)
        if (cands.length) break
      }
      pick = lru(cands)[0]
      themeSatisfied = !!themeKey && !theme?.special && pick.themes.includes(themeKey)
    }
    lastUsed[key(pick)] = date
    usedOnce.add(key(pick))
    suggestions.push({ date, mealType, title: pick.title, recipeId: pick.recipeId, emoji: pick.emoji, minutes: pick.minutes, servings, note: theme && !theme.special && themeSatisfied ? theme.label : null })
    lastCooked = pick
  }

  return { start: monthStartStr, mealType, suggestions, via, existing }
}

// ── No-AI "Shuffle my month" ─────────────────────────────────────────────────
// The month-planner counterpart of shuffleWeek: the fallback when the household has
// no LLM provider configured. Fills the month's EMPTY dinner nights (the same target
// nights planMonth computes — explicit dates, or the chosen weekdays minus
// skipped/already-filled) with random library recipes, skipping anything already
// planned that month and anything cooked in the last ~14 days. Already-filled nights
// are left untouched (surfaced as `existing`). Degrades gracefully: if there are
// fewer eligible recipes than empty nights it fills what it can. planMonth-shaped
// result with via:'shuffle'.
export async function shuffleMonth(tenant: Tenant, input: PlanMonthInput): Promise<{ start: string; mealType: string; suggestions: PlanCard[]; via: string; existing?: PlanCard[] }> {
  const mealType = 'dinner'
  const householdId = tenant.householdId
  const base = new Date(`${input.start}T00:00:00Z`)
  const year = base.getUTCFullYear()
  const month = base.getUTCMonth()
  const first = new Date(Date.UTC(year, month, 1))
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const monthStartStr = ymdUTC(first)

  // Existing dinners this month: which nights are filled, which recipes are already
  // used (excluded from the pool), and the read-only cards for the review UI.
  const entries = await weekEntries(householdId, monthStartStr, daysInMonth)
  const filled = new Set<string>()
  const plannedRecipeIds = new Set<string>()
  for (const e of entries) {
    if (e.mealType !== mealType) continue
    filled.add(e.date)
    if (e.recipeId) plannedRecipeIds.add(e.recipeId)
  }
  const existing: PlanCard[] = entries
    .filter((e) => e.mealType === mealType)
    .map((e) => existingCard(e, mealType, input.cookingFor))
    .sort((a, b) => (a.date < b.date ? -1 : 1))

  // Target nights (mirrors planMonth): explicit dates in this month, or the chosen
  // weekdays (default Mon–Fri) minus skipped/already-filled nights.
  const weekdays = new Set(input.weekdays && input.weekdays.length ? input.weekdays : [1, 2, 3, 4, 5])
  const skip = new Set(input.skipDates ?? [])
  let targetDates: string[]
  if (input.dates && input.dates.length) {
    targetDates = input.dates.filter((d) => new Date(`${d}T00:00:00Z`).getUTCMonth() === month)
  } else {
    targetDates = []
    for (let day = 1; day <= daysInMonth; day++) {
      const dt = new Date(Date.UTC(year, month, day))
      const iso = ymdUTC(dt)
      if (!weekdays.has(dt.getUTCDay()) || skip.has(iso) || filled.has(iso)) continue
      targetDates.push(iso)
    }
  }
  targetDates.sort()
  if (targetDates.length === 0) return { start: monthStartStr, mealType, suggestions: [], via: 'shuffle', existing }

  // Recipes to exclude as "recently cooked" (same rule as shuffleWeek).
  const { rows: cookedRows } = await query<{ id: string }>(
    `select r.id
       from recipes r
      where r.household_id = $1 and r.deleted_at is null
        and (
          r.last_cooked_at >= now() - interval '14 days'
          or exists (
            select 1 from meal_plan_entries mpe
             where mpe.recipe_id = r.id and mpe.household_id = r.household_id
               and mpe.deleted_at is null and mpe.status = 'cooked'
               and mpe.date >= current_date - interval '14 days'
          )
        )`,
    [householdId]
  )
  const recentlyCooked = new Set(cookedRows.map((r) => r.id))

  const { rows: people } = await query<{ id: string }>(
    `select id from persons where household_id = $1 and deleted_at is null`,
    [householdId]
  )
  const servings = input.cookingFor && input.cookingFor > 0 ? input.cookingFor : Math.max(1, people.length)

  // Eligible = library MINUS planned-this-month MINUS recently-cooked.
  const recipes = await listRecipes(householdId)
  const eligible = recipes.filter((r) => !plannedRecipeIds.has(r.id) && !recentlyCooked.has(r.id))

  const shuffle = <T>(arr: T[]): T[] => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[arr[i], arr[j]] = [arr[j], arr[i]]
    }
    return arr
  }
  const ordered = rankForSlot(shuffle(eligible), mealType)

  // One distinct recipe per empty night, in date order; stop when the pool runs dry.
  const suggestions: PlanCard[] = []
  for (let i = 0; i < targetDates.length && i < ordered.length; i++) {
    const r = ordered[i]
    suggestions.push({
      date: targetDates[i],
      mealType,
      title: r.title,
      recipeId: r.id,
      emoji: r.emoji ?? null,
      minutes: r.cook_time_minutes ?? null,
      servings,
      note: 'Shuffled',
    })
  }
  suggestions.sort((a, b) => (a.date < b.date ? -1 : 1))
  return { start: monthStartStr, mealType, suggestions, via: 'shuffle', existing }
}
