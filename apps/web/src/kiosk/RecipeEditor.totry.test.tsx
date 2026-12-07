import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { RecipeEditor } from './RecipeEditor'
import { TopbarSlotProvider } from './topbar-slot'
import { stubFetch, type Call } from './cookbook.fixtures'

// Decision 9: a recipe made in-app lands on the To try shelf unless you say otherwise.
// Editing shows the switch at the recipe's own value; "Edit then keep" from the To try
// screen starts it off, so its save keeps the recipe.

const detail = {
  recipe: {
    id: 'edit-id', title: 'Miso glazed salmon', emoji: null, description: null, category: null, tags: [],
    prepTimeMinutes: null, cookTimeMinutes: null, servings: 4, imageUrl: null, storageKey: null, sourceName: 'NYT Cooking',
    isFavorite: false, cookedCount: 1, lastCookedAt: null, notes: null, userNotes: null, addedTags: [], overrides: {},
    mealType: null, protein: null, base: null, cuisine: null, effort: null, cookMethod: null, flavorProfile: null,
    dietary: [], vegetables: [], collection: null, toTry: true,
  },
  ingredients: [],
  steps: [],
}

function stub(cfg = { text: true, vision: true }): Call[] {
  return stubFetch([
    [(u, m) => m === 'GET' && u.endsWith('/api/recipes/ingest/config'), () => cfg],
    [(u, m) => m === 'GET' && u.endsWith('/api/recipes/edit-id'), () => detail],
    [(u, m) => m === 'POST' && u.endsWith('/api/recipes'), () => ({ recipe: { id: 'new-id', title: 'x' } })],
    [(u, m) => m === 'PATCH' && u.endsWith('/api/recipes/edit-id'), () => ({ recipe: detail.recipe })],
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

const sentBody = (calls: Call[], method: string) => calls.find((c) => c.method === method && /\/api\/recipes(\/edit-id)?$/.test(c.url))?.body as Record<string, unknown> | undefined

describe('RecipeEditor — Save to To try', () => {
  it('a new recipe saves to To try by default', async () => {
    const calls = stub()
    renderAt('/meals/recipe/new')
    const toggle = screen.getByRole('switch', { name: 'Save to To try' })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    fireEvent.change(screen.getByPlaceholderText('Recipe title'), { target: { value: 'Birria tacos' } })
    fireEvent.click(screen.getByText('Create recipe'))
    await screen.findByText('recipe page')
    expect(sentBody(calls, 'POST')).toMatchObject({ title: 'Birria tacos', toTry: true })
  })

  it('switching it off saves straight into the cookbook', async () => {
    const calls = stub()
    renderAt('/meals/recipe/new')
    fireEvent.click(screen.getByRole('switch', { name: 'Save to To try' }))
    fireEvent.change(screen.getByPlaceholderText('Recipe title'), { target: { value: 'Grandma’s stew' } })
    fireEvent.click(screen.getByText('Create recipe'))
    await screen.findByText('recipe page')
    expect(sentBody(calls, 'POST')).toMatchObject({ toTry: false })
  })

  it('editing shows the recipe’s own To try and leaves it alone unless you change it', async () => {
    const calls = stub()
    renderAt('/meals/recipe/edit-id/edit')
    await screen.findByDisplayValue('Miso glazed salmon')
    expect(screen.getByRole('switch', { name: 'Save to To try' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByText('Save changes'))
    await screen.findByText('recipe page')
    expect(sentBody(calls, 'PATCH')).not.toHaveProperty('toTry')
  })

  it('Edit then keep: saving keeps the recipe and leaves its source alone', async () => {
    const calls = stub()
    renderAt('/meals/recipe/edit-id/edit?keep=1')
    await screen.findByDisplayValue('Miso glazed salmon')
    expect(screen.getByText('Save and keep')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Save and keep'))
    await screen.findByText('recipe page')
    const body = sentBody(calls, 'PATCH')!
    expect(body.toTry).toBe(false)
    expect(body).not.toHaveProperty('sourceName')
  })

  it('opens the photo import straight away from Quick capture', async () => {
    stub()
    renderAt('/meals/recipe/new?capture=photo')
    expect(await screen.findByText('Import from a photo')).toBeInTheDocument()
  })

  it('opens Describe straight away from Quick capture', async () => {
    stub()
    renderAt('/meals/recipe/new?capture=describe')
    expect(await screen.findByText('Describe the recipe')).toBeInTheDocument()
  })
})
