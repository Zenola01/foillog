import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { LedBar } from './ui'

export interface BoardRow {
  key: string
  name: string
  /** What the name opens. */
  to: string
  value: number | null
  /** The value as written. */
  text: string
  /** The rider's colour on the map, where there is one. */
  color?: string
  /** After the name, e.g. the day of the record. */
  note?: ReactNode
}

/** Riders one under the other, the best first, each with a bar against the best. */
export function Leaderboard({ rows }: { rows: BoardRow[] }) {
  const max = Math.max(0, ...rows.map((r) => r.value ?? 0))
  return (
    <ol className="space-y-3">
      {rows.map((r, k) => (
        <li key={r.key} className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-end gap-x-3">
          <span className="big-number pb-0.5 text-[24px] text-ink-2">{k + 1}</span>
          <span className="min-w-0">
            <span className="flex items-baseline gap-2">
              <Link to={r.to} className="truncate font-display text-[17px] leading-tight font-semibold underline-offset-2 hover:underline">
                {r.name}
              </Link>
              {r.note && <span className="shrink-0 text-xs text-ink-2">{r.note}</span>}
            </span>
            <LedBar quiet color={r.color} value={max > 0 && r.value ? (r.value / max) * 100 : 0} delay={k * 70} className="mt-1.5" />
          </span>
          <span className="min-w-14 text-right font-display text-[22px] leading-none font-bold tabular">{r.text}</span>
        </li>
      ))}
    </ol>
  )
}
