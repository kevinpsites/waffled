// Plan my month can hold a saved plate on a night: picked by hand in "choose it yourself", or
// already planned before the month was drafted. A plate is written through the schedule
// endpoint and must survive every edit that moves or replaces the dish on a night.
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { PlanMonth, swapDishes } from './PlanMonth'
import { TopbarSlotProvider } from '../topbar-slot'
import { home, mealCard, recipeCard, row } from '../cookbook.fixtures'

const HOME = home({
  rows: [
    row({ key: 'recently_viewed', title: 'Recently viewed', items: [recipeCard({ id: 'r7', title: 'Lemon Chicken', emoji: '🍋', totalMinutes: 25 })], count: 1 }),
    row({ key: 'meals', kind: 'meals', title: 'Your meals', items: [mealCard({ id: 'm1', title: 'BBQ Sunday', totalMinutes: 90 })], count: 1 }),
  ],
})

const ok = (body: unknown) => ({ ok: true, json: async () => body })

const PLATE = {
  id: 'm1', name: 'BBQ Sunday', servings: 6, isSaved: true, createdBy: null, createdAt: '2026-07-01T00:00:00.000Z',
  recipeCount: 2, emojis: ['🍗', '🥔'], totalMinutes: 90, onHand: null, toBuy: 0, toBuyNames: [], recipes: [],
}
const RECIPE = {
  id: 'r7', title: 'Lemon Chicken', emoji: '🍋', description: null, category: null, tags: null, prepTimeMinutes: null,
  cookTimeMinutes: 25, servings: 4, imageUrl: null, storageKey: null, sourceName: null, isFavorite: false, cookedCount: 0,
  lastCookedAt: null, mealType: null, protein: null, base: null, cuisine: null, effort: null, cookMethod: null,
  flavorProfile: null, dietary: [], vegetables: [], collection: null,
}

type Sent = { method: string; url: string; body: unknown }

function mockApi() {
  const sent: Sent[] = []
  globalThis.fetch = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const u = String(url)
    const method = init?.method ?? 'GET'
    sent.push({ method, url: u, body: init?.body ? JSON.parse(init.body) : null })
    if (u.includes('/api/meals/plan-month')) {
      return ok({
        start: '2026-09-01', mealType: 'dinner', via: 'test',
        // Sep 2 was already planned as a (scheduled, so copied) plate.
        existing: [{ date: '2026-09-02', mealType: 'dinner', title: 'Old BBQ', recipeId: null, mealId: 'copy1', emoji: null, minutes: null, servings: 4, note: null }],
        suggestions: [{ date: '2026-09-09', mealType: 'dinner', title: 'Tacos', recipeId: 'r9', emoji: '🌮', minutes: 20, servings: 4, note: '' }],
      })
    }
    if (u.includes('/api/cookbook/home')) return ok(HOME)
    if (method === 'GET' && /\/api\/meals(\?|$)/.test(u)) return ok({ meals: [PLATE] })
    if (u.includes('/schedule')) return ok({ entry: { id: 'e', date: '', mealType: 'dinner', mealId: 'x' }, meal: PLATE })
    if (u.includes('/api/household')) {
      return ok({ provisioned: true, household: { id: 'h', name: 'Sites', timezone: 'America/Chicago', weekStart: 'sunday' }, person: null, memberships: [], pendingInvites: [] })
    }
    if (u.includes('/api/lists/grocery/rebuild')) return ok({ rebuilt: 1, board: { items: [] } })
    if (u.includes('/api/recipes')) return ok({ recipes: [RECIPE] })
    return ok({ persons: [], recipes: [], entries: [] })
  }) as unknown as typeof fetch
  return sent
}

async function draftMonth() {
  const onApplied = vi.fn()
  render(
    <MemoryRouter>
      <TopbarSlotProvider>
        <PlanMonth monthStart="2026-09-01" onClose={() => {}} onApplied={onApplied} />
      </TopbarSlotProvider>
    </MemoryRouter>
  )
  fireEvent.click(await screen.findByRole('button', { name: /plan my month/i }))
  await screen.findByText('Tacos')
  return onApplied
}

async function chooseFor(date: string) {
  const night = document.querySelector(`[data-night="${date}"]`) as HTMLElement
  fireEvent.click(within(night).getByTitle(/choose a recipe or meal yourself/i))
  return screen.findByRole('region', { name: 'Recently viewed' })
}

const writes = (sent: Sent[]) => sent.filter((s) => s.method === 'POST' && (s.url.endsWith('/api/meals/plan') || s.url.includes('/schedule')))

describe('PlanMonth — saved meals', () => {
  it('offers saved meals in the manual picker and schedules the picked plate', async () => {
    const sent = mockApi()
    const onApplied = await draftMonth()
    await chooseFor('2026-09-09')
    fireEvent.click(within(screen.getByRole('region', { name: 'Your meals' })).getByRole('button', { name: /BBQ Sunday/ }))
    await waitFor(() => expect(screen.queryByText('Tacos')).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: /save month & build list/i }))
    await waitFor(() => expect(onApplied).toHaveBeenCalled())
    expect(writes(sent)).toEqual([expect.objectContaining({ url: expect.stringContaining('/api/meals/m1/schedule'), body: { date: '2026-09-09', mealType: 'dinner' } })])
  })

  it('replacing a planned plate with a recipe writes the recipe, not the old plate', async () => {
    const sent = mockApi()
    const onApplied = await draftMonth()
    fireEvent.click(within(await chooseFor('2026-09-02')).getByRole('button', { name: /Lemon Chicken/ }))

    fireEvent.click(screen.getByRole('button', { name: /save month & build list/i }))
    await waitFor(() => expect(onApplied).toHaveBeenCalled())
    const sep2 = writes(sent).filter((w) => (w.body as { date: string }).date === '2026-09-02')
    expect(sep2).toEqual([expect.objectContaining({ url: expect.stringMatching(/\/api\/meals\/plan$/), body: { date: '2026-09-02', mealType: 'dinner', recipeId: 'r7' } })])
  })
})

describe('PlanMonth — a night with no recipe', () => {
  it('plans Eating out with where, and writes its kind and line', async () => {
    const sent = mockApi()
    const onApplied = await draftMonth()
    await chooseFor('2026-09-09')
    fireEvent.click(within(screen.getByRole('group', { name: 'Other ways to fill this night' })).getByRole('button', { name: /^Eating out/ }))
    const sheet = await screen.findByRole('dialog', { name: /^Eating out · / })
    fireEvent.change(within(sheet).getByLabelText('Where are you eating?'), { target: { value: 'Monk’s Café' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add to plan' }))
    await waitFor(() => expect(screen.queryByText('Tacos')).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: /save month & build list/i }))
    await waitFor(() => expect(onApplied).toHaveBeenCalled())
    const sep9 = writes(sent).filter((w) => (w.body as { date: string }).date === '2026-09-09')
    expect(sep9.map((w) => w.body)).toEqual([{ date: '2026-09-09', mealType: 'dinner', title: 'Eating out', kind: 'eating_out', detail: 'Monk’s Café' }])
  })
})

describe('swapDishes', () => {
  it('moves a no-recipe night’s kind and line with it', () => {
    const cards = [
      { date: 'a', mealType: 'dinner', title: 'Eating out', recipeId: null, emoji: '🍴', minutes: null, servings: 4, note: null, kind: 'eating_out' as const, detail: 'Monk’s Café' },
      { date: 'b', mealType: 'dinner', title: 'Tacos', recipeId: 'r9', emoji: '🌮', minutes: 20, servings: 4, note: '' },
    ]
    const out = swapDishes(cards, 'a', 'b')
    expect(out[0]).toMatchObject({ date: 'a', title: 'Tacos', kind: null, detail: null })
    expect(out[1]).toMatchObject({ date: 'b', title: 'Eating out', kind: 'eating_out', detail: 'Monk’s Café' })
  })

  it('moves a plate with its title, so neither night is left pointing at the other’s dish', () => {
    const cards = [
      { date: 'a', mealType: 'dinner', title: 'BBQ', recipeId: null, mealId: 'copy1', emoji: null, minutes: null, servings: 4, note: null },
      { date: 'b', mealType: 'dinner', title: 'Tacos', recipeId: 'r9', emoji: '🌮', minutes: 20, servings: 4, note: '' },
    ]
    const out = swapDishes(cards, 'a', 'b')
    expect(out[0]).toMatchObject({ date: 'a', title: 'Tacos', recipeId: 'r9', mealId: null })
    expect(out[1]).toMatchObject({ date: 'b', title: 'BBQ', recipeId: null, mealId: 'copy1' })
  })
})
