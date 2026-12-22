import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { RecipeEditor } from './RecipeEditor'
import { TopbarSlotProvider } from './topbar-slot'
import { failWith, stubFetch, type Call } from './cookbook.fixtures'

// The editor covers every field the recipe page shows: course (replacing the free-text
// meal type), real collections (replacing the free-text source folder) and To try.

const collections = [
  { id: 'c-rice', name: 'Rice dishes', emoji: '🍚', createdAt: '2026-12-01', recipeCount: 3, mealCount: 0 },
  { id: 'c-fish', name: 'Seafood', emoji: '🐟', createdAt: '2026-12-01', recipeCount: 1, mealCount: 0 },
]

function detail(over: Record<string, unknown> = {}) {
  return {
    recipe: {
      id: 'edit-id', title: 'Garlic broccoli', emoji: null, description: null, category: null, tags: [],
      prepTimeMinutes: null, cookTimeMinutes: null, servings: 4, imageUrl: null, storageKey: null, sourceName: null,
      isFavorite: false, cookedCount: 0, lastCookedAt: null, notes: null, userNotes: null, addedTags: [], overrides: {},
      mealType: 'side', protein: null, base: null, cuisine: null, effort: null, cookMethod: null, flavorProfile: null,
      dietary: [], vegetables: [], collection: 'Old folder', course: 'side', toTry: false, collectionIds: ['c-rice'],
      ...over,
    },
    ingredients: [],
    steps: [],
  }
}

function stub(opts: { recipe?: ReturnType<typeof detail>; suggest?: unknown; parsed?: unknown } = {}): Call[] {
  const d = opts.recipe ?? detail()
  return stubFetch([
    [(u, m) => m === 'GET' && u.endsWith('/api/recipes/ingest/config'), () => ({ text: false, vision: false })],
    [(u, m) => m === 'GET' && u.endsWith('/api/recipes/edit-id'), () => d],
    [(u, m) => m === 'GET' && u.endsWith('/api/collections'), () => ({ collections })],
    [(u, m) => m === 'POST' && u.endsWith('/api/collections'), (_u, b) => ({ collection: { id: 'c-new', name: (b as { name: string }).name, emoji: null, createdAt: 'x', recipeCount: 0, mealCount: 0 } })],
    [(u, m) => m === 'POST' && u.endsWith('/api/recipes/suggest-metadata'), () => opts.suggest ?? failWith(501)],
    [(u, m) => m === 'POST' && u.endsWith('/api/recipes/parse-markdown'), () => opts.parsed],
    [(u, m) => m === 'POST' && u.endsWith('/api/recipes'), () => ({ recipe: { id: 'new-id', title: 'x' } })],
    [(u, m) => m === 'PATCH' && u.endsWith('/api/recipes/edit-id'), () => ({ recipe: d.recipe })],
  ])
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <TopbarSlotProvider>
        <Routes>
          <Route path="/meals/recipe/new" element={<RecipeEditor />} />
          <Route path="/meals/recipe/:id/edit" element={<RecipeEditor />} />
          <Route path="/meals/recipe/:id" element={<div>recipe page</div>} />
        </Routes>
      </TopbarSlotProvider>
    </MemoryRouter>,
  )
}

const sent = (calls: Call[], method: string) =>
  calls.find((c) => c.method === method && /\/api\/recipes(\/edit-id)?$/.test(c.url))?.body as Record<string, unknown> | undefined

const course = () => screen.getByRole('group', { name: 'Course' })
const pressed = () => within(course()).getAllByRole('button').find((b) => b.getAttribute('aria-pressed') === 'true')?.textContent

describe('RecipeEditor — course', () => {
  it('a new recipe is a Main until you pick another course, and the free-text fields are gone', async () => {
    const calls = stub()
    renderAt('/meals/recipe/new')
    expect(pressed()).toBe('Main')
    expect(screen.queryByText('Meal type')).toBeNull()
    expect(screen.queryByPlaceholderText('Weeknight favorites…')).toBeNull()
    fireEvent.click(within(course()).getByRole('button', { name: 'Side' }))
    expect(pressed()).toBe('Side')
    fireEvent.change(screen.getByPlaceholderText('Recipe title'), { target: { value: 'Smashed cucumbers' } })
    fireEvent.click(screen.getByText('Create recipe'))
    await screen.findByText('recipe page')
    const body = sent(calls, 'POST')!
    expect(body.course).toBe('side')
    // Both columns are ingest provenance now: the editor neither shows nor clears them.
    expect(body).not.toHaveProperty('mealType')
    expect(body).not.toHaveProperty('collection')
  })

  it('editing shows the saved course and saves a change', async () => {
    const calls = stub()
    renderAt('/meals/recipe/edit-id/edit')
    await screen.findByDisplayValue('Garlic broccoli')
    expect(pressed()).toBe('Side')
    fireEvent.click(within(course()).getByRole('button', { name: 'Dessert' }))
    fireEvent.click(screen.getByText('Save changes'))
    await screen.findByText('recipe page')
    const body = sent(calls, 'PATCH')!
    expect(body.course).toBe('dessert')
    expect(body).not.toHaveProperty('mealType')
    expect(body).not.toHaveProperty('collection')
  })

  it('an AI suggestion that names a course sets the course', async () => {
    stub({
      suggest: {
        suggestion: { cuisine: null, mealType: 'side', protein: null, base: null, effort: null, cookMethod: null, flavorProfile: null, dietary: [], vegetables: [], tags: [] },
        via: 'test',
      },
    })
    renderAt('/meals/recipe/new')
    fireEvent.change(screen.getByPlaceholderText('Recipe title'), { target: { value: 'Garlic rice' } })
    fireEvent.change(screen.getByPlaceholderText('ingredient'), { target: { value: 'rice' } })
    fireEvent.click(await screen.findByLabelText('Use Side', {}, { timeout: 4000 }))
    expect(pressed()).toBe('Side')
  })

  it('a pasted recipe whose type is dessert lands as a Dessert', async () => {
    stub({
      parsed: {
        recipe: { title: 'Lemon bars', emoji: null, servings: 8, tags: [], notes: null, sourceName: null, mealType: 'dessert', protein: null, base: null, cuisine: null, effort: null, cookMethod: null, flavorProfile: null, dietary: [], vegetables: [] },
        ingredients: [],
        steps: [],
      },
    })
    renderAt('/meals/recipe/new')
    fireEvent.click(screen.getByText('📋 Paste markdown'))
    fireEvent.change(screen.getByPlaceholderText('Paste frontmatter + markdown here…'), { target: { value: '# Lemon bars' } })
    fireEvent.click(screen.getByText('Parse → fill the form'))
    await screen.findByDisplayValue('Lemon bars')
    expect(pressed()).toBe('Dessert')
  })
})

describe('RecipeEditor — collections', () => {
  it('shows the collections the recipe is in, and saves changes with the recipe', async () => {
    const calls = stub()
    renderAt('/meals/recipe/edit-id/edit')
    await screen.findByDisplayValue('Garlic broccoli')
    expect(await screen.findByText('Rice dishes')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Add to collection' }))
    const sheet = await screen.findByRole('dialog', { name: 'Add to collection' })
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Seafood' }))
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Rice dishes' }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }))
    // Nothing is written until the recipe is saved.
    expect(calls.some((c) => c.url.includes('/api/collections/') && c.method !== 'GET')).toBe(false)

    fireEvent.click(screen.getByText('Save changes'))
    await screen.findByText('recipe page')
    expect(sent(calls, 'PATCH')!.collectionIds).toEqual(['c-fish'])
  })

  it('an edit that leaves the collections alone does not send them', async () => {
    const calls = stub()
    renderAt('/meals/recipe/edit-id/edit')
    await screen.findByDisplayValue('Garlic broccoli')
    fireEvent.click(screen.getByText('Save changes'))
    await screen.findByText('recipe page')
    expect(sent(calls, 'PATCH')).not.toHaveProperty('collectionIds')
  })

  it('a chip removes the recipe from that collection', async () => {
    const calls = stub()
    renderAt('/meals/recipe/edit-id/edit')
    await screen.findByDisplayValue('Garlic broccoli')
    fireEvent.click(await screen.findByRole('button', { name: 'Remove from Rice dishes' }))
    fireEvent.click(screen.getByText('Save changes'))
    await screen.findByText('recipe page')
    expect(sent(calls, 'PATCH')!.collectionIds).toEqual([])
  })

  it('a new recipe can start a new collection and lands in it', async () => {
    const calls = stub()
    renderAt('/meals/recipe/new')
    fireEvent.click(screen.getByRole('button', { name: 'Add to collection' }))
    const sheet = await screen.findByRole('dialog', { name: 'Add to collection' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'New collection' }))
    const make = await screen.findByRole('dialog', { name: 'New collection' })
    fireEvent.change(within(make).getByPlaceholderText('Rice dishes'), { target: { value: 'Weeknight' } })
    fireEvent.click(within(make).getByRole('button', { name: /create/i }))
    const back = await screen.findByRole('dialog', { name: 'Add to collection' })
    await waitFor(() => expect(within(back).getByRole('switch', { name: 'Weeknight' })).toHaveAttribute('aria-checked', 'true'))
    fireEvent.click(within(back).getByRole('button', { name: 'Done' }))
    expect(screen.getByText('Weeknight')).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('Recipe title'), { target: { value: 'Sheet-pan gnocchi' } })
    fireEvent.click(screen.getByText('Create recipe'))
    await screen.findByText('recipe page')
    expect(sent(calls, 'POST')!.collectionIds).toEqual(['c-new'])
  })
})

describe('RecipeEditor — source', () => {
  it('edits the "From …" line the recipe page shows', async () => {
    const calls = stub({ recipe: detail({ sourceName: 'NYT Cooking' }) })
    renderAt('/meals/recipe/edit-id/edit')
    const field = await screen.findByDisplayValue('NYT Cooking')
    fireEvent.change(field, { target: { value: 'Grandma' } })
    fireEvent.click(screen.getByText('Save changes'))
    await screen.findByText('recipe page')
    expect(sent(calls, 'PATCH')!.sourceName).toBe('Grandma')
  })
})

describe('RecipeEditor — To try when editing', () => {
  it('shows the switch on edit, set from the recipe, and saves a change', async () => {
    const calls = stub()
    renderAt('/meals/recipe/edit-id/edit')
    await screen.findByDisplayValue('Garlic broccoli')
    const toggle = screen.getByRole('switch', { name: 'Save to To try' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(toggle)
    fireEvent.click(screen.getByText('Save changes'))
    await screen.findByText('recipe page')
    expect(sent(calls, 'PATCH')!.toTry).toBe(true)
  })

  it('an edit that leaves it alone does not send it', async () => {
    const calls = stub({ recipe: detail({ toTry: true }) })
    renderAt('/meals/recipe/edit-id/edit')
    await screen.findByDisplayValue('Garlic broccoli')
    expect(screen.getByRole('switch', { name: 'Save to To try' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByText('Save changes'))
    await screen.findByText('recipe page')
    expect(sent(calls, 'PATCH')).not.toHaveProperty('toTry')
  })
})
