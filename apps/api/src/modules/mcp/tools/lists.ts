import {
  addItemFromInput,
  addMealToGrocery,
  addRecipeToGrocery,
  getList,
  autoClearCheckedItems,
  getOrCreateGroceryList,
  groceryBoard,
  groceryToBuy,
  householdWeekStart,
  householdWeekStartFor,
  listItems,
  listLists,
  presentListItem,
} from '../../lists/lists.service'
import { defineTool, ToolInputError } from '../registry'
import { capped, DATE_SCHEMA, ID_SCHEMA, optBool, optDate, optNumber, optString, optUuid, reqString, truncNote } from '../args'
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

function presentItemForAgent(i: ReturnType<typeof presentListItem> & { aisle?: string }) {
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
    "What is left to buy on the grocery list for one household week: hand-added items plus those built from that week's meal plan. Only unchecked items unless includeChecked; `checked` counts the ones already in the cart. week is any date in the week (default this week); the result's weekStart is the server's key for it. Item ids work with complete_list_item / delete_list_item." +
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
    "The household's lists (grocery first, then custom lists) with their open-item counts; the grocery count is this week's, as get_grocery_list gives it. Pass listId to get that list's items: only unchecked ones unless includeChecked, and the grocery list's for this week. A list id works with add_list_item." +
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
