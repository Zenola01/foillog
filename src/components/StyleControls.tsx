import { fmtNum } from '../lib/units'
import { VALUE_COLORS } from '../lib/videoOverlay'

// How what is written over a video looks: shared by the time of those filmed here and the numbers of a session.

/** A share between two ends, said in percent. */
export function PercentSlider({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <span className="flex justify-between text-ink-2">
        {label} <span className="tabular">{fmtNum(value * 100, 0)}%</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[var(--accent-btn)]" />
    </label>
  )
}

/** A colour, from a few that read well over the sea. */
export function ColorPicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1">
      <p className="text-ink-2">{label}</p>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2.5">
        {VALUE_COLORS.map((c) => (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={value === c.value}
            aria-label={c.label}
            title={c.label}
            onClick={() => onChange(c.value)}
            className={`size-9 rounded-full border border-black/25 ring-offset-2 ring-offset-surface ${value === c.value ? 'ring-2 ring-ink' : ''}`}
            style={{ backgroundColor: c.value }}
          />
        ))}
      </div>
    </div>
  )
}
