// Plan my month can hold a saved plate on a night: picked by hand in "choose it yourself", or
// already planned before the month was drafted. A plate is written through the schedule
// endpoint and must survive every edit that moves or replaces the dish on a night.
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { PlanMonth, swapDishes } from './PlanMonth'
import { TopbarSlotProvider } from '../topbar-slot'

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

function chooseFor(date: string) {
  const night = document.querySelector(`[data-night="${date}"]`) as HTMLElement
  fireEvent.click(within(night).getByTitle(/choose a recipe or meal yourself/i))
}

const writes = (sent: Sent[]) => sent.filter((s) => s.method === 'POST' && (s.url.endsWith('/api/meals/plan') || s.url.includes('/schedule')))

describe('PlanMonth — saved meals', () => {
  it('offers saved meals in the manual picker and schedules the picked plate', async () => {
    const sent = mockApi()
    const onApplied = await draftMonth()
    chooseFor('2026-09-09')
    const card = (await screen.findByText('BBQ Sunday')).closest('.mp-card') as HTMLElement
    fireEvent.click(within(card).getByRole('button', { name: /use this/i }))
    await waitFor(() => expect(screen.queryByText('Tacos')).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: /save month & build list/i }))
    await waitFor(() => expect(onApplied).toHaveBeenCalled())
    expect(writes(sent)).toEqual([expect.objectContaining({ url: expect.stringContaining('/api/meals/m1/schedule'), body: { date: '2026-09-09', mealType: 'dinner' } })])
  })

  it('replacing a planned plate with a recipe writes the recipe, not the old plate', async () => {
    const sent = mockApi()
    const onApplied = await draftMonth()
    chooseFor('2026-09-02')
    const card = (await screen.findByText('Lemon Chicken')).closest('.mp-card') as HTMLElement
    fireEvent.click(within(card).getByRole('button', { name: /select/i }))

    fireEvent.click(screen.getByRole('button', { name: /save month & build list/i }))
    await waitFor(() => expect(onApplied).toHaveBeenCalled())
    const sep2 = writes(sent).filter((w) => (w.body as { date: string }).date === '2026-09-02')
    expect(sep2).toEqual([expect.objectContaining({ url: expect.stringMatching(/\/api\/meals\/plan$/), body: { date: '2026-09-02', mealType: 'dinner', recipeId: 'r7' } })])
  })
})

describe('swapDishes', () => {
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
