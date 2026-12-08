import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { fmtClockDuration, fmtTimeSec } from '../lib/units'
import { IconBack10, IconForward10, IconPause, IconPlay } from './icons'

const SPEEDS = [1, 5, 10, 20]
/** Half the width of the slider's needle: it never gets closer than this to the ends. */
const NEEDLE = 14

export interface Replay {
  t: number
  playing: boolean
  speed: number
  /** True once the rider has moved the replay away from the start. */
  touched: boolean
  /** A time, or how to get it from the current one. */
  setT: (t: number | ((now: number) => number)) => void
  toggle: () => void
  setSpeed: (s: number) => void
}

/** Clock for the animated replay, `speed` times faster than real time. */
export function useReplay(t0: number, t1: number): Replay {
  const [t, setTState] = useState(t0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(10)
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    setTState(t0)
    setPlaying(false)
    setTouched(false)
  }, [t0, t1])

  useEffect(() => {
    if (!playing) return
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(100, now - last)
      last = now
      setTState((prev) => Math.min(t1, prev + dt * speed))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, speed, t1])

  useEffect(() => {
    if (playing && t >= t1) setPlaying(false)
  }, [playing, t, t1])

  const setT = useCallback((v: number | ((now: number) => number)) => {
    setTouched(true)
    setTState(v)
  }, [])
  const toggle = useCallback(() => {
    setTouched(true)
    setPlaying((p) => {
      if (!p) setTState((cur) => (cur >= t1 ? t0 : cur))
      return !p
    })
  }, [t0, t1])
  return { t, playing, speed, touched, setT, toggle, setSpeed }
}

/** The speed of a whole session as a row of bars, one path so that it stays light while the replay runs. */
function SpeedBars({ d, n, color }: { d: string; n: number; color: string }) {
  return (
    <svg viewBox={`0 0 ${n} 1`} preserveAspectRatio="none" className="size-full" aria-hidden="true">
      <path d={d} fill={color} />
    </svg>
  )
}

/** How far the buttons and the keys move the replay (ms of the session), as video players do. */
const SKIP_MS = 10_000

/** Keys meant for a field or a button are theirs: the replay takes only the others. */
const forReplay = (e: KeyboardEvent) =>
  !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target as Element | null)?.closest?.('input, textarea, select, button, [contenteditable="true"]')

export function ReplayBar({
  replay,
  t0,
  t1,
  relative,
  profile,
  actions,
  children,
}: {
  replay: Replay
  t0: number
  t1: number
  relative?: boolean
  /** The speed through the session, in even steps: the slider then runs over it, and shows where the fast stretches are. */
  profile?: number[]
  /** Buttons at the end of the line under the slider. */
  actions?: ReactNode
  /** Under it all, inside the bar: what those buttons open. */
  children?: ReactNode
}) {
  const label = relative ? fmtClockDuration((replay.t - t0) / 1000) : fmtTimeSec(replay.t)
  const played = Math.min(1, Math.max(0, (replay.t - t0) / (t1 - t0 || 1)))
  const bars = useMemo(() => {
    if (!profile?.length) return null
    const max = Math.max(...profile, 1e-9)
    return profile.map((v, k) => `M${k + 0.14} 1V${(1 - Math.max(0.06, v / max)).toFixed(3)}H${k + 0.86}V1Z`).join('')
  }, [profile])
  // From where the replay is now, not where it was drawn: quick taps add up.
  const { setT } = replay
  const skip = useCallback((by: number) => setT((now) => Math.min(t1, Math.max(t0, now + by))), [setT, t0, t1])

  // On a keyboard, as on YouTube: J and L (or the arrows) ten seconds back and forward, K to play and pause.
  const keys = useRef({ skip, toggle: replay.toggle })
  useEffect(() => {
    keys.current = { skip, toggle: replay.toggle }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!forReplay(e)) return
      const k = e.key.toLowerCase()
      if (k === 'j' || k === 'arrowleft') keys.current.skip(-SKIP_MS)
      else if (k === 'l' || k === 'arrowright') keys.current.skip(SKIP_MS)
      else if (k === 'k') keys.current.toggle()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const round = 'replay-round press flex size-10 shrink-0 items-center justify-center rounded-full text-ink hover:bg-surface-2'
  return (
    <div className="replay-bar rounded-2xl bg-surface p-2.5">
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={replay.toggle}
          aria-label={replay.playing ? 'Metti in pausa il replay' : 'Avvia il replay'}
          title={replay.playing ? 'Pausa (K)' : 'Avvia (K)'}
          className="replay-play flex press size-11 shrink-0 items-center justify-center rounded-full bg-accent-btn text-on-accent"
        >
          {replay.playing ? <IconPause width={18} height={18} /> : <IconPlay width={18} height={18} />}
        </button>
        <div className="replay-track relative h-11 min-w-0 flex-1">
          <div className="absolute inset-y-1" style={{ insetInline: NEEDLE }}>
            {bars ? (
              <>
                <SpeedBars d={bars} n={profile!.length} color="var(--axis)" />
                <div className="absolute inset-0" style={{ clipPath: `inset(0 ${(1 - played) * 100}% 0 0)` }}>
                  <SpeedBars d={bars} n={profile!.length} color="var(--bar)" />
                </div>
              </>
            ) : (
              <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-[var(--bar-track)]">
                <div className="size-full origin-left bg-[var(--bar)]" style={{ transform: `scaleX(${played})` }} />
              </div>
            )}
          </div>
          <input
            type="range"
            min={t0}
            max={t1}
            step={200}
            value={replay.t}
            onChange={(e) => replay.setT(Number(e.target.value))}
            // Phones only move a slider by its thumb: a tap on the bars goes there too.
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect()
              const at = (e.clientX - box.left - NEEDLE) / (box.width - 2 * NEEDLE)
              replay.setT(t0 + Math.min(1, Math.max(0, at)) * (t1 - t0))
            }}
            aria-label="Posizione del replay"
            className="scrubber absolute inset-0 h-full w-full"
          />
        </div>
      </div>
      <div className="replay-row mt-1 flex items-center gap-1 font-display text-[15px] leading-tight font-medium text-ink-2">
        <span className="min-w-[4.4rem] pl-1 tabular">{label}</span>
        <button type="button" onClick={() => skip(-SKIP_MS)} aria-label="Indietro di 10 secondi" title="Indietro di 10 s (J)" className={round}>
          <IconBack10 width={26} height={26} />
        </button>
        <button type="button" onClick={() => skip(SKIP_MS)} aria-label="Avanti di 10 secondi" title="Avanti di 10 s (L)" className={round}>
          <IconForward10 width={26} height={26} />
        </button>
        <span className="ml-auto flex items-center gap-1">
          <select
            value={replay.speed}
            onChange={(e) => replay.setSpeed(Number(e.target.value))}
            aria-label="Velocità del replay"
            className="replay-speed min-h-9 shrink-0 rounded-full bg-surface-2 px-2 py-1 font-display text-[16px] font-semibold text-ink"
          >
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
          {actions}
        </span>
      </div>
      {children}
    </div>
  )
}
