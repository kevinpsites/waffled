import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { MealBuilder } from './MealBuilder'
import { home, row, stubFetch, type Call } from './cookbook.fixtures'
import type { Meal, MealDish, MealSlot } from '../lib/api'

// The meal TEMPLATE editor inside the Meal Builder: each slot is Fixed (one recipe) or
// Shuffle (pick N from a pool), with suggestions from the main's pairings, the nights
// planned from it, and — opened for one planned night — that night's own picks.

function Where() {
  const l = useLocation()
  return <div data-testid="where">{l.pathname + l.search}</div>
}
const where = () => screen.getByTestId('where').textContent ?? ''

function dish(recipeId: string, title: string, role: string, sortOrder: number, emoji = '🍽️'): MealDish {
  return { recipeId, title, emoji, category: null, role, sortOrder, prepTimeMinutes: null, cookTimeMinutes: null, servings: 4, imageUrl: null, cook: null, onHand: null, toBuy: 0, toBuyNames: [] }
}

const POOL = [
  { id: 'r3', title: 'Bok choy', emoji: '🥬' },
  { id: 'r4', title: 'Garlic broccoli', emoji: '🥦' },
  { id: 'r5', title: 'Green beans', emoji: '🫛' },
  { id: 'r6', title: 'Snap peas', emoji: '🫛' },
  { id: 'r7', title: 'Roasted asparagus', emoji: '🌱' },
  { id: 'r8', title: 'Sauteed spinach', emoji: '🥬' },
]

function poolSlot(over: Partial<Extract<MealSlot, { kind: 'pool' }>> = {}): MealSlot {
  return { kind: 'pool', id: 's1', role: 'side', sortOrder: 2, pickCount: 1, pool: { kind: 'tag', tag: 'Green veg' }, avoidLastPick: true, poolRecipes: POOL, picks: [], ...over }
}

function meal(over: Partial<Meal> = {}): Meal {
  const recipes = over.recipes ?? [dish('r1', 'Honey walnut shrimp', 'main', 0, '🍤'), dish('r2', 'White rice', 'side', 1, '🍚')]
  const fixed: MealSlot[] = recipes.map((r) => ({ kind: 'fixed', id: r.recipeId, role: r.role, sortOrder: r.sortOrder, recipeId: r.recipeId, title: r.title, emoji: r.emoji }))
  return {
    id: 'm1',
    name: 'Shrimp night',
    servings: 4,
    isSaved: true,
    createdBy: null,
    createdAt: '2026-11-01T00:00:00Z',
    recipeCount: recipes.length,
    emojis: [],
    totalMinutes: 45,
    onHand: null,
    toBuy: 0,
    toBuyNames: [],
    templateId: null,
    tags: ['Seafood'],
    cookedCount: 8,
    lastCookedOn: '2026-11-18',
    ...over,
    recipes,
    slots: over.slots ?? [...fixed, poolSlot()],
  }
}

const libRecipe = (id: string, title: string) => ({
  id, title, emoji: '🥬', description: null, category: null, tags: [], prepTimeMinutes: null, cookTimeMinutes: 10, servings: 4,
  imageUrl: null, storageKey: null, sourceName: null, isFavorite: false, cookedCount: 0, lastCookedAt: null, mealType: null,
  protein: null, base: null, cuisine: null, effort: null, cookMethod: null, flavorProfile: null, dietary: [], vegetables: [], collection: null,
})

const card = (id: string, title: string, course = 'side') => ({
  type: 'recipe', id, title, emoji: '🥬', imageUrl: null, course, cuisine: null, tags: [], totalMinutes: 10, cookedCount: 0,
  lastCookedAt: null, toTry: false, isFavorite: false, ratings: null, badge: null, plannedOn: null,
})

interface Opts {
  m?: Meal
  tags?: Record<string, string[]>
  pairings?: unknown[]
  instances?: unknown[]
  templateInstances?: unknown[]
}

function stub(o: Opts = {}): Call[] {
  const m = o.m ?? meal()
  return stubFetch([
    [(u, x) => x === 'GET' && /\/api\/meals\/[^/?]+\/instances$/.test(u), (u) => ({ instances: u.includes(`/api/meals/${m.id}/`) ? (o.instances ?? []) : (o.templateInstances ?? []) })],
    [(u, x) => x === 'GET' && u.endsWith(`/api/meals/${m.id}`), () => ({ meal: m })],
    [(u, x) => x === 'GET' && /\/api\/meals(\?|$)/.test(u), () => ({ meals: [] })],
    [(u, x) => x === 'GET' && u.endsWith('/api/persons'), () => ({ persons: [] })],
    [(u, x) => x === 'GET' && /\/api\/recipes\/[^/]+\/pairings$/.test(u), () => ({ pairings: o.pairings ?? [], suggestions: [] })],
    [(u, x) => x === 'GET' && /\/api\/recipes\/[^/]+$/.test(u), (u) => {
      const id = u.split('/').at(-1)!
      return { recipe: { id, title: id, tags: o.tags?.[id] ?? [] }, ingredients: [], steps: [] }
    }],
    [(u, x) => x === 'GET' && /\/api\/recipes(\?|$)/.test(u), () => ({ recipes: POOL.map((p) => libRecipe(p.id, p.title)) })],
    [(u, x) => x === 'GET' && u.includes('/api/cookbook/home'), () => home({
      rows: [row({ key: 'recently_viewed', title: 'Recently viewed', items: POOL.map((p) => card(p.id, p.title)) as never, count: POOL.length })],
    })],
    [(u, x) => x === 'GET' && u.includes('/api/cookbook/browse'), () => ({ set: 'recipes', label: 'Browse', title: 'All recipes', rule: null, collectionId: null, count: POOL.length, items: POOL.map((p) => card(p.id, p.title)), filterOptions: { courses: [], cuisines: [], tags: ['Green veg', 'Seafood', 'Rice dishes'] } })],
    [(u, x) => x === 'GET' && u.endsWith('/api/collections'), () => ({ collections: [{ id: 'c1', name: 'Rice dishes', emoji: null, createdAt: '', recipeCount: 3, mealCount: 0 }] })],
    [(u, x) => x !== 'GET' && u.includes('/api/meals/entries/'), () => ({ entry: null })],
    [(u, x) => x === 'POST' && u.endsWith('/pool-slots'), () => ({ slot: { id: 's9' } })],
    [(u, x) => x === 'PATCH' && u.includes('/pool-slots/'), () => ({ slot: { id: 's1' } })],
    [(u, x) => x !== 'GET' && u.includes(`/api/meals/${m.id}`), () => ({ meal: m })],
  ])
}

function renderAt(path = '/meals/build/m1') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/meals/build/:id" element={<MealBuilder />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

const writes = (calls: Call[]) => calls.filter((c) => c.method !== 'GET').map((c) => ({ method: c.method, url: c.url.replace(/^.*\/api/, '/api'), body: c.body }))
const poolCard = () => screen.getByRole('group', { name: /Shuffle: pick 1 from/ })
const dishRow = (title: string) => screen.getByRole('button', { name: `Open ${title}` }).closest('.mb-dish') as HTMLElement

describe('Meal template — shuffle slots', () => {
  it('shows a shuffle slot’s pool, a few of its recipes, the pick count and Avoid last pick', async () => {
    stub()
    renderAt()
    await screen.findByText('Honey walnut shrimp')
    const c = poolCard()
    expect(within(c).getByText('Pool of 6 · tag Green veg')).toBeInTheDocument()
    expect(within(c).getByText('Bok choy, Garlic broccoli, Green beans, Snap peas, +2')).toBeInTheDocument()
    expect(within(c).getByRole('group', { name: 'Pick' }).textContent).toContain('1')
    expect(within(c).getByRole('switch', { name: 'Avoid last pick' })).toHaveAttribute('aria-checked', 'true')
    // It sits in the Sides group, after the fixed rice.
    expect((c.closest('.mb-group') as HTMLElement).dataset.role).toBe('side')
  })

  it('changes the pick count and Avoid last pick on the slot', async () => {
    const calls = stub()
    renderAt()
    await screen.findByText('Honey walnut shrimp')
    fireEvent.click(within(poolCard()).getByRole('button', { name: 'More' }))
    await waitFor(() => expect(writes(calls)).toContainEqual({ method: 'PATCH', url: '/api/meals/m1/pool-slots/s1', body: { pickCount: 2 } }))
    fireEvent.click(within(poolCard()).getByRole('switch', { name: 'Avoid last pick' }))
    await waitFor(() => expect(writes(calls)).toContainEqual({ method: 'PATCH', url: '/api/meals/m1/pool-slots/s1', body: { avoidLastPick: false } }))
  })

  it('removes a shuffle slot', async () => {
    const calls = stub()
    renderAt()
    await screen.findByText('Honey walnut shrimp')
    fireEvent.click(within(poolCard()).getByRole('button', { name: 'Remove shuffled side' }))
    await waitFor(() => expect(writes(calls)).toContainEqual({ method: 'DELETE', url: '/api/meals/m1/pool-slots/s1', body: undefined }))
  })

  it('switches a fixed dish to Shuffle, pooling by its first tag', async () => {
    const calls = stub({ tags: { r1: ['Seafood', 'Fried'] } })
    renderAt()
    await screen.findByText('Honey walnut shrimp')
    fireEvent.click(within(dishRow('Honey walnut shrimp')).getByRole('button', { name: 'Shuffle' }))
    await waitFor(() =>
      expect(writes(calls)).toContainEqual({ method: 'POST', url: '/api/meals/m1/recipes/r1/to-pool', body: { pool: { kind: 'tag', tag: 'Seafood' } } }),
    )
  })

  it('pools a tagless dish as a hand-picked list holding just that dish', async () => {
    const calls = stub()
    renderAt()
    await screen.findByText('White rice')
    fireEvent.click(within(dishRow('White rice')).getByRole('button', { name: 'Shuffle' }))
    await waitFor(() =>
      expect(writes(calls)).toContainEqual({ method: 'POST', url: '/api/meals/m1/recipes/r2/to-pool', body: { pool: { kind: 'recipes', recipeIds: ['r2'] } } }),
    )
  })

  it('switches a shuffle slot to Fixed, asking which recipe (the first in the pool by default)', async () => {
    const calls = stub()
    renderAt()
    await screen.findByText('Honey walnut shrimp')
    fireEvent.click(within(poolCard()).getByRole('button', { name: 'Fixed' }))
    const sheet = await screen.findByRole('dialog', { name: 'Make it fixed' })
    expect(within(sheet).getByRole('radio', { name: 'Bok choy' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(within(sheet).getByRole('radio', { name: 'Snap peas' }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Make fixed' }))
    await waitFor(() => expect(writes(calls)).toContainEqual({ method: 'POST', url: '/api/meals/m1/pool-slots/s1/to-fixed', body: { recipeId: 'r6' } }))
  })

  it('changes a dish from the Cookbook held to recipes', async () => {
    const calls = stub()
    renderAt()
    await screen.findByText('White rice')
    fireEvent.click(screen.getByRole('button', { name: 'Change White rice' }))
    expect(await screen.findByRole('heading', { name: 'Change recipe' })).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Show' })).not.toBeInTheDocument()
    fireEvent.click(within(await screen.findByRole('region', { name: 'Recently viewed' })).getByRole('button', { name: /Snap peas/ }))
    await waitFor(() => expect(writes(calls)).toContainEqual(expect.objectContaining({ method: 'POST', url: '/api/meals/m1/recipes', body: expect.objectContaining({ recipeId: 'r6', role: 'side' }) })))
  })

  it('adds a shuffle side drawn from a tag', async () => {
    const calls = stub({ m: meal({ slots: undefined, recipes: [dish('r1', 'Honey walnut shrimp', 'main', 0)] }) })
    renderAt()
    await screen.findByText('Honey walnut shrimp')
    fireEvent.click(screen.getByRole('button', { name: 'Shuffle a side' }))
    const sheet = await screen.findByRole('dialog', { name: 'Shuffle a side' })
    const names = () => within(sheet).getAllByRole('option').map((o) => o.textContent)
    await waitFor(() => expect(names()).toEqual(['Green veg', 'Seafood', 'Rice dishes']))
    // Tapping a tag must not reorder the list under your finger.
    fireEvent.click(within(sheet).getByRole('option', { name: 'Rice dishes' }))
    expect(names()).toEqual(['Green veg', 'Seafood', 'Rice dishes'])
    fireEvent.change(await within(sheet).findByRole('combobox', { name: 'Tag' }), { target: { value: 'veg' } })
    await waitFor(() => expect(within(sheet).getAllByRole('option').map((o) => o.textContent)).toEqual(['Green veg']))
    fireEvent.click(within(sheet).getByRole('option', { name: 'Green veg' }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(writes(calls)).toContainEqual({ method: 'POST', url: '/api/meals/m1/pool-slots', body: { role: 'side', pickCount: 1, pool: { kind: 'tag', tag: 'Green veg' } } }),
    )
  })

  it('opens Edit pool on the current tag, checked first, with a search over the household’s tags', async () => {
    stub()
    renderAt()
    await screen.findByText('Honey walnut shrimp')
    fireEvent.click(within(poolCard()).getByRole('button', { name: 'Edit pool' }))
    const sheet = await screen.findByRole('dialog', { name: 'Edit pool' })
    const search = await within(sheet).findByRole('combobox', { name: 'Tag' })
    await waitFor(() => expect(within(sheet).getAllByRole('option').map((o) => o.textContent)).toEqual(['Green veg', 'Seafood', 'Rice dishes']))
    expect(within(sheet).getByRole('option', { name: 'Green veg' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.change(search, { target: { value: 'tofu' } })
    expect(within(sheet).getByText('No tags match ‘tofu’')).toBeInTheDocument()
  })

  it('edits a pool into a hand-picked list', async () => {
    const calls = stub()
    renderAt()
    await screen.findByText('Honey walnut shrimp')
    fireEvent.click(within(poolCard()).getByRole('button', { name: 'Edit pool' }))
    const sheet = await screen.findByRole('dialog', { name: 'Edit pool' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Hand-picked' }))
    fireEvent.click(await within(sheet).findByRole('checkbox', { name: 'Bok choy' }))
    fireEvent.click(within(sheet).getByRole('checkbox', { name: 'Snap peas' }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(writes(calls)).toContainEqual({ method: 'PATCH', url: '/api/meals/m1/pool-slots/s1', body: { pool: { kind: 'recipes', recipeIds: ['r3', 'r6'] } } }),
    )
  })

  it('edits a pool to draw from a collection', async () => {
    const calls = stub()
    renderAt()
    await screen.findByText('Honey walnut shrimp')
    fireEvent.click(within(poolCard()).getByRole('button', { name: 'Edit pool' }))
    const sheet = await screen.findByRole('dialog', { name: 'Edit pool' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'A collection' }))
    fireEvent.change(await within(sheet).findByRole('combobox', { name: 'Collection' }), { target: { value: 'rice' } })
    fireEvent.click(await within(sheet).findByRole('option', { name: 'Rice dishes' }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(writes(calls)).toContainEqual({ method: 'PATCH', url: '/api/meals/m1/pool-slots/s1', body: { pool: { kind: 'collection', collectionId: 'c1' } } }),
    )
  })

  it('has an Extras group for sauces and breads', async () => {
    stub()
    renderAt()
    await screen.findByText('Honey walnut shrimp')
    expect(screen.getByRole('button', { name: 'Add an extra' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Shuffle an extra' })).toBeInTheDocument()
  })
})

describe('Meal template — cooking', () => {
  it('offers no Start cooking for a template that is all shuffle and has nothing picked yet', async () => {
    stub({ m: meal({ recipes: [], slots: [poolSlot()] }) })
    renderAt()
    await screen.findByRole('group', { name: /Shuffle: pick 1 from/ })
    expect(screen.queryByRole('button', { name: /Start cooking/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Schedule meal' })).toHaveClass('btn-primary')
  })
})

describe('Meal template — suggested for new slots', () => {
  const pairings = [
    { id: 'p1', recipe: card('r9', 'Egg drop soup', 'side'), tag: null },
    { id: 'p2', recipe: card('r2', 'White rice', 'side'), tag: null },
    { id: 'p3', recipe: null, tag: 'Green veg' },
    { id: 'p4', recipe: null, tag: 'Pickles' },
  ]

  it('lists the main’s pairings not already on the meal', async () => {
    stub({ pairings })
    renderAt()
    const panel = await screen.findByRole('region', { name: 'Suggested for new slots' })
    expect(within(panel).getByText('Egg drop soup')).toBeInTheDocument()
    expect(within(panel).getByText('Pickles')).toBeInTheDocument()
    expect(within(panel).queryByText('White rice')).toBeNull()
    expect(within(panel).queryByText('Green veg')).toBeNull()
  })

  it('adds a recipe pairing as a fixed side', async () => {
    const calls = stub({ pairings })
    renderAt()
    const panel = await screen.findByRole('region', { name: 'Suggested for new slots' })
    fireEvent.click(within(panel).getByRole('button', { name: 'Add Egg drop soup fixed' }))
    await waitFor(() => expect(writes(calls)).toContainEqual({ method: 'POST', url: '/api/meals/m1/recipes', body: { recipeId: 'r9', role: 'side' } }))
  })

  it('adds a tag pairing as a shuffle by that tag', async () => {
    const calls = stub({ pairings })
    renderAt()
    const panel = await screen.findByRole('region', { name: 'Suggested for new slots' })
    expect(within(panel).queryByRole('button', { name: 'Add Pickles fixed' })).toBeNull()
    fireEvent.click(within(panel).getByRole('button', { name: 'Add Pickles as shuffle' }))
    await waitFor(() =>
      expect(writes(calls)).toContainEqual({ method: 'POST', url: '/api/meals/m1/pool-slots', body: { role: 'side', pickCount: 1, pool: { kind: 'tag', tag: 'Pickles' } } }),
    )
  })

  it('stays hidden when there is nothing to suggest', async () => {
    stub({ pairings: [pairings[1], pairings[2]] })
    renderAt()
    await screen.findByText('Honey walnut shrimp')
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Suggested for new slots' })).toBeNull())
  })
})

describe('Meal template — past instances', () => {
  it('lists the nights planned from it, with their picks, status and note', async () => {
    stub({
      instances: [
        { entryId: 'e1', date: '2026-11-18', mealType: 'dinner', status: 'cooked', note: 'Crispier this time', taste: 5, picks: [{ recipeId: 'r4', title: 'Garlic broccoli' }] },
        { entryId: 'e2', date: '2026-12-07', mealType: 'dinner', status: 'planned', note: null, taste: null, picks: [{ recipeId: 'r3', title: 'Bok choy' }] },
      ],
    })
    renderAt()
    const panel = await screen.findByRole('region', { name: 'Past instances' })
    const rows = within(panel).getAllByRole('listitem')
    expect(rows[0].textContent).toContain('Nov 18')
    expect(rows[0].textContent).toContain('Garlic broccoli')
    expect(rows[0].textContent).toContain('✓ Cooked')
    expect(rows[0].textContent).toContain('Taste 5')
    expect(rows[0].textContent).toContain('Crispier this time')
    expect(rows[1].textContent).toContain('Planned')
  })

  it('is hidden when the meal has never been planned', async () => {
    stub()
    renderAt()
    await screen.findByText('Honey walnut shrimp')
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Past instances' })).toBeNull())
  })
})

describe('Meal template — a planned night', () => {
  const night = () =>
    meal({
      id: 'm-copy',
      isSaved: false,
      templateId: 't1',
      slots: [
        { kind: 'fixed', id: 'r1', role: 'main', sortOrder: 0, recipeId: 'r1', title: 'Honey walnut shrimp', emoji: '🍤' },
        poolSlot({ picks: [{ index: 0, recipeId: 'r3', title: 'Bok choy', emoji: '🥬', locked: false }] }),
      ],
      recipes: [dish('r1', 'Honey walnut shrimp', 'main', 0)],
    })
  const templateInstances = [{ entryId: 'e7', date: '2026-12-07', mealType: 'dinner', status: 'planned', note: null, taste: null, picks: [] }]

  it('shows this night’s picks with Reroll, Lock and Swap once, for this night only', async () => {
    const calls = stub({ m: night(), templateInstances })
    renderAt('/meals/build/m-copy?entry=e7')
    const panel = await screen.findByRole('region', { name: /This night/ })
    expect(await within(panel).findByText(/Mon, Dec 7|Mon Dec 7/)).toBeInTheDocument()
    expect(within(panel).getByText(/only this night/i)).toBeInTheDocument()
    fireEvent.click(within(panel).getByRole('button', { name: 'Reroll Bok choy' }))
    await waitFor(() => expect(writes(calls)).toContainEqual({ method: 'POST', url: '/api/meals/entries/e7/reroll', body: { slotId: 's1', index: 0 } }))
    fireEvent.click(within(panel).getByRole('button', { name: 'Lock Bok choy' }))
    await waitFor(() => expect(writes(calls)).toContainEqual({ method: 'PATCH', url: '/api/meals/entries/e7/picks', body: { slotId: 's1', index: 0, locked: true } }))
  })

  it('Swap once picks another recipe for this night', async () => {
    const calls = stub({ m: night(), templateInstances })
    renderAt('/meals/build/m-copy?entry=e7')
    const panel = await screen.findByRole('region', { name: /This night/ })
    fireEvent.click(within(panel).getByRole('button', { name: 'Swap Bok choy once' }))
    expect(await screen.findByRole('heading', { name: 'Swap once · this night only' })).toBeInTheDocument()
    fireEvent.click(within(await screen.findByRole('region', { name: 'Recently viewed' })).getByRole('button', { name: /Snap peas/ }))
    await waitFor(() =>
      expect(writes(calls)).toContainEqual({ method: 'PATCH', url: '/api/meals/entries/e7/picks', body: { slotId: 's1', index: 0, recipeId: 'r6' } }),
    )
  })

  it('has no night panel without the night', async () => {
    stub({ m: night(), templateInstances })
    renderAt('/meals/build/m-copy')
    await screen.findByText('Honey walnut shrimp')
    expect(screen.queryByRole('region', { name: /This night/ })).toBeNull()
  })

  it('Start cooking is the one primary action and cooks this night', async () => {
    stub({ m: night(), templateInstances })
    renderAt('/meals/build/m-copy?entry=e7')
    await screen.findByText('Honey walnut shrimp')
    const start = screen.getByRole('button', { name: /Start cooking/ })
    expect(start).toHaveClass('btn-primary')
    expect(screen.getByRole('button', { name: 'Schedule meal' })).not.toHaveClass('btn-primary')
    fireEvent.click(start)
    expect(where()).toBe('/meals/meal/m-copy/cook?entry=e7')
  })
})
