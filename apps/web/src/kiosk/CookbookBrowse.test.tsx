import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router'
import { CookbookBrowse } from './CookbookBrowse'
import { TopbarSlotProvider } from './topbar-slot'
import type { CookbookBrowse as Browse } from '../lib/api'
import { failWith, home, mealCard, params, recipeCard, row, stubFetch, type Call } from './cookbook.fixtures'

function Where() {
  const l = useLocation()
  return <div data-testid="where">{l.pathname + l.search}</div>
}
const where = () => screen.getByTestId('where').textContent ?? ''

function renderBrowse(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <TopbarSlotProvider>
        <Routes>
          <Route path="/meals/cookbook/browse" element={<><CookbookBrowse /><Where /></>} />
          <Route path="*" element={<Where />} />
        </Routes>
      </TopbarSlotProvider>
    </MemoryRouter>,
  )
}

const shrimp = recipeCard({ id: 'r1', title: 'Honey walnut shrimp', cookedCount: 12, totalMinutes: 35 })
const rice = recipeCard({ id: 'r2', title: 'White rice', course: 'side' })
const night = mealCard({ id: 'm1', title: 'Shrimp night' })

const homeRows = home({
  rows: [
    row({ key: 'recently_viewed', title: 'Recently viewed', count: 5 }),
    row({ key: 'meals', kind: 'meals', title: 'Your meals', count: 3 }),
    row({ key: 'to_try', title: 'To try', count: 6 }),
    row({ key: 'collection:c1', kind: 'collection', title: 'Rice dishes', collectionId: 'c1', count: 17 }),
  ],
})
homeRows.rowOptions.push({ key: 'never_cooked', title: 'Never cooked', kind: 'shelf', hidden: true })

const filterOptions = { courses: ['main', 'side', 'dessert', 'snack'], cuisines: ['Mexican', 'Thai'], tags: ['Weeknight'] }

function browseFor(url: string): Browse {
  const set = params(url).get('set') ?? 'recipes'
  if (set === 'shelf:to_try') return { set, label: 'Smart shelf', title: 'To try', rule: "Captured recipes you haven't kept yet", collectionId: null, count: 1, items: [shrimp], filterOptions }
  if (set === 'collection:c1') return { set, label: 'Your collection', title: 'Rice dishes', rule: null, collectionId: 'c1', count: 2, items: [rice, night], filterOptions }
  if (set === 'collection:c2') return { set, label: 'Your collection', title: 'Holiday baking', rule: null, collectionId: 'c2', count: 0, items: [], filterOptions }
  return { set, label: 'Browse', title: 'All recipes', rule: null, collectionId: null, count: 2, items: [shrimp, rice], filterOptions }
}

function stub(extra: Parameters<typeof stubFetch>[0] = []): Call[] {
  return stubFetch([
    ...extra,
    [(u, m) => m === 'GET' && u.startsWith('/api/cookbook/browse'), (u) => browseFor(u)],
    [(u, m) => m === 'GET' && u.startsWith('/api/cookbook/home'), () => homeRows],
    [(u, m) => m === 'GET' && u.startsWith('/api/recipes'), () => ({ recipes: [] })],
  ])
}
const browseCalls = (calls: Call[]) => calls.filter((c) => c.method === 'GET' && c.url.startsWith('/api/cookbook/browse'))

describe('Cookbook browse grid', () => {
  it('shows the set’s label, title and count', async () => {
    stub()
    renderBrowse('/meals/cookbook/browse?set=recipes')
    expect(await screen.findByRole('heading', { level: 1, name: /All recipes/ })).toBeInTheDocument()
    expect(screen.getByText('Browse')).toBeInTheDocument()
    expect(screen.getByText('2 recipes')).toBeInTheDocument()
    expect(screen.getAllByRole('link').map((a) => a.textContent)).toEqual([expect.stringContaining('Honey walnut shrimp'), expect.stringContaining('White rice')])
  })

  it('counts recipes and meals together as items', async () => {
    stub()
    renderBrowse('/meals/cookbook/browse?set=all')
    expect(await screen.findByText('2 items')).toBeInTheDocument()
  })

  it('states a smart shelf’s rule', async () => {
    stub()
    renderBrowse('/meals/cookbook/browse?set=shelf:to_try')
    expect(await screen.findByText('Smart shelf')).toBeInTheDocument()
    expect(screen.getByText(/Captured recipes you haven't kept yet/)).toBeInTheDocument()
  })

  it('counts a mixed collection as items', async () => {
    stub()
    renderBrowse('/meals/cookbook/browse?set=collection:c1')
    expect(await screen.findByText('Your collection')).toBeInTheDocument()
    expect(screen.getByText('2 items')).toBeInTheDocument()
  })

  it('switches set from the title menu, which lists every shelf and collection', async () => {
    const calls = stub()
    renderBrowse('/meals/cookbook/browse?set=recipes')
    fireEvent.click(await screen.findByRole('button', { name: /All recipes/ }))
    const menu = await screen.findByRole('menu', { name: 'Choose a set' })
    const items = within(menu).getAllByRole('menuitemradio').map((i) => i.textContent)
    expect(items).toEqual([
      expect.stringContaining('Recipes and meals'),
      expect.stringContaining('All recipes'),
      expect.stringContaining('All meals'),
      expect.stringContaining('Recently viewed'),
      expect.stringContaining('To try'),
      expect.stringContaining('Never cooked'),
      expect.stringContaining('Rice dishes'),
    ])
    expect(within(menu).getByRole('menuitemradio', { name: /Rice dishes/ })).toHaveTextContent('17')
    expect(within(menu).getByRole('menuitem', { name: /New collection/ })).toBeInTheDocument()

    fireEvent.click(within(menu).getByRole('menuitemradio', { name: /To try/ }))
    expect(params(where()).get('set')).toBe('shelf:to_try')
    await waitFor(() => expect(params(browseCalls(calls).at(-1)!.url).get('set')).toBe('shelf:to_try'))
  })

  it('creates a collection from the title menu and opens it', async () => {
    const calls = stub([[(u, m) => m === 'POST' && u === '/api/collections', () => ({ collection: { id: 'c2', name: 'Holiday baking', emoji: null } })]])
    renderBrowse('/meals/cookbook/browse?set=recipes')
    fireEvent.click(await screen.findByRole('button', { name: /All recipes/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /New collection/ }))
    const dialog = screen.getByRole('dialog', { name: 'New collection' })
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Holiday baking' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(params(where()).get('set')).toBe('collection:c2'))
    expect(calls.some((c) => c.method === 'POST' && c.url === '/api/collections')).toBe(true)
  })

  it('searches within the set', async () => {
    const calls = stub()
    renderBrowse('/meals/cookbook/browse?set=recipes')
    await screen.findByRole('heading', { level: 1, name: /All recipes/ })
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search All recipes' }), { target: { value: 'rice' } })
    await waitFor(() => expect(params(browseCalls(calls).at(-1)!.url).get('q')).toBe('rice'))
    expect(params(browseCalls(calls).at(-1)!.url).get('set')).toBe('recipes')
  })

  it('sorts from the sort menu', async () => {
    const calls = stub()
    renderBrowse('/meals/cookbook/browse?set=recipes')
    await screen.findByRole('heading', { level: 1, name: /All recipes/ })
    fireEvent.click(screen.getByRole('button', { name: /^Sort/ }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Most cooked' }))
    await waitFor(() => expect(params(browseCalls(calls).at(-1)!.url).get('sort')).toBe('cooked'))
  })

  it('passes the URL filters to the server and narrows by course from the filter row', async () => {
    const calls = stub()
    renderBrowse('/meals/cookbook/browse?set=recipes&cuisine=Thai')
    await screen.findByRole('heading', { level: 1, name: /All recipes/ })
    expect(params(browseCalls(calls)[0].url).get('cuisine')).toBe('Thai')
    fireEvent.click(screen.getByRole('button', { name: /^Course/ }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Dessert' }))
    await waitFor(() => expect(params(browseCalls(calls).at(-1)!.url).get('course')).toBe('dessert'))
    expect(params(browseCalls(calls).at(-1)!.url).get('cuisine')).toBe('Thai')
  })

  it('goes back to the Cookbook keeping the filters', async () => {
    stub()
    renderBrowse('/meals/cookbook/browse?set=recipes&course=side&q=rice')
    await screen.findByRole('heading', { level: 1, name: /All recipes/ })
    fireEvent.click(screen.getByRole('button', { name: /Back to Cookbook/ }))
    expect(where()).toBe('/meals/cookbook?course=side')
  })

  it('opens recipes and meals from the grid', async () => {
    stub()
    renderBrowse('/meals/cookbook/browse?set=collection:c1')
    fireEvent.click(await screen.findByRole('link', { name: /Shrimp night/ }))
    expect(where()).toBe('/meals/build/m1')
  })

  it('says when a collection is empty', async () => {
    stub()
    renderBrowse('/meals/cookbook/browse?set=collection:c2')
    expect(await screen.findByText(/Nothing in Holiday baking yet/)).toBeInTheDocument()
  })

  it('offers the cuisines and tags the server lists, without loading the recipe library', async () => {
    const calls = stub()
    renderBrowse('/meals/cookbook/browse?set=recipes')
    await screen.findByRole('heading', { level: 1, name: /All recipes/ })
    fireEvent.click(screen.getByRole('button', { name: /^Cuisine/ }))
    expect(screen.getAllByRole('menuitemradio').map((i) => i.textContent)).toEqual(['Any cuisine', 'Mexican', 'Thai'])
    fireEvent.click(screen.getByRole('button', { name: /^Tag/ }))
    expect(screen.getByRole('menuitemradio', { name: 'Weeknight' })).toBeInTheDocument()
    expect(calls.some((c) => c.url.startsWith('/api/recipes'))).toBe(false)
  })

  it('shows the error, not the previous set’s cards, when the new set fails to load', async () => {
    stub([[(u, m) => m === 'GET' && u.startsWith('/api/cookbook/browse') && params(u).get('set') === 'shelf:to_try', () => failWith(500)]])
    renderBrowse('/meals/cookbook/browse?set=recipes')
    await screen.findByRole('link', { name: /Honey walnut shrimp/ })
    fireEvent.click(screen.getByRole('button', { name: /All recipes/ }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /To try/ }))
    expect(await screen.findByText(/Couldn.t load this set/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Honey walnut shrimp/ })).not.toBeInTheDocument()
  })

  it('keeps a filter picked while the search is still settling', async () => {
    const calls = stub()
    renderBrowse('/meals/cookbook/browse?set=recipes')
    await screen.findByRole('heading', { level: 1, name: /All recipes/ })
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search All recipes' }), { target: { value: 'rice' } })
    fireEvent.click(screen.getByRole('button', { name: /^Course/ }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Dessert' }))
    await waitFor(() => expect(params(browseCalls(calls).at(-1)!.url).get('q')).toBe('rice'))
    expect(params(browseCalls(calls).at(-1)!.url).get('course')).toBe('dessert')
    expect(params(where()).get('course')).toBe('dessert')
  })
})
