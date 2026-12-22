import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const refetch = vi.fn()
let state: { disabled: boolean; error: boolean } = { disabled: false, error: false }

vi.mock('../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../lib/api')>('../lib/api')
  return {
    ...actual,
    usePantry: () => ({
      items: [], locations: [], showOnToday: true, avoidAllergens: [], allergenPeople: {}, lowThreshold: 1,
      locationIcons: {}, staleMonths: 6, loading: false, ...state, refetch,
    }),
  }
})

import { Pantry } from './Pantry'

const renderPantry = () => render(<MemoryRouter><Pantry /></MemoryRouter>)

describe('Pantry load states', () => {
  beforeEach(() => { refetch.mockReset() })

  it('says the module is off only when it is', () => {
    state = { disabled: true, error: false }
    renderPantry()
    expect(screen.getByText(/Pantry isn't enabled/)).toBeTruthy()
  })

  it('shows a load error as an error, with a retry', () => {
    state = { disabled: false, error: true }
    renderPantry()
    expect(screen.queryByText(/Pantry isn't enabled/)).toBeNull()
    expect(screen.getByText(/Couldn't load the pantry/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(refetch).toHaveBeenCalled()
  })
})
