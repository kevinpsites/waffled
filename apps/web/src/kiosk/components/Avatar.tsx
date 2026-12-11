import type { CSSProperties, MouseEvent } from 'react'

type AvSize = 'sm' | 'md' | 'lg'

/// Whatever a synced person looks like wherever they turn up — only the four fields a face needs.
export interface AvPerson {
  personId?: string | null
  name?: string | null
  avatarEmoji?: string | null
  colorHex?: string | null
}

/// The neutral grey for a person with no colour of their own (the light `--ink-3`). A hex,
/// not the CSS variable, because faces wash it with an alpha suffix (see `avTint`).
export const NO_PERSON_COLOR = '#A6A29B'

/// A person's colour as a soft background wash. `22` is the alpha suffix every face in the
/// app uses; surfaces with their OWN face element share the colour rule, not the markup.
export const avTint = (colorHex?: string | null): string => `${colorHex ?? NO_PERSON_COLOR}22`

interface PersonAvProps {
  person: AvPerson
  size?: AvSize
  /// A surface with its own face style (`rw-av`, `shop-av`, …) replaces the `av <size>` classes.
  className?: string
  /// Background for a person with no colour, where a surface wants something other than the grey wash.
  noColor?: string
  style?: CSSProperties
  as?: 'div' | 'span'
  onClick?: (e: MouseEvent) => void
  /// Accessible name when the face is a button (`onClick`).
  label?: string
}

/// One real person's face — the one avatar every surface draws.
export function PersonAv({ person, size = 'sm', className, noColor, style, as: Tag = 'div', onClick, label }: PersonAvProps) {
  const background = !person.colorHex && noColor ? noColor : avTint(person.colorHex)
  return (
    <Tag
      className={className ?? `av ${size}`}
      style={{ background, ...style }}
      title={person.name ?? undefined}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      aria-label={onClick ? label : undefined}
    >
      {person.avatarEmoji ?? '🙂'}
    </Tag>
  )
}

/// Overlapping faces for a group. Shows everyone unless given a `max` — a cap belongs to
/// the surface whose layout needs one, not to every list of participants.
export function AvatarStack({ members, max, size = 'sm' }: { members: AvPerson[]; max?: number; size?: AvSize }) {
  if (members.length === 0) return null
  return (
    <div className="avstack">
      {(max == null ? members : members.slice(0, max)).map((m, i) => (
        <PersonAv key={m.personId ?? m.name ?? i} person={m} size={size} />
      ))}
    </div>
  )
}
