import { renderHook, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const apiGet = vi.fn()
vi.mock('./client', () => ({
  apiGet: (path: string) => apiGet(path),
  apiSend: vi.fn(),
  apiDelete: vi.fn(),
}))

import { usePantry } from './pantry'

const httpError = (status: number) => Object.assign(new Error(`/api/pantry -> ${status}`), { status })

describe('usePantry load failures', () => {
  beforeEach(() => { apiGet.mockReset() })

  it('reports a turned-off module as disabled', async () => {
    apiGet.mockImplementation(async () => { throw httpError(403) })
    const { result } = renderHook(() => usePantry())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.disabled).toBe(true)
    expect(result.current.error).toBe(false)
  })

  it('reports any other failure as an error, not as disabled', async () => {
    apiGet.mockImplementation(async () => { throw httpError(500) })
    const { result } = renderHook(() => usePantry())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.error).toBe(true)
    expect(result.current.disabled).toBe(false)
  })
})
