import {
  addItemFromInput,
  addMealToGrocery,
  addRecipeToGrocery,
  createListFromInput,
  getList,
  autoClearCheckedItems,
  getOrCreateGroceryList,
  groceryBoard,
  groceryToBuy,
  householdWeekStart,
  householdWeekStartFor,
  listItems,
  listLists,
  patchItemFromInput,
  presentList,
  presentListItem,
  updateListFromInput,
} from '../../lists/lists.service'
import type { PatchItemInput } from '../../lists/lists.types'
import { defineTool, ToolInputError } from '../registry'
import { capped, DATE_SCHEMA, ID_SCHEMA, optBool, optDate, optNumber, optString, optUuid, reqString, reqUuid, truncNote } from '../args'
import { DATA_NOTE, READ, WRITE } from './shared'

const MAX_ITEMS = 300
// How many open items the summary names before it says "and N more".
const SUMMARY_NAMES = 60

const INCLUDE_CHECKED_SCHEMA = { type: 'boolean', description: 'Also return items already checked off (default false: only what is left)' }

type AgentItem = ReturnType<typeof presentItemForAgent>

// What is left to buy, open items first; checked ones only when asked for, after them.
function openFirst(items: AgentItem[], includeChecked: boolean) {
  const open = items.filter((i) => !i.checked)
  const checked = items.filter((i) => i.checked)
  return { rows: includeChecked ? [...open, ...checked] : open, open: open.length, checked: checked.length }
}

function namedItems(items: AgentItem[]): string {
  const open = items.filter((i) => !i.checked)
  const shown = open.slice(0, SUMMARY_NAMES).map((i) => (i.quantity ? `${i.name} (${i.quantity})` : i.name))
  const more = open.length - shown.length
  return shown.join(', ') + (more > 0 ? `, and ${more} more` : '')
}

export function presentItemForAgent(i: ReturnType<typeof presentListItem> & { aisle?: string }) {
  return {
    id: i.id,
    name: i.name,
    quantity: i.quantity,
    checked: i.checked,
    section: i.aisle ?? i.section,
    store: i.store,
    assignee: i.assignee ? { id: i.assignee.personId, name: i.assignee.name } : null,
  }
}

defineTool({
  name: 'get_grocery_list',
  description:
    "What is left to buy on the grocery list for one household week: hand-added items plus those built from that week's meal plan. Only unchecked items unless includeChecked; `checked` counts the ones already in the cart. week is any date in the week (default this week); the result's weekStart is the server's key for it. Item ids work with update_list_item / complete_list_item / delete_list_item." +
    DATA_NOTE,
  scope: 'lists:read',
  module: 'lists',
  annotations: { title: 'Get the grocery list', ...READ },
  inputSchema: {
    type: 'object',
    properties: {
      week: { ...DATE_SCHEMA, description: 'Any day in the week, YYYY-MM-DD (default this week)' },
      includeChecked: INCLUDE_CHECKED_SCHEMA,
    },
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const week = optDate(args, 'week')
    const includeChecked = optBool(args, 'includeChecked') ?? false
    const weekStart = week ? await householdWeekStartFor(tenant.householdId, week) : await householdWeekStart(tenant.householdId)
    const board = await groceryBoard(tenant, weekStart)
    const { rows, open, checked } = openFirst(board.items.map(presentItemForAgent), includeChecked)
    const c = capped(rows, MAX_ITEMS)
    const toBuy = open ? `: ${namedItems(rows)}` : ''
    const inCart = checked ? `; ${checked} already checked off${includeChecked ? '' : ' (includeChecked lists them)'}` : ''
    return {
      data: { listId: board.list.id, weekStart, open, checked, ...c },
      summary: `${open} grocery item(s) to buy for the week of ${weekStart}${toBuy}${inCart}${truncNote(c)}.`,
    }
  },
})

defineTool({
  name: 'list_lists',
  description:
    "The household's lists (grocery first, then custom lists) with their open-item counts; the grocery count is this week's, as get_grocery_list gives it. Pass listId to get that list's items: only unchecked ones unless includeChecked, and the grocery list's for this week. A list id works with add_list_item and update_list; an item id with update_list_item." +
    DATA_NOTE,
  scope: 'lists:read',
  module: 'lists',
  annotations: { title: 'List the lists', ...READ },
  inputSchema: {
    type: 'object',
    properties: {
      listId: { ...ID_SCHEMA, description: "Return this list's items too" },
      includeChecked: INCLUDE_CHECKED_SCHEMA,
    },
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const listId = optUuid(args, 'listId')
    const includeChecked = optBool(args, 'includeChecked') ?? false
    const weekStart = await householdWeekStart(tenant.householdId)
    // The app's rail counts the grocery list across every week; an agent is asking what
    // is left to buy, so its count is the week's board, matching get_grocery_list.
    const groceryOpen = (await groceryToBuy(tenant, weekStart))?.toBuy
    const lists = (await listLists(tenant.householdId)).map((l) => ({
      id: l.id,
      name: l.name,
      listType: l.listType,
      openItems: l.listType === 'grocery' && groceryOpen !== undefined ? groceryOpen : l.itemCount,
    }))
    if (!listId) return { data: { items: lists }, summary: `${lists.length} list(s).` }
    const list = await getList(tenant.householdId, listId)
    if (!list || list.list_type === 'template') throw new ToolInputError('list not found')
    let all: AgentItem[]
    if (list.list_type === 'grocery') {
      all = (await groceryBoard(tenant, weekStart)).items.map(presentItemForAgent)
    } else {
      await autoClearCheckedItems(tenant.householdId, listId)
      all = (await listItems(tenant.householdId, listId)).map((i) => presentItemForAgent(presentListItem(i)))
    }
    const { rows, open, checked } = openFirst(all, includeChecked)
    const c = capped(rows, MAX_ITEMS)
    return {
      data: { items: lists, list: { id: list.id, name: list.name, open, checked, items: c.items, total: c.total, truncated: c.truncated } },
      summary: `${lists.length} list(s); ${open} open item(s) on ${list.name}${checked ? `, ${checked} checked off` : ''}${truncNote(c)}.`,
    }
  },
})

defineTool({
  name: 'add_list_item',
  description:
    "Add an item to a list: the grocery list unless listId (from list_lists) names another. quantity is free text (\"2 lb\", \"x4\"); priority 1 (not urgent) to 5 (urgent), default 3." +
    DATA_NOTE,
  scope: 'lists:write',
  module: 'lists',
  annotations: { title: 'Add a list item', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string' },
      listId: { ...ID_SCHEMA, description: 'Default: the grocery list' },
      quantity: { type: 'string' },
      section: { type: 'string', description: 'Aisle or section, e.g. Produce' },
      store: { type: 'string' },
      assignedTo: { ...ID_SCHEMA, description: 'A member id from list_family' },
      priority: { type: 'integer', minimum: 1, maximum: 5 },
    },
    required: ['name'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const listId = optUuid(args, 'listId') ?? (await getOrCreateGroceryList(tenant)).id
    const priority = optNumber(args, 'priority')
    const item = await addItemFromInput(tenant, listId, {
      name: reqString(args, 'name', 200),
      quantity: optString(args, 'quantity', 100),
      category: optString(args, 'section', 100),
      store: optString(args, 'store', 100),
      assignedTo: optUuid(args, 'assignedTo'),
      ...(priority !== undefined ? { priority } : {}),
    })
    return { data: { item: presentItemForAgent(presentListItem(item)) }, summary: `Added "${item.name}".`, createdId: item.id }
  },
})

defineTool({
  name: 'add_recipe_to_grocery_list',
  description:
    "Put a recipe's ingredients, or a whole meal's (every dish), on the grocery list for a household week (default this week), skipping pantry staples. Give exactly one of recipeId (from search_recipes) or mealId (from search_meals). For a single item use add_list_item." +
    DATA_NOTE,
  scope: 'lists:write',
  module: 'lists',
  // It reads recipes, so it needs what search_recipes needs too: one scope never widens a grant.
  alsoNeeds: { scope: 'meals:read', module: 'meals' },
  annotations: { title: 'Add a recipe to the grocery list', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      recipeId: { ...ID_SCHEMA, description: 'A recipe id from search_recipes' },
      mealId: { ...ID_SCHEMA, description: 'A meal id from search_meals' },
      week: { ...DATE_SCHEMA, description: 'Any day in the week to shop for, YYYY-MM-DD (default this week)' },
    },
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const recipeId = optUuid(args, 'recipeId')
    const mealId = optUuid(args, 'mealId')
    if (!recipeId === !mealId) throw new ToolInputError('give exactly one of recipeId or mealId')
    const week = optDate(args, 'week')
    const weekStart = week ? await householdWeekStartFor(tenant.householdId, week) : await householdWeekStart(tenant.householdId)
    const added = recipeId ? await addRecipeToGrocery(tenant, recipeId, weekStart) : await addMealToGrocery(tenant, mealId!, weekStart)
    if (added === null) throw new ToolInputError(recipeId ? 'recipe not found' : 'meal not found')
    return {
      data: { weekStart, added: added.length, items: added.map((i) => presentItemForAgent(presentListItem(i))) },
      summary: `Added ${added.length} item(s) to the grocery list for the week of ${weekStart}.`,
    }
  },
})

// A short emoji, or null to clear it; anything else is a mistake worth reporting.
function optEmoji(args: Record<string, unknown>): string | null | undefined {
  if (args.emoji === null) return null
  return optString(args, 'emoji', 16)
}

defineTool({
  name: 'create_list',
  description:
    'Create a new list (packing, to-do, a store run…) next to the grocery list, the same as New list in the app. The new list id works with add_list_item, update_list and list_lists.' +
    DATA_NOTE,
  scope: 'lists:write',
  module: 'lists',
  annotations: { title: 'Create a list', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'e.g. "Lake trip packing"' },
      emoji: { type: 'string', description: 'One emoji shown beside the name' },
    },
    required: ['name'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const list = await createListFromInput(tenant, { name: reqString(args, 'name', 200), emoji: optEmoji(args) ?? null })
    return { data: { list: presentList(list) }, summary: `Created the list "${list.name}".`, createdId: list.id }
  },
})

defineTool({
  name: 'update_list',
  description:
    'Rename a list or change its emoji: pass listId (from list_lists) and only what changes; emoji null clears it.' + DATA_NOTE,
  scope: 'lists:write',
  module: 'lists',
  annotations: { title: 'Edit a list', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      listId: { ...ID_SCHEMA, description: 'The list to edit: an id from list_lists' },
      name: { type: 'string' },
      emoji: { type: ['string', 'null'], description: 'One emoji; null clears it' },
    },
    required: ['listId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const listId = reqUuid(args, 'listId')
    const body: { name?: string; emoji?: string | null } = {}
    if (args.name !== undefined) body.name = reqString(args, 'name', 200)
    const emoji = optEmoji(args)
    if (emoji !== undefined) body.emoji = emoji
    if (!Object.keys(body).length) throw new ToolInputError('pass name or emoji to change')
    const list = await updateListFromInput(tenant.householdId, listId, body)
    return { data: { list: presentList(list) }, summary: `Updated the list "${list.name}".` }
  },
})

// Item fields a null clears.
const CLEARABLE_ITEM_FIELDS = { quantity: 'quantity', section: 'category', store: 'store', assignedTo: 'assignedTo' } as const

defineTool({
  name: 'update_list_item',
  description:
    'Edit an item on any list, the grocery list included: pass itemId (an item id from get_grocery_list, list_lists or find_list_items) and only the fields to change; the rest stay as they are. ' +
    'null clears quantity, section, store or assignedTo. checked: false puts a checked-off item back on the list (complete_list_item checks one off).' +
    DATA_NOTE,
  scope: 'lists:write',
  module: 'lists',
  annotations: { title: 'Edit a list item', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      itemId: { ...ID_SCHEMA, description: 'The item to edit' },
      name: { type: 'string' },
      quantity: { type: ['string', 'null'], description: 'Free text, e.g. "2 lb"' },
      section: { type: ['string', 'null'], description: 'Aisle or section, e.g. Produce' },
      store: { type: ['string', 'null'] },
      assignedTo: { ...ID_SCHEMA, type: ['string', 'null'], description: 'A member id from list_family; null for nobody' },
      priority: { type: 'integer', minimum: 1, maximum: 5, description: '1 (not urgent) to 5 (urgent)' },
      checked: { type: 'boolean' },
    },
    required: ['itemId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const itemId = reqUuid(args, 'itemId')
    const fields: PatchItemInput = {
      name: args.name === undefined ? undefined : reqString(args, 'name', 200),
      quantity: optString(args, 'quantity', 100),
      category: optString(args, 'section', 100),
      store: optString(args, 'store', 100),
      assignedTo: optUuid(args, 'assignedTo'),
      priority: optNumber(args, 'priority'),
      checked: optBool(args, 'checked'),
    }
    for (const [arg, field] of Object.entries(CLEARABLE_ITEM_FIELDS)) if (args[arg] === null) fields[field] = null
    const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as PatchItemInput
    if (!Object.keys(patch).length) throw new ToolInputError('pass at least one field to change')
    const item = await patchItemFromInput(tenant, itemId, patch)
    return { data: { item: presentItemForAgent(presentListItem(item)) }, summary: `Updated "${item.name}".` }
  },
})
