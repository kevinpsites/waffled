import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router'
import { Meals } from './Meals'
import { TopbarSlotProvider } from './topbar-slot'

// The Meals area has two destinations; the planner is Plan, and it carries the same switch.
describe('Meals — Plan | Cookbook switch', () => {
  it('marks Plan as current and opens the Cookbook', async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url)
      if (u.includes('/api/meals/week')) return { ok: true, json: async () => ({ start: '', entries: [] }) }
      if (u.includes('/api/recipes')) return { ok: true, json: async () => ({ recipes: [] }) }
      return { ok: false, status: 404, json: async () => ({}) }
    }) as unknown as typeof fetch
    render(
      <MemoryRouter initialEntries={['/meals']}>
        <TopbarSlotProvider>
          <Routes>
            <Route path="/meals" element={<Meals />} />
            <Route path="/meals/cookbook" element={<div>COOKBOOK HOME</div>} />
          </Routes>
        </TopbarSlotProvider>
      </MemoryRouter>,
    )
    const sw = await screen.findByRole('group', { name: 'Plan or Cookbook' })
    expect(within(sw).getByRole('button', { name: 'Plan' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(sw).getByRole('button', { name: 'Cookbook' }))
    expect(screen.getByText('COOKBOOK HOME')).toBeInTheDocument()
  })
})
