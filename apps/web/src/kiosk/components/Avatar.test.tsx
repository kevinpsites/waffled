import { fireEvent, render, screen } from '@testing-library/react'
import { PersonAv, AvatarStack, avTint, NO_PERSON_COLOR } from './Avatar'

const wally = { personId: 'p1', name: 'Wally', avatarEmoji: '🐢', colorHex: '#25A368' }

describe('PersonAv', () => {
  it('tints from the stored hex and names the person for a hover', () => {
    render(<PersonAv person={wally} />)
    const av = screen.getByTitle('Wally')
    expect(av.textContent).toBe('🐢')
    expect(av.className).toContain('av')
    // jsdom normalises `#hex22` to rgba; the 0.133 alpha IS the `22` suffix.
    expect(av.style.background).toContain('rgba(37, 163, 104')
  })

  // A person with no colour or emoji still has to render as a face rather than a hole.
  it('falls back to the neutral tint and a plain face', () => {
    render(<PersonAv person={{ personId: 'p2', name: null, avatarEmoji: null, colorHex: null }} />)
    const av = screen.getByText('🙂')
    expect(av.style.background).toContain('rgba(166, 162, 155')
    expect(av.getAttribute('title')).toBeNull()
  })

  it('takes a size', () => {
    render(<PersonAv person={wally} size="lg" />)
    expect(screen.getByTitle('Wally').className).toContain('lg')
  })
})

describe('PersonAv on surfaces with their own face style', () => {
  it('takes the surface class in place of the av size classes', () => {
    render(<PersonAv person={wally} className="rw-av" />)
    expect(screen.getByTitle('Wally').className).toBe('rw-av')
  })

  it('uses the surface fallback only for a person with no colour', () => {
    render(<PersonAv person={{ name: 'Nobody', avatarEmoji: '🙂' }} noColor="var(--panel)" />)
    expect(screen.getByTitle('Nobody').style.background).toBe('var(--panel)')
    render(<PersonAv person={wally} noColor="var(--panel)" />)
    expect(screen.getByTitle('Wally').style.background).toContain('rgba(37, 163, 104')
  })

  it('renders as a span and merges extra style over the tint', () => {
    render(<PersonAv person={wally} as="span" style={{ marginLeft: -8, width: 22 }} />)
    const av = screen.getByTitle('Wally')
    expect(av.tagName).toBe('SPAN')
    expect(av.style.marginLeft).toBe('-8px')
    expect(av.style.width).toBe('22px')
    expect(av.style.background).toContain('rgba(37, 163, 104')
  })

  it('becomes a labelled button when it takes a click', () => {
    const onClick = vi.fn()
    render(<PersonAv person={wally} onClick={onClick} label="Assign" />)
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('is not a button without a click', () => {
    render(<PersonAv person={wally} />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('NO_PERSON_COLOR', () => {
  it('is the neutral grey every no-colour face is washed from', () => {
    expect(NO_PERSON_COLOR).toBe('#A6A29B')
    expect(avTint(null)).toBe('#A6A29B22')
  })
})

describe('AvatarStack', () => {
  const five = [1, 2, 3, 4, 5].map((n) => ({ personId: `p${n}`, name: `P${n}`, avatarEmoji: '🙂', colorHex: null }))

  it('overlaps the faces and shows everyone by default', () => {
    const { container } = render(<AvatarStack members={five} />)
    expect(container.querySelector('.avstack')).toBeTruthy()
    expect(container.querySelectorAll('.av').length).toBe(5)
  })

  it('takes a cap where a card\u2019s layout needs one', () => {
    const { container } = render(<AvatarStack members={five} max={2} />)
    expect(container.querySelectorAll('.av').length).toBe(2)
  })

  it('renders nothing for nobody', () => {
    const { container } = render(<AvatarStack members={[]} />)
    expect(container.querySelector('.avstack')).toBeNull()
  })
})
