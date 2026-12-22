import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { CookbookRecipePicker } from '../Cookbook'
import { home } from '../cookbook.fixtures'
import type { Recipe } from '../../lib/api'

// A recipe slot (Swap once, a Meal Builder dish) can take a recipe that isn't in the library
// yet: the picker writes it and hands the saved one straight back, so the slot you opened is
// the slot it fills.

interface Sent { method: string; url: string; body: unknown }
const sent: Sent[] = []

function mockApi() {
  globalThis.fetch = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const u = String(url)
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(init.body) : undefined
    sent.push({ method, url: u, body })
    if (u.includes('/api/cookbook/home')) return { ok: true, json: async () => home() }
    if (u.endsWith('/api/recipes') && method === 'POST') {
      return { ok: true, json: async () => ({ recipe: { ...makeRecipe({ id: 'new-id', title: (body as { title: string }).title }) } }) }
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }) as unknown as typeof fetch
}

function makeRecipe(over: Partial<Recipe> & { id: string; title: string }): Recipe {
  return {
    emoji: null, description: null, category: null, tags: null,
    prepTimeMinutes: null, cookTimeMinutes: null, servings: 4,
    imageUrl: null, storageKey: null, sourceName: null,
    isFavorite: false, cookedCount: 0, lastCookedAt: null,
    mealType: null, protein: null, base: null, cuisine: null, effort: null,
    cookMethod: null, flavorProfile: null, dietary: [], vegetables: [], collection: null,
    ...over,
  }
}

function renderPicker(onPick: (recipeId: string) => void = () => {}) {
  return render(
    <MemoryRouter>
      <CookbookRecipePicker title="Change recipe" onPick={onPick} onClose={() => {}} />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  sent.length = 0
  mockApi()
})

describe('CookbookRecipePicker — creating a recipe without leaving the slot', () => {
  it('offers a way to write a new recipe while picking one', () => {
    renderPicker()
    expect(screen.getByRole('button', { name: /New recipe/i })).toBeInTheDocument()
  })


  it('saves the recipe and selects it for the slot in one go', async () => {
    const onPick = vi.fn()
    renderPicker(onPick)

    fireEvent.click(screen.getByRole('button', { name: /New recipe/i }))
    const titleInput = await screen.findByPlaceholderText(/Recipe title/i)
    fireEvent.change(titleInput, { target: { value: 'Sunday Ragu' } })
    fireEvent.click(await screen.findByRole('button', { name: /Create recipe/i }))

    await waitFor(() => expect(onPick).toHaveBeenCalledTimes(1))
    // The saved recipe — with the id the server gave it — is what fills the slot.
    expect(onPick.mock.calls[0][0]).toBe('new-id')
    expect(sent.some((s) => s.method === 'POST' && s.url.endsWith('/api/recipes'))).toBe(true)
  })

  it('leaves the picker open and untouched when the new recipe is abandoned', async () => {
    const onPick = vi.fn()
    renderPicker(onPick)

    fireEvent.click(screen.getByRole('button', { name: /New recipe/i }))
    await screen.findByPlaceholderText(/Recipe title/i)
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }))

    await waitFor(() => expect(screen.queryByPlaceholderText(/Recipe title/i)).not.toBeInTheDocument())
    expect(onPick).not.toHaveBeenCalled()
    // Back to the picker, not stranded on a blank screen.
    expect(screen.getByRole('heading', { name: 'Change recipe' })).toBeInTheDocument()
    expect(sent.some((s) => s.method === 'POST')).toBe(false)
  })
})
