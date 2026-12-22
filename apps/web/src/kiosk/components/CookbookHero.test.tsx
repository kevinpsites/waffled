import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router'
import { CookbookHero, heroSlides } from './CookbookHero'
import type { CookbookHero as Hero, WeekEntry } from '../../lib/api'
import { recipeCard, stubFetch, tonight } from '../cookbook.fixtures'

// The fixtures' today, 2026-12-02, is a Wednesday; its household week runs Sun Nov 29 – Sat Dec 5.
const TODAY = '2026-12-02'

function Where() {
  const l = useLocation()
  return <div data-testid="where">{l.pathname + l.search}</div>
}
const where = () => screen.getByTestId('where').textContent ?? ''

function renderHero(hero: Hero | null, week: WeekEntry[], today = TODAY) {
  const ui = (w: WeekEntry[]) => (
    <MemoryRouter initialEntries={['/meals/cookbook']}>
      <Routes>
        <Route path="/meals/cookbook" element={<CookbookHero hero={hero} week={w} today={today} />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  )
  const r = render(ui(week))
  return { ...r, rerenderWeek: (w: WeekEntry[]) => r.rerender(ui(w)) }
}

const recipeNight = (id: string, date: string, title: string, over: Partial<WeekEntry> = {}): WeekEntry =>
  tonight({
    id,
    date,
    kind: 'recipe',
    mealId: null,
    meal: null,
    recipeId: `r-${id}`,
    recipe: { title, emoji: '🍲', category: null, prepTimeMinutes: 10, cookTimeMinutes: 20, servings: 4, imageUrl: null },
    dishes: [{ recipeId: `r-${id}`, title, emoji: '🍲', imageUrl: null, course: 'main', role: 'main', source: 'recipe', slotId: null, pickIndex: null, locked: false }],
    ...over,
  })

const mealNight = (id: string, date: string, name: string, over: Partial<WeekEntry> = {}): WeekEntry =>
  tonight({ id, date, mealId: `m-${id}`, meal: { id: `m-${id}`, name, servings: 4, recipes: [] }, ...over })

const week = (): WeekEntry[] => [
  recipeNight('e-mon', '2026-11-30', 'Chili', { status: 'cooked' }),
  mealNight('e-tue', '2026-12-01', 'Taco Tuesday'),
  tonight(),
  mealNight('e-thu', '2026-12-03', 'Salmon night'),
  recipeNight('e-fri', '2026-12-04', 'Pizza'),
]

const slide = (n: number, of = 5) => screen.getByRole('group', { name: `${n} of ${of}` })
const current = () => screen.getByRole('button', { current: true })

describe('heroSlides', () => {
  it('puts the suggestion in tonight’s date position when tonight has nothing planned', () => {
    const suggestion: Hero = { kind: 'suggestion', recipe: recipeCard({ id: 'r9', title: 'Tikka masala' }) }
    const nights = week().filter((e) => e.date !== TODAY)
    const { slides, start } = heroSlides(suggestion, nights, TODAY)
    expect(slides.map((s) => s.key)).toEqual(['e-mon', 'e-tue', 'suggestion', 'e-thu', 'e-fri'])
    expect(start).toBe(2)
  })

  it('starts on tonight', () => {
    const { slides, start } = heroSlides({ kind: 'tonight', entry: tonight() }, week(), TODAY)
    expect(slides).toHaveLength(5)
    expect(start).toBe(2)
  })

  it('is the single hero when the week has nothing planned', () => {
    const { slides, start } = heroSlides({ kind: 'tonight', entry: tonight() }, [], TODAY)
    expect(slides.map((s) => s.key)).toEqual(['e1'])
    expect(start).toBe(0)
  })

  it('starts on the next planned night when there is nothing to suggest tonight', () => {
    const nights = week().filter((e) => e.date !== TODAY)
    const { slides, start } = heroSlides(null, nights, TODAY)
    expect(slides).toHaveLength(4)
    expect(slides[start].key).toBe('e-thu')
  })
})

describe('CookbookHero — the week carousel', () => {
  it('draws one card per planned dinner, each with its day eyebrow, starting on tonight', () => {
    renderHero({ kind: 'tonight', entry: tonight() }, week())
    expect(within(slide(1)).getByText('Mon · cooked ✓')).toBeInTheDocument()
    expect(within(slide(2)).getByText('Tue · not cooked')).toBeInTheDocument()
    expect(within(slide(3)).getByText('Tonight · from your plan')).toBeInTheDocument()
    expect(within(slide(4)).getByText('Tomorrow')).toBeInTheDocument()
    expect(within(slide(5)).getByText('Fri · from your plan')).toBeInTheDocument()
    expect(within(slide(4)).getByRole('heading', { name: 'Salmon night' })).toBeInTheDocument()
    expect(current()).toHaveAccessibleName('Tonight')
    expect(screen.getByRole('status')).toHaveTextContent('3 of 5')
  })

  it('offers Start cooking on tonight’s card only', () => {
    renderHero({ kind: 'tonight', entry: tonight() }, week())
    expect(screen.getAllByRole('button', { name: 'Start cooking' })).toHaveLength(1)
    expect(within(screen.getByRole('region', { name: 'Tonight' })).getByRole('button', { name: 'Start cooking' })).toBeInTheDocument()
    expect(within(slide(5)).getByRole('button', { name: 'Open recipe' })).toBeInTheDocument()
  })

  it('opens another night’s meal with its own entry', () => {
    renderHero({ kind: 'tonight', entry: tonight() }, week())
    fireEvent.click(within(slide(4)).getByRole('button', { name: 'Open meal' }))
    expect(where()).toBe('/meals/build/m-e-thu?entry=e-thu')
  })

  it('rerolls an upcoming night’s picks but not a past night’s', async () => {
    const calls = stubFetch([])
    renderHero({ kind: 'tonight', entry: tonight() }, week())
    expect(within(slide(2)).queryByRole('button', { name: /Reroll/ })).not.toBeInTheDocument()
    fireEvent.click(within(slide(4)).getByRole('button', { name: 'Reroll side' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/meals/entries/e-thu/reroll')).toBe(true))
  })

  it('moves with the arrows, the dots and the arrow keys', () => {
    renderHero({ kind: 'tonight', entry: tonight() }, week())
    fireEvent.click(screen.getByRole('button', { name: 'Next night' }))
    expect(current()).toHaveAccessibleName('Tomorrow')
    fireEvent.click(screen.getByRole('button', { name: 'Mon' }))
    expect(current()).toHaveAccessibleName('Mon')
    expect(screen.getByRole('button', { name: 'Previous night' })).toBeDisabled()
    fireEvent.keyDown(screen.getByRole('region', { name: 'This week’s dinners' }), { key: 'ArrowRight' })
    expect(current()).toHaveAccessibleName('Tue')
    expect(screen.getByRole('status')).toHaveTextContent('2 of 5')
  })

  it('stays on the card you are looking at when the home reloads', () => {
    const { rerenderWeek } = renderHero({ kind: 'tonight', entry: tonight() }, week())
    fireEvent.click(screen.getByRole('button', { name: 'Fri' }))
    rerenderWeek(week())
    expect(current()).toHaveAccessibleName('Fri')
  })

  it('shows the suggestion in tonight’s place when tonight has nothing planned', () => {
    const suggestion: Hero = { kind: 'suggestion', recipe: recipeCard({ id: 'r9', title: 'Tikka masala' }) }
    renderHero(suggestion, week().filter((e) => e.date !== TODAY))
    expect(within(slide(3, 5)).getByText(/Nothing planned tonight/)).toBeInTheDocument()
    expect(current()).toHaveAccessibleName('Tonight')
  })

  it('is a single card with no carousel chrome when the week has nothing planned', () => {
    renderHero({ kind: 'tonight', entry: tonight() }, [])
    expect(screen.getByRole('region', { name: 'Tonight' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Next night' })).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
