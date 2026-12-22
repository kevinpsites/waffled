// A plate night must stay a plate when it is dragged to another day, and must read as the
// plate's name even when the row carries no title of its own (iOS moves a plate with
// `{mealId}` alone, which stores `title = null`).
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Meals, slotFor } from './Meals'
import { TopbarSlotProvider } from './topbar-slot'
import type { WeekEntry } from '../lib/api'

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const sun = new Date()
sun.setHours(0, 0, 0, 0)
sun.setDate(sun.getDate() - sun.getDay())
const tue = new Date(sun)
tue.setDate(sun.getDate() + 2)

const untitledPlate = {
  id: 'e1',
  date: ymd(tue),
  mealType: 'dinner',
  title: null,
  recipeId: null,
  mealId: 'm1',
  cook: null,
  recipe: null,
  meal: { id: 'm1', name: 'BBQ Sunday', servings: 6, recipes: [] },
}

beforeEach(() => {
  globalThis.fetch = vi.fn(async (url: string) => {
    const u = String(url)
    if (u.includes('/api/meals/week')) return { ok: true, json: async () => ({ start: ymd(sun), entries: [untitledPlate] }) }
    if (/\/api\/meals(\?|$)/.test(u)) return { ok: true, json: async () => ({ meals: [] }) }
    if (u.includes('/api/recipes')) return { ok: true, json: async () => ({ recipes: [] }) }
    return { ok: false, status: 404, json: async () => ({}) }
  }) as unknown as typeof fetch
})

describe('Meals planner — a plate night', () => {
  it('reads as the plate’s name when the row has no title', async () => {
    render(
      <MemoryRouter initialEntries={['/meals']}>
        <TopbarSlotProvider>
          <Meals />
        </TopbarSlotProvider>
      </MemoryRouter>,
    )
    expect(await screen.findByRole('button', { name: /Dinner: BBQ Sunday/i })).toBeInTheDocument()
  })

  it('is re-written as the same plate when dragged to another night', () => {
    const slot = slotFor('2026-12-10', 'dinner', untitledPlate as unknown as WeekEntry)
    expect(slot).toEqual({ date: '2026-12-10', mealType: 'dinner', mealId: 'm1', title: 'BBQ Sunday', cookPersonId: null })
  })

  it('keeps a placeholder night’s kind and detail line when dragged', () => {
    const out = { ...untitledPlate, mealId: null, meal: null, title: 'Eating out', kind: 'eating_out', detail: 'The Thai place downtown' }
    const slot = slotFor('2026-12-10', 'dinner', out as unknown as WeekEntry)
    expect(slot).toEqual({ date: '2026-12-10', mealType: 'dinner', title: 'Eating out', kind: 'eating_out', detail: 'The Thai place downtown', cookPersonId: null })
  })
})
