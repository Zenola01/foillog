import { parseWind, windValue } from '../lib/polars'
import { fromUnit, MS_TO_KN, SPEED_SHORT, toUnit, type SpeedUnit } from '../lib/units'
import { IconMinus, IconPlus } from './icons'
import { instrumentLabel } from './ui'

/** What the first tap on − or + writes (kn). */
const START_KN = 15

/** A wind speed as the big number of an instrument: typed in, or a knot less or more at a tap. */
export function WindInput({
  label,
  text,
  onText,
  unit,
  name,
  autoFocus,
}: {
  label: string
  /** As typed, in the rider's unit. */
  text: string
  onText: (text: string) => void
  unit: SpeedUnit
  name: string
  autoFocus?: boolean
}) {
  const ms = parseWind(text, unit)
  const by = unit === 'ms' ? 0.5 : 1
  const step = (d: number) => {
    const to = ms == null ? toUnit(START_KN / MS_TO_KN, unit) : toUnit(ms, unit) + d
    const next = windValue(fromUnit(Math.max(by, Math.round(to / by) * by), unit), unit)
    if (parseWind(next, unit) != null) onText(next)
  }
  const round = 'press flex size-12 shrink-0 items-center justify-center rounded-full bg-surface-2 text-ink hover:bg-[var(--axis)]'
  return (
    <div>
      <div className="flex items-end gap-2">
        <label className="min-w-0 flex-1">
          <span className={`block ${instrumentLabel}`}>{label}</span>
          <span className="mt-1 flex items-baseline gap-2">
            <input
              autoFocus={autoFocus}
              value={text}
              onChange={(e) => onText(e.target.value)}
              name={name}
              autoComplete="off"
              inputMode="decimal"
              placeholder="–"
              maxLength={5}
              className="big-number min-w-0 rounded-none border-b-2 border-[var(--axis)] bg-transparent text-[60px] placeholder:text-muted focus:border-[var(--accent-text)] focus-visible:outline-none"
              // As wide as what is in it, and a little for the slant.
              style={{ width: `${Math.max(2, text.length) + 0.4}ch` }}
            />
            <span className="font-display text-[20px] font-semibold text-ink-2">{SPEED_SHORT[unit]}</span>
          </span>
        </label>
        <button type="button" className={round} onClick={() => step(-by)} aria-label="Meno vento">
          <IconMinus />
        </button>
        <button type="button" className={round} onClick={() => step(by)} aria-label="Più vento">
          <IconPlus />
        </button>
      </div>
      {text.trim() !== '' && ms == null && <p className="mt-1.5 text-xs text-critical">Scrivi un numero, per esempio 15.</p>}
    </div>
  )
}
