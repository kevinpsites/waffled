import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { RecipeView } from './RecipeView'
import { localToday, type RecipeCook, type RecipeDetail, type RecipeIngredient, type RecipePairings, type RecipeStep } from '../../lib/api'
import { failWith, mealCard, recipeCard, stubFetch, type Call } from '../cookbook.fixtures'

// The redesigned recipe page, driven through the real data hooks against a stubbed server:
// photo header, title band, Mark cooked (rate and note), collections, servings + US/Metric,
// method chips, the cook log, pairings and the meals that include this recipe.

function detail(over: Partial<RecipeDetail> = {}): RecipeDetail {
  return {
    id: 'r1',
    title: 'Honey walnut shrimp',
    emoji: '🍤',
    description: null,
    category: null,
    tags: null,
    prepTimeMinutes: 10,
    cookTimeMinutes: 25,
    servings: 4,
    imageUrl: null,
    storageKey: null,
    sourceName: null,
    isFavorite: false,
    cookedCount: 12,
    lastCookedAt: '2026-11-18T18:00:00.000Z',
    mealType: null,
    protein: null,
    base: null,
    cuisine: null,
    effort: null,
    cookMethod: null,
    flavorProfile: null,
    dietary: [],
    vegetables: [],
    collection: null,
    notes: null,
    userNotes: null,
    addedTags: [],
    overrides: {},
    course: 'main',
    toTry: false,
    ratings: { taste: 5, filling: 3, cost: 2 },
    collectionIds: [],
    meals: [],
    ...over,
  }
}

function ing(over: Partial<RecipeIngredient> & { id: string; name: string }): RecipeIngredient {
  return { amount: null, unit: null, prepNote: null, display: null, section: null, aisle: null, isStaple: false, sortOrder: null, sub: null, ...over }
}

const flour = ing({ id: 'i1', name: 'flour', amount: 1, unit: 'cup' })
const mayo = ing({ id: 'i2', name: 'mayonnaise', amount: 0.25, unit: 'cup', sub: 'Greek yogurt' })
const whisk: RecipeStep = { stepNumber: 1, instruction: 'Whisk the flour.', ingredients: ['flour'], note: null, timerSeconds: 300 }

interface World {
  recipe: RecipeDetail
  ingredients: RecipeIngredient[]
  steps: RecipeStep[]
  cooks: RecipeCook[]
  pairings: RecipePairings
  collections: Array<{ id: string; name: string; emoji: string | null; createdAt: string; recipeCount: number; mealCount: number }>
  browse: ReturnType<typeof recipeCard>[]
}

let world: World
let calls: Call[]
const path = (u: string) => new URL(u, 'http://x').pathname

function serve() {
  calls = stubFetch([
    [(u, m) => m === 'GET' && path(u) === '/api/recipes/r1', () => ({ recipe: world.recipe, ingredients: world.ingredients, steps: world.steps, onHand: null, toBuy: 0, toBuyNames: [] })],
    [(u, m) => m === 'GET' && path(u) === '/api/recipes/r1/cooks', () => ({ cooks: world.cooks })],
    [(u, m) => m === 'GET' && path(u) === '/api/recipes/r1/pairings', () => world.pairings],
    [(u, m) => m === 'PUT' && path(u) === '/api/recipes/r1/pairings', () => world.pairings],
    [(u, m) => m === 'GET' && path(u) === '/api/collections', () => ({ collections: world.collections })],
    [(u, m) => m === 'GET' && path(u) === '/api/cookbook/browse', () => ({ set: 'recipes', label: 'Browse', title: 'All recipes', rule: null, collectionId: null, count: world.browse.length, items: world.browse, filterOptions: { courses: [], cuisines: [], tags: [] } })],
    [
      (u, m) => m === 'POST' && path(u) === '/api/recipes/r1/cooked',
      (_u, body) => {
        const b = body as Record<string, unknown>
        const cook = { id: 'k-new', recipeId: 'r1', cookedOn: b.date as string, note: (b.note as string) ?? null, taste: (b.taste as number) ?? null, filling: null, cost: (b.cost as number) ?? null, entryId: null, createdBy: null, createdAt: '' }
        world.recipe = { ...world.recipe, cookedCount: world.recipe.cookedCount + 1 }
        world.cooks = [cook, ...world.cooks]
        return { recipe: world.recipe, cook }
      },
    ],
    [(u, m) => m === 'GET' && path(u) === '/api/pantry/for-recipe/r1', () => ({ matches: [{ id: 'p1', name: 'flour', amount: '2', unit: 'lb', isStaple: false, suggested: 'decrement' }] })],
    [(u, m) => m === 'PATCH' && path(u).startsWith('/api/recipes/r1/cooks/'), (_u, body) => ({ cook: { ...world.cooks[0], ...(body as object) } })],
    [(u, m) => m === 'POST' && path(u) === '/api/meals', () => ({ meal: { id: 'm-new', name: 'x', servings: 4, recipes: [] } })],
  ])
}

function Where() {
  const l = useLocation()
  return <div data-testid="where">{l.pathname}</div>
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/meals/recipe/r1']}>
      <Routes>
        <Route path="/meals/recipe/:id" element={<RecipeView id="r1" fullScreen />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

const sent = (method: string, p: string) => calls.filter((c) => c.method === method && path(c.url) === p)

beforeEach(() => {
  localStorage.clear()
  world = {
    recipe: detail(),
    ingredients: [flour, mayo],
    steps: [whisk],
    cooks: [],
    pairings: { pairings: [], suggestions: [] },
    collections: [],
    browse: [],
  }
  serve()
})

describe('Recipe page — photo header and title band', () => {
  it('puts back and the five actions on the photo, and the title band under it', async () => {
    renderPage()
    expect(await screen.findByRole('heading', { level: 1, name: 'Honey walnut shrimp' })).toBeInTheDocument()
    for (const name of ['Back', 'Favorite', 'Add to grocery', 'Edit recipe', 'Schedule', 'Share recipe']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
    }
    const band = screen.getByRole('heading', { level: 1 }).closest('.title-band') as HTMLElement
    expect(within(band).getByText('Serves 4')).toBeInTheDocument()
    expect(within(band).getByText('35 min')).toBeInTheDocument()
    expect(within(band).getByText(/Cooked 12×/)).toBeInTheDocument()
    expect(within(band).getByText('Taste 5')).toBeInTheDocument()
    expect(within(band).getByText('Filling 3')).toBeInTheDocument()
    expect(within(band).getByText('Cost 2')).toBeInTheDocument()
    expect(within(band).getByRole('button', { name: /Mark cooked/ })).toBeInTheDocument()
    expect(within(band).getByRole('button', { name: 'Add to collection' })).toBeInTheDocument()
  })

  it('has Start cooking as the one primary action, opening Cook mode', async () => {
    renderPage()
    const start = await screen.findByRole('button', { name: /Start cooking/ })
    expect(document.querySelectorAll('.btn-primary')).toHaveLength(1)
    expect(start.className).toContain('btn-primary')
    fireEvent.click(start)
    expect(screen.getByTestId('where').textContent).toBe('/meals/recipe/r1/cook')
  })
})

describe('Recipe page — matches the editor', () => {
  // The editor sets course and real collections; the legacy meal type and source folder
  // are ingest provenance it no longer edits, so the page must not show them either.
  it('shows the course and not the legacy meal type or source folder', async () => {
    world.recipe = detail({ course: 'side', mealType: 'full-meal', collection: 'Old folder', cuisine: 'Thai' })
    renderPage()
    const band = (await screen.findByRole('heading', { level: 1 })).closest('.title-band') as HTMLElement
    expect(within(band).getByText('Side')).toBeInTheDocument()
    expect(within(band).getByText('🌍 Thai')).toBeInTheDocument()
    expect(screen.queryByText('full meal')).toBeNull()
    expect(screen.queryByText(/Old folder/)).toBeNull()
  })
})

describe('Recipe page — Mark cooked', () => {
  it('logs the date, note and the ratings that were set, then offers the pantry update', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /Mark cooked/ }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Mark cooked' }))
    expect((sheet.getByLabelText('Date') as HTMLInputElement).value).toBe(localToday())
    fireEvent.click(within(sheet.getByRole('radiogroup', { name: 'Taste' })).getByRole('radio', { name: '4' }))
    fireEvent.click(within(sheet.getByRole('radiogroup', { name: 'Cost' })).getByRole('radio', { name: '2' }))
    fireEvent.change(sheet.getByLabelText('Note'), { target: { value: 'Doubled the sauce' } })
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(sent('POST', '/api/recipes/r1/cooked')).toHaveLength(1))
    expect(sent('POST', '/api/recipes/r1/cooked')[0].body).toEqual({ date: localToday(), note: 'Doubled the sauce', taste: 4, cost: 2 })
    expect(await screen.findByText('Used from your pantry')).toBeInTheDocument()
    expect(await screen.findByText(/Doubled the sauce/)).toBeInTheDocument()
  })

  it('clears a rating when its value is tapped again', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /Mark cooked/ }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Mark cooked' }))
    const three = within(sheet.getByRole('radiogroup', { name: 'Filling' })).getByRole('radio', { name: '3' })
    fireEvent.click(three)
    expect(three).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(three)
    expect(three).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(sent('POST', '/api/recipes/r1/cooked')).toHaveLength(1))
    expect(sent('POST', '/api/recipes/r1/cooked')[0].body).toEqual({ date: localToday() })
  })

  it('does not ask about the pantry for a cook logged on an earlier day', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /Mark cooked/ }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Mark cooked' }))
    fireEvent.change(sheet.getByLabelText('Date'), { target: { value: '2026-11-01' } })
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(sent('POST', '/api/recipes/r1/cooked')).toHaveLength(1))
    expect(calls.some((c) => c.url.includes('/api/pantry/for-recipe'))).toBe(false)
  })
})

describe('Recipe page — Add to collection', () => {
  it('lists every collection with a switch, adding and removing this recipe', async () => {
    world.recipe = detail({ collectionIds: ['c1'] })
    world.collections = [
      { id: 'c1', name: 'Rice dishes', emoji: '🍚', createdAt: '', recipeCount: 3, mealCount: 0 },
      { id: 'c2', name: 'Seafood', emoji: null, createdAt: '', recipeCount: 1, mealCount: 0 },
    ]
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Add to collection' }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Add to collection' }))
    const rice = await sheet.findByRole('switch', { name: 'Rice dishes' })
    const seafood = sheet.getByRole('switch', { name: 'Seafood' })
    expect(rice).toHaveAttribute('aria-checked', 'true')
    expect(seafood).toHaveAttribute('aria-checked', 'false')

    fireEvent.click(seafood)
    await waitFor(() => expect(sent('POST', '/api/collections/c2/items')).toHaveLength(1))
    expect(sent('POST', '/api/collections/c2/items')[0].body).toEqual({ recipeIds: ['r1'] })
    expect(seafood).toHaveAttribute('aria-checked', 'true')

    fireEvent.click(rice)
    await waitFor(() => expect(sent('DELETE', '/api/collections/c1/items')).toHaveLength(1))
    expect(sent('DELETE', '/api/collections/c1/items')[0].body).toEqual({ recipeIds: ['r1'] })
    expect(rice).toHaveAttribute('aria-checked', 'false')
  })

  it('rolls back only the toggle that failed when two are in flight', async () => {
    world.collections = [
      { id: 'c1', name: 'Rice dishes', emoji: null, createdAt: '', recipeCount: 3, mealCount: 0 },
      { id: 'c2', name: 'Seafood', emoji: null, createdAt: '', recipeCount: 1, mealCount: 0 },
    ]
    calls = stubFetch([
      [(u, m) => m === 'POST' && path(u) === '/api/collections/c1/items', () => failWith(500)],
      [(u, m) => m === 'GET' && path(u) === '/api/recipes/r1', () => ({ recipe: world.recipe, ingredients: world.ingredients, steps: world.steps, onHand: null, toBuy: 0, toBuyNames: [] })],
      [(u, m) => m === 'GET' && path(u) === '/api/collections', () => ({ collections: world.collections })],
    ])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Add to collection' }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Add to collection' }))
    const rice = await sheet.findByRole('switch', { name: 'Rice dishes' })
    const seafood = sheet.getByRole('switch', { name: 'Seafood' })
    fireEvent.click(rice)
    fireEvent.click(seafood)
    expect(await sheet.findByText(/Couldn’t add it to Rice dishes/)).toBeInTheDocument()
    expect(rice).toHaveAttribute('aria-checked', 'false')
    expect(seafood).toHaveAttribute('aria-checked', 'true')
  })
})

describe('Recipe page — Your notes', () => {
  const box = async () => (await screen.findByLabelText(/Kept with this recipe/)) as HTMLTextAreaElement
  const patches = () => sent('PATCH', '/api/recipes/r1')

  it('saves on blur, and saves again when the note goes back to what it was', async () => {
    world.recipe = detail({ userNotes: 'x' })
    renderPage()
    const notes = await box()
    fireEvent.change(notes, { target: { value: 'y' } })
    fireEvent.blur(notes)
    await waitFor(() => expect(patches()).toHaveLength(1))
    fireEvent.change(notes, { target: { value: 'x' } })
    fireEvent.blur(notes)
    await waitFor(() => expect(patches()).toHaveLength(2))
    expect(patches()[1].body).toEqual({ userNotes: 'x' })
    fireEvent.blur(notes)
    await new Promise((r) => setTimeout(r, 0))
    expect(patches()).toHaveLength(2)
  })

  it('says so when a note fails to save', async () => {
    calls = stubFetch([
      [(u, m) => m === 'PATCH' && path(u) === '/api/recipes/r1', () => failWith(500)],
      [(u, m) => m === 'GET' && path(u) === '/api/recipes/r1', () => ({ recipe: world.recipe, ingredients: world.ingredients, steps: world.steps, onHand: null, toBuy: 0, toBuyNames: [] })],
    ])
    renderPage()
    const notes = await box()
    fireEvent.change(notes, { target: { value: 'use less salt' } })
    fireEvent.blur(notes)
    expect(await screen.findByText(/Couldn’t save your note/)).toBeInTheDocument()
  })
})

describe('Recipe page — ingredients', () => {
  const ingredientsCard = () => screen.getByRole('heading', { name: 'Ingredients' }).closest('.card') as HTMLElement
  const methodCard = () => screen.getByRole('heading', { name: 'Method' }).closest('.card') as HTMLElement

  it('scales every amount, on the steps too, with the servings stepper', async () => {
    renderPage()
    await screen.findByRole('heading', { name: 'Ingredients' })
    expect(within(ingredientsCard()).getByText('1 cup')).toBeInTheDocument()
    expect(within(methodCard()).getByText('1 cup flour')).toBeInTheDocument()
    const more = screen.getByRole('button', { name: 'More' })
    for (let i = 0; i < 4; i++) fireEvent.click(more)
    expect(within(ingredientsCard()).getByText('2 cups')).toBeInTheDocument()
    expect(within(methodCard()).getByText('2 cups flour')).toBeInTheDocument()
  })

  it('scales a step tag that carries its own quantity', async () => {
    world.steps = [{ ...whisk, ingredients: ['1/2 cup walnuts'] }]
    renderPage()
    await screen.findByRole('heading', { name: 'Method' })
    expect(within(methodCard()).getByText('1/2 cup walnuts')).toBeInTheDocument()
    const more = screen.getByRole('button', { name: 'More' })
    for (let i = 0; i < 4; i++) fireEvent.click(more)
    expect(within(methodCard()).getByText('1 cup walnuts')).toBeInTheDocument()
  })

  it('switches to metric and back, and remembers the choice on this device', async () => {
    const { unmount } = renderPage()
    await screen.findByRole('heading', { name: 'Ingredients' })
    expect(screen.getByRole('button', { name: 'US' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Metric' }))
    expect(within(ingredientsCard()).getByText('235 ml')).toBeInTheDocument()
    expect(within(methodCard()).getByText('235 ml flour')).toBeInTheDocument()
    unmount()

    renderPage()
    await screen.findByRole('heading', { name: 'Ingredients' })
    expect(screen.getByRole('button', { name: 'Metric' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'US' }))
    expect(within(ingredientsCard()).getByText('1 cup')).toBeInTheDocument()
  })

  it('shows the grocery picker in the same units as the page behind it', async () => {
    renderPage()
    await screen.findByRole('heading', { name: 'Ingredients' })
    fireEvent.click(screen.getByRole('button', { name: 'Metric' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Add to grocery' })[0])
    const picker = within((await screen.findByText('Add to grocery list')).closest('.modal-card') as HTMLElement)
    expect(picker.getByRole('button', { name: /flour/ }).textContent).toContain('235 ml')
  })

  it('shows a saved swap as a second line under the ingredient', async () => {
    renderPage()
    await screen.findByRole('heading', { name: 'Ingredients' })
    const row = within(ingredientsCard()).getByText('mayonnaise').closest('.ring-row') as HTMLElement
    expect(within(row).getByText('Swap: Greek yogurt')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Substitute' })).toBeInTheDocument()
  })

  it('shows a step timer as a pill', async () => {
    renderPage()
    await screen.findByRole('heading', { name: 'Method' })
    expect(within(methodCard()).getByText('Timer 5 min')).toBeInTheDocument()
  })
})

describe('Recipe page — your notes and the cook log', () => {
  beforeEach(() => {
    world.cooks = [{ id: 'k1', recipeId: 'r1', cookedOn: '2026-11-18', note: 'Fried too long', taste: 4, filling: null, cost: null, entryId: null, createdBy: null, createdAt: '' }]
  })

  it('lists each cook with its date, note and ratings', async () => {
    renderPage()
    const notes = (await screen.findByRole('heading', { name: 'Your notes' })).closest('.card') as HTMLElement
    expect(await within(notes).findByText(/Nov 18/)).toBeInTheDocument()
    expect(within(notes).getByText(/Fried too long/)).toBeInTheDocument()
    expect(within(notes).getByText(/Taste 4/)).toBeInTheDocument()
  })

  it('edits a cook', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit cook from Nov 18' }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Edit cook' }))
    expect((sheet.getByLabelText('Note') as HTMLTextAreaElement).value).toBe('Fried too long')
    fireEvent.change(sheet.getByLabelText('Note'), { target: { value: 'Fried too long, 2 min less' } })
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(sent('PATCH', '/api/recipes/r1/cooks/k1')).toHaveLength(1))
    expect(sent('PATCH', '/api/recipes/r1/cooks/k1')[0].body).toMatchObject({ date: '2026-11-18', note: 'Fried too long, 2 min less', taste: 4, filling: null, cost: null })
  })

  it('deletes a cook', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit cook from Nov 18' }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Edit cook' }))
    fireEvent.click(sheet.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(sent('DELETE', '/api/recipes/r1/cooks/k1')).toHaveLength(1))
    await waitFor(() => expect(screen.queryByText(/Fried too long/)).not.toBeInTheDocument())
  })
})

describe('Recipe page — pairs well with', () => {
  const rice = recipeCard({ id: 'r2', title: 'White rice', course: 'side' })
  const bokChoy = recipeCard({ id: 'r3', title: 'Bok choy with garlic', course: 'side' })
  const potstickers = recipeCard({ id: 'r9', title: 'Potstickers', course: 'side' })

  it('shows paired recipes as cards and tags as tiles', async () => {
    world.pairings = { pairings: [{ id: 'p1', recipe: rice, tag: null }, { id: 'p2', recipe: null, tag: 'Green veg' }], suggestions: [] }
    renderPage()
    const section = await screen.findByRole('region', { name: 'Pairs well with' })
    expect(await within(section).findByRole('link', { name: /White rice/ })).toHaveAttribute('href', '/meals/recipe/r2')
    expect(within(section).getByRole('link', { name: /Green veg/ })).toHaveAttribute('href', '/meals/cookbook/browse?set=recipes&tag=Green+veg')
  })

  it('edits the list: remove, search a recipe, add a tag and a suggestion, then Done saves it', async () => {
    world.pairings = { pairings: [{ id: 'p1', recipe: rice, tag: null }, { id: 'p2', recipe: null, tag: 'Green veg' }], suggestions: [bokChoy] }
    world.browse = [potstickers, recipeCard({ id: 'r1', title: 'Honey walnut shrimp' })]
    renderPage()
    const section = await screen.findByRole('region', { name: 'Pairs well with' })
    await within(section).findByRole('link', { name: /White rice/ })
    fireEvent.click(within(section).getByRole('button', { name: /Edit pairings/ }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Pairs well with' }))

    fireEvent.click(sheet.getByRole('button', { name: 'Remove White rice' }))
    fireEvent.change(sheet.getByRole('searchbox', { name: 'Add a recipe or tag' }), { target: { value: 'pot' } })
    fireEvent.click(await sheet.findByRole('button', { name: 'Add Potstickers' }))
    // the recipe itself never shows as something to pair with
    expect(sheet.queryByRole('button', { name: 'Add Honey walnut shrimp' })).not.toBeInTheDocument()
    fireEvent.change(sheet.getByRole('searchbox', { name: 'Add a recipe or tag' }), { target: { value: 'Noodles' } })
    fireEvent.click(await sheet.findByRole('button', { name: 'Add tag “Noodles”' }))
    fireEvent.click(sheet.getByRole('button', { name: 'Add Bok choy with garlic' }))
    expect(sheet.queryByRole('button', { name: /Base|Side/ })).not.toBeInTheDocument()
    fireEvent.click(sheet.getByRole('button', { name: 'Done' }))

    await waitFor(() => expect(sent('PUT', '/api/recipes/r1/pairings')).toHaveLength(1))
    expect(sent('PUT', '/api/recipes/r1/pairings')[0].body).toEqual({
      items: [{ tag: 'Green veg' }, { recipeId: 'r9' }, { tag: 'Noodles' }, { recipeId: 'r3' }],
    })
  })

  it('offers a dashed tile to add the first pairing', async () => {
    renderPage()
    const section = await screen.findByRole('region', { name: 'Pairs well with' })
    fireEvent.click(within(section).getByRole('button', { name: /Add a pairing/ }))
    expect(await screen.findByRole('dialog', { name: 'Pairs well with' })).toBeInTheDocument()
  })
})

describe('Recipe page — meals that include this', () => {
  it('lists the saved meals, ending in the one Build a meal tile', async () => {
    world.recipe = detail({ meals: [mealCard({ id: 'm1', title: 'Shrimp night' })] })
    renderPage()
    const section = await screen.findByRole('region', { name: 'Meals that include this' })
    expect(within(section).getByRole('link', { name: /Shrimp night/ })).toHaveAttribute('href', '/meals/build/m1')
    expect(within(section).getByRole('button', { name: /Build a meal around this/ })).toBeInTheDocument()
    // the old coral button near the top is gone; the tile is the only way in
    expect(screen.getAllByRole('button', { name: /Build a meal around this/ })).toHaveLength(1)
  })

  it('reads "Add to a meal" on a side, and seeds the meal with it as a side', async () => {
    world.recipe = detail({ course: 'side' })
    renderPage()
    const section = await screen.findByRole('region', { name: 'Meals that include this' })
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    fireEvent.click(within(section).getByRole('button', { name: /Add to a meal/ }))
    // one request, so a failure can't leave an empty meal behind
    await waitFor(() => expect(sent('POST', '/api/meals')).toHaveLength(1))
    expect(sent('POST', '/api/meals')[0].body).toEqual({ name: 'Honey walnut shrimp', servings: 5, recipes: [{ recipeId: 'r1', role: 'side' }] })
    expect(sent('POST', '/api/meals/m-new/recipes')).toHaveLength(0)
  })
})

describe('Recipe page — To try', () => {
  it('asks nothing yet on an uncooked To-try recipe, but offers Keep', async () => {
    world.recipe = detail({ toTry: true, cookedCount: 0 })
    renderPage()
    expect(await screen.findByText('On your To try shelf')).toBeInTheDocument()
    expect(screen.queryByText('Keep it?')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }))
    await waitFor(() => expect(sent('PATCH', '/api/recipes/r1')).toHaveLength(1))
    expect(sent('PATCH', '/api/recipes/r1')[0].body).toEqual({ toTry: false })
    await waitFor(() => expect(screen.queryByText('On your To try shelf')).not.toBeInTheDocument())
  })

  it('asks "Keep it?" once cooked, and Discard deletes the recipe after a confirm', async () => {
    world.recipe = detail({ toTry: true, cookedCount: 1 })
    renderPage()
    expect(await screen.findByText('Keep it?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Discard recipe' }))
    await waitFor(() => expect(sent('DELETE', '/api/recipes/r1')).toHaveLength(1))
    expect(await screen.findByTestId('where')).toHaveTextContent('/meals/cookbook')
  })

  it('shows no band on a kept recipe', async () => {
    renderPage()
    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByText('On your To try shelf')).not.toBeInTheDocument()
  })
})
