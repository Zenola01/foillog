import { useId, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { indexAtTime } from '../lib/analysis/series'
import { inOrder, METRICS, moveItem, rankRiders, type LiveRider, type Tone } from '../lib/liveMetrics'
import { useSettings, type LiveMetric } from '../lib/settings'
import { LineKey } from './ui'

/** A rider's row being dragged: where it was, where the finger went down, and the height of a row. */
interface Drag {
  from: number
  y0: number
  dy: number
  h: number
}

/** Six dots: the row can be dragged. */
function Grip() {
  return (
    <svg width="6" height="10" viewBox="0 0 6 10" aria-hidden="true">
      <g fill="currentColor">
        {[1, 5, 9].map((y) => [1, 5].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r="1" />))}
      </g>
    </svg>
  )
}

/** The best number of a column in green, the worst in red. */
const toneClass = (t: Tone | undefined) => (t === 'best' ? 'text-good-text' : t === 'worst' ? 'text-critical-text' : '')

/** The boxes that pick the numbers; the choice is kept in the settings. */
export function MetricChecks({ id, riders, omit = [], className }: { id: string; riders: LiveRider[]; omit?: LiveMetric[]; className?: string }) {
  const { settings, update } = useSettings()
  const toggle = (k: LiveMetric) =>
    update({ liveMetrics: settings.liveMetrics.includes(k) ? settings.liveMetrics.filter((x) => x !== k) : [...settings.liveMetrics, k] })
  return (
    <fieldset id={id} className={`grid grid-cols-2 gap-x-3 gap-y-1.5 ${className ?? ''}`}>
      <legend className="sr-only">Dati da mostrare</legend>
      {METRICS.filter((m) => !omit.includes(m.key) && riders.some(m.available)).map((m) => (
        <label key={m.key} className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
          <input type="checkbox" checked={settings.liveMetrics.includes(m.key)} onChange={() => toggle(m.key)} className="h-4 w-4 accent-[var(--accent-btn)]" />
          {m.label}
        </label>
      ))}
    </fieldset>
  )
}

/**
 * Each rider's numbers at the replay position, drawn over the map, the best of each in green and the
 * worst in red; the menu picks the numbers, the title folds them away. A row is dragged up or down by
 * the name, to put side by side the riders being compared.
 */
export function LiveInfo({ riders, cursor }: { riders: LiveRider[]; cursor: number | null }) {
  const { settings, update } = useSettings()
  const unfolded = settings.liveShown
  const [open, setOpen] = useState(false)
  const menuId = useId()
  const bodyId = useId()
  const shown = METRICS.filter((m) => riders.some(m.available) && settings.liveMetrics.includes(m.key))
  const arrows = shown.some((m) => m.key === 'vmg')
  const sides = shown.some((m) => m.key === 'twa')

  const [order, setOrder] = useState<string[]>([])
  const [drag, setDrag] = useState<Drag | null>(null)
  /** Moved with the arrow keys: the grip keeps the focus in its new place. */
  const refocus = useRef<string | null>(null)
  const rows = inOrder(riders, order)
  /** Where each rider is in their track now, and whether on the water: not yet, or already ashore. */
  const live = rows.map((r) => {
    const t = r.track.t
    const tt = (cursor ?? 0) - r.offset
    const out = cursor == null || !t.length || tt < t[0] || tt > t[t.length - 1]
    return { r, i: indexAtTime(t, tt), out }
  })
  const tones = rankRiders(
    shown,
    live.map(({ r, i, out }) => (out ? null : { r, i })),
    settings,
  )
  const move = (from: number, to: number) => setOrder(moveItem(rows.map((r) => r.id), from, to))
  const slot = (d: Drag, dy: number) => Math.max(0, Math.min(rows.length - 1, d.from + Math.round(dy / d.h)))
  const target = drag ? slot(drag, drag.dy) : -1
  /** While a row is dragged it follows the finger, and the rows it passes make room. */
  const shift = (k: number): CSSProperties | undefined => {
    if (!drag) return undefined
    if (k === drag.from) return { transform: `translateY(${drag.dy}px)`, position: 'relative', zIndex: 1, background: 'var(--surface-2)' }
    const dy = drag.from < k && k <= target ? -drag.h : target <= k && k < drag.from ? drag.h : 0
    return { transform: `translateY(${dy}px)`, transition: 'transform 120ms' }
  }
  const grab = (k: number) => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || rows.length < 2) return
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ from: k, y0: e.clientY, dy: 0, h: e.currentTarget.getBoundingClientRect().height })
  }
  const follow = (e: PointerEvent<HTMLElement>) =>
    setDrag((d) => d && { ...d, dy: Math.max(-d.from * d.h, Math.min((rows.length - 1 - d.from) * d.h, e.clientY - d.y0)) })
  // Where the finger is let go, rather than the last move drawn.
  const drop = (e: PointerEvent<HTMLElement>) => {
    if (!drag) return
    const to = slot(drag, e.clientY - drag.y0)
    if (to !== drag.from) move(drag.from, to)
    setDrag(null)
  }

  return (
    <div className="pointer-events-auto max-w-full rounded-2xl bg-surface/90 text-xs">
      <div className="flex items-center justify-between gap-3 p-1">
        <button
          type="button"
          aria-expanded={unfolded}
          aria-controls={unfolded ? bodyId : undefined}
          onClick={() => update({ liveShown: !unfolded })}
          className="flex items-center gap-1 rounded-md py-1 pr-1.5 pl-1 font-semibold hover:bg-surface-2"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className={`shrink-0 text-ink-2 transition-transform ${unfolded ? '' : '-rotate-90'}`}>
            <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          In questo momento
        </button>
        {unfolded && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={menuId}
            onClick={() => setOpen((o) => !o)}
            className="rounded-md px-1.5 py-1 font-medium text-accent hover:bg-surface-2"
          >
            Dati {open ? '▴' : '▾'}
          </button>
        )}
      </div>
      {unfolded && (
        <div id={bodyId}>
          {open && <MetricChecks id={menuId} riders={riders} className="border-t border-line px-2.5 py-2" />}
          {cursor == null ? (
            <p className="px-2.5 pb-2 text-ink-2">Premi ▶ sotto la mappa per i numeri di ognuno.</p>
          ) : (
            shown.length > 0 && (
              <div className="overflow-x-auto px-1.5 pb-1.5">
                <table className="tabular">
                  <thead>
                    <tr className="text-ink-2">
                      <th className="px-1 py-0.5 text-left font-medium">
                        <span className="sr-only">Rider</span>
                      </th>
                      {shown.map((m) => (
                        <th key={m.key} className="px-1.5 py-0.5 text-right font-medium whitespace-nowrap">
                          {m.head(settings)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {live.map(({ r, i, out }, k) => {
                      const style = shift(k)
                      return (
                        <tr key={r.id}>
                          <th
                            scope="row"
                            style={style}
                            onPointerDown={grab(k)}
                            onPointerMove={drag ? follow : undefined}
                            onPointerUp={drop}
                            onPointerCancel={() => setDrag(null)}
                            className={`touch-none px-1 py-0.5 text-left font-medium select-none [-webkit-touch-callout:none] ${rows.length > 1 ? (drag ? 'cursor-grabbing' : 'cursor-grab') : ''}`}
                          >
                            <span className="flex items-center gap-1.5">
                              {rows.length > 1 && (
                                <button
                                  type="button"
                                  aria-label={`Sposta ${r.name}, con le frecce su e giù`}
                                  title="Trascina per spostare"
                                  ref={(el) => {
                                    if (el && refocus.current === r.id) {
                                      refocus.current = null
                                      el.focus()
                                    }
                                  }}
                                  onKeyDown={(e) => {
                                    const to = e.key === 'ArrowUp' ? k - 1 : e.key === 'ArrowDown' ? k + 1 : -1
                                    if (to < 0 || to >= rows.length) return
                                    e.preventDefault()
                                    refocus.current = r.id
                                    move(k, to)
                                  }}
                                  className="-my-1 -ml-0.5 flex h-5 w-3 shrink-0 items-center justify-center rounded text-ink-2"
                                >
                                  <Grip />
                                </button>
                              )}
                              <LineKey color={r.color} />
                              <span className={`max-w-[6rem] truncate ${out ? 'text-ink-2' : ''}`}>{r.name}</span>
                            </span>
                          </th>
                          {shown.map((m) => (
                            <td key={m.key} style={style} className={`px-1.5 py-0.5 text-right whitespace-nowrap ${toneClass(tones.get(m.key)?.[k])}`}>
                              {out || !m.available(r) ? '–' : m.value(r, i, settings)}
                            </td>
                          ))}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                {(arrows || sides) && (
                  <p className="px-1 pt-0.5 text-[11px] text-ink-2">
                    {[arrows && '↑ verso il vento, ↓ sottovento', sides && 'dx/sx mure a dritta/sinistra'].filter(Boolean).join(', ')}
                  </p>
                )}
              </div>
            )
          )}
        </div>
      )}
    </div>
  )
}
