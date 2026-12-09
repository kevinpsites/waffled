import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { KioskRoutes } from './routes'

// The Cookbook home and its browse grid are real routes under the meals module, so a
// pasted link or a refresh lands on them.
function mockApi() {
  globalThis.fetch = vi.fn(async (url: string) => {
    const u = String(url)
    if (u.includes('/api/household')) {
      return {
        ok: true,
        json: async () => ({
          provisioned: true,
          household: { id: 'h', name: 'Home', timezone: 'UTC', weekStart: 'sunday', settings: { modules: { meals: true } } },
          person: { id: 'me', name: 'Kevin', memberType: 'adult', isAdmin: true, capabilities: [] },
        }),
      }
    }
    if (u.includes('/api/cookbook/home')) {
      return { ok: true, json: async () => ({ today: '2026-12-02', hero: null, rows: [{ key: 'to_try', kind: 'shelf', title: 'To try', rule: null, collectionId: null, count: 0, items: [] }], rowOptions: [] }) }
    }
    if (u.includes('/api/cookbook/browse') && u.includes('to_try')) {
      return { ok: true, json: async () => ({ set: 'shelf:to_try', label: 'Smart shelf', title: 'To try', rule: null, collectionId: null, count: 0, items: [] }) }
    }
    if (u.includes('/api/cookbook/browse')) {
      return { ok: true, json: async () => ({ set: 'meals', label: 'Browse', title: 'All meals', rule: null, collectionId: null, count: 0, items: [] }) }
    }
    return { ok: true, json: async () => ({ recipes: [], items: [], persons: [], events: [], entries: [], lists: [], meals: [] }) }
  }) as unknown as typeof fetch
}

const renderAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><KioskRoutes /></MemoryRouter>)

describe('Cookbook routes', () => {
  it('serves the Cookbook home at /meals/cookbook', async () => {
    mockApi()
    renderAt('/meals/cookbook')
    expect(await screen.findByRole('group', { name: 'Plan or Cookbook' })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Cookbook' })).toBeInTheDocument()
  })

  it('serves the browse grid at /meals/cookbook/browse', async () => {
    mockApi()
    renderAt('/meals/cookbook/browse?set=meals')
    expect(await screen.findByRole('heading', { level: 1, name: /All meals/ })).toBeInTheDocument()
  })

  it('serves the To try screen at /meals/cookbook/to-try', async () => {
    mockApi()
    renderAt('/meals/cookbook/to-try')
    expect(await screen.findByRole('heading', { level: 1, name: 'To try' })).toBeInTheDocument()
  })
})
