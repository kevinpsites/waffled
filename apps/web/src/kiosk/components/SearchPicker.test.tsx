import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { SearchPicker, searchPickerOptions, type SearchPickerOption } from './SearchPicker'

// A single-choice list with a search field: filters as you type, the current choice stays
// visible, arrows/Enter/Esc work from the field, and an empty state says what didn't match.

const TAGS: SearchPickerOption[] = ['Seafood', 'Green veg', 'Rice dishes', 'Greek', 'Vegetarian'].map((t) => ({ value: t, label: t }))

function Harness({ initial = '', onChange = () => {} }: { initial?: string; onChange?: (v: string) => void }) {
  const [value, setValue] = useState(initial)
  return (
    <SearchPicker
      label="Tag"
      noun="tags"
      options={TAGS}
      value={value}
      onChange={(v) => {
        setValue(v)
        onChange(v)
      }}
    />
  )
}

const field = () => screen.getByRole('combobox', { name: 'Tag' })
const optionNames = () => within(screen.getByRole('listbox', { name: 'Tag' })).queryAllByRole('option').map((o) => o.textContent)

describe('searchPickerOptions', () => {
  it('puts the current choice first when not searching', () => {
    expect(searchPickerOptions(TAGS, '', 'Rice dishes').map((o) => o.value)).toEqual(['Rice dishes', 'Seafood', 'Green veg', 'Greek', 'Vegetarian'])
  })

  it('keeps only matches, case-insensitive, with the ones that start with the query first', () => {
    expect(searchPickerOptions(TAGS, 'VEG', '').map((o) => o.value)).toEqual(['Vegetarian', 'Green veg'])
  })

  it('leaves out a current choice that does not match', () => {
    expect(searchPickerOptions(TAGS, 'gre', 'Seafood').map((o) => o.value)).toEqual(['Green veg', 'Greek'])
  })
})

describe('SearchPicker', () => {
  it('lists every option with the current choice checked and named next to the label', () => {
    render(<Harness initial="Rice dishes" />)
    expect(optionNames()).toEqual(['Rice dishes', 'Seafood', 'Green veg', 'Greek', 'Vegetarian'])
    expect(screen.getByRole('option', { name: 'Rice dishes' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('option', { name: 'Seafood' })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByText('Rice dishes', { selector: '.sp-current' })).toBeInTheDocument()
  })

  it('filters as you type and picks with a tap', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    fireEvent.change(field(), { target: { value: 'gre' } })
    expect(optionNames()).toEqual(['Green veg', 'Greek'])
    fireEvent.click(screen.getByRole('option', { name: 'Greek' }))
    expect(onChange).toHaveBeenCalledWith('Greek')
    expect(screen.getByRole('option', { name: 'Greek' })).toHaveAttribute('aria-selected', 'true')
  })

  it('keeps the row order when you tap another option, so nothing jumps under your finger', () => {
    render(<Harness initial="Rice dishes" />)
    fireEvent.click(screen.getByRole('option', { name: 'Greek' }))
    expect(optionNames()).toEqual(['Rice dishes', 'Seafood', 'Green veg', 'Greek', 'Vegetarian'])
    expect(screen.getByRole('option', { name: 'Greek' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Greek', { selector: '.sp-current' })).toBeInTheDocument()
  })

  it('moves with the arrow keys and picks with Enter', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    fireEvent.change(field(), { target: { value: 'e' } })
    const first = optionNames()[0]
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    fireEvent.keyDown(field(), { key: 'ArrowUp' })
    const active = document.getElementById(field().getAttribute('aria-activedescendant') ?? '')
    expect(active?.textContent).toBe(optionNames()[1])
    expect(active?.textContent).not.toBe(first)
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith(optionNames()[1])
  })

  it('says what did not match', () => {
    render(<Harness />)
    fireEvent.change(field(), { target: { value: 'tofu' } })
    expect(optionNames()).toEqual([])
    expect(screen.getByText('No tags match ‘tofu’')).toBeInTheDocument()
  })

  it('clears the search with Esc and lets the next Esc through to the sheet', () => {
    const outer = vi.fn()
    document.addEventListener('keydown', outer)
    render(<Harness />)
    fireEvent.change(field(), { target: { value: 'tofu' } })
    fireEvent.keyDown(field(), { key: 'Escape' })
    expect(field()).toHaveValue('')
    expect(outer).not.toHaveBeenCalled()
    fireEvent.keyDown(field(), { key: 'Escape' })
    expect(outer).toHaveBeenCalledTimes(1)
    document.removeEventListener('keydown', outer)
  })

  it('shows loading while the options are on their way', () => {
    render(<SearchPicker label="Collection" noun="collections" options={null} value="" onChange={() => {}} />)
    expect(screen.getByText('Loading…')).toBeInTheDocument()
  })

  it('says when there is nothing to choose yet', () => {
    render(<SearchPicker label="Collection" noun="collections" options={[]} value="" onChange={() => {}} />)
    expect(screen.getByText('No collections yet')).toBeInTheDocument()
  })
})
