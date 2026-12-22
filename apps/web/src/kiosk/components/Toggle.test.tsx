import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { useState } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { Toggle } from './Toggle'
import { PersonModal } from './PersonModal'

function Harness() {
  const [on, setOn] = useState(false)
  return <Toggle on={on} onChange={setOn} label="Weekly check-in" />
}

describe('Toggle', () => {
  it('is a focusable native button with switch semantics', () => {
    render(<Harness />)
    const sw = screen.getByRole('switch', { name: 'Weekly check-in' })
    expect(sw.tagName).toBe('BUTTON')
    expect(sw).toHaveAttribute('type', 'button')
    sw.focus()
    expect(document.activeElement).toBe(sw)
  })

  // A native button turns Space/Enter into a click; jsdom doesn't synthesise that, so the
  // click stands in for the key and the tagName check above is what guarantees it.
  it('flips aria-checked when activated', () => {
    render(<Harness />)
    const sw = screen.getByRole('switch', { name: 'Weekly check-in' })
    expect(sw).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(sw)
    expect(sw).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(sw)
    expect(sw).toHaveAttribute('aria-checked', 'false')
  })

  it('has a visible keyboard focus ring', () => {
    const css = readFileSync(resolve(__dirname, '../../styles/waffled.css'), 'utf8')
    expect(css).toMatch(/\.toggle:focus-visible\s*\{[^}]*outline/)
  })
})

describe('PersonModal switches', () => {
  it('are named, keyboard-reachable buttons', () => {
    render(<PersonModal person={null} onClose={() => {}} onSaved={() => {}} />)
    for (const name of ['Admin (full management)', 'Show on Kiosk']) {
      const sw = screen.getByRole('switch', { name })
      expect(sw.tagName).toBe('BUTTON')
    }
  })
})
