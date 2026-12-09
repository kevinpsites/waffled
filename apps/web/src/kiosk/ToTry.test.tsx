import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { ToTry } from './ToTry'
import { TopbarSlotProvider } from './topbar-slot'
import { recipeCard, stubFetch, type Call } from './cookbook.fixtures'
import type { CookbookRecipeCard } from '../lib/api'

// The To try screen: capture a recipe, decide on the ones you've cooked (Keep, Edit then
// keep, Discard), and plan the ones you haven't.

function Where() {
  const l = useLocation()
  return <div data-testid="where">{l.pathname + l.search}</div>
}
const where = () => screen.getByTestId('where').textContent ?? ''

const miso = recipeCard({
  id: 'r5',
  title: 'Miso glazed salmon',
  toTry: true,
  badge: 'keep',
  cookedCount: 1,
  lastCookedAt: '2026-11-29T18:00:00Z',
  ratings: { taste: 4, filling: null, cost: null },
})
const birria = recipeCard({ id: 'r6', title: 'Birria tacos', toTry: true, badge: 'planned', plannedOn: '2026-12-04' })
const bread = recipeCard({ id: 'r7', title: 'Cranberry orange bread', toTry: true })

function stub(items: CookbookRecipeCard[], cfg = { text: true, vision: true }): Call[] {
  return stubFetch([
    [(u, m) => m === 'GET' && u.includes('/api/cookbook/browse'), () => ({ set: 'shelf:to_try', label: 'Smart shelf', title: 'To try', rule: null, collectionId: null, count: items.length, items, filterOptions: { courses: [], cuisines: [], tags: [] } })],
    [(u, m) => m === 'GET' && u.endsWith('/api/recipes/ingest/config'), () => cfg],
  ])
}

function renderToTry() {
  return render(
    <MemoryRouter initialEntries={['/meals/cookbook/to-try']}>
      <TopbarSlotProvider>
        <Routes>
          <Route path="/meals/cookbook/to-try" element={<ToTry />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </TopbarSlotProvider>
    </MemoryRouter>,
  )
}

const section = (name: RegExp) => screen.getByRole('region', { name })

describe('To try', () => {
  it('splits the shelf into cooked-and-deciding and not cooked yet', async () => {
    stub([miso, birria, bread])
    renderToTry()
    expect(await screen.findByRole('heading', { level: 1, name: 'To try' })).toBeInTheDocument()
    const decide = section(/Cooked · decide/)
    expect(within(decide).getByText('Miso glazed salmon')).toBeInTheDocument()
    expect(within(decide).getByText(/Cooked Nov 29 · Taste 4/)).toBeInTheDocument()
    const later = section(/Not cooked yet · 2/)
    expect(within(later).getByText('Birria tacos')).toBeInTheDocument()
    expect(within(later).getByText('Planned Fri')).toBeInTheDocument()
    expect(within(later).getAllByRole('button', { name: /^Plan / })).toHaveLength(1)
  })

  it('Keep takes a cooked recipe off the shelf', async () => {
    const calls = stub([miso])
    renderToTry()
    fireEvent.click(await screen.findByRole('button', { name: 'Keep Miso glazed salmon' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH' && c.url.endsWith('/api/recipes/r5'))).toBe(true))
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ toTry: false })
  })

  it('Edit then keep opens the editor in keep mode', async () => {
    stub([miso])
    renderToTry()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit, then keep Miso glazed salmon' }))
    expect(where()).toBe('/meals/recipe/r5/edit?keep=1')
  })

  it('Discard asks first, then deletes', async () => {
    const calls = stub([miso])
    renderToTry()
    fireEvent.click(await screen.findByRole('button', { name: 'Discard Miso glazed salmon' }))
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    fireEvent.click(await screen.findByRole('button', { name: 'Discard recipe' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/api/recipes/r5'))).toBe(true))
  })

  it('Plan opens the schedule picker for that recipe', async () => {
    stub([bread])
    renderToTry()
    fireEvent.click(await screen.findByRole('button', { name: 'Plan Cranberry orange bread' }))
    expect(await screen.findByText('Schedule “Cranberry orange bread”')).toBeInTheDocument()
  })

  it('captures by photo, by describing, or by typing it in — and never by URL', async () => {
    stub([bread])
    renderToTry()
    const capture = await screen.findByRole('region', { name: 'Quick capture' })
    await within(capture).findByRole('button', { name: /Photo/ })
    expect(within(capture).queryByText(/URL/i)).toBeNull()
    fireEvent.click(within(capture).getByRole('button', { name: /Photo/ }))
    expect(where()).toBe('/meals/recipe/new?capture=photo')
  })

  it('Describe and Type it in open the editor', async () => {
    stub([bread])
    renderToTry()
    const capture = await screen.findByRole('region', { name: 'Quick capture' })
    fireEvent.click(await within(capture).findByRole('button', { name: /Describe/ }))
    expect(where()).toBe('/meals/recipe/new?capture=describe')
  })

  it('hides Photo and Describe when the household has no AI import', async () => {
    stub([bread], { text: false, vision: false })
    renderToTry()
    const capture = await screen.findByRole('region', { name: 'Quick capture' })
    expect(within(capture).getByRole('button', { name: /Type it in/ })).toBeInTheDocument()
    await waitFor(() => expect(within(capture).queryByRole('button', { name: /Photo/ })).toBeNull())
    expect(within(capture).queryByRole('button', { name: /Describe/ })).toBeNull()
    fireEvent.click(within(capture).getByRole('button', { name: /Type it in/ }))
    expect(where()).toBe('/meals/recipe/new')
  })

  it('says so when the shelf is empty, and still offers capture', async () => {
    stub([])
    renderToTry()
    expect(await screen.findByText(/Nothing to try yet/)).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Quick capture' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /Cooked · decide/ })).toBeNull()
  })
})
