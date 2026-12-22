import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router'

const refetch = vi.fn()

vi.mock('../lib/api', () => ({
  usePersons: () => ({ persons: [{ id: 'p-1', name: 'Hudson', avatarEmoji: '🐢', colorHex: '#25A368' }] }),
  useHousehold: () => ({ household: { id: 'h-1', modules: { waffledBites: true } } }),
  useWaffledBiteDevice: () => ({ device: null, loading: false, error: true, refetch }),
  waffledBitesApi: {},
}))
vi.mock('../lib/modules', () => ({ moduleEnabled: () => true }))
vi.mock('./topbar-slot', () => ({ useTopbarFull: () => {} }))
vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router')
  return { ...actual, useParams: () => ({ id: 'p-1' }), useNavigate: () => vi.fn() }
})

import { WaffledBiteDevice } from './WaffledBiteDevice'

describe('Waffled-Bite device load failure', () => {
  it('shows the failure, not "No Waffled-Bite paired yet"', () => {
    render(<MemoryRouter><WaffledBiteDevice /></MemoryRouter>)
    expect(screen.queryByText('No Waffled-Bite paired yet')).toBeNull()
    expect(screen.getByText(/Couldn't load Hudson's Waffled-Bite/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(refetch).toHaveBeenCalled()
  })
})
