// The simpler Plan header: no "Plan" title, the date range jumps back to this week, Week /
// Month is one menu, Reroll unlocked lives in Plan my week's menu, no help line. The week
// shows Dinner plus only the meal rows that week uses; a day header adds the others.
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Meals } from './Meals'
import { TopbarSlotProvider } from './topbar-slot'
import { home, stubFetch, type Call } from './cookbook.fixtures'

// Wednesday 9 Dec 2026; a Sunday household's week is Sun 6 to Sat 12.
const TODAY = new Date(2026, 11, 9, 12, 0, 0)

function night(id: string, date: string, title: string, mealType = 'dinner', extra: Record<string, unknown> = {}) {
  return {
    id, date, mealType, title: null, kind: 'recipe', detail: null, status: 'planned',
    recipeId: `r-${id}`, mealId: null, cook: null, meal: null,
    recipe: { title, emoji: '🌮', category: null, prepTimeMinutes: 10, cookTimeMinutes: 20, servings: 4, imageUrl: null },
    dishes: [{ recipeId: `r-${id}`, title, emoji: '🌮', imageUrl: null, course: 'main', role: 'main', source: 'recipe', slotId: null, pickIndex: null, locked: false }],
    ...extra,
  }
}
function withPick(id: string, date: string, title: string, locked: boolean) {
  const n = night(id, date, title)
  return {
    ...n, kind: 'meal', recipeId: null, mealId: `m-${id}`, recipe: null,
    meal: { id: `m-${id}`, name: title, servings: 4, recipes: [] },
    dishes: [{ recipeId: 'p1', title: 'Bok choy', emoji: '🥬', imageUrl: null, course: 'side', role: 'side', source: 'pick', slotId: 's1', pickIndex: 0, locked }],
  }
}

// Lunch is used on Thursday; breakfast and snack are not used this week.
const WEEK = [
  night('e-tue', '2026-12-08', 'Weeknight pasta'),
  withPick('e-wed', '2026-12-09', 'Shrimp night', false),
  night('e-thu-lunch', '2026-12-10', 'Sandwiches', 'lunch'),
]

let calls: Call[] = []
function mockApi(entries: unknown[] = WEEK) {
  calls = stubFetch([
    [(u, m) => m === 'GET' && u.includes('/api/meals/week'), (u) => ({ start: '', entries: u.includes('start=2026-12-06') || u.includes('days=42') ? entries : [] })],
    [(u, m) => m === 'GET' && u.includes('/api/cookbook/home'), () => home()],
    [(u, m) => m === 'GET' && /\/api\/meals(\?|$)/.test(u), () => ({ meals: [] })],
    [(u, m) => m === 'GET' && u.startsWith('/api/recipes'), () => ({ recipes: [] })],
  ])
}
const sent = (pred: (c: Call) => boolean) => calls.filter(pred)

function renderMeals() {
  return render(
    <MemoryRouter initialEntries={['/meals']}>
      <TopbarSlotProvider>
        <Meals />
      </TopbarSlotProvider>
    </MemoryRouter>,
  )
}

const ready = () => screen.findByRole('button', { name: /Dinner: Weeknight pasta/ })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(TODAY)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('Plan header', () => {
  it('has no Plan title, no This week pill, no All meals / Dinners switch and no help line', async () => {
    mockApi()
    renderMeals()
    await ready()
    expect(screen.queryByRole('heading', { level: 1, name: 'Plan' })).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Plan or Cookbook' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'This week' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Dinner or all meals' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Tap a meal to open it/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reroll unlocked' })).not.toBeInTheDocument()
  })

  it('reads the week’s summary without the meals-shown suffix', async () => {
    mockApi()
    renderMeals()
    await ready()
    expect(screen.getByText('1 dinner to cook · 3 open nights')).toBeInTheDocument()
  })

  it('on this week the range is plain text; off it, the range is a button back to this week', async () => {
    mockApi()
    renderMeals()
    await ready()
    expect(screen.getByRole('heading', { level: 2, name: 'Dec 6 to 12' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Back to this week/ })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Next week' }))
    const back = await screen.findByRole('button', { name: 'Dec 13 to 19 · Back to this week' })
    fireEvent.click(back)
    expect(await screen.findByRole('button', { name: /Dinner: Weeknight pasta/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Back to this week/ })).not.toBeInTheDocument()
  })

  it('switches Week and Month from one menu beside the date', async () => {
    mockApi()
    renderMeals()
    await ready()
    expect(screen.queryByRole('group', { name: 'Week or month' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'View: Week' }))
    fireEvent.click(within(screen.getByRole('menu', { name: 'View' })).getByRole('menuitemradio', { name: 'Month' }))
    await waitFor(() => expect(document.querySelector('.meals-month')).not.toBeNull())
    expect(screen.getByRole('button', { name: 'View: Month' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'December 2026' })).toBeInTheDocument()
  })
})

describe('Plan my week ▾ — Reroll unlocked', () => {
  it('Plan my week still opens the planner', async () => {
    mockApi()
    renderMeals()
    await ready()
    expect(screen.getByRole('button', { name: /^Plan my week$/ })).toBeInTheDocument()
  })

  it('rerolls the unlocked picks from today on through the menu', async () => {
    mockApi()
    renderMeals()
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'More planning options' }))
    fireEvent.click(within(screen.getByRole('menu', { name: 'More planning options' })).getByRole('menuitem', { name: /Reroll unlocked picks/ }))
    await waitFor(() => expect(sent((c) => c.url.includes('/api/meals/plan/reroll')).length).toBe(1))
    expect(sent((c) => c.url.includes('/api/meals/plan/reroll'))[0].body).toEqual({ start: '2026-12-09', days: 4 })
  })

  it('is off, with the reason, when nothing is left to reroll', async () => {
    mockApi([night('e-tue', '2026-12-08', 'Weeknight pasta'), withPick('e-wed', '2026-12-09', 'Shrimp night', true)])
    renderMeals()
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'More planning options' }))
    const item = within(screen.getByRole('menu', { name: 'More planning options' })).getByRole('menuitem', { name: /Reroll unlocked picks/ })
    expect(item).toBeDisabled()
    expect(item).toHaveTextContent('No unlocked picks left this week')
  })
})

describe('Plan week rows', () => {
  it('shows Dinner plus only the meal rows the week uses', async () => {
    mockApi()
    renderMeals()
    await ready()
    const rows = [...document.querySelectorAll('.meals-row')].map((r) => r.getAttribute('data-meal'))
    expect(rows).toEqual(['lunch', 'dinner'])
    expect(screen.queryByRole('button', { name: /^Add breakfast for / })).not.toBeInTheDocument()
  })

  it('an empty week still shows Dinner', async () => {
    mockApi([])
    renderMeals()
    await screen.findAllByRole('button', { name: /^Add dinner for / })
    expect([...document.querySelectorAll('.meals-row')].map((r) => r.getAttribute('data-meal'))).toEqual(['dinner'])
  })

  it('the day header’s ＋ names what it adds when hovered', async () => {
    mockApi([])
    renderMeals()
    const add = await screen.findByRole('button', { name: 'Add a meal on Thu 10' })
    expect(add).toHaveAttribute('title', 'Add breakfast, lunch or snack')
  })

  it('offers the rows the week doesn’t show, under the grid', async () => {
    mockApi()
    renderMeals()
    await ready()
    const bar = screen.getByRole('group', { name: 'Add a row' })
    expect(within(bar).getAllByRole('button').map((b) => b.textContent)).toEqual(['＋ Breakfast', '＋ Snack'])
  })

  it('adding a row shows it empty to fill, for the week on screen only', async () => {
    mockApi()
    renderMeals()
    await ready()
    fireEvent.click(within(screen.getByRole('group', { name: 'Add a row' })).getByRole('button', { name: '＋ Breakfast' }))
    const rows = () => [...document.querySelectorAll('.meals-row')].map((r) => r.getAttribute('data-meal'))
    expect(rows()).toEqual(['breakfast', 'lunch', 'dinner'])
    fireEvent.click(screen.getByRole('button', { name: 'Add breakfast for Thu 10' }))
    expect(await screen.findByRole('heading', { name: 'Add a breakfast · Thu Dec 10' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Back to Plan/ }))
    await screen.findByRole('button', { name: 'Add breakfast for Thu 10' })
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }))
    await waitFor(() => expect(rows()).toEqual(['dinner']))
  })

  it('adds a breakfast, lunch or snack from the day header', async () => {
    mockApi()
    renderMeals()
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'Add a meal on Thu 10' }))
    const menu = screen.getByRole('menu', { name: 'Add a meal on Thu 10' })
    // Thursday already has lunch, so the menu offers the other two.
    expect(within(menu).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Add breakfast', 'Add snack'])
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Add snack' }))
    expect(await screen.findByRole('heading', { name: 'Add a snack · Thu Dec 10' })).toBeInTheDocument()
  })
})
