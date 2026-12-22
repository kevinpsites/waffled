import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { CookMode } from './CookMode'
import { TopbarSlotProvider } from './topbar-slot'
import { stubFetch, type Call } from './cookbook.fixtures'

// Finishing Cook mode: the last step reads "Mark cooked" and opens the rate-and-note sheet,
// which logs the cook ONCE — the night's route when Cook mode came from the Plan, else the
// recipe's own route (one per dish for a meal cooked from the Cookbook).

interface Dish {
  id: string
  title: string
  emoji: string
  steps: string[]
}

const SHRIMP: Dish = { id: 'r1', title: 'Honey walnut shrimp', emoji: '🍤', steps: ['Candy the walnuts', 'Fry the shrimp'] }
const RICE: Dish = { id: 'r2', title: 'White rice', emoji: '🍚', steps: ['Rinse the rice', 'Simmer it', 'Fluff it'] }

const detail = (d: Dish) => ({
  recipe: { id: d.id, title: d.title, emoji: d.emoji },
  ingredients: [],
  steps: d.steps.map((instruction, k) => ({ stepNumber: k + 1, instruction, ingredients: [], note: null, timerSeconds: null })),
})

const plate = (dishes: Dish[]) => ({
  meal: {
    id: 'm1',
    name: 'Shrimp night',
    servings: 4,
    isSaved: false,
    createdBy: null,
    createdAt: '2026-12-01T00:00:00Z',
    recipeCount: dishes.length,
    emojis: [],
    totalMinutes: null,
    onHand: null,
    toBuy: 0,
    toBuyNames: [],
    recipes: dishes.map((d, k) => ({ recipeId: d.id, title: d.title, emoji: d.emoji, category: null, role: k === 0 ? 'main' : 'side', sortOrder: k, prepTimeMinutes: null, cookTimeMinutes: null, servings: null, imageUrl: null, cook: null, onHand: null, toBuy: 0, toBuyNames: [] })),
  },
})

function stub(dishes: Dish[], cooks: Record<string, unknown[]> = {}): Call[] {
  return stubFetch([
    [(u, m) => m === 'GET' && u.endsWith('/api/meals/m1'), () => plate(dishes)],
    ...dishes.map((d): [(u: string, m: string) => boolean, () => unknown] => [(u, m) => m === 'GET' && u.endsWith(`/api/recipes/${d.id}`), () => detail(d)]),
    [(u, m) => m === 'GET' && /\/api\/recipes\/[^/]+\/cooks$/.test(u), (u) => ({ cooks: cooks[u.split('/').at(-2)!] ?? [] })],
    [(u, m) => m === 'POST' && u.includes('/cooked'), () => ({ cooks: [], entry: null, recipe: {}, cook: {} })],
  ])
}

const cookPosts = (calls: Call[]) => calls.filter((c) => c.method === 'POST' && c.url.includes('/cooked')).map((c) => c.url.replace(/^.*\/api/, '/api'))

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <TopbarSlotProvider>
        <Routes>
          <Route path="/meals/recipe/:id/cook" element={<CookMode />} />
          <Route path="/meals/meal/:id/cook" element={<CookMode />} />
          <Route path="*" element={<div>elsewhere</div>} />
        </Routes>
      </TopbarSlotProvider>
    </MemoryRouter>,
  )
}

const next = () => fireEvent.click(screen.getByRole('button', { name: /next/i }))

async function rateAndSave(note?: string) {
  const sheet = await screen.findByRole('dialog', { name: 'Mark cooked' })
  if (note) fireEvent.change(within(sheet).getByRole('textbox', { name: 'Note' }), { target: { value: note } })
  fireEvent.click(within(sheet).getByRole('radiogroup', { name: 'Taste' }).querySelector('[aria-label="4"]')!)
  fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
}

describe('CookMode — one recipe', () => {
  it('reads "Mark cooked" on the last step and logs nothing while stepping', async () => {
    const calls = stub([SHRIMP])
    renderAt('/meals/recipe/r1/cook')
    await screen.findByText('Candy the walnuts')
    next()
    await screen.findByText('Fry the shrimp')
    expect(screen.getByRole('button', { name: 'Mark cooked' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Finish/ })).toBeNull()
    expect(cookPosts(calls)).toEqual([])
  })

  it('opens rate-and-note and logs the recipe once with the note and ratings', async () => {
    const calls = stub([SHRIMP])
    renderAt('/meals/recipe/r1/cook')
    await screen.findByText('Candy the walnuts')
    next()
    fireEvent.click(await screen.findByRole('button', { name: 'Mark cooked' }))
    await rateAndSave('Less honey next time')
    await screen.findByText('Nicely done.')
    expect(cookPosts(calls)).toEqual(['/api/recipes/r1/cooked'])
    const body = calls.find((c) => c.url.endsWith('/api/recipes/r1/cooked'))!.body as Record<string, unknown>
    expect(body).toMatchObject({ note: 'Less honey next time', taste: 4 })
  })

  it('logs the planned night instead when Cook mode came from the Plan', async () => {
    const calls = stub([SHRIMP])
    renderAt('/meals/recipe/r1/cook?entry=e1')
    await screen.findByText('Candy the walnuts')
    next()
    fireEvent.click(await screen.findByRole('button', { name: 'Mark cooked' }))
    await rateAndSave()
    await screen.findByText('Nicely done.')
    expect(cookPosts(calls)).toEqual(['/api/meals/entries/e1/cooked'])
  })

  it('Cancel goes back to the last step and logs nothing', async () => {
    const calls = stub([SHRIMP])
    renderAt('/meals/recipe/r1/cook')
    await screen.findByText('Candy the walnuts')
    next()
    fireEvent.click(await screen.findByRole('button', { name: 'Mark cooked' }))
    const sheet = await screen.findByRole('dialog', { name: 'Mark cooked' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByText('Fry the shrimp')).toBeInTheDocument()
    expect(cookPosts(calls)).toEqual([])
  })

  it('shows the note from the last cook on the first step only', async () => {
    stub([SHRIMP], {
      r1: [
        { id: 'c2', recipeId: 'r1', cookedOn: '2026-11-20', note: null, taste: 5, filling: null, cost: null, entryId: null, createdBy: null, createdAt: '' },
        { id: 'c1', recipeId: 'r1', cookedOn: '2026-10-30', note: 'Fried too long, shrimp got tough.', taste: 3, filling: null, cost: null, entryId: null, createdBy: null, createdAt: '' },
      ],
    })
    renderAt('/meals/recipe/r1/cook')
    const note = await screen.findByText(/Fried too long, shrimp got tough\./)
    expect(note.closest('.cm-lastnote')?.textContent).toContain('Oct 30')
    next()
    await screen.findByText('Fry the shrimp')
    expect(screen.queryByText(/Fried too long/)).toBeNull()
  })

  it('shows no last-time note when no cook has one', async () => {
    stub([SHRIMP], { r1: [] })
    renderAt('/meals/recipe/r1/cook')
    await screen.findByText('Candy the walnuts')
    await waitFor(() => expect(document.querySelector('.cm-lastnote')).toBeNull())
  })
})

describe('CookMode — a meal', () => {
  it('a dish that is not the last reads "Next dish" and moves on without logging', async () => {
    const calls = stub([SHRIMP, RICE])
    renderAt('/meals/meal/m1/cook')
    await screen.findByText('Candy the walnuts')
    next()
    await screen.findByText('Fry the shrimp')
    expect(screen.queryByRole('button', { name: 'Mark cooked' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Next dish' }))
    await screen.findByText('Rinse the rice')
    expect(screen.getAllByRole('tab')[0].textContent).toContain('✓ Done')
    expect(cookPosts(calls)).toEqual([])
  })

  it('the last dish’s last step reads "Mark cooked" and logs every dish once, by recipe, from the Cookbook', async () => {
    const calls = stub([SHRIMP, RICE])
    renderAt('/meals/meal/m1/cook')
    await screen.findByText('Candy the walnuts')
    next()
    fireEvent.click(await screen.findByRole('button', { name: 'Next dish' }))
    await screen.findByText('Rinse the rice')
    next()
    next()
    fireEvent.click(await screen.findByRole('button', { name: 'Mark cooked' }))
    await rateAndSave('Great night')
    await screen.findByText('Nicely done.')
    expect(cookPosts(calls).sort()).toEqual(['/api/recipes/r1/cooked', '/api/recipes/r2/cooked'])
    for (const c of calls.filter((c) => c.method === 'POST')) expect(c.body).toMatchObject({ note: 'Great night', taste: 4 })
  })

  it('logs the planned night once, never each dish, when it came from the Plan', async () => {
    const calls = stub([SHRIMP, RICE])
    renderAt('/meals/meal/m1/cook?entry=e1')
    await screen.findByText('Candy the walnuts')
    next()
    fireEvent.click(await screen.findByRole('button', { name: 'Next dish' }))
    await screen.findByText('Rinse the rice')
    next()
    next()
    fireEvent.click(await screen.findByRole('button', { name: 'Mark cooked' }))
    await rateAndSave()
    await screen.findByText('Nicely done.')
    expect(cookPosts(calls)).toEqual(['/api/meals/entries/e1/cooked'])
  })

  it('each tab says where its dish is: not started, its step, or done', async () => {
    stub([SHRIMP, RICE])
    renderAt('/meals/meal/m1/cook')
    await screen.findByText('Candy the walnuts')
    let tabs = screen.getAllByRole('tab')
    expect(tabs[0].textContent).toContain('Step 1 of 2')
    expect(tabs[1].textContent).toContain('Not started')
    next()
    fireEvent.click(await screen.findByRole('button', { name: 'Next dish' }))
    await screen.findByText('Rinse the rice')
    tabs = screen.getAllByRole('tab')
    expect(tabs[0].textContent).toContain('✓ Done')
    expect(tabs[1].textContent).toContain('Step 1 of 3')
  })

  it('a tab shows its dish’s running timer', async () => {
    stub([SHRIMP, RICE])
    renderAt('/meals/meal/m1/cook')
    await screen.findByText('Candy the walnuts')
    fireEvent.click(screen.getAllByRole('tab')[1])
    await screen.findByText('Rinse the rice')
    fireEvent.click(screen.getByRole('button', { name: /add timer/i }))
    fireEvent.change(screen.getByLabelText(/minutes/i), { target: { value: '14' } })
    fireEvent.click(screen.getByRole('button', { name: /start timer/i }))
    fireEvent.click(screen.getAllByRole('tab')[0])
    await screen.findByText('Candy the walnuts')
    expect(screen.getAllByRole('tab')[1].textContent).toMatch(/1[34]:\d\d/)
    expect(screen.getAllByRole('tab')[0].textContent).not.toMatch(/\d+:\d\d/)
  })
})
