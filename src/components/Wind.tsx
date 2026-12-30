import { useSeen } from '../lib/motion'
import { angDiff, norm360 } from '../lib/geo'
import { windText } from '../lib/polars'
import { compass, type SpeedUnit } from '../lib/units'

/** The wind as an arrow blowing the way it did, north up, and its speed, or where it came from when nobody said how strong it was. */
export function WindMark({ dir, speed, unit, className = '' }: { dir: number | null | undefined; speed: number | null | undefined; unit: SpeedUnit; className?: string }) {
  if (dir == null && speed == null) return null
  return (
    <span className={`inline-flex items-baseline gap-1 whitespace-nowrap ${className}`}>
      <span className="sr-only">vento {dir != null && speed != null && `da ${compass(dir)}, `}</span>
      {dir != null && (
        <svg viewBox="-8 -8 16 16" className="size-[1.05em] shrink-0 self-center" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M0 -6V6M-4.2 1.8L0 6L4.2 1.8" transform={`rotate(${dir.toFixed(0)})`} />
        </svg>
      )}
      <span className="tabular">{speed != null ? windText(speed, unit) : `da ${compass(dir!)}`}</span>
    </span>
  )
}

/** Whose the weather model's wind is: its licence wants the link beside the data. */
export function ModelCredit() {
  return (
    <a href="https://open-meteo.com/" target="_blank" rel="noreferrer" className="underline">
      Open-Meteo
    </a>
  )
}

/** One mark every 5° round the rim. */
const STEP = 5
const RIM = Array.from({ length: 360 / STEP }, (_, k) => {
  const a = (k * STEP * Math.PI) / 180
  const at = (r: number) => `${(50 + r * Math.sin(a)).toFixed(2)} ${(50 - r * Math.cos(a)).toFixed(2)}`
  return `M${at((k * STEP) % 90 === 0 ? 38 : 42)}L${at(48)}`
})
const ALL_RIM = RIM.join('')
/** The marks lit around a wind that held its direction, on each side of it (deg): it is never still. */
const STEADY = 10

/**
 * The wind as on the display of a wind instrument: its speed in the middle, a pointer on the rim where it
 * came from, and lit along the rim the directions it went through (`from` clockwise to `to`).
 */
export function WindRose({ dir, from, to, value, unit, size }: { dir: number | null; from?: number; to?: number; value: string; unit: string; size: number }) {
  const [ref, seen] = useSeen<HTMLSpanElement>()
  const range = from != null && to != null ? norm360(to - from) : 0
  const [lo, span] = range >= 2 * STEADY ? [from!, range] : [(dir ?? 0) - STEADY, 2 * STEADY]
  const lit = dir == null ? '' : RIM.filter((_, k) => norm360(k * STEP - lo) <= span).join('')
  return (
    <span ref={ref} className="relative block shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" className="size-full" fill="none" strokeWidth="2" aria-hidden="true">
        <path d={ALL_RIM} stroke="var(--bar-track)" />
        <path d={lit} stroke="var(--bar)" className="transition-opacity duration-500" style={{ opacity: seen ? 1 : 0 }} />
        {['N', 'E', 'S', 'O'].map((l, k) => (
          <text key={l} x={50 + 31 * Math.sin((k * Math.PI) / 2)} y={50 - 31 * Math.cos((k * Math.PI) / 2) + 3.4} textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--muted)" className="font-display">
            {l}
          </text>
        ))}
        {dir != null && (
          <path
            d="M50 17L46.2 1.5H53.8Z"
            fill="var(--ink)"
            stroke="var(--surface)"
            strokeWidth="1.6"
            strokeLinejoin="round"
            className="swing"
            style={{ transform: `rotate(${seen ? angDiff(0, dir) : 0}deg)` }}
          />
        )}
      </svg>
      <span aria-hidden className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="big-number" style={{ fontSize: size * 0.3 }}>
          {value}
        </span>
        <span className="-mt-0.5 font-display text-[14px] leading-none font-semibold text-ink-2">{unit}</span>
      </span>
    </span>
  )
}
