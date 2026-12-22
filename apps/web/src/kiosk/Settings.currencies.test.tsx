import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { Settings } from './Settings'
import { Toaster } from './components/Toast'

const household = { id: 'h1', name: 'The Family', timezone: 'America/Chicago', weekStart: 'sunday', ownerPersonId: 'p1' }
const members = [
  { id: 'p1', name: 'Kevin', memberType: 'adult', isAdmin: true, avatarEmoji: '🐻', colorHex: '#2F7FED', birthday: null, showOnKiosk: true, hasLogin: true, isOwner: true },
]
const currencies = [
  { id: 'c1', key: 'stars', label: 'Stars', symbol: '⭐', color: null, isDefault: true, spendable: true, sortOrder: 0 },
  { id: 'c2', key: 'bucks', label: 'Bucks', symbol: '$', color: null, isDefault: false, spendable: false, sortOrder: 1 },
]

function mockApi() {
  globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url)
    const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
    if (u.includes('/api/currencies') && init?.method && init.method !== 'GET') return { ok: false, status: 500, json: async () => ({ error: 'boom' }) }
    if (u.includes('/api/currencies')) return ok({ currencies })
    if (u.includes('/api/conversions')) return ok({ conversions: [] })
    if (u.includes('/api/household/settings')) return ok({ household, members })
    if (u.includes('/api/household')) return ok({ provisioned: true, household, person: members[0] })
    if (u.includes('/api/persons')) return ok({ persons: [] })
    return { ok: false, status: 404, json: async () => ({}) }
  }) as unknown as typeof fetch
}

async function openCurrencies() {
  render(<MemoryRouter><Settings /><Toaster /></MemoryRouter>)
  await screen.findByText('Kevin')
  fireEvent.click(screen.getByText('Chores & Rewards'))
  await screen.findByDisplayValue('Bucks')
}

describe('Settings → Currencies failures', () => {
  it('says so when a currency toggle fails to save', async () => {
    mockApi()
    await openCurrencies()
    fireEvent.click(screen.getByRole('button', { name: 'Earn-only' }))
    expect(await screen.findByText(/Couldn’t save that currency change/)).toBeInTheDocument()
  })

  it('puts a failed rename back to the saved label', async () => {
    mockApi()
    await openCurrencies()
    const input = screen.getByDisplayValue('Bucks')
    fireEvent.change(input, { target: { value: 'Dollars' } })
    fireEvent.blur(input)
    expect(await screen.findByText(/Couldn’t save that currency change/)).toBeInTheDocument()
    expect(screen.getByDisplayValue('Bucks')).toBeInTheDocument()
  })

  it('says so when deleting a currency fails', async () => {
    mockApi()
    await openCurrencies()
    fireEvent.click(screen.getByRole('button', { name: 'Delete Bucks' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete Bucks' }))
    expect(await screen.findByText(/Couldn’t delete that currency/)).toBeInTheDocument()
  })
})
