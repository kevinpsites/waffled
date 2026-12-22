import { useEffect, useRef, useState, type ReactNode } from 'react'

// A popover menu anchored under its trigger: closes on an outside press or Escape.
// `PillMenu` is the common single-choice filter pill built on it; anything with a custom
// trigger (a title that opens a menu) renders <PopMenu> with its own button.
export function usePopover() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return { open, setOpen, ref }
}

export function PopMenu({ label, align = 'left', children }: { label: string; align?: 'left' | 'right'; children: ReactNode }) {
  return (
    <div className={`pop-menu ${align === 'right' ? 'right' : ''}`} role="menu" aria-label={label}>
      {children}
    </div>
  )
}

export function MenuItem({
  checked,
  count,
  onSelect,
  children,
}: {
  checked?: boolean
  count?: number | null
  onSelect: () => void
  children: ReactNode
}) {
  const radio = checked !== undefined
  return (
    <button
      type="button"
      role={radio ? 'menuitemradio' : 'menuitem'}
      aria-checked={radio ? checked : undefined}
      className={`pop-item ${checked ? 'on' : ''}`}
      onClick={onSelect}
    >
      <span className="pop-item-t">{children}</span>
      {count != null && <span className="pop-item-c">{count}</span>}
    </button>
  )
}

export function MenuGroup({ label }: { label: string }) {
  return (
    <div className="pop-group eyebrow" role="presentation">
      {label}
    </div>
  )
}

export const CHEVRON_DOWN = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M6 9l6 6 6-6" />
  </svg>
)

export interface PillOption {
  value: string
  label: string
}

// A filter pill that picks one value (or none: `anyLabel` clears it). The pill reads
// "Course" when unset and "Course: Side" when set.
export function PillMenu({
  label,
  value,
  options,
  onChange,
  anyLabel,
  align,
}: {
  label: string
  value: string | undefined
  options: PillOption[]
  onChange: (v: string | undefined) => void
  anyLabel?: string
  align?: 'left' | 'right'
}) {
  const { open, setOpen, ref } = usePopover()
  const current = options.find((o) => o.value === value)
  const pick = (v: string | undefined) => {
    onChange(v)
    setOpen(false)
  }
  return (
    <div className="pop-wrap" ref={ref}>
      <button
        type="button"
        className={`pill ${current ? 'pill-on' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {current ? `${label}: ${current.label}` : label}
        {CHEVRON_DOWN}
      </button>
      {open && (
        <PopMenu label={label} align={align}>
          {anyLabel && (
            <MenuItem checked={!current} onSelect={() => pick(undefined)}>
              {anyLabel}
            </MenuItem>
          )}
          {options.map((o) => (
            <MenuItem key={o.value} checked={o.value === value} onSelect={() => pick(o.value)}>
              {o.label}
            </MenuItem>
          ))}
        </PopMenu>
      )}
    </div>
  )
}
