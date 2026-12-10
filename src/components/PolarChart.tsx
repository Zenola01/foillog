import { useMemo, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { useWidth } from '../lib/motion'
import { curveThrough, runsOf, solidSectors, tackOf } from '../lib/polarCurve'
import { niceTicks, rankValues } from '../lib/stats'
import type { PolarBin, Tack } from '../lib/types'
import { fmtNum, SPEED_SHORT, toUnit, type SpeedUnit } from '../lib/units'
import { LineKey, Segmented } from './ui'

/** A polar to draw. */
export interface PolarLine {
  name: string
  color: string
  /** `note` goes with the speed, e.g. the day it was sailed. */
  bins: (PolarBin & { note?: string })[]
  /** A reference (the best so far) behind the session's own line. */
  dashed?: boolean
}

const TACK: Record<Tack, string> = { S: 'dritta', P: 'sinistra' }
/** From this width on both tacks are drawn, one on each side of the wind; below it one at a time, twice as large. */
const BOTH_FROM = 480
/** Room round the drawing: the wind's arrow above, the angles on the outside, half a number on the wind's line. */
const TOP = 26
const BOTTOM = 16
const SIDE = 28
const AXIS = 14
/** How tall the lines get. */
const TALL = 390
const SPOKES = [30, 60, 90, 120, 150]
/** Half a sector of the polar, in degrees. */
const HALF = 2.5

const rad = (deg: number) => (deg * Math.PI) / 180
/** Text over the lines of the grid. */
const gridText = { fontSize: 11, fill: 'var(--muted)', stroke: 'var(--surface)', strokeWidth: 4, paintOrder: 'stroke', className: 'tabular' } as const

/**
 * Polars: speed against the angle to the wind, which blows from the top, starboard tack on the right and
 * port on the left; the speed is the distance from the centre. A tap on an angle reads every line there,
 * in the legend; a tap on a name puts its line in front of the others.
 */
export function PolarChart({
  lines,
  unit,
  label,
  ranked = false,
}: {
  lines: PolarLine[]
  unit: SpeedUnit
  /** What the chart shows, for screen readers. */
  label: string
  /** Riders against each other: the fastest at the angle in green, the slowest in red. */
  ranked?: boolean
}) {
  const [box, w] = useWidth<HTMLDivElement>()
  const [chosenTack, setTack] = useState<Tack | null>(null)
  const [picked, setPicked] = useState<number | null>(null)
  const [chosenLine, setLine] = useState<number | null>(null)
  const front = chosenLine != null && chosenLine < lines.length && lines.length > 1 ? chosenLine : null
  const both = w >= BOTH_FROM

  const polars = useMemo(
    () => lines.map((l) => ({ ...l, bins: solidSectors(l.bins).map((b) => ({ ...b, v: toUnit(b.speed, unit) })) })),
    [lines, unit],
  )
  // The angles to read: those of any line, port ones negative.
  const sectors = useMemo(() => [...new Set(polars.flatMap((l) => l.bins.map((b) => b.twa)))].sort((a, b) => a - b), [polars])
  const tack = chosenTack ?? (sectors.some((t) => tackOf(t) === 'S') ? 'S' : 'P')
  const sides: Tack[] = both ? ['P', 'S'] : [tack]

  const { k, rings, cx, cy, h } = useMemo(() => {
    const pts = polars.flatMap((l) => l.bins.map((b) => ({ across: b.v * Math.abs(Math.sin(rad(b.twa))), up: b.v * Math.cos(rad(b.twa)), v: b.v })))
    const most = Math.max(...pts.map((p) => p.v), 1)
    const across = Math.max(...pts.map((p) => p.across), most * 0.3)
    const up = Math.max(...pts.map((p) => p.up), most * 0.3)
    const down = Math.max(...pts.map((p) => -p.up), most * 0.3)
    // The same scale on the two tacks, so that they compare.
    const k = Math.min((both ? w / 2 - SIDE : w - AXIS - SIDE) / across, TALL / (up + down))
    const ticks = niceTicks(0, most, 5)
    const step = ticks[1] - ticks[0]
    const rings = Array.from({ length: Math.ceil(most / step - 1e-9) }, (_, i) => Number(((i + 1) * step).toFixed(6)))
    const cy = TOP + up * k
    // A single tack in the middle of the room it leaves.
    const slack = Math.max(0, w - AXIS - SIDE - across * k) / 2
    const cx = both ? w / 2 : tack === 'S' ? AXIS + slack : w - AXIS - slack
    return { k, rings, cx, cy, h: Math.round(cy + down * k + BOTTOM) }
  }, [polars, w, both, tack])

  const xy = (twa: number, v: number) => [cx + v * k * Math.sin(rad(twa)), cy - v * k * Math.cos(rad(twa))] as const
  const path = (pts: [number, number][]) => `M${pts.map(([twa, v]) => xy(twa, v).map((n) => n.toFixed(1)).join()).join('L')}`

  // The angle being read: the one tapped, or where the riders sailed most.
  const readable = both ? sectors : sectors.filter((t) => tackOf(t) === tack)
  const at = picked != null && readable.includes(picked) ? picked : mostSailed(polars, readable)
  const read = polars.map((l) => (at == null ? undefined : l.bins.find((b) => b.twa === at)))
  const ranks = rankValues(ranked ? read.map((b) => (b ? Math.round(b.v * 10) / 10 : null)) : [], 'max')

  const nearest = (side: Tack, angle: number) =>
    sectors.filter((t) => tackOf(t) === side).reduce<number | null>((n, t) => (n == null || Math.abs(Math.abs(t) - angle) < Math.abs(Math.abs(n) - angle) ? t : n), null)
  const point = (e: MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const dx = e.clientX - r.left - cx
    const dy = e.clientY - r.top - cy
    const t = nearest(both ? (dx >= 0 ? 'S' : 'P') : tack, (Math.atan2(Math.abs(dx), -dy) * 180) / Math.PI)
    if (t != null) setPicked(t)
  }
  const turn = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    const next = by && at != null ? readable[readable.indexOf(at) + by] : undefined
    if (!by) return
    e.preventDefault()
    if (next != null) setPicked(next)
  }

  const outer = rings[rings.length - 1]
  const speed = (v: number) => `${fmtNum(v)} ${SPEED_SHORT[unit]}`
  const angle = at == null ? '' : `${Math.abs(at) - HALF}–${Math.abs(at) + HALF}°`
  // The references behind, the line picked out in front of everything.
  const order = polars.map((_, i) => i).sort((a, b) => Number(a === front) - Number(b === front) || Number(polars[b].dashed ?? false) - Number(polars[a].dashed ?? false))
  const faded = (i: number) => front != null && front !== i

  if (!sectors.length) {
    return (
      <div ref={box} className="text-sm text-ink-2">
        Nessun dato.
      </div>
    )
  }
  return (
    <div ref={box} className="space-y-2">
      {!both && (
        <Segmented
          compact
          label="Quali mure"
          value={tack}
          onChange={(t) => {
            setTack(t)
            if (at != null) setPicked(nearest(t, Math.abs(at)))
          }}
          options={[
            { value: 'S', label: 'Mure a dritta' },
            { value: 'P', label: 'Mure a sinistra' },
          ]}
        />
      )}

      <p className="text-sm text-ink-2 tabular">
        {at == null ? `Nessun dato con mure a ${TACK[tack]}.` : `A ${angle} dal vento${both ? `, mure a ${TACK[tackOf(at)]}` : ''}:`}
        {/* A line alone has no need of a legend. */}
        {polars.length === 1 && read[0] && (
          <>
            {' '}
            <b className="text-ink">{speed(read[0].v)}</b>
            {read[0].note && `, ${read[0].note}`}
          </>
        )}
      </p>
      {polars.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {polars.map((l, i) => (
            <LegendButton
              key={i}
              line={l}
              note={read[i]?.note}
              value={read[i] ? fmtNum(read[i].v) : '–'}
              tone={ranks[i] === 'best' ? 'text-good-text' : ranks[i] === 'worst' ? 'text-critical-text' : ''}
              on={front === i}
              narrow={!both}
              onClick={() => setLine(front === i ? null : i)}
            />
          ))}
        </div>
      )}

      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={readable[0] ?? 0}
        aria-valuemax={readable[readable.length - 1] ?? 0}
        aria-valuenow={at ?? 0}
        aria-valuetext={
          at == null ? 'nessun dato' : `${angle} dal vento, mure a ${TACK[tackOf(at)]}: ${polars.map((l, i) => `${l.name} ${read[i] ? speed(read[i].v) : 'nessun dato'}`).join(', ')}`
        }
        onKeyDown={turn}
        onClick={point}
        // A mouse reads as it goes by; a finger taps, and can still scroll the page over the chart.
        onPointerMove={(e) => e.pointerType === 'mouse' && point(e)}
        className="cursor-crosshair touch-manipulation select-none"
      >
        <svg width={w} height={h} className="block" aria-hidden="true">
          {rings.map((v) => (
            <g key={v} fill="none" stroke="var(--grid)" strokeWidth={1}>
              {sides.map((s) => (
                <path key={s} d={`M${cx},${cy - v * k}A${v * k},${v * k} 0 0 ${s === 'S' ? 1 : 0} ${cx},${cy + v * k}`} />
              ))}
            </g>
          ))}
          {sides.map((s) => {
            const dir = s === 'S' ? 1 : -1
            const room = (dir > 0 ? w - cx : cx) - 13
            return SPOKES.map((a) => {
              const [x, y] = xy(dir * a, outer)
              const sin = Math.sin(rad(a))
              const cos = Math.cos(rad(a))
              // Past the last ring, or at the edge of the drawing where that ends first.
              const r = Math.min(outer * k + 13, room / sin, a < 90 ? (cy - 9) / cos : a > 90 ? (h - cy - 9) / -cos : Infinity)
              return (
                <g key={`${s}${a}`}>
                  <line x1={cx} y1={cy} x2={x} y2={y} stroke="var(--grid)" strokeWidth={1} />
                  <text x={cx + dir * r * sin} y={cy - r * cos + 4} textAnchor="middle" {...gridText}>
                    {a}°
                  </text>
                </g>
              )
            })
          })}
          {/* The wind's line: where it comes from, and the speed of each ring. */}
          <line x1={cx} x2={cx} y1={20} y2={h} stroke="var(--grid)" strokeWidth={1} />
          {rings.flatMap((v) =>
            [cy - v * k, cy + v * k]
              .filter((y) => y > 36 && y < h - 6)
              .map((y) => (
                <text key={`${v}/${y}`} x={cx} y={y + 4} textAnchor="middle" {...gridText}>
                  {fmtNum(v, Number.isInteger(v) ? 0 : 1)}
                </text>
              )),
          )}
          <path d={`M${cx},3v15m-5,-5l5,5l5,-5`} fill="none" stroke="var(--ink-2)" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
          <text x={cx + (sides[0] === 'P' && !both ? -10 : 10)} y={13} textAnchor={sides[0] === 'P' && !both ? 'end' : 'start'} {...gridText}>
            vento
          </text>
          {both && (
            <>
              <text x={2} y={13} {...gridText}>
                mure a sinistra
              </text>
              <text x={w - 2} y={13} textAnchor="end" {...gridText}>
                mure a dritta
              </text>
            </>
          )}

          {at != null && <line x1={cx} y1={cy} x2={xy(at, outer)[0]} y2={xy(at, outer)[1]} stroke="var(--ink-2)" strokeWidth={1} />}
          {order.map((i) => (
            <g key={i} opacity={faded(i) ? 0.35 : 1} fill="none" strokeLinecap="round" strokeLinejoin="round">
              {sides.flatMap((s) =>
                runsOf(polars[i].bins, s).map((run) => {
                  if (run.length === 1) {
                    const [x, y] = xy(run[0].twa, run[0].v)
                    return <circle key={run[0].twa} cx={x} cy={y} r={2.5} fill={polars[i].color} />
                  }
                  const d = path(curveThrough(run.map((b) => [b.twa, b.v])))
                  return (
                    <g key={run[0].twa}>
                      {/* An edge as dark as the card, so that where two lines cross one is seen to pass over the other. */}
                      <path d={d} stroke="var(--surface)" strokeWidth={4.5} />
                      <path d={d} stroke={polars[i].color} strokeWidth={front === i ? 3 : 2} strokeDasharray={polars[i].dashed ? '5 6' : undefined} />
                    </g>
                  )
                }),
              )}
            </g>
          ))}
          {order.map((i) => {
            const b = read[i]
            if (!b) return null
            const [x, y] = xy(b.twa, b.v)
            return <circle key={i} cx={x} cy={y} r={4.5} fill={polars[i].color} stroke="var(--surface)" strokeWidth={2} opacity={faded(i) ? 0.35 : 1} />
          })}
        </svg>
      </div>
    </div>
  )
}

/** A line of the chart, its name and its speed at the angle being read; pressed, it stands out. */
function LegendButton({
  line,
  note,
  value,
  tone,
  on,
  narrow,
  onClick,
}: {
  line: PolarLine
  note?: string
  value: string
  tone: string
  on: boolean
  /** Two on a row instead of all of them. */
  narrow: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`press flex min-h-11 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-surface-2 px-3 py-1.5 text-left ${narrow ? 'flex-[1_1_calc(50%-6px)]' : 'flex-[1_1_0%]'} ${on ? 'ring-2 ring-inset ring-[var(--accent-text)]' : ''}`}
    >
      <span className="flex min-w-0 items-center gap-2">
        {line.dashed ? (
          <svg width={16} height={4} className="shrink-0" aria-hidden="true">
            <path d="M0 2H16" stroke={line.color} strokeWidth={2} strokeDasharray="4 2" />
          </svg>
        ) : (
          <LineKey color={line.color} />
        )}
        <span className="truncate text-sm">{line.name}</span>
      </span>
      <span className="ml-auto flex items-baseline gap-1.5">
        {note && <span className="text-xs text-ink-2">{note}</span>}
        <span className={`font-display text-[19px] leading-none font-semibold tabular ${tone}`}>{value}</span>
      </span>
    </button>
  )
}

/** The angle that most of the lines have, and where they were sailed longest. */
function mostSailed(polars: { bins: PolarBin[] }[], angles: number[]): number | null {
  let best: { twa: number; lines: number; seconds: number } | null = null
  for (const twa of angles) {
    const bins = polars.flatMap((l) => l.bins.filter((b) => b.twa === twa))
    const seconds = bins.reduce((s, b) => s + b.seconds, 0)
    if (!best || bins.length > best.lines || (bins.length === best.lines && seconds > best.seconds)) best = { twa, lines: bins.length, seconds }
  }
  return best && best.twa
}
