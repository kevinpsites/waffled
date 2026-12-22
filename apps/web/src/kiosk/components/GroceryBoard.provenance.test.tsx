import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { GroceryBoard } from './GroceryBoard'
import { TopbarSlotProvider } from '../topbar-slot'

// Each grocery row says where it comes from: the recipe, the meal night (and whether it was
// the night's shuffled pick), or "Combined from N recipes".

const base = {
  quantity: null,
  checkedAt: null,
  section: null,
  sortOrder: 0,
  assignee: null,
  aisle: 'Produce',
  weekStart: '2026-12-06',
  addedBy: null,
}

const item = (over: Record<string, unknown>) => ({ ...base, checked: false, source: 'auto', sourceRecipeIds: [], ...over })

const shrimp = { recipeId: 'r1', title: 'Honey walnut shrimp', mealTitle: 'Shrimp night', pick: false }
const bokChoy = { recipeId: 'r3', title: 'Bok choy', mealTitle: 'Shrimp night', pick: true }
const tikka = { recipeId: 'r9', title: 'Chicken tikka masala', mealTitle: null, pick: false }

const ok = (body: unknown) => ({ ok: true, json: async () => body })

function mockBoard(items: unknown[]) {
  globalThis.fetch = vi.fn(async (url: string) => {
    const u = String(url)
    if (u.includes('/api/lists/grocery/board')) {
      return ok({
        list: { id: 'g', name: 'Grocery', emoji: '🛒', listType: 'grocery', isAutoBuilt: true, sortMode: 'manual', itemCount: items.length },
        weekStart: '2026-12-06',
        meals: [
          {
            date: '2026-12-07',
            mealType: 'dinner',
            recipeId: null,
            mealId: 'M1',
            title: 'Shrimp night',
            emoji: null,
            color: '#E8A33D',
            recipes: [
              { recipeId: 'r1', title: 'Honey walnut shrimp', emoji: '🍤', role: 'main', source: 'fixed' },
              { recipeId: 'r3', title: 'Bok choy', emoji: '🥬', role: 'side', source: 'pick' },
            ],
          },
          { date: '2026-12-08', mealType: 'dinner', recipeId: 'r9', mealId: null, title: 'Chicken tikka masala', emoji: '🍛', color: '#1f5fd0', recipes: [] },
        ],
        items,
        staples: [],
      })
    }
    return ok({})
  }) as unknown as typeof fetch
}

function renderBoard() {
  return render(
    <MemoryRouter>
      <TopbarSlotProvider>
        <GroceryBoard onBack={() => {}} />
      </TopbarSlotProvider>
    </MemoryRouter>,
  )
}

const row = (name: string) => screen.getByText(name).closest('.gitem') as HTMLElement

describe('GroceryBoard — where each item comes from', () => {
  it('names the one recipe an item comes from', async () => {
    mockBoard([item({ id: 'a', name: 'Chicken thighs', sourceRecipeIds: ['r9'], sources: [tikka] })])
    renderBoard()
    await screen.findByText('Chicken thighs')
    expect(row('Chicken thighs').textContent).toContain('Chicken tikka masala')
    expect(row('Chicken thighs').textContent).not.toContain('from meal plan')
  })

  it('names the night and its shuffled side for a pick', async () => {
    mockBoard([item({ id: 'b', name: 'Baby bok choy', sourceRecipeIds: ['r3'], sources: [bokChoy] })])
    renderBoard()
    await screen.findByText('Baby bok choy')
    expect(row('Baby bok choy').textContent).toContain('Shrimp night · shuffled side')
  })

  it('says "Combined from 2 recipes" and lists them', async () => {
    mockBoard([item({ id: 'c', name: 'Yellow onion', sourceRecipeIds: ['r1', 'r9'], sources: [shrimp, tikka] })])
    renderBoard()
    await screen.findByText('Yellow onion')
    const r = row('Yellow onion')
    expect(r.textContent).toContain('Combined from 2 recipes')
    expect(within(r).getByText(/Combined from 2 recipes/).getAttribute('title')).toBe('Honey walnut shrimp, Chicken tikka masala')
  })

  it('shows no provenance on a hand-added item', async () => {
    mockBoard([item({ id: 'd', name: 'Paper towels', source: 'manual', sources: [] })])
    renderBoard()
    await screen.findByText('Paper towels')
    expect(row('Paper towels').querySelector('.gattr-src')).toBeNull()
    expect(row('Paper towels').textContent).not.toContain('from meal plan')
  })

  it('heads the list with how many planned meals it was built from, beside the existing count', async () => {
    mockBoard([
      item({ id: 'a', name: 'Chicken thighs', sourceRecipeIds: ['r9'], sources: [tikka] }),
      item({ id: 'b', name: 'Baby bok choy', sourceRecipeIds: ['r3'], sources: [bokChoy], checked: true, checkedAt: '2026-12-01T00:00:00Z' }),
      item({ id: 'd', name: 'Paper towels', source: 'manual', sources: [] }),
    ])
    renderBoard()
    await screen.findByText('Chicken thighs')
    expect(screen.getByText('from 2 planned meals')).toBeInTheDocument()
    expect(screen.queryByText(/of 3 checked/)).toBeNull()
  })

  it('marks a night’s shuffled pick in the week’s meals', async () => {
    mockBoard([item({ id: 'a', name: 'Chicken thighs', sourceRecipeIds: ['r9'], sources: [tikka] })])
    renderBoard()
    await screen.findByText('Chicken thighs')
    const rail = document.querySelector('.grocery-railcard') as HTMLElement
    fireEvent.click(within(rail).getByText('Shrimp night'))
    const pick = within(rail).getByText('Bok choy').closest('.gdish') as HTMLElement
    expect(pick.textContent).toContain('This week’s pick')
    const fixed = within(rail).getByText('Honey walnut shrimp').closest('.gdish') as HTMLElement
    expect(fixed.textContent).not.toContain('This week’s pick')
  })
})
