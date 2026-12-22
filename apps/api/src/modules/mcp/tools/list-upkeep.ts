// List upkeep: delete, clear, rebuild and trim the grocery list, templates, pantry
// staples and bulk edits — the list actions past add/edit/check (tools/lists.ts).
import {
  addPantryStaple,
  applyTemplate,
  bulkPatchItems,
  clearCompletedItems,
  clearGroceryChecks,
  convertToList,
  convertToTemplate,
  ensureDefaultStaples,
  getList,
  groceryBoard,
  householdWeekStart,
  householdWeekStartFor,
  isValidPriority,
  listItems,
  listPantryStaples,
  listTemplates,
  presentList,
  presentListItem,
  rebuildGroceryFromWeek,
  removeMealFromGrocery,
  removePantryStaple,
  removeRecipeFromGrocery,
  softDeleteList,
} from '../../lists/lists.service'
import { assertPersonInHousehold } from '../../../platform/household-refs'
import type { Tenant } from '../../households/households'
import { defineTool, ToolInputError } from '../registry'
import { capped, DATE_SCHEMA, ID_SCHEMA, isUuid, optDate, optNumber, optString, optUuid, reqString, reqUuid, truncNote } from '../args'
import { presentItemForAgent } from './lists'
import { DATA_NOTE, DESTRUCTIVE, READ, WRITE } from './shared'

const MAX_ITEMS = 300
const MAX_BULK = 100
const WEEK_SCHEMA = { ...DATE_SCHEMA, description: 'Any day in the week, YYYY-MM-DD (default this week)' }

async function weekFrom(tenant: Tenant, args: Record<string, unknown>): Promise<string> {
  const week = optDate(args, 'week')
  return week ? householdWeekStartFor(tenant.householdId, week) : householdWeekStart(tenant.householdId)
}

defineTool({
  name: 'delete_list',
  description:
    'Permanently delete a custom list or a template together with every item on it, checked or not, as Delete list in the app does. This cannot be undone from here, so confirm with the person first. The grocery list cannot be deleted; use clear_checked_items or delete_list_item to tidy a list instead.' +
    DATA_NOTE,
  scope: 'lists:write',
  module: 'lists',
  annotations: { title: 'Delete a list', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: { listId: { ...ID_SCHEMA, description: 'The list to delete: an id from list_lists or list_list_templates' } },
    required: ['listId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const listId = reqUuid(args, 'listId')
    const list = await getList(tenant.householdId, listId)
    if (!list) throw new ToolInputError('list not found')
    if (list.list_type === 'grocery') throw new ToolInputError('the grocery list cannot be deleted')
    if (!(await softDeleteList(tenant.householdId, listId))) throw new ToolInputError('list not found')
    return { data: { listId, deleted: true }, summary: `Deleted the list "${list.name}" and its items.` }
  },
})

defineTool({
  name: 'clear_checked_items',
  description:
    "Remove every checked-off item from a custom list now, as the Completed section's Clear button does; unchecked items stay. This cannot be undone, so confirm with the person first. For the grocery list use clear_grocery_checks." +
    DATA_NOTE,
  scope: 'lists:write',
  module: 'lists',
  annotations: { title: 'Clear checked items', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: { listId: { ...ID_SCHEMA, description: 'A custom list id from list_lists' } },
    required: ['listId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const listId = reqUuid(args, 'listId')
    const list = await getList(tenant.householdId, listId)
    if (!list || list.list_type === 'template') throw new ToolInputError('list not found')
    if (list.list_type === 'grocery') throw new ToolInputError('the grocery list keeps its checks per week; use clear_grocery_checks')
    const cleared = await clearCompletedItems(tenant.householdId, listId)
    return { data: { listId, cleared }, summary: `Cleared ${cleared} checked item(s) from "${list.name}".` }
  },
})

defineTool({
  name: 'clear_grocery_checks',
  description:
    "Start the grocery list over for one household week: every item checked off that week goes back to unchecked (Start over in the app). Nothing is removed. Hand-added items that show on every week keep their checks." +
    DATA_NOTE,
  scope: 'lists:write',
  module: 'lists',
  annotations: { title: 'Clear grocery checks', ...WRITE },
  inputSchema: { type: 'object', properties: { week: WEEK_SCHEMA }, additionalProperties: false },
  run: async (tenant, args) => {
    const weekStart = await weekFrom(tenant, args)
    const cleared = await clearGroceryChecks(tenant, weekStart)
    return { data: { weekStart, cleared }, summary: `Un-checked ${cleared} grocery item(s) for the week of ${weekStart}.` }
  },
})

defineTool({
  name: 'rebuild_grocery_list',
  description:
    "Rebuild one household week's grocery list from that week's meal plan (Refresh in the app): ingredients of meals no longer planned drop off, new ones are added, pantry staples are skipped. Items someone added by hand or from a recipe stay, and checks are kept. Dropped rows cannot be brought back, so confirm with the person first. Returns what is left to buy." +
    DATA_NOTE,
  scope: 'lists:write',
  module: 'lists',
  alsoNeeds: { scope: 'meals:read', module: 'meals' },
  annotations: { title: 'Rebuild the grocery list', ...DESTRUCTIVE },
  inputSchema: { type: 'object', properties: { week: WEEK_SCHEMA }, additionalProperties: false },
  run: async (tenant, args) => {
    const weekStart = await weekFrom(tenant, args)
    const rebuilt = await rebuildGroceryFromWeek(tenant, weekStart)
    const open = (await groceryBoard(tenant, weekStart)).items.map(presentItemForAgent).filter((i) => !i.checked)
    const c = capped(open, MAX_ITEMS)
    return {
      data: { weekStart, rebuilt, ...c },
      summary: `Rebuilt the grocery list for the week of ${weekStart}: ${c.total} item(s) to buy${truncNote(c)}.`,
    }
  },
})

defineTool({
  name: 'remove_recipe_from_grocery_list',
  description:
    "Undo add_recipe_to_grocery_list: take a recipe's or a saved meal's ingredients back off one household week's grocery list. Only rows that exist just for it are removed; an item another meal or a person also needs stays. Give exactly one of recipeId or mealId. This cannot be undone, so confirm with the person first." +
    DATA_NOTE,
  scope: 'lists:write',
  module: 'lists',
  alsoNeeds: { scope: 'meals:read', module: 'meals' },
  annotations: { title: 'Remove a recipe from the grocery list', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: {
      recipeId: { ...ID_SCHEMA, description: 'A recipe id from search_recipes' },
      mealId: { ...ID_SCHEMA, description: 'A meal id from search_meals' },
      week: WEEK_SCHEMA,
    },
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const recipeId = optUuid(args, 'recipeId')
    const mealId = optUuid(args, 'mealId')
    if (!recipeId === !mealId) throw new ToolInputError('give exactly one of recipeId or mealId')
    const weekStart = await weekFrom(tenant, args)
    const removed = recipeId ? await removeRecipeFromGrocery(tenant, recipeId, weekStart) : await removeMealFromGrocery(tenant, mealId!, weekStart)
    if (removed === null) throw new ToolInputError(recipeId ? 'recipe not found' : 'meal not found')
    return { data: { weekStart, removed }, summary: `Removed ${removed} item(s) from the grocery list for the week of ${weekStart}.` }
  },
})

defineTool({
  name: 'list_list_templates',
  description:
    "The household's saved list templates (reusable lists such as a packing list), newest first, with item counts. Pass templateId to get that template's items. Use apply_list_template to start a fresh list from one." +
    DATA_NOTE,
  scope: 'lists:read',
  module: 'lists',
  annotations: { title: 'List templates', ...READ },
  inputSchema: {
    type: 'object',
    properties: { templateId: { ...ID_SCHEMA, description: "Return this template's items too" } },
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const templateId = optUuid(args, 'templateId')
    const items = await listTemplates(tenant.householdId)
    if (!templateId) return { data: { items }, summary: `${items.length} list template(s).` }
    const tpl = await getList(tenant.householdId, templateId)
    if (!tpl || tpl.list_type !== 'template') throw new ToolInputError('template not found')
    const c = capped((await listItems(tenant.householdId, templateId)).map((i) => presentItemForAgent(presentListItem(i))), MAX_ITEMS)
    return {
      data: { items, template: { ...presentList(tpl), items: c.items, total: c.total, truncated: c.truncated } },
      summary: `${items.length} list template(s); "${tpl.name}" has ${c.total} item(s)${truncNote(c)}.`,
    }
  },
})

defineTool({
  name: 'apply_list_template',
  description:
    'Start a new custom list from a template, every item unchecked; the template itself is unchanged. name defaults to the template\'s name. templateId comes from list_list_templates.' + DATA_NOTE,
  scope: 'lists:write',
  module: 'lists',
  annotations: { title: 'Apply a list template', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      templateId: { ...ID_SCHEMA, description: 'A template id from list_list_templates' },
      name: { type: 'string', maxLength: 200, description: "The new list's name" },
    },
    required: ['templateId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const templateId = reqUuid(args, 'templateId')
    const name = optString(args, 'name', 200)
    const list = await applyTemplate(tenant, templateId, name)
    if (!list) throw new ToolInputError('template not found')
    return { data: { list: presentList(list) }, summary: `Started the list "${list.name}" from the template.`, createdId: list.id }
  },
})

defineTool({
  name: 'save_list_as_template',
  description:
    'Turn a custom list into a reusable template, as Save as template does: the list moves out of the lists rail into the templates, its items unchecked. Only a custom list can become one. unmark_list_template moves it back.' +
    DATA_NOTE,
  scope: 'lists:write',
  module: 'lists',
  annotations: { title: 'Save a list as a template', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: { listId: { ...ID_SCHEMA, description: 'A custom list id from list_lists' } },
    required: ['listId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const listId = reqUuid(args, 'listId')
    const tpl = await convertToTemplate(tenant.householdId, listId)
    if (!tpl) throw new ToolInputError('list not found (only a custom list can become a template)')
    return { data: { template: presentList(tpl) }, summary: `"${tpl.name}" is now a template.` }
  },
})

defineTool({
  name: 'unmark_list_template',
  description: 'Move a template back into the lists rail as an ordinary custom list (undo save_list_as_template).' + DATA_NOTE,
  scope: 'lists:write',
  module: 'lists',
  annotations: { title: 'Unmark a template', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: { templateId: { ...ID_SCHEMA, description: 'A template id from list_list_templates' } },
    required: ['templateId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const list = await convertToList(tenant.householdId, reqUuid(args, 'templateId'))
    if (!list) throw new ToolInputError('template not found')
    return { data: { list: presentList(list) }, summary: `"${list.name}" is a list again.` }
  },
})

defineTool({
  name: 'list_pantry_staples',
  description:
    'The pantry staples: things the household always has (olive oil, salt…), which building the grocery list from recipes skips. Staple ids work with remove_pantry_staple.' + DATA_NOTE,
  scope: 'lists:read',
  module: 'lists',
  annotations: { title: 'List pantry staples', ...READ },
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  run: async (tenant) => {
    await ensureDefaultStaples(tenant.householdId)
    const items = await listPantryStaples(tenant.householdId)
    return { data: { items }, summary: `${items.length} pantry staple(s): ${items.map((s) => s.name).join(', ')}.` }
  },
})

defineTool({
  name: 'add_pantry_staple',
  description: 'Add a pantry staple, so recipe ingredients by that name stop landing on the grocery list.' + DATA_NOTE,
  scope: 'lists:write',
  module: 'lists',
  annotations: { title: 'Add a pantry staple', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: { name: { type: 'string', maxLength: 100, description: 'e.g. "Soy sauce"' } },
    required: ['name'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const staple = await addPantryStaple(tenant.householdId, reqString(args, 'name', 100))
    return { data: { staple }, summary: `"${staple.name}" is a pantry staple.`, createdId: staple.id }
  },
})

defineTool({
  name: 'remove_pantry_staple',
  description: 'Stop treating something as a pantry staple, so its recipe ingredients go on the grocery list again. stapleId comes from list_pantry_staples.' + DATA_NOTE,
  scope: 'lists:write',
  module: 'lists',
  annotations: { title: 'Remove a pantry staple', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: { stapleId: { ...ID_SCHEMA, description: 'A staple id from list_pantry_staples' } },
    required: ['stapleId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const stapleId = reqUuid(args, 'stapleId')
    if (!(await removePantryStaple(tenant.householdId, stapleId))) throw new ToolInputError('staple not found')
    return { data: { stapleId, removed: true }, summary: 'Removed the pantry staple.' }
  },
})

// A nullable text field: null clears it, absent leaves it.
function nullableText(args: Record<string, unknown>, key: string, max: number): string | null | undefined {
  if (args[key] === null) return null
  return optString(args, key, max)
}

defineTool({
  name: 'bulk_update_list_items',
  description:
    'Set the same section, store, assignee or priority on several list items at once (the multi-select edit in the app). Pass itemIds (from list_lists, get_grocery_list or find_list_items) and only the fields to change; null clears section, store or assignedTo. Items that are not this household\'s are skipped; updated says how many changed.' +
    DATA_NOTE,
  scope: 'lists:write',
  module: 'lists',
  annotations: { title: 'Edit list items in bulk', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      itemIds: { type: 'array', items: ID_SCHEMA, minItems: 1, maxItems: MAX_BULK },
      section: { type: ['string', 'null'], maxLength: 100, description: 'Aisle or section, e.g. Produce' },
      store: { type: ['string', 'null'], maxLength: 100 },
      assignedTo: { ...ID_SCHEMA, type: ['string', 'null'], description: 'A member id from list_family; null for nobody' },
      priority: { type: 'integer', minimum: 1, maximum: 5, description: '1 (not urgent) to 5 (urgent)' },
    },
    required: ['itemIds'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const ids = args.itemIds
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_BULK || !ids.every(isUuid)) {
      throw new ToolInputError(`itemIds must list 1–${MAX_BULK} item ids`)
    }
    const patch: { category?: string | null; store?: string | null; assignedTo?: string | null; priority?: number } = {}
    const section = nullableText(args, 'section', 100)
    if (section !== undefined) patch.category = section
    const store = nullableText(args, 'store', 100)
    if (store !== undefined) patch.store = store
    if (args.assignedTo === null) patch.assignedTo = null
    else {
      const who = optUuid(args, 'assignedTo')
      if (who) patch.assignedTo = who
    }
    const priority = optNumber(args, 'priority')
    if (priority !== undefined) {
      if (!isValidPriority(priority)) throw new ToolInputError('priority must be a whole number from 1 (not urgent) to 5 (urgent)')
      patch.priority = priority
    }
    if (!Object.keys(patch).length) throw new ToolInputError('pass at least one of section, store, assignedTo or priority')
    if (patch.assignedTo) await assertPersonInHousehold(tenant.householdId, patch.assignedTo)
    const updated = await bulkPatchItems(tenant.householdId, ids as string[], patch)
    return { data: { updated }, summary: `Updated ${updated} item(s).` }
  },
})
