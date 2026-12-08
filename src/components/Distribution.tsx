import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { density, niceTicks, rankValues, spread, type Spread } from '../lib/stats'
import { fmtNum } from '../lib/units'

export interface DistGroup {
  key: string
  label: string
  /** Under the label, e.g. «7 bordi». */
  note?: string
  /** The rider's colour when riders are compared; the track's colour otherwise. */
  color?: string
  /** In the unit shown. */
  values: number[]
}

const TOP = 24
const BOTTOM = 36
const LEFT = 32
const RIGHT = 6

/**
 * Values spread out by group, side by side on one axis: candles (the middle half of the values as a
 * box, the median as a line across it, wicks out to the highest and the lowest) or violins (how the
 * values bunch up, with a thin candle inside). The median is written over each group, the best one
 * green and the worst red; a tap on a group writes all its numbers underneath.
 */
export function Distribution({
  groups,
  kind = 'box',
  unit,
  better,
  digits = 1,
  height = 190,
  minSpan = 0,
  label,
}: {
  groups: DistGroup[]
  kind?: 'box' | 'violin'
  unit: string
  /** Which way is better: the medians get green and red, and the readout says best and worst. */
  better?: 'max' | 'min'
  digits?: number
  height?: number
  /** The least the axis spans, so that a couple of units apart does not fill the chart. */
  minSpan?: number
  /** What the chart shows, for screen readers. */
  label: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(320)
  const [picked, setPicked] = useState<string | null>(null)
  useLayoutEffect(() => {
    const el = box.current!
    setW(el.clientWidth)
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const fmt = (v: number) => fmtNum(v, digits)
  const stats = useMemo(() => groups.map((g) => ({ g, s: spread(g.values) })), [groups])
  const ranks = useMemo(() => {
    const round = (v: number | undefined) => (v == null ? null : Math.round(v * 10 ** digits))
    return better ? rankValues(stats.map(({ s }) => round(s?.median)), better) : stats.map(() => undefined)
  }, [stats, better, digits])

  const geo = useMemo(() => {
    const all = groups.flatMap((g) => g.values).filter(Number.isFinite)
    let lo = Math.min(...all)
    let hi = Math.max(...all)
    // Violins reach a little past their values: room for them too.
    for (const { s } of stats) {
      if (!s || !violin(kind, s)) continue
      lo = Math.min(lo, s.min - reachOf(s))
      hi = Math.max(hi, s.max + reachOf(s))
    }
    const short = Math.max(minSpan, hi > lo ? 0 : 2) - (hi - lo)
    if (short > 0) {
      lo -= short / 2
      hi += short / 2
    }
    const pad = (hi - lo) * 0.08
    lo -= pad
    hi += pad
    const plotH = height - TOP - BOTTOM
    const y = (v: number) => TOP + (1 - (v - lo) / (hi - lo)) * plotH
    const colW = (w - LEFT - RIGHT) / Math.max(1, groups.length)
    // No ticks finer than the numbers written (no 23,5° when they are whole degrees).
    return { lo, hi, y, colW, ticks: niceTicks(lo, hi, 4, 10 ** -digits) }
  }, [groups, stats, kind, w, height, minSpan, digits])

  if (!stats.some(({ s }) => s)) return null
  const shown = stats.find(({ g }) => g.key === picked)
  // [lowest, highest], in the words of which way is better.
  const words = better === 'min' ? ['migliore', 'peggiore'] : better === 'max' ? ['peggiore', 'migliore'] : ['minimo', 'massimo']

  return (
    <div ref={box} className="space-y-1">
      <svg role="img" aria-label={`${label}. ${stats.map(({ g, s }) => (s ? `${g.label}: mediana ${fmt(s.median)} ${unit}` : '')).filter(Boolean).join('; ')}`} width={w} height={height} className="block overflow-visible">
        {geo.ticks.map((t) => (
          <g key={t}>
            <line x1={LEFT} x2={w - RIGHT} y1={geo.y(t)} y2={geo.y(t)} stroke="var(--grid)" strokeWidth={1} />
            <text x={LEFT - 6} y={geo.y(t) + 4} textAnchor="end" fontSize={11} fill="var(--muted)" className="tabular">
              {fmtNum(t, Number.isInteger(t) ? 0 : 1)}
            </text>
          </g>
        ))}
        {stats.map(({ g, s }, k) => {
          const cx = LEFT + geo.colW * (k + 0.5)
          const on = picked === g.key
          const color = g.color ?? 'var(--track)'
          const tone = ranks[k] === 'best' ? 'var(--good-text)' : ranks[k] === 'worst' ? 'var(--critical-text)' : 'var(--ink)'
          return (
            <g
              key={g.key}
              role="button"
              tabIndex={s ? 0 : -1}
              aria-pressed={on}
              aria-label={`${g.label}${s ? `, mediana ${fmt(s.median)} ${unit}` : ', nessun dato'}`}
              onClick={() => s && setPicked(on ? null : g.key)}
              onKeyDown={(e) => {
                if (s && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault()
                  setPicked(on ? null : g.key)
                }
              }}
              className={s ? 'cursor-pointer outline-none' : undefined}
            >
              <rect x={cx - geo.colW / 2 + 2} y={2} width={geo.colW - 4} height={height - 4} rx={10} fill={on ? 'var(--surface-2)' : 'transparent'} />
              {s && (violin(kind, s) ? <Violin s={s} values={g.values} cx={cx} half={Math.min(40, geo.colW * 0.4)} y={geo.y} color={color} /> : <Candle s={s} values={g.values} cx={cx} half={Math.min(17, geo.colW * 0.2)} y={geo.y} color={color} />)}
              {s && (
                <text x={cx} y={geo.y(violin(kind, s) ? s.max + reachOf(s) : s.max) - 8} textAnchor="middle" fontSize={14} fontWeight={700} fill={tone} className="tabular">
                  {fmt(s.median)}
                </text>
              )}
              <text x={cx} y={height - 19} textAnchor="middle" fontSize={13} fontWeight={600} fill="var(--ink-2)">
                {fit(g.label, geo.colW - 4, '600 13px', 7)}
              </text>
              {g.note && (
                <text x={cx} y={height - 5} textAnchor="middle" fontSize={11} fill="var(--muted)">
                  {fit(g.note, geo.colW - 4, '11px', 5.6)}
                </text>
              )}
            </g>
          )
        })}
      </svg>
      <p className="min-h-[1.25rem] px-1 text-xs text-ink-2 tabular" aria-live="polite">
        {shown?.s
          ? `${shown.g.label}: ${words[1]} ${fmt(shown.s.max)} · 75% ${fmt(shown.s.q3)} · mediana ${fmt(shown.s.median)} · 25% ${fmt(shown.s.q1)} · ${words[0]} ${fmt(shown.s.min)} ${unit}`
          : null}
      </p>
    </div>
  )
}

let pen: CanvasRenderingContext2D | null | undefined
let family = ''

/** How wide the text is drawn in the page's own type; about `px` a letter where nothing can measure it. */
function textWidth(text: string, font: string, px: number) {
  if (pen === undefined) {
    pen = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
    if (pen) family = getComputedStyle(document.body).fontFamily
  }
  if (!pen) return text.length * px
  pen.font = `${font} ${family}`
  return pen.measureText(text).width
}

/** A label cut to the width of its column: names side by side must not run into each other. */
function fit(text: string, width: number, font: string, px: number) {
  if (textWidth(text, font, px) <= width) return text
  let n = text.length - 1
  while (n > 1 && textWidth(`${text.slice(0, n).trimEnd()}…`, font, px) > width) n--
  return `${text.slice(0, n).trimEnd()}…`
}

/** Where each value goes across its group, the same every time: spread evenly, not at random. */
const jitter = (k: number) => ((k * 0.618034) % 1) * 2 - 1

function Candle({ s, values, cx, half, y, color }: { s: Spread; values: number[]; cx: number; half: number; y: (v: number) => number; color: string }) {
  return (
    <g>
      <line x1={cx} x2={cx} y1={y(s.max)} y2={y(s.min)} stroke="var(--ink-2)" strokeWidth={1.5} strokeLinecap="round" />
      {s.n > 1 && (
        <rect x={cx - half} y={y(s.q3)} width={half * 2} height={Math.max(2, y(s.q1) - y(s.q3))} rx={4} fill={color} fillOpacity={0.3} stroke={color} strokeWidth={1.5} />
      )}
      {values.map((v, k) => (
        <circle key={k} cx={cx + jitter(k) * half * 0.55} cy={y(v)} r={2.2} fill={color} fillOpacity={0.85} />
      ))}
      <line x1={cx - half - 3} x2={cx + half + 3} y1={y(s.median)} y2={y(s.median)} stroke="var(--ink)" strokeWidth={2.5} strokeLinecap="round" />
    </g>
  )
}

/** A violin needs a few values to have a shape; fewer get a candle. */
const violin = (kind: 'box' | 'violin', s: Spread) => kind === 'violin' && s.n >= 3

/** How far past its lowest and highest value a violin's outline goes. */
const reachOf = (s: Spread) => (s.max - s.min) * 0.12 || 0.5

function Violin({ s, values, cx, half, y, color }: { s: Spread; values: number[]; cx: number; half: number; y: (v: number) => number; color: string }) {
  const path = useMemo(() => {
    const steps = 48
    const ext = reachOf(s)
    const at = Array.from({ length: steps + 1 }, (_, k) => s.min - ext + ((s.max - s.min + 2 * ext) * k) / steps)
    const d = density(values, at)
    const top = Math.max(...d) || 1
    const right = at.map((v, k) => `${(cx + (d[k] / top) * half).toFixed(1)} ${y(v).toFixed(1)}`)
    const left = at.map((v, k) => `${(cx - (d[k] / top) * half).toFixed(1)} ${y(v).toFixed(1)}`).reverse()
    return `M${right.join('L')}L${left.join('L')}Z`
  }, [s, values, cx, half, y])
  return (
    <g>
      <path d={path} fill={color} fillOpacity={0.28} stroke={color} strokeWidth={1.5} strokeLinejoin="round" />
      <line x1={cx} x2={cx} y1={y(s.max)} y2={y(s.min)} stroke="var(--ink-2)" strokeWidth={1} />
      <rect x={cx - 3} y={y(s.q3)} width={6} height={Math.max(2, y(s.q1) - y(s.q3))} rx={3} fill="var(--ink)" />
      <circle cx={cx} cy={y(s.median)} r={3.2} fill="var(--surface)" stroke="var(--ink)" strokeWidth={1.5} />
    </g>
  )
}
