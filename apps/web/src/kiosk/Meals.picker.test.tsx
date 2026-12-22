// The Plan's day picker is the Cookbook home in pick mode (shelves, filters, search, See all),
// and each planned card carries a ⋯ menu: Open, Change, Remove. The grid's pick box adds
// Swap once.
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Meals } from './Meals'
import { TopbarSlotProvider } from './topbar-slot'
import { home, mealCard, params, recipeCard, row, stubFetch, tonight, type Call } from './cookbook.fixtures'

// Wednesday 9 Dec 2026; a Sunday household's week is Sun 6 to Sat 12.
const TODAY = new Date(2026, 11, 9, 12, 0, 0)

const shrimp = recipeCard({ id: 'r1', title: 'Honey walnut shrimp', cookedCount: 3 })
const rice = recipeCard({ id: 'r2', title: 'White rice', course: 'side' })
const shrimpNight = mealCard({
  id: 'm1',
  title: 'Shrimp night',
  dishes: [{ recipeId: 'r1', title: 'Honey walnut shrimp', emoji: '🍤', imageUrl: null, role: 'main' }],
})
const HOME = home({
  hero: { kind: 'suggestion', recipe: shrimp },
  rows: [
    row({ key: 'recently_viewed', title: 'Recently viewed', items: [shrimp, rice], count: 2 }),
    row({ key: 'meals', kind: 'meals', title: 'Your meals', items: [shrimpNight], count: 1 }),
    row({ key: 'to_try', title: 'To try', items: [rice], count: 1 }),
    row({ key: 'collection:c1', kind: 'collection', title: 'Rice dishes', collectionId: 'c1', items: [rice], count: 1 }),
  ],
})
const BROWSE = {
  set: 'shelf:recently_viewed',
  label: 'Smart shelf',
  title: 'Recently viewed',
  rule: null,
  collectionId: null,
  count: 2,
  items: [shrimp, rice],
  filterOptions: HOME.filterOptions,
}

function pickNight() {
  return tonight({ id: 'e-wed', date: '2026-12-09', meal: { id: 'm-copy', name: 'Honey Walnut Shrimp night', servings: 4, recipes: [] } })
}
function recipeNight(id: string, date: string, title: string) {
  return {
    id, date, mealType: 'dinner', title: null, kind: 'recipe', detail: null, status: 'planned',
    recipeId: `r-${id}`, mealId: null, cook: null, meal: null,
    recipe: { title, emoji: '🌮', category: null, prepTimeMinutes: 10, cookTimeMinutes: 20, servings: 4, imageUrl: null },
    dishes: [{ recipeId: `r-${id}`, title, emoji: '🌮', imageUrl: null, course: 'main', role: 'main', source: 'recipe', slotId: null, pickIndex: null, locked: false }],
  }
}
const WEEK = [pickNight(), recipeNight('e-tue', '2026-12-08', 'Weeknight pasta')]

let calls: Call[] = []
function mockApi(entries: unknown[] = WEEK) {
  calls = stubFetch([
    [(u, m) => m === 'GET' && u.includes('/api/meals/week'), () => ({ start: '', entries })],
    [(u, m) => m === 'GET' && u.includes('/api/cookbook/home'), () => HOME],
    [(u, m) => m === 'GET' && u.includes('/api/cookbook/browse'), () => BROWSE],
    [(u, m) => m === 'GET' && /\/api\/meals(\?|$)/.test(u), () => ({ meals: [] })],
    [(u, m) => m === 'GET' && u.startsWith('/api/recipes'), () => ({ recipes: [{ id: 'r9', title: 'Garlic green beans', emoji: '🫛', category: 'dinner', tags: [], cookTimeMinutes: 10 }] })],
  ])
}

function Where() {
  const l = useLocation()
  return <div data-testid="where">{l.pathname + l.search}</div>
}

function renderMeals() {
  return render(
    <MemoryRouter initialEntries={['/meals']}>
      <TopbarSlotProvider>
        <Routes>
          <Route path="/meals" element={<><Meals /><Where /></>} />
          <Route path="*" element={<Where />} />
        </Routes>
      </TopbarSlotProvider>
    </MemoryRouter>,
  )
}

const where = () => screen.getByTestId('where').textContent ?? ''
const sent = (pred: (c: Call) => boolean) => calls.filter(pred)
const planWrites = () => sent((c) => c.method === 'POST' && c.url.endsWith('/api/meals/plan'))

async function openSaturdayDinner() {
  fireEvent.click(await screen.findByRole('button', { name: 'Add dinner for Sat 12' }))
  return screen.findByRole('region', { name: 'Recently viewed' })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(TODAY)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('Plan picker — the Cookbook in pick mode', () => {
  it('opens the Cookbook shelves for the night, without the hero or the editing controls', async () => {
    mockApi()
    renderMeals()
    await openSaturdayDinner()
    expect(screen.getByRole('heading', { name: 'Add a dinner · Sat Dec 12' })).toBeInTheDocument()
    const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(titles).toEqual(expect.arrayContaining(['Recently viewed', 'Your meals', 'To try', 'Rice dishes']))
    expect(screen.queryByText('Nothing planned tonight · how about')).not.toBeInTheDocument()
    expect(document.querySelector('.cb-hero')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit rows' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add a recipe or meal' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add to collection' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /New collection/ })).not.toBeInTheDocument()
    // The filter row stays.
    expect(screen.getByRole('button', { name: /^Course/ })).toBeInTheDocument()
    expect(where()).toBe('/meals')
  })

  it('plans a recipe card into the slot instead of opening it', async () => {
    mockApi()
    renderMeals()
    const recent = await openSaturdayDinner()
    fireEvent.click(within(recent).getByRole('button', { name: /Honey walnut shrimp/ }))
    await waitFor(() => expect(planWrites()).toHaveLength(1))
    expect(planWrites()[0].body).toMatchObject({ date: '2026-12-12', mealType: 'dinner', recipeId: 'r1' })
    expect(where()).toBe('/meals')
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Recently viewed' })).not.toBeInTheDocument())
  })

  it('schedules a meal card onto the slot', async () => {
    mockApi()
    renderMeals()
    await openSaturdayDinner()
    const meals = screen.getByRole('region', { name: 'Your meals' })
    fireEvent.click(within(meals).getByRole('button', { name: /Shrimp night/ }))
    await waitFor(() => expect(sent((c) => c.url.includes('/api/meals/m1/schedule')).length).toBe(1))
    expect(sent((c) => c.url.includes('/api/meals/m1/schedule'))[0].body).toMatchObject({ date: '2026-12-12', mealType: 'dinner' })
  })

  it('See all opens the browse grid inside the picker, and its cards pick too', async () => {
    mockApi()
    renderMeals()
    const recent = await openSaturdayDinner()
    fireEvent.click(within(recent).getByRole('button', { name: /See all/ }))
    await waitFor(() => expect(sent((c) => c.url.includes('/api/cookbook/browse')).length).toBeGreaterThan(0))
    expect(params(sent((c) => c.url.includes('/api/cookbook/browse'))[0].url).get('set')).toBe('shelf:recently_viewed')
    expect(where()).toBe('/meals')
    const grid = await waitFor(() => {
      const el = document.querySelector('.cb-grid') as HTMLElement
      expect(el).not.toBeNull()
      return el
    })
    fireEvent.click(within(grid).getByRole('button', { name: /White rice/ }))
    await waitFor(() => expect(planWrites()).toHaveLength(1))
    expect(planWrites()[0].body).toMatchObject({ date: '2026-12-12', mealType: 'dinner', recipeId: 'r2' })
  })

  it('the To try row’s See all stays in the picker as a grid', async () => {
    mockApi()
    renderMeals()
    await openSaturdayDinner()
    fireEvent.click(within(screen.getByRole('region', { name: 'To try' })).getByRole('button', { name: /See all/ }))
    await waitFor(() => expect(sent((c) => c.url.includes('/api/cookbook/browse') && c.url.includes('shelf%3Ato_try')).length).toBe(1))
    expect(where()).toBe('/meals')
  })

  it('plans what was typed in the search as a night with no recipe', async () => {
    mockApi()
    renderMeals()
    await openSaturdayDinner()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Tacos at Mom’s' } })
    fireEvent.click(screen.getByRole('button', { name: /Plan “Tacos at Mom’s” without a recipe/ }))
    await waitFor(() => expect(planWrites()).toHaveLength(1))
    expect(planWrites()[0].body).toMatchObject({ date: '2026-12-12', mealType: 'dinner', title: 'Tacos at Mom’s', kind: 'note' })
    expect((planWrites()[0].body as { recipeId?: string }).recipeId).toBeUndefined()
  })

  it('offers the typed text in the search results too', async () => {
    mockApi()
    renderMeals()
    await openSaturdayDinner()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Shrimp' } })
    fireEvent.submit(screen.getByRole('search'))
    fireEvent.click(await screen.findByRole('button', { name: /Plan “Shrimp” without a recipe/ }))
    await waitFor(() => expect(planWrites()).toHaveLength(1))
    expect(planWrites()[0].body).toMatchObject({ title: 'Shrimp', kind: 'note' })
  })

  it('an empty night has no Clear', async () => {
    mockApi()
    renderMeals()
    await openSaturdayDinner()
    expect(screen.queryByRole('button', { name: 'Clear this night' })).not.toBeInTheDocument()
  })

  it.each([
    ['Eating out', 'eating_out', 'Where are you eating?', 'Monk’s Café'],
    ['Leftovers', 'leftovers', 'What’s left over?', 'Sunday’s chili'],
    ['Try something new', 'try_new', 'What do you want to try?', 'Shakshuka'],
  ])('%s asks for the place or dish, then plans the night with it', async (button, kind, label, answer) => {
    mockApi()
    renderMeals()
    await openSaturdayDinner()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${button}`) }))
    const sheet = screen.getByRole('dialog', { name: `${button} · Sat Dec 12` })
    expect(planWrites()).toHaveLength(0)
    fireEvent.change(within(sheet).getByLabelText(label), { target: { value: answer } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add to plan' }))
    await waitFor(() => expect(planWrites()).toHaveLength(1))
    expect(planWrites()[0].body).toMatchObject({ date: '2026-12-12', mealType: 'dinner', title: button, kind, detail: answer })
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Recently viewed' })).not.toBeInTheDocument())
  })

  it('the place is optional: a blank answer plans the night without one', async () => {
    mockApi()
    renderMeals()
    await openSaturdayDinner()
    fireEvent.click(screen.getByRole('button', { name: /^Eating out/ }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add to plan' }))
    await waitFor(() => expect(planWrites()).toHaveLength(1))
    expect(planWrites()[0].body).toMatchObject({ kind: 'eating_out', detail: null })
  })

  it('Cancel goes back to the picker without writing', async () => {
    mockApi()
    renderMeals()
    await openSaturdayDinner()
    fireEvent.click(screen.getByRole('button', { name: /^Try something new/ }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Recently viewed' })).toBeInTheDocument()
    expect(planWrites()).toHaveLength(0)
  })

  it('offers New recipe and New meal for the night', async () => {
    mockApi()
    renderMeals()
    await openSaturdayDinner()
    expect(screen.getByRole('button', { name: /New recipe/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /New meal/ })).toBeInTheDocument()
  })

  it('a snack slot opens on snacks, a filter that can be cleared', async () => {
    mockApi()
    renderMeals()
    fireEvent.click(await screen.findByRole('button', { name: 'Add a meal on Sat 12' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add snack' }))
    expect(await screen.findByRole('heading', { name: 'Add a snack · Sat Dec 12' })).toBeInTheDocument()
    await waitFor(() => expect(sent((c) => c.url.includes('/api/cookbook/home') && c.url.includes('course=snack')).length).toBe(1))
    expect(screen.getByRole('button', { name: 'Course: Snack' })).toBeInTheDocument()
  })

  it('Back returns to the plan without writing', async () => {
    mockApi()
    renderMeals()
    await openSaturdayDinner()
    fireEvent.click(screen.getByRole('button', { name: /Back to Plan/ }))
    expect(await screen.findByRole('button', { name: 'Add dinner for Sat 12' })).toBeInTheDocument()
    expect(planWrites()).toHaveLength(0)
  })
})

describe('Plan cards — the ⋯ menu', () => {
  const more = async (title: string) => {
    fireEvent.click(await screen.findByRole('button', { name: `More for ${title}` }))
    return screen.getByRole('menu', { name: title })
  }

  it('Open opens the night’s meal', async () => {
    mockApi()
    renderMeals()
    fireEvent.click(within(await more('Honey Walnut Shrimp night')).getByRole('menuitem', { name: 'Open' }))
    expect(where()).toBe('/meals/build/m-copy?entry=e-wed')
  })

  it('Change opens the picker for that night and replaces it', async () => {
    mockApi()
    renderMeals()
    fireEvent.click(within(await more('Weeknight pasta')).getByRole('menuitem', { name: 'Change' }))
    expect(await screen.findByRole('heading', { name: 'Change dinner · Tue Dec 8' })).toBeInTheDocument()
    fireEvent.click(within(await screen.findByRole('region', { name: 'Recently viewed' })).getByRole('button', { name: /Honey walnut shrimp/ }))
    await waitFor(() => expect(planWrites()).toHaveLength(1))
    expect(planWrites()[0].body).toMatchObject({ date: '2026-12-08', mealType: 'dinner', recipeId: 'r1' })
  })

  it('Change on an Eating out night starts from the place it already has', async () => {
    const out = {
      ...recipeNight('e-thu', '2026-12-10', 'x'),
      kind: 'eating_out', title: 'Eating out', detail: 'Monk’s Café', recipeId: null, recipe: null, dishes: [],
    }
    mockApi([...WEEK, out])
    renderMeals()
    fireEvent.click(within(await more('Eating out')).getByRole('menuitem', { name: 'Change' }))
    await screen.findByRole('heading', { name: 'Change dinner · Thu Dec 10' })
    fireEvent.click(screen.getByRole('button', { name: /^Eating out/ }))
    const field = within(screen.getByRole('dialog')).getByLabelText('Where are you eating?')
    expect(field).toHaveValue('Monk’s Café')
    fireEvent.change(field, { target: { value: 'Tom’s Restaurant' } })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add to plan' }))
    await waitFor(() => expect(planWrites()).toHaveLength(1))
    expect(planWrites()[0].body).toMatchObject({ date: '2026-12-10', kind: 'eating_out', detail: 'Tom’s Restaurant' })
  })

  it('Change offers Clear this night, which empties it', async () => {
    mockApi()
    renderMeals()
    fireEvent.click(within(await more('Weeknight pasta')).getByRole('menuitem', { name: 'Change' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Clear this night' }))
    await waitFor(() => expect(sent((c) => c.method === 'DELETE' && c.url.includes('date=2026-12-08&mealType=dinner')).length).toBe(1))
    expect(planWrites()).toHaveLength(0)
    await waitFor(() => expect(screen.queryByRole('heading', { name: /Change dinner/ })).not.toBeInTheDocument())
  })

  it('Remove clears the night, and the old × is gone', async () => {
    mockApi()
    renderMeals()
    fireEvent.click(within(await more('Weeknight pasta')).getByRole('menuitem', { name: 'Remove' }))
    await waitFor(() => expect(sent((c) => c.method === 'DELETE' && c.url.includes('date=2026-12-08&mealType=dinner')).length).toBe(1))
    expect(screen.queryByRole('button', { name: /^Remove / })).not.toBeInTheDocument()
  })

  it('choosing from the menu never opens the card underneath', async () => {
    mockApi()
    renderMeals()
    fireEvent.click(within(await more('Weeknight pasta')).getByRole('menuitem', { name: 'Remove' }))
    expect(where()).toBe('/meals')
  })

  it('a press on ⋯ never turns into a drag', async () => {
    mockApi()
    renderMeals()
    const btn = await screen.findByRole('button', { name: 'More for Weeknight pasta' })
    const target = document.querySelector('[data-slot="2026-12-12|dinner"]') as HTMLElement
    const had = document.elementFromPoint
    document.elementFromPoint = () => target
    const at = (type: string, x: number) => new MouseEvent(type, { bubbles: true, clientX: x, clientY: x })
    act(() => {
      btn.dispatchEvent(at('pointerdown', 10))
      window.dispatchEvent(at('pointermove', 80))
      window.dispatchEvent(at('pointerup', 80))
    })
    document.elementFromPoint = had
    await new Promise((r) => setTimeout(r, 20))
    expect(planWrites()).toHaveLength(0)
  })

  it('the month cells carry the same menu', async () => {
    mockApi()
    renderMeals()
    await screen.findByRole('button', { name: 'More for Weeknight pasta' })
    fireEvent.click(screen.getByRole('button', { name: 'View: Week' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Month' }))
    const cell = await waitFor(() => {
      const el = document.querySelector('.mm-cell[data-slot="2026-12-08|dinner"]') as HTMLElement
      expect(el).not.toBeNull()
      return el
    })
    fireEvent.click(within(cell).getByRole('button', { name: 'More for Weeknight pasta' }))
    fireEvent.click(within(screen.getByRole('menu', { name: 'Weeknight pasta' })).getByRole('menuitem', { name: 'Change' }))
    expect(await screen.findByRole('heading', { name: 'Change dinner · Tue Dec 8' })).toBeInTheDocument()
  })
})

describe('Plan grid — Swap once on the pick box', () => {
  // Swap once picks a recipe, so it is the Cookbook held to recipes: no meals, no nights.
  it('swaps a pick for this night only, from the Cookbook held to recipes', async () => {
    mockApi()
    renderMeals()
    fireEvent.click(await screen.findByRole('button', { name: 'Swap Bok choy with garlic once' }))
    expect(await screen.findByRole('heading', { name: 'Swap once · this night only' })).toBeInTheDocument()
    const shelf = await screen.findByRole('region', { name: 'Recently viewed' })
    await waitFor(() => expect(sent((c) => c.url.includes('/api/cookbook/home') && c.url.includes('type=recipes')).length).toBeGreaterThan(0))
    expect(screen.queryByRole('group', { name: 'Show' })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Your meals' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Other ways to fill this night' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '＋ New recipe' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '＋ New meal' })).not.toBeInTheDocument()

    fireEvent.click(within(shelf).getByRole('button', { name: /White rice/ }))
    await waitFor(() => expect(sent((c) => c.method === 'PATCH' && c.url.endsWith('/api/meals/entries/e-wed/picks')).length).toBe(1))
    expect(sent((c) => c.method === 'PATCH' && c.url.endsWith('/api/meals/entries/e-wed/picks'))[0].body).toEqual({ slotId: 's1', index: 0, recipeId: 'r2' })
    expect(screen.queryByRole('heading', { name: 'Swap once · this night only' })).not.toBeInTheDocument()
  })

  it('searching swaps from the recipes only', async () => {
    mockApi()
    renderMeals()
    fireEvent.click(await screen.findByRole('button', { name: 'Swap Bok choy with garlic once' }))
    await screen.findByRole('region', { name: 'Recently viewed' })
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'rice' } })
    fireEvent.submit(screen.getByRole('search'))
    await waitFor(() => expect(sent((c) => c.url.includes('/api/cookbook/browse') && c.url.includes('q=rice')).length).toBeGreaterThan(0))
    const browse = sent((c) => c.url.includes('/api/cookbook/browse') && c.url.includes('q=rice'))[0]
    expect(browse.url).toContain('set=recipes')
    expect(screen.queryByRole('button', { name: /without a recipe/ })).not.toBeInTheDocument()
  })
})
