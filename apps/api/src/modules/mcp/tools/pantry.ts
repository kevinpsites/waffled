import {
  consumePantryItems,
  createPantryItem,
  deletePantryItem,
  listPantryItems,
  pantryLocations,
  updatePantryItem,
  type PantryItem,
} from '../../pantry/pantry'
import { cookableRecipes } from '../../pantry/cook'
import { defineTool, ToolInputError } from '../registry'
import { capped, clip, DATE_SCHEMA, ID_SCHEMA, isIsoDate, isUuid, optBool, optString, reqUuid, truncNote } from '../args'
import { DATA_NOTE, DESTRUCTIVE, READ, WRITE } from './shared'

const MAX_ITEMS = 300
const MAX_USE = 50

function presentForAgent(i: PantryItem) {
  return {
    id: i.id,
    name: i.name,
    amount: i.amount || null,
    unit: i.unit || null,
    location: i.location,
    expiresOn: i.expiresOn,
    note: clip(i.note || null),
    usedUp: i.usedUp,
    brand: i.brand,
    addedOn: i.addedOn,
  }
}

// Text fields where null (or "") clears the value, as the edit sheet does.
const CLEARABLE = ['amount', 'unit', 'note'] as const

function readFields(args: Record<string, unknown>, creating: boolean): Record<string, unknown> {
  const b: Record<string, unknown> = {}
  if (args.name !== undefined) {
    const name = optString(args, 'name', 200)
    if (!name) throw new ToolInputError('name cannot be empty')
    b.name = name
  } else if (creating) throw new ToolInputError('name is required')
  for (const key of CLEARABLE) {
    if (args[key] === null) b[key] = null
    else if (args[key] !== undefined) b[key] = optString(args, key, key === 'note' ? 1000 : 60) ?? null
  }
  const location = optString(args, 'location', 60)
  if (location) b.location = location
  if (args.expiresOn === null) b.expiresOn = null
  else if (args.expiresOn !== undefined) {
    if (!isIsoDate(args.expiresOn)) throw new ToolInputError('expiresOn must be a date as YYYY-MM-DD, or null')
    b.expiresOn = args.expiresOn
  }
  return b
}

const ITEM_PROPS = {
  name: { type: 'string', maxLength: 200 },
  amount: { type: ['string', 'null'], maxLength: 60, description: 'Free text, e.g. "2" or "half a bag"' },
  unit: { type: ['string', 'null'], maxLength: 60, description: 'e.g. "can", "lb"' },
  location: { type: 'string', maxLength: 60, description: 'One of the locations list_pantry returns, e.g. Fridge' },
  expiresOn: { ...DATE_SCHEMA, type: ['string', 'null'], description: 'Best-by date, YYYY-MM-DD; null clears it' },
  note: { type: ['string', 'null'], maxLength: 1000 },
}

defineTool({
  name: 'list_pantry',
  description:
    "What is on hand in the pantry, fridge and freezer: each item's amount, location and expiry, grouped by location, used-up items last. query narrows by name. Item ids work with update_pantry_item, delete_pantry_item and use_pantry_items." +
    DATA_NOTE,
  scope: 'pantry:read',
  module: 'pantry',
  annotations: { title: 'List the pantry', ...READ },
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', maxLength: 200, description: 'Words in the item name' },
      includeUsedUp: { type: 'boolean', description: 'Also return items marked used up (default false)' },
    },
    additionalProperties: false,
  },
  run: async (tenant, args, ctx) => {
    const q = optString(args, 'query', 200)?.toLowerCase()
    const includeUsedUp = optBool(args, 'includeUsedUp') ?? false
    const rows = (await listPantryItems(tenant.householdId))
      .filter((i) => includeUsedUp || !i.usedUp)
      .filter((i) => !q || i.name.toLowerCase().includes(q))
      .map(presentForAgent)
    const c = capped(rows, MAX_ITEMS)
    return {
      data: { locations: pantryLocations(ctx.householdSettings), ...c },
      summary: `${c.total} pantry item(s)${q ? ` matching "${q}"` : ''}${truncNote(c)}.`,
    }
  },
})

defineTool({
  name: 'add_pantry_item',
  description: 'Add an item to the pantry. location defaults to Pantry; amount and unit are free text.' + DATA_NOTE,
  scope: 'pantry:write',
  module: 'pantry',
  annotations: { title: 'Add a pantry item', ...WRITE },
  inputSchema: { type: 'object', properties: ITEM_PROPS, required: ['name'], additionalProperties: false },
  run: async (tenant, args) => {
    const item = await createPantryItem(tenant.householdId, readFields(args, true))
    return { data: { item: presentForAgent(item) }, summary: `Added "${item.name}" to the ${item.location}.`, createdId: item.id }
  },
})

defineTool({
  name: 'update_pantry_item',
  description:
    'Edit a pantry item: pass itemId (from list_pantry) and only what changes. null clears amount, unit, expiresOn or note. usedUp true marks it used up (it stays listed, recoverable); false puts it back.' +
    DATA_NOTE,
  scope: 'pantry:write',
  module: 'pantry',
  annotations: { title: 'Edit a pantry item', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: { itemId: { ...ID_SCHEMA, description: 'An item id from list_pantry' }, ...ITEM_PROPS, usedUp: { type: 'boolean' } },
    required: ['itemId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const itemId = reqUuid(args, 'itemId')
    const b = readFields(args, false)
    const usedUp = optBool(args, 'usedUp')
    if (usedUp !== undefined) b.usedUp = usedUp
    if (!Object.keys(b).length) throw new ToolInputError('pass at least one field to change')
    const item = await updatePantryItem(tenant.householdId, itemId, b)
    if (!item) throw new ToolInputError('item not found')
    return { data: { item: presentForAgent(item) }, summary: `Updated "${item.name}".` }
  },
})

defineTool({
  name: 'delete_pantry_item',
  description:
    'Remove an item from the pantry for good. To record that it ran out, prefer use_pantry_items or update_pantry_item with usedUp, which keep it recoverable.' + DATA_NOTE,
  scope: 'pantry:write',
  module: 'pantry',
  annotations: { title: 'Delete a pantry item', ...DESTRUCTIVE },
  inputSchema: {
    type: 'object',
    properties: { itemId: { ...ID_SCHEMA, description: 'An item id from list_pantry' } },
    required: ['itemId'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const itemId = reqUuid(args, 'itemId')
    if (!(await deletePantryItem(tenant.householdId, itemId))) throw new ToolInputError('item not found')
    return { data: { itemId, deleted: true }, summary: 'Deleted the pantry item.' }
  },
})

const USE_MODES = ['decrement', 'used_up'] as const

defineTool({
  name: 'use_pantry_items',
  description:
    'Record what got used, as the "Used from your pantry" sheet does after cooking: mode decrement knocks one off a countable amount (reaching 0 marks it used up); used_up marks it used up. Items not on hand are skipped; the result lists the ones changed.' +
    DATA_NOTE,
  scope: 'pantry:write',
  module: 'pantry',
  annotations: { title: 'Use pantry items', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_USE,
        items: {
          type: 'object',
          properties: { itemId: ID_SCHEMA, mode: { type: 'string', enum: [...USE_MODES] } },
          required: ['itemId', 'mode'],
          additionalProperties: false,
        },
      },
    },
    required: ['items'],
    additionalProperties: false,
  },
  run: async (tenant, args) => {
    const raw = args.items
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_USE) throw new ToolInputError(`items must list 1–${MAX_USE} { itemId, mode }`)
    const entries = raw.map((e, i) => {
      const o = (e ?? {}) as Record<string, unknown>
      if (!isUuid(o.itemId)) throw new ToolInputError(`items[${i}].itemId must be an id from list_pantry`)
      if (!(USE_MODES as readonly unknown[]).includes(o.mode)) throw new ToolInputError(`items[${i}].mode must be decrement or used_up`)
      return { id: o.itemId, mode: o.mode }
    })
    const items = (await consumePantryItems(tenant.householdId, entries)).map(presentForAgent)
    return { data: { items }, summary: `Updated ${items.length} pantry item(s).` }
  },
})

defineTool({
  name: 'what_can_i_cook',
  description:
    "Recipes from the household library the pantry can make: ready lists recipes needing nothing beyond pantry staples (with an item about to expire when one is); mains groups recipes by a protein on hand with what is still missing. Recipe ids work with get_recipe and plan_meal." +
    DATA_NOTE,
  scope: 'pantry:read',
  module: 'pantry',
  alsoNeeds: { scope: 'meals:read', module: 'meals' },
  annotations: { title: 'What can I cook', ...READ },
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  run: async (tenant) => {
    const { ready, mains } = await cookableRecipes(tenant.householdId)
    const named = ready.slice(0, 12).map((r) => r.title).join(', ')
    return {
      data: { ready, mains },
      summary: `${ready.length} recipe(s) ready to cook${named ? `: ${named}` : ''}; ${mains.length} protein(s) on hand with recipes close to ready.`,
    }
  },
})
