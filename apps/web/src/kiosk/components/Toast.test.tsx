import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Toaster, useNotify, notify, reportFailure, TOAST_MS } from './Toast'

afterEach(() => vi.useRealTimers())

function NotifyButton() {
  const { error } = useNotify()
  return <button onClick={() => error('Couldn’t save that.')}>go</button>
}

describe('Toaster', () => {
  it('renders nothing until something is notified', () => {
    const { container } = render(<Toaster />)
    expect(container.querySelector('.toast')).toBeNull()
    // The live region is always mounted so screen readers announce the first toast.
    expect(screen.getByRole('status')).toBeInTheDocument()
  })

  it('shows a message from notify() in a polite live region', () => {
    render(<Toaster />)
    act(() => notify('Saved'))
    const region = screen.getByRole('status')
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region).toHaveTextContent('Saved')
  })

  it('auto-dismisses after TOAST_MS', () => {
    vi.useFakeTimers()
    render(<Toaster />)
    act(() => notify('Saved'))
    expect(screen.getByText('Saved')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(TOAST_MS + 10))
    expect(screen.queryByText('Saved')).toBeNull()
  })

  it('dismisses on the close button', () => {
    render(<Toaster />)
    act(() => notify('Saved'))
    fireEvent.click(screen.getByRole('button', { name: /dismiss/i }))
    expect(screen.queryByText('Saved')).toBeNull()
  })

  it('collapses an identical message instead of stacking it', () => {
    render(<Toaster />)
    act(() => {
      notify('Couldn’t save that.', { tone: 'error' })
      notify('Couldn’t save that.', { tone: 'error' })
    })
    expect(screen.getAllByText('Couldn’t save that.')).toHaveLength(1)
  })
})

describe('useNotify', () => {
  it('raises an error-toned toast', () => {
    render(<><Toaster /><NotifyButton /></>)
    fireEvent.click(screen.getByText('go'))
    const toast = screen.getByText('Couldn’t save that.').closest('.toast')
    expect(toast).toHaveClass('toast-error')
  })
})

describe('reportFailure', () => {
  it('shows the plain-language message, not the raw error', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<Toaster />)
    act(() => reportFailure(new Error('HTTP 500 /api/x'), 'Couldn’t rename the list.'))
    expect(screen.getByText('Couldn’t rename the list.')).toBeInTheDocument()
    expect(screen.queryByText(/HTTP 500/)).toBeNull()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
