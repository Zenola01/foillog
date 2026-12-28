import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { RecordKey } from '../lib/types'
import { fmtSpeed, SPEED_SHORT, type SpeedUnit } from '../lib/units'

/** A best speed, and what a tap on it does. */
export interface BestSpeed {
  v: number | null | undefined
  /** Under it, e.g. the day it was sailed. */
  note?: ReactNode
  /** Shows it on the map… */
  onClick?: () => void
  /** …or opens the session it comes from. */
  to?: string
}

/** Beside the top speed: longer times on the first line, distances on the second. */
const LINES: [RecordKey, string][][] = [
  [
    ['s5', '5 s'],
    ['s10', '10 s'],
    ['s5x10', '5×10 s'],
  ],
  [
    ['m100', '100 m'],
    ['m200', '200 m'],
    ['m500', '500 m'],
    ['nm', '1 miglio'],
  ],
]

/** The top speed, large, and beside it the best over longer times and over distances. */
export function TopSpeeds({ unit, of }: { unit: SpeedUnit; of: (key: RecordKey) => BestSpeed }) {
  const top = of('s2')
  return (
    <section
      aria-label="Velocità max"
      className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl bg-surface p-3.5 font-display leading-tight font-semibold"
    >
      <Tap best={top}>
        <span className="block text-[15px] text-ink-2">Velocità max</span>
        <span className="big-number block text-[58px]">{fmtSpeed(top.v, unit)}</span>
        <span className="block text-[15px] text-ink-2">{SPEED_SHORT[unit]} su 2 s</span>
        {top.note && <span className="block text-[14px] text-muted">{top.note}</span>}
      </Tap>
      {/* Under the top speed where the two do not fit side by side. */}
      <div className="min-w-[12.5rem] flex-1 space-y-2.5">
        {LINES.map((line) => (
          <ul key={line[0][0]} className="grid grid-cols-4 gap-x-1">
            {line.map(([key, label]) => {
              const best = of(key)
              return (
                <li key={key}>
                  <Tap best={best}>
                    <span className="block text-[14px] text-ink-2">{label}</span>
                    <span className="block text-[21px] tabular">{fmtSpeed(best.v, unit)}</span>
                    {best.note && <span className="block text-[14px] text-muted">{best.note}</span>}
                  </Tap>
                </li>
              )
            })}
          </ul>
        ))}
      </div>
    </section>
  )
}

/** A speed that opens something, or only says it. */
function Tap({ best, children }: { best: BestSpeed; children: ReactNode }) {
  const tap = 'press -mx-1 -my-0.5 block rounded-lg px-1 py-0.5 text-left hover:bg-surface-2'
  if (best.to) {
    return (
      <Link to={best.to} className={tap}>
        {children}
      </Link>
    )
  }
  if (best.onClick) {
    return (
      <button type="button" onClick={best.onClick} className={tap}>
        {children}
      </button>
    )
  }
  return <div>{children}</div>
}
