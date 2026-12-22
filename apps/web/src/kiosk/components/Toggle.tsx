// The design-system on/off switch: the `.toggle` pill as a real button, so Tab reaches it
// and Space/Enter flip it. `label` is its accessible name; wrap it in a <label> with
// visible text when the row should be clickable too.
export function Toggle({ on, onChange, label, disabled }: {
  on: boolean
  onChange: (next: boolean) => void
  label: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`toggle ${on ? 'on' : ''}`}
      disabled={disabled}
      onClick={() => onChange(!on)}
    />
  )
}
