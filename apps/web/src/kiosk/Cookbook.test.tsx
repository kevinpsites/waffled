import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router'
import { Cookbook } from './Cookbook'
import { TopbarSlotProvider } from './topbar-slot'
import type { CookbookHome } from '../lib/api'
import { failWith, home, mealCard, params, recipeCard, row, stubFetch, tonight, type Call } from './cookbook.fixtures'

function Where() {
  const l = useLocation()
  return <div data-testid="where">{l.pathname + l.search}</div>
}
const where = () => screen.getByTestId('where').textContent ?? ''

function renderHome(path = '/meals/cookbook') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <TopbarSlotProvider>
        <Routes>
          <Route path="/meals/cookbook" element={<><Cookbook /><Where /></>} />
          <Route path="*" element={<Where />} />
        </Routes>
      </TopbarSlotProvider>
    </MemoryRouter>,
  )
}

const shrimp = recipeCard({ id: 'r1', title: 'Honey walnut shrimp', emoji: '🍤', cookedCount: 12, totalMinutes: 35, tags: ['Seafood'] })
const rice = recipeCard({ id: 'r2', title: 'White rice', course: 'side', cookedCount: 40 })
const miso = recipeCard({ id: 'r5', title: 'Miso glazed salmon', toTry: true, badge: 'keep', cookedCount: 1 })
const birria = recipeCard({ id: 'r6', title: 'Birria tacos', toTry: true, badge: 'planned', plannedOn: '2026-12-04' })
const shrimpNight = mealCard({
  id: 'm1',
  title: 'Shrimp night',
  dishes: [
    { recipeId: 'r1', title: 'Honey walnut shrimp', emoji: '🍤', imageUrl: null, role: 'main' },
    { recipeId: 'r2', title: 'White rice', emoji: '🍚', imageUrl: null, role: 'side' },
  ],
  pools: [{ role: 'side', label: 'Green veg' }],
})

const fourRows = () =>
  home({
    rows: [
      row({ key: 'recently_viewed', title: 'Recently viewed', rule: 'Recipes you opened most recently', items: [shrimp, rice], count: 2 }),
      row({ key: 'meals', kind: 'meals', title: 'Your meals', items: [shrimpNight], count: 1 }),
      row({ key: 'to_try', title: 'To try', items: [miso, birria], count: 6 }),
      row({ key: 'collection:c1', kind: 'collection', title: 'Rice dishes', collectionId: 'c1', items: [rice], count: 1 }),
    ],
  })

function stubHome(h: CookbookHome | ((url: string) => CookbookHome), extra: Parameters<typeof stubFetch>[0] = []): Call[] {
  return stubFetch([
    ...extra,
    [(u, m) => m === 'GET' && u.includes('/api/cookbook/home'), (u) => (typeof h === 'function' ? h(u) : h)],
    [(u, m) => m === 'GET' && u.startsWith('/api/recipes'), () => ({ recipes: [] })],
  ])
}

const homeCalls = (calls: Call[]) => calls.filter((c) => c.method === 'GET' && c.url.includes('/api/cookbook/home'))

describe('Cookbook home — rows', () => {
  it('draws the rows in the order the server sent, each with its kind label and See all count', async () => {
    stubHome(fourRows())
    renderHome()
    await screen.findByText('Recently viewed')
    const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(titles).toEqual(['Recently viewed', 'Your meals', 'To try', 'Rice dishes'])

    const section = (title: string) => screen.getByRole('region', { name: title })
    expect(within(section('Recently viewed')).getByText('Smart shelf')).toBeInTheDocument()
    expect(within(section('Your meals')).getByText('Meal templates')).toBeInTheDocument()
    expect(within(section('Rice dishes')).getByText('Your collection')).toBeInTheDocument()
    expect(within(section('To try')).getByRole('button', { name: /See all 6/ })).toBeInTheDocument()
  })

  it('opens the grid for a row from See all', async () => {
    stubHome(fourRows())
    renderHome()
    const recent = await screen.findByRole('region', { name: 'Recently viewed' })
    fireEvent.click(within(recent).getByRole('button', { name: /See all/ }))
    expect(where()).toMatch(/^\/meals\/cookbook\/browse\?/)
    expect(params(where()).get('set')).toBe('shelf:recently_viewed')
  })

  it('opens the To try screen from the To try row’s See all', async () => {
    stubHome(fourRows())
    renderHome()
    const toTry = await screen.findByRole('region', { name: 'To try' })
    fireEvent.click(within(toTry).getByRole('button', { name: /See all/ }))
    expect(where()).toBe('/meals/cookbook/to-try')
  })

  it('badges To try recipes with Keep it? and the planned weekday', async () => {
    stubHome(fourRows())
    renderHome()
    const toTry = await screen.findByRole('region', { name: 'To try' })
    expect(within(toTry).getByText('Keep it?')).toBeInTheDocument()
    expect(within(toTry).getByText('Planned Fri')).toBeInTheDocument()
  })

  it('shows a recipe card with its time and cook count, and opens the recipe', async () => {
    stubHome(fourRows())
    renderHome()
    const recent = await screen.findByRole('region', { name: 'Recently viewed' })
    const card = within(recent).getByRole('link', { name: /Honey walnut shrimp/ })
    expect(within(card).getByText('35 min · Cooked 12×')).toBeInTheDocument()
    expect(within(card).getByText('Seafood')).toBeInTheDocument()
    fireEvent.click(card)
    expect(where()).toBe('/meals/recipe/r1')
  })

  it('draws a meal as a collage with its shuffled slots, and opens the meal', async () => {
    stubHome(fourRows())
    renderHome()
    const meals = await screen.findByRole('region', { name: 'Your meals' })
    const card = within(meals).getByRole('link', { name: /Shrimp night/ })
    expect(card.querySelectorAll('.meal-collage > *')).toHaveLength(3)
    expect(within(card).getByText(/\+ Green veg/)).toBeInTheDocument()
    fireEvent.click(card)
    expect(where()).toBe('/meals/build/m1')
  })

  it('scrolls a row sideways with its arrow buttons', async () => {
    const scrollBy = vi.fn()
    Element.prototype.scrollBy = scrollBy as unknown as Element['scrollBy']
    stubHome(fourRows())
    renderHome()
    const recent = await screen.findByRole('region', { name: 'Recently viewed' })
    fireEvent.click(within(recent).getByRole('button', { name: 'Scroll Recently viewed right' }))
    expect(scrollBy).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }))
    expect((scrollBy.mock.calls[0][0] as { left: number }).left).toBeGreaterThan(0)
  })

  it('has no grocery shortcut in the header', async () => {
    stubHome(fourRows())
    renderHome()
    await screen.findByText('Recently viewed')
    expect(screen.queryByRole('button', { name: /grocery/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /grocery/i })).not.toBeInTheDocument()
  })

  it('searches from the header into the browse grid', async () => {
    stubHome(fourRows())
    renderHome('/meals/cookbook?course=main')
    await screen.findByText('Recently viewed')
    const box = screen.getByRole('searchbox', { name: 'Search recipes and meals' })
    fireEvent.change(box, { target: { value: 'shrimp' } })
    fireEvent.submit(box.closest('form')!)
    const p = params(where())
    expect(where()).toMatch(/^\/meals\/cookbook\/browse\?/)
    expect(p.get('set')).toBe('all')
    expect(p.get('q')).toBe('shrimp')
    expect(p.get('course')).toBe('main')
  })

  it('says what the header search covers: both, recipes, or meals', async () => {
    stubHome(fourRows())
    const { unmount } = renderHome()
    await screen.findByText('Recently viewed')
    expect(screen.getByRole('searchbox', { name: 'Search recipes and meals' })).toHaveAttribute('placeholder', 'Search recipes and meals')
    unmount()

    stubHome(fourRows())
    const second = renderHome('/meals/cookbook?type=recipes')
    await screen.findByText('Recently viewed')
    expect(screen.getByRole('searchbox', { name: 'Search recipes' })).toHaveAttribute('placeholder', 'Search recipes by name or tag')
    second.unmount()

    stubHome(fourRows())
    renderHome('/meals/cookbook?type=meals')
    await screen.findByText('Recently viewed')
    const box = screen.getByRole('searchbox', { name: 'Search meals' })
    expect(box).toHaveAttribute('placeholder', 'Search meals by name or dish')
    fireEvent.change(box, { target: { value: 'shrimp' } })
    fireEvent.submit(box.closest('form')!)
    expect(params(where()).get('set')).toBe('meals')
  })

  it('keys a meal’s collage tiles uniquely when the meal uses a recipe twice', async () => {
    const twice = mealCard({
      id: 'm2',
      title: 'Double rice night',
      dishes: [
        { recipeId: 'r2', title: 'White rice', emoji: '🍚', imageUrl: null, role: 'main' },
        { recipeId: 'r2', title: 'White rice', emoji: '🍚', imageUrl: null, role: 'side' },
      ],
    })
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    stubHome(home({ rows: [row({ key: 'meals', kind: 'meals', title: 'Your meals', items: [twice], count: 1 })] }))
    renderHome()
    const card = await screen.findByRole('link', { name: /Double rice night/ })
    expect(card.querySelectorAll('.meal-collage > *')).toHaveLength(3)
    expect(err.mock.calls.some((c) => /same key/.test(String(c[0])))).toBe(false)
    err.mockRestore()
  })

  it('starts a new recipe or a new meal from the + menu', async () => {
    stubHome(fourRows())
    renderHome()
    await screen.findByText('Recently viewed')
    fireEvent.click(screen.getByRole('button', { name: 'Add a recipe or meal' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'New meal' }))
    expect(where()).toBe('/meals/build')
  })

  it('clears a filter from its menu', async () => {
    const calls = stubHome(fourRows())
    renderHome('/meals/cookbook?course=side')
    await screen.findByText('Recently viewed')
    fireEvent.click(screen.getByRole('button', { name: 'Course: Side' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Any course' }))
    await waitFor(() => expect(params(homeCalls(calls).at(-1)!.url).get('course')).toBeNull())
  })

  it('switches to Plan from the Plan | Cookbook control', async () => {
    stubHome(fourRows())
    renderHome()
    await screen.findByText('Recently viewed')
    const sw = screen.getByRole('group', { name: 'Plan or Cookbook' })
    expect(within(sw).getByRole('button', { name: 'Cookbook' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(sw).getByRole('button', { name: 'Plan' }))
    expect(where()).toBe('/meals')
  })
})

describe('Cookbook home — hero', () => {
  it('shows tonight’s planned meal with Start cooking, Reroll and Open meal', async () => {
    const calls = stubHome(home({ hero: { kind: 'tonight', entry: tonight() } }))
    renderHome()
    const hero = await screen.findByRole('region', { name: 'Tonight' })
    expect(within(hero).getByText('Tonight · from your plan')).toBeInTheDocument()
    expect(within(hero).getByRole('heading', { name: 'Honey Walnut Shrimp night' })).toBeInTheDocument()
    expect(within(hero).getByText('Bok choy with garlic')).toBeInTheDocument()

    fireEvent.click(within(hero).getByRole('button', { name: 'Reroll side' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/meals/entries/e1/reroll')).toBe(true))
    await waitFor(() => expect(homeCalls(calls).length).toBeGreaterThan(1))

    fireEvent.click(within(hero).getByRole('button', { name: 'Start cooking' }))
    expect(where()).toBe('/meals/meal/m-copy/cook?entry=e1')
  })

  it('says so when rerolling tonight’s picks fails', async () => {
    stubHome(home({ hero: { kind: 'tonight', entry: tonight() } }), [
      [(u, m) => m === 'POST' && u === '/api/meals/entries/e1/reroll', () => failWith(500)],
    ])
    renderHome()
    const hero = await screen.findByRole('region', { name: 'Tonight' })
    fireEvent.click(within(hero).getByRole('button', { name: 'Reroll side' }))
    expect(await within(hero).findByRole('alert')).toHaveTextContent(/Couldn.t reroll tonight.s picks/)
    expect(within(hero).getByRole('button', { name: 'Reroll side' })).toBeEnabled()
  })

  it('opens the planned meal from Open meal', async () => {
    stubHome(home({ hero: { kind: 'tonight', entry: tonight() } }))
    renderHome()
    const hero = await screen.findByRole('region', { name: 'Tonight' })
    fireEvent.click(within(hero).getByRole('button', { name: 'Open meal' }))
    expect(where()).toBe('/meals/build/m-copy?entry=e1')
  })

  it('offers no reroll when the night has nothing shuffled', async () => {
    const entry = tonight()
    entry.dishes = entry.dishes!.filter((d) => d.source !== 'pick')
    stubHome(home({ hero: { kind: 'tonight', entry } }))
    renderHome()
    const hero = await screen.findByRole('region', { name: 'Tonight' })
    expect(within(hero).queryByRole('button', { name: /Reroll/ })).not.toBeInTheDocument()
  })

  it('cooks a planned recipe night straight from its recipe', async () => {
    const entry = tonight({
      kind: 'recipe',
      mealId: null,
      meal: null,
      recipeId: 'r1',
      recipe: { title: 'Honey walnut shrimp', emoji: '🍤', category: null, prepTimeMinutes: 10, cookTimeMinutes: 25, servings: 4, imageUrl: null },
      dishes: [{ recipeId: 'r1', title: 'Honey walnut shrimp', emoji: '🍤', imageUrl: null, course: 'main', role: 'main', source: 'recipe', slotId: null, pickIndex: null, locked: false }],
    })
    stubHome(home({ hero: { kind: 'tonight', entry } }))
    renderHome()
    const hero = await screen.findByRole('region', { name: 'Tonight' })
    expect(within(hero).getByRole('button', { name: 'Open recipe' })).toBeInTheDocument()
    fireEvent.click(within(hero).getByRole('button', { name: 'Start cooking' }))
    expect(where()).toBe('/meals/recipe/r1/cook?entry=e1')
  })

  it('shows an eating-out night without anything to cook', async () => {
    const entry = tonight({ kind: 'eating_out', title: 'Eating out', detail: 'The Thai place downtown', mealId: null, meal: null, dishes: [] })
    stubHome(home({ hero: { kind: 'tonight', entry } }))
    renderHome()
    const hero = await screen.findByRole('region', { name: 'Tonight' })
    expect(within(hero).getByRole('heading', { name: 'Eating out' })).toBeInTheDocument()
    expect(within(hero).getByText('The Thai place downtown')).toBeInTheDocument()
    expect(within(hero).queryByRole('button', { name: 'Start cooking' })).not.toBeInTheDocument()
    expect(within(hero).queryByRole('button', { name: 'Open meal' })).not.toBeInTheDocument()
  })

  it('offers nothing to cook when tonight’s recipe has since been deleted', async () => {
    const entry = tonight({ kind: 'recipe', title: 'Old stew', mealId: null, meal: null, recipeId: null, recipe: null, dishes: [] })
    stubHome(home({ hero: { kind: 'tonight', entry } }))
    renderHome()
    const hero = await screen.findByRole('region', { name: 'Tonight' })
    expect(within(hero).getByRole('heading', { name: 'Old stew' })).toBeInTheDocument()
    expect(within(hero).queryByRole('button', { name: 'Start cooking' })).not.toBeInTheDocument()
  })

  it('suggests a recipe when nothing is planned tonight', async () => {
    const pick = recipeCard({ id: 'r9', title: 'Chicken tikka masala', emoji: '🍛', cookedCount: 9 })
    stubHome(home({ hero: { kind: 'suggestion', recipe: pick } }))
    renderHome()
    const hero = await screen.findByRole('region', { name: 'Tonight' })
    expect(within(hero).getByText(/Nothing planned tonight/)).toBeInTheDocument()
    fireEvent.click(within(hero).getByRole('button', { name: 'Open recipe' }))
    expect(where()).toBe('/meals/recipe/r9')
  })

  it('starts cooking the suggestion', async () => {
    const pick = recipeCard({ id: 'r9', title: 'Chicken tikka masala' })
    stubHome(home({ hero: { kind: 'suggestion', recipe: pick } }))
    renderHome()
    const hero = await screen.findByRole('region', { name: 'Tonight' })
    fireEvent.click(within(hero).getByRole('button', { name: 'Start cooking' }))
    expect(where()).toBe('/meals/recipe/r9/cook')
  })

  it('draws no hero when the server has none', async () => {
    stubHome(fourRows())
    renderHome()
    await screen.findByText('Recently viewed')
    expect(screen.queryByRole('region', { name: 'Tonight' })).not.toBeInTheDocument()
  })

  it('keeps to one primary button on the page', async () => {
    stubHome({ ...fourRows(), hero: { kind: 'tonight', entry: tonight() } })
    const { container } = renderHome()
    await screen.findByRole('region', { name: 'Tonight' })
    expect(container.querySelectorAll('.btn-primary')).toHaveLength(1)
  })
})

describe('Cookbook home — filters', () => {
  it('narrows every row by type, course and rating through the home query', async () => {
    const calls = stubHome(fourRows())
    renderHome()
    await screen.findByText('Recently viewed')

    fireEvent.click(screen.getByRole('button', { name: 'Meals' }))
    await waitFor(() => expect(params(homeCalls(calls).at(-1)!.url).get('type')).toBe('meals'))
    expect(where()).toContain('type=meals')

    fireEvent.click(screen.getByRole('button', { name: /^Course/ }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Side' }))
    await waitFor(() => expect(params(homeCalls(calls).at(-1)!.url).get('course')).toBe('side'))

    fireEvent.click(screen.getByRole('button', { name: /^Rating/ }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: /4\+/ }))
    await waitFor(() => expect(params(homeCalls(calls).at(-1)!.url).get('minTaste')).toBe('4'))
  })

  it('offers the courses, cuisines and tags the server lists for the whole library', async () => {
    const calls = stubHome(home({ ...fourRows(), filterOptions: { courses: ['main', 'side'], cuisines: ['Italian', 'Thai'], tags: ['Green veg'] } }))
    renderHome()
    await screen.findByText('Recently viewed')
    fireEvent.click(screen.getByRole('button', { name: /^Course/ }))
    expect(screen.getAllByRole('menuitemradio').map((i) => i.textContent)).toEqual(['Any course', 'Main', 'Side'])
    fireEvent.click(screen.getByRole('button', { name: /^Course/ }))

    fireEvent.click(screen.getByRole('button', { name: /^Cuisine/ }))
    expect(await screen.findByRole('menuitemradio', { name: 'Thai' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Italian' }))
    await waitFor(() => expect(params(homeCalls(calls).at(-1)!.url).get('cuisine')).toBe('Italian'))

    fireEvent.click(screen.getByRole('button', { name: /^Tag/ }))
    expect(await screen.findByRole('menuitemradio', { name: 'Green veg' })).toBeInTheDocument()
    expect(calls.some((c) => c.url.startsWith('/api/recipes'))).toBe(false)
  })

  it('keeps the current rows on screen, marked busy, while a filter change loads', async () => {
    let release: (h: CookbookHome) => void = () => {}
    const pending = new Promise<CookbookHome>((r) => { release = r })
    stubHome((u) => (params(u).get('course') === 'side' ? (pending as unknown as CookbookHome) : fourRows()))
    const { container } = renderHome()
    await screen.findByText('Recently viewed')
    fireEvent.click(screen.getByRole('button', { name: /^Course/ }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Side' }))
    await waitFor(() => expect(container.querySelector('.cb-page')).toHaveAttribute('aria-busy', 'true'))
    expect(screen.getByText('Recently viewed')).toBeInTheDocument()
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument()
    release(home({ rows: [] }))
    await waitFor(() => expect(container.querySelector('.cb-page')).toHaveAttribute('aria-busy', 'false'))
  })

  it('shows the error, not the previous filter’s rows, when a filter change fails to load', async () => {
    stubHome((u) => (params(u).get('course') === 'side' ? (failWith(500) as unknown as CookbookHome) : fourRows()))
    renderHome()
    await screen.findByText('Recently viewed')
    fireEvent.click(screen.getByRole('button', { name: /^Course/ }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Side' }))
    expect(await screen.findByText(/Couldn.t load the Cookbook/)).toBeInTheDocument()
    expect(screen.queryByText('Recently viewed')).not.toBeInTheDocument()
  })

  it('keeps the rows it has, and says so, when a refresh of the same view fails', async () => {
    const calls: Call[] = stubHome(() => (calls.some((c) => c.method === 'PUT') ? (failWith(500) as unknown as CookbookHome) : fourRows()))
    renderHome()
    await screen.findByText('Recently viewed')
    fireEvent.click(screen.getByRole('button', { name: 'Edit rows' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Edit rows' })).getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/Couldn.t refresh the Cookbook/)).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Recently viewed' })).toBeInTheDocument()
  })

  it('reads its filters from the URL', async () => {
    const calls = stubHome(fourRows())
    renderHome('/meals/cookbook?course=dessert&type=recipes')
    await screen.findByText('Recently viewed')
    const p = params(homeCalls(calls)[0].url)
    expect(p.get('course')).toBe('dessert')
    expect(p.get('type')).toBe('recipes')
  })

  it('carries the filters into Browse all', async () => {
    stubHome(fourRows())
    renderHome('/meals/cookbook?course=side')
    await screen.findByText('Recently viewed')
    fireEvent.click(screen.getByRole('button', { name: /Browse all/ }))
    const p = params(where())
    // Under Everything, Browse all is everything: recipes and meals together.
    expect(p.get('set')).toBe('all')
    expect(p.get('course')).toBe('side')
  })

  it('says so when the filters leave nothing, with a way to clear them', async () => {
    stubHome((u) => (params(u).get('course') ? home({ rows: [] }) : fourRows()))
    renderHome('/meals/cookbook?course=snack')
    expect(await screen.findByText(/Nothing matches these filters/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(await screen.findByText('Recently viewed')).toBeInTheDocument()
  })

  it('welcomes an empty cookbook with a way to add the first recipe', async () => {
    stubHome(home({ rows: [] }))
    renderHome()
    expect(await screen.findByText('Your cookbook is empty')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /New recipe/ }))
    expect(where()).toBe('/meals/recipe/new')
  })
})

describe('Cookbook home — rows and collections editing', () => {
  it('reorders and hides rows for the household from Edit rows', async () => {
    const calls = stubHome(fourRows())
    renderHome()
    await screen.findByText('Recently viewed')
    fireEvent.click(screen.getByRole('button', { name: 'Edit rows' }))
    const dialog = screen.getByRole('dialog', { name: 'Edit rows' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move To try up' }))
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Show Recently viewed' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toBeTruthy())
    const put = calls.find((c) => c.method === 'PUT')!
    expect(put.url).toBe('/api/cookbook/rows')
    expect(put.body).toEqual({
      rows: [
        { key: 'recently_viewed', hidden: true },
        { key: 'to_try', hidden: false },
        { key: 'meals', hidden: false },
        { key: 'collection:c1', hidden: false },
      ],
    })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit rows' })).not.toBeInTheDocument())
  })

  it('creates a collection from New collection', async () => {
    const calls = stubHome(fourRows(), [
      [(u, m) => m === 'POST' && u === '/api/collections', (_u, b) => ({ collection: { id: 'c9', name: (b as { name: string }).name, emoji: null } })],
    ])
    renderHome()
    await screen.findByText('Recently viewed')
    fireEvent.click(screen.getByRole('button', { name: 'New collection' }))
    const dialog = screen.getByRole('dialog', { name: 'New collection' })
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Seafood' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url === '/api/collections')?.body).toMatchObject({ name: 'Seafood' }))
    await waitFor(() => expect(homeCalls(calls).length).toBeGreaterThan(1))
  })

  // Add to collection is the Cookbook itself: any shelf, another collection, or a search, and
  // each tap adds at once, so moving between them never loses what was picked.
  const pickFor = (u: string) => params(u).get('set')
  const salmon = recipeCard({ id: 'r7', title: 'Salmon bowls' })
  const collectStub = (extra: Parameters<typeof stubFetch>[0] = []) =>
    stubHome(fourRows(), [
      ...extra,
      [(u, m) => m === 'GET' && u.startsWith('/api/collections/c1'), () => ({ collection: { id: 'c1', name: 'Rice dishes' }, recipes: [rice], meals: [] })],
      [(u, m) => m === 'GET' && u.startsWith('/api/cookbook/browse'), (u) => ({ set: pickFor(u), label: 'Browse', title: 'All recipes', rule: null, collectionId: null, count: 2, items: [rice, salmon], filterOptions: { courses: [], cuisines: [], tags: [] } })],
      [(u, m) => m === 'POST' && u === '/api/collections/c1/items', () => ({ ok: true })],
    ])
  async function openCollect() {
    renderHome()
    const coll = await screen.findByRole('region', { name: 'Rice dishes' })
    fireEvent.click(within(coll).getByRole('button', { name: 'Add to collection' }))
    return screen.findByRole('dialog', { name: 'Add to Rice dishes' })
  }
  const adds = (calls: Call[]) => calls.filter((c) => c.method === 'POST' && c.url === '/api/collections/c1/items').map((c) => c.body)

  it('adds a recipe or a meal from the Cookbook’s own shelves, each with one tap', async () => {
    const calls = collectStub()
    const dialog = await openCollect()
    expect(within(dialog).getByRole('heading', { name: 'Add to Rice dishes' })).toBeInTheDocument()
    // The collection being filled is not one of the shelves to pull from.
    expect(within(dialog).queryByRole('region', { name: 'Rice dishes' })).not.toBeInTheDocument()
    const recent = await within(dialog).findByRole('region', { name: 'Recently viewed' })
    // Already in the collection: shown as added, not offered again.
    await waitFor(() => expect(within(recent).getByRole('button', { name: /White rice/ })).toBeDisabled())
    expect(within(recent).getByRole('button', { name: /White rice/ })).toHaveTextContent('✓ Added')

    fireEvent.click(within(within(dialog).getByRole('region', { name: 'Your meals' })).getByRole('button', { name: /Shrimp night/ }))
    await waitFor(() => expect(adds(calls)).toEqual([{ mealIds: ['m1'] }]))
    await waitFor(() => expect(within(dialog).getByRole('button', { name: /Shrimp night/ })).toBeDisabled())
    expect(within(dialog).getByRole('status')).toHaveTextContent('Added Shrimp night')

    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('dialog', { name: 'Add to Rice dishes' })).not.toBeInTheDocument()
    expect(await screen.findByRole('region', { name: 'Rice dishes' })).toBeInTheDocument()
  })

  it('searches the whole library, and an item added there stays added on the way back', async () => {
    const calls = collectStub()
    const dialog = await openCollect()
    await within(dialog).findByRole('region', { name: 'Recently viewed' })
    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: 'salmon' } })
    fireEvent.submit(within(dialog).getByRole('search'))
    await waitFor(() => expect(calls.some((c) => c.url.includes('/api/cookbook/browse') && params(c.url).get('set') === 'all' && params(c.url).get('q') === 'salmon')).toBe(true))
    fireEvent.click(await within(dialog).findByRole('button', { name: /Salmon bowls/ }))
    await waitFor(() => expect(adds(calls)).toEqual([{ recipeIds: ['r7'] }]))
    await waitFor(() => expect(within(dialog).getByRole('button', { name: /Salmon bowls/ })).toBeDisabled())
    // The results keep what just happened and Done, as the shelves do.
    expect(within(dialog).getByRole('status')).toHaveTextContent('Added Salmon bowls')
    expect(within(dialog).getByRole('button', { name: 'Done' })).toBeInTheDocument()
    // Its set menu doesn't offer the collection being filled.
    fireEvent.click(within(dialog).getByRole('button', { name: /Recipes and meals|All recipes/ }))
    const menu = await within(dialog).findByRole('menu', { name: 'Choose a set' })
    await waitFor(() => expect(within(menu).getAllByRole('menuitemradio').length).toBeGreaterThan(3))
    expect(within(menu).queryByRole('menuitemradio', { name: /Rice dishes/ })).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Back to Add to Rice dishes' }))
    expect(await within(dialog).findByRole('region', { name: 'Recently viewed' })).toBeInTheDocument()
  })

  it('keeps Edit rows open with an error when saving fails', async () => {
    stubHome(fourRows(), [[(u, m) => m === 'PUT' && u === '/api/cookbook/rows', () => failWith(500)]])
    renderHome()
    await screen.findByText('Recently viewed')
    fireEvent.click(screen.getByRole('button', { name: 'Edit rows' }))
    const dialog = screen.getByRole('dialog', { name: 'Edit rows' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/Couldn.t save the rows/)
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('says so when adding fails, and leaves the card to try again', async () => {
    collectStub([[(u, m) => m === 'POST' && u === '/api/collections/c1/items', () => failWith(500)]])
    const dialog = await openCollect()
    const meals = await within(dialog).findByRole('region', { name: 'Your meals' })
    fireEvent.click(within(meals).getByRole('button', { name: /Shrimp night/ }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/Couldn.t add Shrimp night to Rice dishes/)
    expect(within(meals).getByRole('button', { name: /Shrimp night/ })).toBeEnabled()
  })

  it('says so when it can’t tell what is already in the collection', async () => {
    collectStub([[(u, m) => m === 'GET' && u.startsWith('/api/collections/c1'), () => failWith(500)]])
    const dialog = await openCollect()
    expect(await within(dialog).findByText(/Couldn.t check what.s already in Rice dishes/)).toBeInTheDocument()
  })

  it('keeps an empty collection on the home page so it can be filled', async () => {
    stubHome(home({ rows: [row({ key: 'collection:c2', kind: 'collection', title: 'Holiday baking', collectionId: 'c2', items: [], count: 0 })] }))
    renderHome()
    const coll = await screen.findByRole('region', { name: 'Holiday baking' })
    expect(within(coll).getByText(/Nothing in here yet/)).toBeInTheDocument()
    expect(within(coll).getByRole('button', { name: 'Add to collection' })).toBeInTheDocument()
  })
})
