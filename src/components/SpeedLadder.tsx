import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { fmtSpeed, SPEED_SHORT, type SpeedUnit } from '../lib/units'
import { LedBar } from './ui'

/** A best speed: over how long or how far, and what a tap on it does. */
export interface BestSpeed {
  key: string
  /** «5 s», «100 m». */
  label: string
  v: number | null | undefined
  /** At the end of the row, e.g. the day it was sailed. */
  note?: ReactNode
  /** Shows it on the map… */
  onClick?: () => void
  /** …or opens the session it comes from. */
  to?: string
}

/** The top speed, large, and under it the best over longer times and distances, as bars against it. */
export function SpeedLadder({ top, rows, unit }: { top: BestSpeed; rows: BestSpeed[]; unit: SpeedUnit }) {
  const max = top.v ?? 0
  const notes = rows.some((r) => r.note)
  return (
    <div className="rounded-2xl bg-surface py-2">
      <Tap row={top} className="block px-3.5 py-1.5">
        <span className="block font-display text-[15px] leading-tight font-semibold text-ink-2">Velocità max</span>
        <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
          <span className="big-number text-[64px]">{fmtSpeed(top.v, unit)}</span>
          <span className="font-display text-[19px] font-semibold text-ink-2">
            {SPEED_SHORT[unit]} su {top.label}
          </span>
          {top.note && <span className="ml-auto font-display text-[15px] font-semibold text-ink-2">{top.note}</span>}
        </span>
      </Tap>
      {rows.map((r, k) => (
        <Tap
          key={r.key}
          row={r}
          className={`grid items-center gap-x-3 px-3.5 py-2 font-display text-[17px] leading-tight font-semibold ${
            notes ? 'grid-cols-[3.4rem_minmax(0,1fr)_2.4rem_4.2rem]' : 'grid-cols-[3.4rem_minmax(0,1fr)_2.4rem]'
          }`}
        >
          <span className="text-ink-2">{r.label}</span>
          <LedBar quiet value={max > 0 && r.v ? Math.min(100, (r.v / max) * 100) : 0} delay={k * 70} />
          <span className="text-right tabular">{fmtSpeed(r.v, unit)}</span>
          {notes && <span className="truncate text-right text-[15px] text-ink-2">{r.note}</span>}
        </Tap>
      ))}
    </div>
  )
}

/** A row that opens something, or only says it. */
function Tap({ row, className, children }: { row: BestSpeed; className: string; children: ReactNode }) {
  if (row.to) {
    return (
      <Link to={row.to} className={`press ${className} hover:bg-surface-2 focus-visible:outline-offset-[-2px]`}>
        {children}
      </Link>
    )
  }
  if (row.onClick) {
    return (
      <button type="button" onClick={row.onClick} className={`press w-full text-left ${className} hover:bg-surface-2 focus-visible:outline-offset-[-2px]`}>
        {children}
      </button>
    )
  }
  return <div className={className}>{children}</div>
}
