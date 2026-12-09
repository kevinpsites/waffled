import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { PlanWeek } from './PlanWeek'
import { TopbarSlotProvider } from '../topbar-slot'
import { home, mealCard, recipeCard, row } from '../cookbook.fixtures'

// The manual pick is the Plan's Cookbook picker; these are the shelves it shows.
const HOME = home({
  rows: [
    row({ key: 'recently_viewed', title: 'Recently viewed', items: [recipeCard({ id: 'r1', title: 'Honey walnut shrimp', emoji: '🍤', totalMinutes: 25 })], count: 1 }),
    row({ key: 'meals', kind: 'meals', title: 'Your meals', items: [mealCard({ id: 'm1', title: 'BBQ Sunday', totalMinutes: 90 })], count: 1 }),
  ],
})

// Build a Sunday-based week of Date objects, matching the grid window PlanWeek expects.
function weekFrom(sunday: Date): Date[] {
  const out: Date[] = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(sunday)
    d.setDate(sunday.getDate() + i)
    out.push(d)
  }
  return out
}

// Capture every plan-week request body; everything else returns empty data so the
// persons/recipes hooks resolve.
function mockApi(planned: unknown[]) {
  globalThis.fetch = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const u = String(url)
    if (u.includes('/api/meals/plan-week') && init?.method === 'POST') {
      planned.push(JSON.parse(init.body!))
      return { ok: true, json: async () => ({ start: '', mealType: 'dinner', suggestions: [], via: 'test' }) }
    }
    return { ok: true, json: async () => ({ persons: [], recipes: [] }) }
  }) as unknown as typeof fetch
}

function renderPlanWeek() {
  const sunday = new Date(2026, 5, 7) // Sun Jun 7 2026 (local)
  return render(
    <TopbarSlotProvider>
      <PlanWeek startStr="2026-06-07" days={weekFrom(sunday)} onClose={() => {}} onApplied={() => {}} />
    </TopbarSlotProvider>
  )
}

describe('PlanWeek — Try New Recipe steering', () => {
  it('renders the "try something new" toggle and a "want to try" input', async () => {
    mockApi([])
    renderPlanWeek()
    // The toggle is now the shared .toggle pill (role="switch").
    expect(await screen.findByRole('switch', { name: /try something new/i })).toBeInTheDocument()
    expect(screen.getByText(/cuisines or dishes to try/i)).toBeInTheDocument()
    expect(screen.getByPlaceholderText(/thai green curry/i)).toBeInTheDocument()
  })

  it('passes trySomethingNew + wantToTry through to api.planWeek', async () => {
    const planned: unknown[] = []
    mockApi(planned)
    renderPlanWeek()

    // Toggle "try something new" (shared .toggle pill).
    fireEvent.click(await screen.findByText(/try something new this week/i))

    // Add a specific dish to try (chip input mirrors "Use up first").
    const input = screen.getByPlaceholderText(/thai green curry/i)
    fireEvent.change(input, { target: { value: 'Shakshuka' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByText('Shakshuka')).toBeInTheDocument()

    // Kick off the draft.
    fireEvent.click(screen.getByRole('button', { name: /plan my week/i }))

    await waitFor(() => expect(planned).toHaveLength(1))
    expect(planned[0]).toMatchObject({ trySomethingNew: true, wantToTry: ['Shakshuka'] })
  })
})

describe('PlanWeek — tapping a suggested new recipe', () => {
  function mockApiWithSuggestion() {
    globalThis.fetch = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      const u = String(url)
      if (u.includes('/api/meals/plan-week') && init?.method === 'POST') {
        return {
          ok: true,
          json: async () => ({
            start: '', mealType: 'dinner', via: 'test',
            // recipeId:null → a brand-new dish not in the library.
            suggestions: [{ date: '2026-06-08', mealType: 'dinner', title: 'Thai Green Curry', recipeId: null, emoji: '🍛', minutes: 30, servings: 4, note: 'Something new' }],
          }),
        }
      }
      return { ok: true, json: async () => ({ persons: [], recipes: [] }) }
    }) as unknown as typeof fetch
  }

  it('opens the "new recipe" info modal with a web-search link, not the recipe picker', async () => {
    mockApiWithSuggestion()
    renderPlanWeek()
    fireEvent.click(await screen.findByRole('button', { name: /plan my week/i }))

    // Tap the drafted card's title.
    fireEvent.click(await screen.findByText('Thai Green Curry'))

    // The info sheet explains it's new — not the "Choose a recipe" picker.
    expect(await screen.findByText(/isn.t in your library/i)).toBeInTheDocument()
    expect(screen.queryByText(/choose a recipe ·/i)).not.toBeInTheDocument()

    const link = screen.getByRole('link', { name: /search the web/i })
    expect(link.getAttribute('href')).toContain('google.com/search')
    expect(link.getAttribute('href')).toContain(encodeURIComponent('Thai Green Curry recipe'))
  })
})

describe('PlanWeek — choosing a saved meal yourself', () => {
  const PLATE = {
    id: 'm1', name: 'BBQ Sunday', servings: 6, isSaved: true, createdBy: null, createdAt: '2026-07-01T00:00:00.000Z',
    recipeCount: 2, emojis: ['🍗', '🥔'], totalMinutes: 90, onHand: null, toBuy: 0, toBuyNames: [], recipes: [],
  }
  const calls: { method: string; url: string; body: unknown }[] = []

  function mockApiWithPlate() {
    calls.length = 0
    globalThis.fetch = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      const u = String(url)
      const method = init?.method ?? 'GET'
      calls.push({ method, url: u, body: init?.body ? JSON.parse(init.body) : null })
      if (u.includes('/api/meals/plan-week') && method === 'POST') {
        return {
          ok: true,
          json: async () => ({
            start: '', mealType: 'dinner', via: 'test',
            suggestions: [{ date: '2026-06-08', mealType: 'dinner', title: 'Tacos', recipeId: 'r9', emoji: '🌮', minutes: 20, servings: 4, note: null }],
          }),
        }
      }
      if (u.includes('/api/cookbook/home')) return { ok: true, json: async () => HOME }
      if (method === 'GET' && /\/api\/meals(\?|$)/.test(u)) return { ok: true, json: async () => ({ meals: [PLATE] }) }
      if (u.includes('/api/meals/m1/schedule')) {
        return { ok: true, json: async () => ({ entry: { id: 'e1', date: '2026-06-08', mealType: 'dinner', mealId: 'm1-copy' }, meal: PLATE }) }
      }
      return { ok: true, json: async () => ({ persons: [], recipes: [] }) }
    }) as unknown as typeof fetch
  }

  async function openMondayPick(onApply?: (cards: unknown[]) => void) {
    const sunday = new Date(2026, 5, 7)
    render(
      <MemoryRouter>
        <TopbarSlotProvider>
          <PlanWeek startStr="2026-06-07" days={weekFrom(sunday)} onClose={() => {}} onApplied={() => {}} onApply={onApply} />
        </TopbarSlotProvider>
      </MemoryRouter>
    )
    fireEvent.click(await screen.findByRole('button', { name: /plan my week/i }))
    await screen.findByText('Tacos')
    fireEvent.click(screen.getByTitle(/choose a recipe or meal yourself/i))
    await screen.findByRole('region', { name: 'Recently viewed' })
  }

  async function pickPlateForMonday(onApply?: (cards: unknown[]) => void) {
    await openMondayPick(onApply)
    fireEvent.click(within(screen.getByRole('region', { name: 'Your meals' })).getByRole('button', { name: /BBQ Sunday/ }))
    await waitFor(() => expect(screen.queryByText('Tacos')).not.toBeInTheDocument())
    expect(screen.getByText('BBQ Sunday')).toBeInTheDocument()
  }

  const extras = () => within(screen.getByRole('group', { name: 'Other ways to fill this night' }))
  const slotWrites = () => calls.filter((c) => c.url.endsWith('/api/meals/plan') && c.method === 'POST')

  it('opens the Plan’s Cookbook picker for the night, and a recipe card replaces the draft', async () => {
    mockApiWithPlate()
    await openMondayPick()
    expect(screen.getByRole('heading', { name: 'Change dinner · Mon Jun 8' })).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('region', { name: 'Recently viewed' })).getByRole('button', { name: /Honey walnut shrimp/ }))
    await waitFor(() => expect(screen.queryByText('Tacos')).not.toBeInTheDocument())
    expect(screen.getByText('Honey walnut shrimp')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /add week & build list/i }))
    await waitFor(() => expect(slotWrites()).toHaveLength(1))
    expect(slotWrites()[0].body).toEqual({ date: '2026-06-08', mealType: 'dinner', recipeId: 'r1' })
  })

  it('plans Eating out with where, and writes its kind and line', async () => {
    mockApiWithPlate()
    await openMondayPick()
    fireEvent.click(extras().getByRole('button', { name: /^Eating out/ }))
    const sheet = await screen.findByRole('dialog', { name: 'Eating out · Mon Jun 8' })
    fireEvent.change(within(sheet).getByLabelText('Where are you eating?'), { target: { value: 'Monk’s Café' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add to plan' }))
    await waitFor(() => expect(screen.queryByText('Tacos')).not.toBeInTheDocument())
    expect(screen.getByText('Monk’s Café')).toBeInTheDocument()
    // A night with no recipe on purpose is not a new dish to go and find.
    expect(screen.queryByText(/new recipe/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('Eating out'))
    expect(screen.queryByText(/isn.t in your library/i)).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Change dinner · Mon Jun 8' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /back to the plan/i }))

    fireEvent.click(screen.getByRole('button', { name: /add week & build list/i }))
    await waitFor(() => expect(slotWrites()).toHaveLength(1))
    expect(slotWrites()[0].body).toEqual({ date: '2026-06-08', mealType: 'dinner', title: 'Eating out', kind: 'eating_out', detail: 'Monk’s Café' })
  })

  it('plans a typed dish as a note, however it reads', async () => {
    mockApiWithPlate()
    const onApply = vi.fn()
    await openMondayPick(onApply)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Takeout Tuesday' } })
    fireEvent.click(screen.getByRole('button', { name: /Plan “Takeout Tuesday” without a recipe/ }))
    await waitFor(() => expect(screen.queryByText('Tacos')).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: /add week & build list/i }))
    await waitFor(() => expect(onApply).toHaveBeenCalled())
    expect(onApply.mock.calls[0][0]).toEqual([expect.objectContaining({ date: '2026-06-08', title: 'Takeout Tuesday', recipeId: null, kind: 'note' })])
  })

  it('offers saved meals in the manual picker and schedules the picked plate on apply', async () => {
    mockApiWithPlate()
    await pickPlateForMonday()
    fireEvent.click(screen.getByRole('button', { name: /add week & build list/i }))
    await waitFor(() => expect(calls.some((c) => c.url.includes('/api/meals/m1/schedule'))).toBe(true))
    const sched = calls.find((c) => c.url.includes('/api/meals/m1/schedule'))!
    expect(sched.body).toMatchObject({ date: '2026-06-08', mealType: 'dinner' })
    // The plate never goes out as a bare title through the slot endpoint.
    expect(calls.some((c) => c.url.endsWith('/api/meals/plan') && c.method === 'POST')).toBe(false)
  })

  it('hands a caller that owns the write a card naming the plate', async () => {
    mockApiWithPlate()
    const onApply = vi.fn()
    await pickPlateForMonday(onApply)
    fireEvent.click(screen.getByRole('button', { name: /add week & build list/i }))
    await waitFor(() => expect(onApply).toHaveBeenCalled())
    expect(onApply.mock.calls[0][0]).toEqual([expect.objectContaining({ date: '2026-06-08', mealId: 'm1', recipeId: null, title: 'BBQ Sunday' })])
  })
})
