// A label and a number between minus and plus buttons, on a panel pill (servings and the like).
export function Stepper({
  label,
  value,
  onChange,
  min = 1,
  max,
  decLabel = 'Fewer',
  incLabel = 'More',
}: {
  label: string
  value: number
  onChange: (n: number) => void
  min?: number
  max?: number
  decLabel?: string
  incLabel?: string
}) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <span className="stepper-l">{label}</span>
      <button type="button" className="icon-btn" aria-label={decLabel} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 12h14" />
        </svg>
      </button>
      <span className="stepper-n" aria-live="polite">
        {value}
      </span>
      <button type="button" className="icon-btn" aria-label={incLabel} disabled={max != null && value >= max} onClick={() => onChange(max != null ? Math.min(max, value + 1) : value + 1)}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
    </div>
  )
}
