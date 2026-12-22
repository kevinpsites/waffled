// A 1–5 rating as five round buttons. Optional: tapping the chosen value again clears it.
export function RatingInput({ label, value, onChange }: { label: string; value: number | null; onChange: (v: number | null) => void }) {
  return (
    <div className="rating-input">
      <span className="rating-input-l" aria-hidden="true">
        {label}
      </span>
      <div role="radiogroup" aria-label={label} className="rating-input-dots">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            aria-label={String(n)}
            className={`rating-dot ${value != null && n <= value ? 'on' : ''}`}
            onClick={() => onChange(value === n ? null : n)}
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  )
}
