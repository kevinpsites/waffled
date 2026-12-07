// The Plan week / month redesign: white dinner cards with their picks, the today marker and
// Start cooking, past nights' Cooked / Mark cooked, tinted no-cooking nights, collapsed empty
// rows, the Grocery list button, Reroll unlocked, the month's pick lines and the phone list.
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation, useParams } from 'react-router'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Meals } from './Meals'
import { TopbarSlotProvider } from './topbar-slot'

// Wednesday 9 Dec 2026; a Sunday household's week is Sun 6 to Sat 12.
const TODAY = new Date(2026, 11, 9, 12, 0, 0)

function dish(recipeId: string, title: string, source: 'recipe' | 'fixed' | 'pick', extra: Record<string, unknown> = {}) {
  return { recipeId, title, emoji: '🍽️', imageUrl: null, course: 'main', role: 'main', source, slotId: null, pickIndex: null, locked: false, ...extra }
}

function recipeNight(id: string, date: string, title: string, status = 'planned', mealType = 'dinner') {
  return {
    id, date, mealType, title: null, kind: 'recipe', detail: null, status,
    recipeId: `r-${id}`, mealId: null, cook: null, meal: null,
    recipe: { title, emoji: '🌮', category: null, prepTimeMinutes: 10, cookTimeMinutes: 20, servings: 4, imageUrl: null },
    dishes: [dish(`r-${id}`, title, 'recipe')],
  }
}

function mealNight(id: string, date: string, name: string, fixed: string[], pick: { title: string; locked: boolean }) {
  return {
    id, date, mealType: 'dinner', title: null, kind: 'meal', detail: null, status: 'planned',
    recipeId: null, mealId: `m-${id}`, cook: null, recipe: null,
    meal: { id: `m-${id}`, name, servings: 4, recipes: [] },
    dishes: [
      ...fixed.map((t, i) => dish(`f-${id}-${i}`, t, 'fixed', { role: i === 0 ? 'main' : 'side', course: i === 0 ? 'main' : 'side' })),
      dish(`p-${id}`, pick.title, 'pick', { role: 'side', course: 'side', slotId: `slot-${id}`, pickIndex: 0, locked: pick.locked }),
    ],
  }
}

function placeholder(id: string, date: string, kind: string, title: string, detail: string | null) {
  return { id, date, mealType: 'dinner', title, kind, detail, status: 'planned', recipeId: null, mealId: null, cook: null, recipe: null, meal: null, dishes: [] }
}

const WEEK = [
  placeholder('e-sun', '2026-12-06', 'eating_out', 'Eating out', 'The Thai place downtown'),
  recipeNight('e-mon', '2026-12-07', 'Birria tacos', 'cooked'),
  recipeNight('e-tue', '2026-12-08', 'Weeknight pasta'),
  mealNight('e-wed', '2026-12-09', 'Honey Walnut Shrimp night', ['Shrimp', 'White rice'], { title: 'Bok choy with garlic', locked: false }),
  placeholder('e-thu', '2026-12-10', 'leftovers', 'Leftovers', 'From Mon dinner'),
  mealNight('e-fri', '2026-12-11', 'Tikka masala night', ['Tikka masala', 'Naan'], { title: 'Roasted cauliflower', locked: true }),
  recipeNight('e-thu-lunch', '2026-12-10', 'Sandwiches', 'planned', 'lunch'),
]

type Call = { url: string; method: string; body: unknown }
let calls: Call[] = []

function mockApi(opts: { entries?: unknown[]; grocery?: unknown } = {}) {
  calls = []
  globalThis.fetch = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const u = String(url)
    const method = init?.method ?? 'GET'
    calls.push({ url: u, method, body: init?.body ? JSON.parse(init.body) : null })
    if (u.includes('/api/meals/week')) {
      const body: Record<string, unknown> = { start: '', entries: opts.entries ?? WEEK }
      if (u.includes('grocery=1') && opts.grocery !== undefined) body.grocery = opts.grocery
      return { ok: true, json: async () => body }
    }
    if (u.includes('/reroll') || u.includes('/picks') || u.includes('/cooked')) {
      return { ok: true, json: async () => ({ entry: null, cooks: [], rerolled: 1 }) }
    }
    if (u.includes('/api/meals/plan') && method === 'DELETE') return { ok: true, status: 204, json: async () => ({}) }
    if (/\/api\/meals(\?|$)/.test(u)) return { ok: true, json: async () => ({ meals: [] }) }
    if (u.includes('/api/recipes')) return { ok: true, json: async () => ({ recipes: [] }) }
    return { ok: false, status: 404, json: async () => ({}) }
  }) as unknown as typeof fetch
}

function Probe({ label }: { label: string }) {
  const { id } = useParams()
  const week = (useLocation().state as { groceryWeek?: string } | null)?.groceryWeek
  return <div>{`${label}:${id ?? week ?? ''}`}</div>
}

function renderMeals() {
  return render(
    <MemoryRouter initialEntries={['/meals']}>
      <TopbarSlotProvider>
        <Routes>
          <Route path="/meals" element={<Meals />} />
          <Route path="/meals/meal/:id/cook" element={<Probe label="COOK MEAL" />} />
          <Route path="/meals/recipe/:id/cook" element={<Probe label="COOK RECIPE" />} />
          <Route path="/meals/build/:id" element={<Probe label="BUILDER" />} />
          <Route path="/lists" element={<Probe label="LISTS" />} />
        </Routes>
      </TopbarSlotProvider>
    </MemoryRouter>,
  )
}

const sent = (pred: (c: Call) => boolean) => calls.filter(pred)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(TODAY)
})
afterEach(() => {
  vi.useRealTimers()
  // @ts-expect-error test-only cleanup of the phone-width stub
  delete window.matchMedia
})

describe('Plan week — header', () => {
  it('shows the Grocery list button with the week’s count and opens Lists', async () => {
    mockApi({ grocery: { weekStart: '2026-12-06', toBuy: 14 } })
    renderMeals()
    const btn = await screen.findByRole('button', { name: /Grocery list · 14/ })
    expect(sent((c) => c.url.includes('/api/meals/week') && c.url.includes('grocery=1')).length).toBeGreaterThan(0)
    fireEvent.click(btn)
    // ...on the week the count belongs to.
    expect(await screen.findByText('LISTS:2026-12-06')).toBeInTheDocument()
  })

  it('hides the Grocery list button when the Lists module is off', async () => {
    mockApi({ grocery: null })
    renderMeals()
    await screen.findByRole('button', { name: /Dinner: Honey Walnut Shrimp night/ })
    expect(screen.queryByRole('button', { name: /Grocery list/ })).not.toBeInTheDocument()
  })

  it('drops Explore recipes and puts Reroll unlocked beside Plan my week', async () => {
    mockApi()
    renderMeals()
    await screen.findByRole('button', { name: /Dinner: Honey Walnut Shrimp night/ })
    expect(screen.queryByText('Explore recipes')).not.toBeInTheDocument()
    expect(screen.getByText('Plan my week')).toBeInTheDocument()
    expect(screen.getByText('This week')).toBeInTheDocument()
  })

  it('Reroll unlocked reshuffles from today on, never the nights already behind us', async () => {
    mockApi()
    renderMeals()
    fireEvent.click(await screen.findByRole('button', { name: 'Reroll unlocked' }))
    await waitFor(() => expect(sent((c) => c.url.includes('/api/meals/plan/reroll')).length).toBe(1))
    expect(sent((c) => c.url.includes('/api/meals/plan/reroll'))[0]).toMatchObject({ method: 'POST', body: { start: '2026-12-09', days: 4 } })
  })

  it('sums up the week: dinners left to cook and open nights', async () => {
    mockApi()
    renderMeals()
    expect(await screen.findByText(/2 dinners to cook · 1 open night/)).toBeInTheDocument()
    expect(screen.getByText('Dec 6 to 12')).toBeInTheDocument()
  })
})

describe('Plan week — dinner cells', () => {
  it('marks today on its day header and outlines today’s dinner with Start cooking', async () => {
    mockApi()
    renderMeals()
    const today = await screen.findByRole('button', { name: /Dinner: Honey Walnut Shrimp night/ })
    expect(today).toHaveClass('is-today')
    expect(document.querySelector('.meals-dow.is-today .dow')?.textContent).toBe('Wed')
    expect(within(document.querySelector('.meals-dow.is-today') as HTMLElement).getByText('Today')).toBeInTheDocument()

    // The view's one coral action.
    const start = within(today).getByRole('button', { name: /Start cooking/ })
    expect(start).toHaveClass('btn', 'btn-primary')
    expect(document.querySelectorAll('.btn-primary')).toHaveLength(1)
    fireEvent.click(start)
    expect(await screen.findByText('COOK MEAL:m-e-wed')).toBeInTheDocument()
  })

  it('lists a meal’s fixed dishes and its shuffled pick with reroll and lock', async () => {
    mockApi()
    renderMeals()
    const card = await screen.findByRole('button', { name: /Dinner: Honey Walnut Shrimp night/ })
    expect(within(card).getByText('Shrimp · White rice')).toBeInTheDocument()
    const box = within(card).getByRole('group', { name: /This week’s side/ })
    expect(within(box).getByText('Bok choy with garlic')).toBeInTheDocument()

    fireEvent.click(within(box).getByRole('button', { name: 'Reroll Bok choy with garlic' }))
    await waitFor(() => expect(sent((c) => c.url.includes('/entries/e-wed/reroll')).length).toBe(1))
    expect(sent((c) => c.url.includes('/entries/e-wed/reroll'))[0].body).toEqual({ slotId: 'slot-e-wed', index: 0 })

    fireEvent.click(within(box).getByRole('button', { name: 'Lock Bok choy with garlic' }))
    await waitFor(() => expect(sent((c) => c.url.includes('/entries/e-wed/picks')).length).toBe(1))
    expect(sent((c) => c.url.includes('/entries/e-wed/picks'))[0]).toMatchObject({ method: 'PATCH', body: { slotId: 'slot-e-wed', index: 0, locked: true } })
  })

  it('shows a locked pick as Locked, with unlock instead of reroll', async () => {
    mockApi()
    renderMeals()
    const card = await screen.findByRole('button', { name: /Dinner: Tikka masala night/ })
    const box = within(card).getByRole('group', { name: /This week’s side/ })
    expect(within(box).getByText('Locked')).toBeInTheDocument()
    expect(within(box).queryByRole('button', { name: /Reroll/ })).not.toBeInTheDocument()
    fireEvent.click(within(box).getByRole('button', { name: 'Unlock Roasted cauliflower' }))
    await waitFor(() => expect(sent((c) => c.url.includes('/entries/e-fri/picks')).length).toBe(1))
    expect(sent((c) => c.url.includes('/entries/e-fri/picks'))[0].body).toEqual({ slotId: 'slot-e-fri', index: 0, locked: false })
  })

  it('a recipe night names its dish once', async () => {
    mockApi()
    renderMeals()
    const card = await screen.findByRole('button', { name: /Dinner: Weeknight pasta/ })
    expect(within(card).getAllByText('Weeknight pasta')).toHaveLength(1)
  })

  it('a past night shows Cooked, or offers Mark cooked logged on the night’s own date', async () => {
    mockApi()
    renderMeals()
    const cooked = await screen.findByRole('button', { name: /Dinner: Birria tacos/ })
    expect(within(cooked).getByText('Cooked')).toBeInTheDocument()
    expect(within(cooked).queryByRole('button', { name: /Mark cooked/ })).not.toBeInTheDocument()

    const tue = screen.getByRole('button', { name: /Dinner: Weeknight pasta/ })
    const mark = within(tue).getByRole('button', { name: /Mark cooked/ })
    expect(mark).not.toHaveClass('btn-primary')
    fireEvent.click(mark)
    const sheet = await screen.findByRole('dialog', { name: 'Mark cooked' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(sent((c) => c.url.includes('/api/meals/entries/e-tue/cooked')).length).toBe(1))
    const body = sent((c) => c.url.includes('/api/meals/entries/e-tue/cooked'))[0].body as { date?: string }
    expect(body.date).toBe('2026-12-08')
    // A planned night is never logged through the recipe's own cook route.
    expect(sent((c) => /\/api\/recipes\/[^/]+\/cooked/.test(c.url))).toHaveLength(0)
  })

  it('past nights hide reroll and lock; nothing left to shuffle there', async () => {
    mockApi({
      entries: [mealNight('e-mon', '2026-12-07', 'Pot roast Sunday', ['Pot roast'], { title: 'Green beans', locked: false })],
    })
    renderMeals()
    const card = await screen.findByRole('button', { name: /Dinner: Pot roast Sunday/ })
    expect(within(card).getByText('Green beans')).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: /Reroll|Lock/ })).not.toBeInTheDocument()
  })

  it('draws leftovers and eating out as tinted cells with their detail line', async () => {
    mockApi()
    renderMeals()
    const left = await screen.findByRole('button', { name: /Dinner: Leftovers/ })
    expect(left).toHaveClass('pg-kind')
    expect(within(left).getByText('From Mon dinner')).toBeInTheDocument()
    const out = screen.getByRole('button', { name: /Dinner: Eating out/ })
    expect(within(out).getByText('The Thai place downtown')).toBeInTheDocument()
  })

  it('removes a card from its ⋯ menu', async () => {
    mockApi()
    renderMeals()
    fireEvent.click(await screen.findByRole('button', { name: 'More for Honey Walnut Shrimp night' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }))
    await waitFor(() => expect(sent((c) => c.method === 'DELETE' && c.url.includes('date=2026-12-09&mealType=dinner')).length).toBe(1))
  })
})

describe('Plan week — drag-to-swap', () => {
  // Drag a press from `from` and drop it on Saturday's open dinner.
  async function dragFrom(from: HTMLElement) {
    const target = document.querySelector('[data-slot="2026-12-12|dinner"]') as HTMLElement
    const had = document.elementFromPoint
    document.elementFromPoint = () => target
    // jsdom has no PointerEvent; a MouseEvent of the pointer type carries the coordinates.
    const at = (type: string, x: number) => new MouseEvent(type, { bubbles: true, clientX: x, clientY: x })
    act(() => {
      from.dispatchEvent(at('pointerdown', 10))
      window.dispatchEvent(at('pointermove', 80))
      window.dispatchEvent(at('pointerup', 80))
    })
    document.elementFromPoint = had
  }

  it('moves a card dropped on an open slot', async () => {
    mockApi()
    renderMeals()
    const card = await screen.findByRole('button', { name: /Dinner: Weeknight pasta/ })
    await dragFrom(within(card).getByText('Weeknight pasta'))
    await waitFor(() => expect(sent((c) => c.method === 'POST' && c.url.endsWith('/api/meals/plan')).length).toBe(1))
    expect(sent((c) => c.method === 'POST' && c.url.endsWith('/api/meals/plan'))[0].body).toMatchObject({ date: '2026-12-12', mealType: 'dinner', recipeId: 'r-e-tue' })
  })

  it('a press that starts on a card’s own button never turns into a drag', async () => {
    mockApi()
    renderMeals()
    const card = await screen.findByRole('button', { name: /Dinner: Honey Walnut Shrimp night/ })
    await dragFrom(within(card).getByRole('button', { name: /Start cooking/ }))
    await new Promise((r) => setTimeout(r, 20))
    expect(sent((c) => c.url.endsWith('/api/meals/plan'))).toHaveLength(0)
  })
})

describe('Plan week — smaller meals', () => {
  it('a lunch planned today adds no second Start cooking, and a past one offers no Mark cooked', async () => {
    mockApi({
      entries: [
        ...WEEK,
        recipeNight('e-wed-lunch', '2026-12-09', 'Grilled cheese', 'planned', 'lunch'),
        recipeNight('e-tue-lunch', '2026-12-08', 'Tomato soup', 'planned', 'lunch'),
        recipeNight('e-mon-lunch', '2026-12-07', 'Club sandwich', 'cooked', 'lunch'),
      ],
    })
    renderMeals()
    const today = await screen.findByRole('button', { name: /Lunch: Grilled cheese/ })
    expect(within(today).queryByRole('button', { name: /Start cooking/ })).not.toBeInTheDocument()
    expect(document.querySelectorAll('.btn-primary')).toHaveLength(1)
    const past = screen.getByRole('button', { name: /Lunch: Tomato soup/ })
    expect(within(past).queryByRole('button', { name: /Mark cooked/ })).not.toBeInTheDocument()
    expect(within(screen.getByRole('button', { name: /Lunch: Club sandwich/ })).getByText('Cooked')).toBeInTheDocument()
  })
})

describe('Plan week — rows', () => {
  it('uses horizontal eyebrow row labels and collapses an empty row to a strip of +', async () => {
    mockApi()
    renderMeals()
    await screen.findByRole('button', { name: /Dinner: Honey Walnut Shrimp night/ })
    // Breakfast and Snack are empty this week: a thin strip, still one + per day.
    const strip = document.querySelector('.meals-strip[data-meal="breakfast"]') as HTMLElement
    expect(strip).not.toBeNull()
    expect(within(strip).getAllByRole('button', { name: /^Add breakfast for / })).toHaveLength(7)
    expect(document.querySelector('.meals-strip[data-meal="snack"]')).not.toBeNull()
    // Lunch has Sandwiches, so it keeps its full-height cells; Dinner never collapses.
    expect(document.querySelector('.meals-strip[data-meal="lunch"]')).toBeNull()
    expect(document.querySelector('.meals-strip[data-meal="dinner"]')).toBeNull()
    expect(document.querySelector('.meals-rowlabel.eyebrow')).not.toBeNull()
  })
})

describe('Plan month', () => {
  it('shows Cooked on past cooked days, each meal night’s pick with its lock, and muted no-cooking lines', async () => {
    mockApi()
    renderMeals()
    await screen.findByRole('button', { name: /Dinner: Honey Walnut Shrimp night/ })
    fireEvent.click(screen.getByRole('button', { name: 'Month' }))
    await waitFor(() => expect(sent((c) => c.url.includes('days=42')).length).toBeGreaterThan(0))

    const mon = await waitFor(() => {
      const el = document.querySelector('.mm-cell[data-slot="2026-12-07|dinner"]') as HTMLElement
      expect(el).not.toBeNull()
      return el
    })
    expect(within(mon).getByText('Cooked')).toBeInTheDocument()

    const wed = document.querySelector('.mm-cell[data-slot="2026-12-09|dinner"]') as HTMLElement
    expect(within(wed).getByText('Side: Bok choy with garlic')).toBeInTheDocument()
    expect(within(wed).queryByLabelText('Locked')).not.toBeInTheDocument()

    const fri = document.querySelector('.mm-cell[data-slot="2026-12-11|dinner"]') as HTMLElement
    expect(within(fri).getByText('Side: Roasted cauliflower')).toBeInTheDocument()
    expect(within(fri).getByLabelText('Locked')).toBeInTheDocument()

    const thu = document.querySelector('.mm-cell[data-slot="2026-12-10|dinner"]') as HTMLElement
    expect(thu.querySelector('.mm-meal')).toHaveClass('mm-kind')
    expect(within(thu).getByText('Leftovers')).toBeInTheDocument()
    expect(screen.getByText('Dinners only')).toBeInTheDocument()
  })
})

describe('Plan week — phone widths', () => {
  function phone() {
    window.matchMedia = ((q: string) => ({
      matches: q.includes('max-width'),
      media: q,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia
  }

  it('lists one card per day, dinners only by default, with a Dinner / All meals switch', async () => {
    phone()
    mockApi()
    renderMeals()
    const days = await waitFor(() => {
      const els = document.querySelectorAll('.pg-daycard')
      expect(els).toHaveLength(7)
      return els
    })
    expect(document.querySelector('.meals-grid')).toBeNull()
    const sw = screen.getByRole('group', { name: 'Dinner or all meals' })
    expect(within(sw).getByRole('button', { name: 'Dinner' })).toHaveAttribute('aria-pressed', 'true')
    // Dinners only: Thursday's lunch stays out of the list.
    expect(screen.queryByText('Sandwiches')).not.toBeInTheDocument()
    expect(within(days[3] as HTMLElement).getByRole('button', { name: /Start cooking/ })).toBeInTheDocument()
    expect(within(days[6] as HTMLElement).getByRole('button', { name: /^Add dinner for Sat 12/ })).toBeInTheDocument()

    fireEvent.click(within(sw).getByRole('button', { name: 'All meals' }))
    expect(await screen.findByText('Sandwiches')).toBeInTheDocument()
  })
})
