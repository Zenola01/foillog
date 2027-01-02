import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { WindField } from '../lib/analysis/windShift'
import { useObjectUrl } from '../lib/objectUrl'
import { fileOf, useRecordings, type Recording } from '../lib/recordings'
import { useSettings, type VideoMetric, type VideoStyle } from '../lib/settings'
import type { Track } from '../lib/types'
import { fmtClockDuration, fmtNum, fmtTime, fmtTimeSec } from '../lib/units'
import { overlayBeat, overlayValuesAt, videoInSession, type OverlaySource } from '../lib/videoData'
import { exportVideo, readVideoInfo, saveVideo, type VideoExport, type VideoInfo } from '../lib/videoFile'
import { drawOverlay, overlayCells, VALUE_COLORS, VIDEO_METRICS } from '../lib/videoOverlay'
import { IconPause, IconPlay } from './icons'
import { btnGhost, btnPrimary, btnSecondary, card, Segmented } from './ui'

/** How often the slider, the clock and the map follow the video. */
const FOLLOW_MS = 250

const savedStartKey = (f: File) => `foillog.videoStart.${f.name}.${f.size}`

function loadSavedStart(f: File): number | null {
  try {
    const v = Number(localStorage.getItem(savedStartKey(f)))
    return v > 0 ? v : null
  } catch {
    return null
  }
}

function saveStart(f: File, start: number) {
  try {
    localStorage.setItem(savedStartKey(f), String(start))
  } catch {
    // Not remembered; the setting still applies for this visit.
  }
}

/** A video filmed during the session, with the session's numbers over it. It stays on this device. */
export function VideoTab({
  tr,
  wind,
  visible,
  onTime,
  open,
}: {
  tr: Track
  /** The wind at each point (or one for the whole session); null when unknown. */
  wind: WindField | null
  /** A video filmed with the app to start with. */
  open?: string
  /** The tab is kept mounted while hidden, so the chosen video is not lost. */
  visible: boolean
  /** The moment of the track being shown, for the map. */
  onTime: (ms: number) => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [info, setInfo] = useState<VideoInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const session: [number, number] = [tr.t[0], tr.t[tr.t.length - 1]]
  const filmed = useRecordings().list?.filter((r) => !r.unfinished && videoInSession(r.start, r.duration, session)) ?? []

  const choose = async (f: File | undefined, start?: number) => {
    if (!f) return
    setBusy(true)
    setError(null)
    try {
      const i = await readVideoInfo(f, session)
      setFile(f)
      setInfo({ ...i, start: loadSavedStart(f) ?? start ?? i.start })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Questo file non si riesce a leggere.')
    } finally {
      setBusy(false)
    }
  }
  const chooseFilmed = async (r: Recording) => choose(await fileOf(r), r.start)

  const asked = open ? filmed.find((r) => r.id === open) : undefined
  const opened = useRef(false)
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!asked || opened.current) return
    opened.current = true
    void chooseFilmed(asked).then(() => top.current?.scrollIntoView({ block: 'start' }))
  })

  const picker = (label: string, className: string) => (
    <label className={`${className} cursor-pointer`}>
      {busy ? 'Leggo il video…' : label}
      <input
        type="file"
        accept="video/*,.mov,.mp4,.m4v"
        className="sr-only"
        onChange={(e) => {
          void choose(e.target.files?.[0])
          e.target.value = ''
        }}
      />
    </label>
  )

  if (!file || !info) {
    return (
      <div ref={top} className={`${card} space-y-3 p-4`}>
        {filmed.length > 0 ? (
          <ul className="flex flex-wrap gap-2.5" aria-label="Filmati durante questa uscita">
            {filmed.map((r) => (
              <li key={r.id}>
                <Filmed r={r} disabled={busy} onOpen={() => void chooseFilmed(r)} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-2">Scegli un video girato durante questa uscita: resta sul tuo dispositivo.</p>
        )}
        {picker(filmed.length > 0 ? 'Scegline un altro' : 'Scegli un video', filmed.length > 0 ? btnSecondary : btnPrimary)}
        {error && <p className="text-sm text-critical">{error}</p>}
      </div>
    )
  }
  return (
    <Player
      key={`${file.name}.${file.size}`}
      file={file}
      info={info}
      tr={tr}
      wind={wind}
      visible={visible}
      onTime={onTime}
      session={session}
      changeButton={picker('Cambia video', btnGhost)}
    />
  )
}

/** A video filmed with the app, by the time it starts at. */
function Filmed({ r, disabled, onOpen }: { r: Recording; disabled: boolean; onOpen: () => void }) {
  const url = useObjectUrl(r.poster)
  return (
    <button type="button" disabled={disabled} onClick={onOpen} className="press block w-36 overflow-hidden rounded-xl bg-surface-2 text-left">
      <span className="block aspect-video bg-black">{url && <img src={url} alt="" className="size-full object-cover" />}</span>
      <span className="flex items-baseline justify-between px-2.5 py-1.5">
        <span className="font-display text-[19px] leading-tight font-semibold">{fmtTimeSec(r.start)}</span>
        <span className="text-xs text-ink-2 tabular">{fmtClockDuration(r.duration)}</span>
      </span>
    </button>
  )
}

const PLACES: { value: VideoStyle['place']; label: string; at: string }[] = [
  { value: 'top-left', label: 'In alto a sinistra', at: 'top-1.5 left-1.5' },
  { value: 'top', label: 'In alto al centro', at: 'top-1.5 left-1/2 -translate-x-1/2' },
  { value: 'top-right', label: 'In alto a destra', at: 'top-1.5 right-1.5' },
  { value: 'bottom-left', label: 'In basso a sinistra', at: 'bottom-1.5 left-1.5' },
  { value: 'bottom', label: 'In basso al centro', at: 'bottom-1.5 left-1/2 -translate-x-1/2' },
  { value: 'bottom-right', label: 'In basso a destra', at: 'bottom-1.5 right-1.5' },
]

/** The colour of the numbers, from a few that read well over the sea. */
function ColorPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1">
      <p className="text-ink-2">Colore dei numeri</p>
      <div role="radiogroup" aria-label="Colore dei numeri" className="flex flex-wrap gap-3">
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

/** Where the numbers go, picked on a small frame of the video's own shape. */
function PlacePicker({ value, onChange, aspect }: { value: VideoStyle['place']; onChange: (v: VideoStyle['place']) => void; aspect: number }) {
  return (
    <div role="radiogroup" aria-label="Posizione dei dati" className="relative w-32 rounded-md border border-line bg-surface-2" style={{ aspectRatio: aspect }}>
      {PLACES.map((p) => (
        <button
          key={p.value}
          type="button"
          role="radio"
          aria-checked={value === p.value}
          aria-label={p.label}
          title={p.label}
          onClick={() => onChange(p.value)}
          className={`absolute h-3.5 w-7 rounded-sm transition-colors ${p.at} ${value === p.value ? 'bg-accent-btn' : 'bg-[var(--axis)] hover:bg-ink-2'}`}
        />
      ))}
    </div>
  )
}

function Player({
  file,
  info,
  tr,
  wind,
  visible,
  onTime,
  session,
  changeButton,
}: {
  file: File
  info: VideoInfo
  tr: Track
  wind: WindField | null
  visible: boolean
  onTime: (ms: number) => void
  session: [number, number]
  changeButton: ReactNode
}) {
  const { settings, update } = useSettings()
  const { speedUnit: unit, distUnit, videoMetrics: metrics, videoStyle: style } = settings
  const [styling, setStyling] = useState(false)
  const source = useMemo<OverlaySource>(() => ({ track: tr, wind }), [tr, wind])
  const offered = useMemo(() => VIDEO_METRICS.filter((m) => m.available(source)), [source])
  // What was chosen on another session may not exist on this one (no heart rate, say).
  const shown = useMemo(() => metrics.filter((k) => offered.some((m) => m.key === k)), [metrics, offered])
  const [picking, setPicking] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [seconds, setSeconds] = useState(0)
  // The clock time of the video's first frame: the only thing there is to adjust.
  const [start, setStart] = useState(info.start ?? session[0])
  /** Share done of the video being made, if one is. */
  const [making, setMaking] = useState<number | null>(null)
  const [made, setMade] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const aspect = info.width / info.height
  const job = useRef<VideoExport | null>(null)

  useEffect(() => {
    const u = URL.createObjectURL(file)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [file])

  // Leaving the session stops a video being made: its result would have nowhere to go.
  useEffect(() => () => job.current?.cancel(), [])

  // The numbers over the video are drawn, so their font must be there before the first frame.
  useEffect(() => {
    for (const weight of [500, 600, 700]) void document.fonts?.load(`${weight} 40px "Barlow Condensed"`)
  }, [])

  const shift = (next: number) => {
    setStart(next)
    saveStart(file, next)
    setMade(null)
  }

  const follow = useRef(onTime)
  follow.current = onTime

  // Paints the numbers over the video and keeps the rest in step, as long as the tab is showing.
  useEffect(() => {
    if (!visible) {
      video.current?.pause()
      return
    }
    let raf = 0
    let painted = ''
    let followed = -Infinity
    const wide = window.matchMedia('(min-width: 1024px)').matches
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      const v = video.current
      const c = canvas.current
      if (!v || !c) return
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const cw = Math.round(c.clientWidth * dpr)
      const ch = Math.round(c.clientHeight * dpr)
      if (!cw || !ch) return
      const ms = start + v.currentTime * 1000
      const key = `${cw}.${ch}.${overlayBeat(ms)}`
      if (key !== painted) {
        painted = key
        if (c.width !== cw) c.width = cw
        if (c.height !== ch) c.height = ch
        const ctx = c.getContext('2d')!
        ctx.clearRect(0, 0, cw, ch)
        drawOverlay(ctx, cw, ch, overlayCells(overlayValuesAt(source, ms), shown, unit, distUnit), style)
      }
      if (now - followed >= FOLLOW_MS) {
        followed = now
        setSeconds(v.currentTime)
        // The map stands beside the video only on a large screen.
        if (wide) follow.current(ms)
      }
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [visible, start, source, shown, unit, distUnit, style])

  const toggle = () => {
    const v = video.current
    if (!v) return
    if (v.paused) void v.play()
    else v.pause()
  }

  const make = () => {
    setError(null)
    setMade(null)
    video.current?.pause()
    const running = exportVideo(
      file,
      info,
      (ctx, w, h, s) => drawOverlay(ctx, w, h, overlayCells(overlayValuesAt(source, start + s * 1000), shown, unit, distUnit), style),
      setMaking,
    )
    job.current = running
    setMaking(0)
    // A phone that goes to sleep would stop the work.
    const awake = navigator.wakeLock?.request('screen').catch(() => null)
    running.done
      .then(setMade)
      .catch((e: Error) => setError(e.message))
      .finally(() => {
        job.current = null
        setMaking(null)
        void awake?.then((lock) => lock?.release())
      })
  }

  const inSession = videoInSession(start, info.duration, session)
  const startValue = new Date(start).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const setClock = (text: string) => {
    const [hh, mm, ss = 0] = text.split(':').map(Number)
    if (![hh, mm, ss].every(Number.isFinite)) return
    const d = new Date(session[0])
    d.setHours(hh, mm, ss, 0)
    shift(d.getTime())
  }
  const toggleMetric = (k: VideoMetric) => {
    update({ videoMetrics: metrics.includes(k) ? metrics.filter((x) => x !== k) : [...metrics, k] })
    setMade(null)
  }
  // A video already made no longer matches what is shown.
  const restyle = (patch: Partial<VideoStyle>) => {
    update({ videoStyle: { ...style, ...patch } })
    setMade(null)
  }
  const nudge = (ms: number, label: string) => (
    <button key={label} type="button" className="rounded-lg bg-surface-2 px-2.5 py-1.5 text-sm font-medium tabular" onClick={() => shift(start + ms)}>
      {label}
    </button>
  )

  return (
    <div className={`${card} space-y-3 p-3.5`}>
      <div className="relative mx-auto overflow-hidden rounded-lg bg-black" style={{ width: `min(100%, calc(72vh * ${aspect}))`, aspectRatio: aspect }}>
        {url && (
          <video
            ref={video}
            src={url}
            playsInline
            preload="auto"
            className="absolute inset-0 h-full w-full"
            onClick={toggle}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
          />
        )}
        <canvas ref={canvas} className="pointer-events-none absolute inset-0 h-full w-full" />
      </div>

      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? 'Metti in pausa il video' : 'Avvia il video'}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent-btn text-on-accent active:opacity-80"
        >
          {playing ? <IconPause width={18} height={18} /> : <IconPlay width={18} height={18} />}
        </button>
        <div className="min-w-0 flex-1">
          <input
            type="range"
            min={0}
            max={info.duration}
            step={0.1}
            value={seconds}
            aria-label="Posizione nel video"
            className="w-full accent-[var(--accent-btn)]"
            onChange={(e) => {
              const s = Number(e.target.value)
              setSeconds(s)
              if (video.current) video.current.currentTime = s
            }}
          />
          <div className="flex justify-between text-xs text-ink-2 tabular">
            <span>
              {fmtClockDuration(seconds)} / {fmtClockDuration(info.duration)}
            </span>
            <span>Dati delle {fmtTimeSec(start + seconds * 1000)}</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <label className="mr-1 inline-flex items-center gap-2 text-sm">
          Inizio
          <input
            type="time"
            step={1}
            value={startValue}
            onChange={(e) => setClock(e.target.value)}
            className="rounded-lg border border-line bg-surface px-2 py-1 text-sm tabular"
          />
        </label>
        {nudge(-1000, '−1 s')}
        {nudge(-100, '−0,1')}
        {nudge(100, '+0,1')}
        {nudge(1000, '+1 s')}
      </div>
      <div>
        <button type="button" aria-expanded={picking} className={`${btnGhost} -ml-2.5`} onClick={() => setPicking((p) => !p)}>
          Dati a schermo {picking ? '▴' : '▾'}
        </button>
        {picking && (
          <div className="mt-1.5 flex flex-wrap gap-2" role="group" aria-label="Dati a schermo">
            {offered.map((m) => {
              const on = shown.includes(m.key)
              return (
                <button
                  key={m.key}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => toggleMetric(m.key)}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-medium transition ${
                    on ? 'border-transparent bg-accent-btn text-on-accent' : 'border-line bg-surface text-ink hover:bg-surface-2'
                  }`}
                >
                  {on && <span aria-hidden>✓</span>}
                  {m.label}
                </button>
              )
            })}
          </div>
        )}
      </div>
      <div>
        <button type="button" aria-expanded={styling} className={`${btnGhost} -ml-2.5`} onClick={() => setStyling((s) => !s)}>
          Aspetto {styling ? '▴' : '▾'}
        </button>
        {styling && (
          <div className="mt-1.5 space-y-3 text-sm">
            <Segmented
              label="Stile dei dati"
              value={style.look}
              onChange={(look) => restyle({ look })}
              options={[
                { value: 'panel', label: 'Pannello' },
                { value: 'boxes', label: 'Riquadri' },
                { value: 'text', label: 'Solo testo' },
              ]}
            />
            <ColorPicker value={style.color ?? VALUE_COLORS[0].value} onChange={(color) => restyle({ color })} />
            <div className="flex flex-wrap items-start gap-x-5 gap-y-3">
              <div className="space-y-1">
                <p className="text-ink-2">Posizione</p>
                <PlacePicker value={style.place} onChange={(place) => restyle({ place })} aspect={aspect} />
              </div>
              <div className="min-w-[12rem] flex-1 space-y-3">
                <label className="block">
                  <span className="flex justify-between text-ink-2">
                    Dimensione <span className="tabular">{fmtNum(style.size * 100, 0)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0.6}
                    max={1.6}
                    step={0.1}
                    value={style.size}
                    onChange={(e) => restyle({ size: Number(e.target.value) })}
                    className="w-full accent-[var(--accent-btn)]"
                  />
                </label>
                {style.look !== 'text' && (
                  <label className="block">
                    <span className="flex justify-between text-ink-2">
                      Trasparenza dello sfondo <span className="tabular">{fmtNum(style.clear * 100, 0)}%</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={0.9}
                      step={0.05}
                      value={style.clear}
                      onChange={(e) => restyle({ clear: Number(e.target.value) })}
                      className="w-full accent-[var(--accent-btn)]"
                    />
                  </label>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {info.start == null && <p className="text-sm text-critical">Questo video non dice a che ora è stato girato: imposta l’ora d’inizio.</p>}
      {info.start != null && !inSession && (
        <p className="text-sm text-critical">
          Il video è fuori da questa uscita ({fmtTime(session[0])}–{fmtTime(session[1])}): controlla l’ora d’inizio.
        </p>
      )}

      {making != null ? (
        <div className="space-y-2">
          <p className="text-sm tabular">Creo il video… {fmtNum(making * 100, 0)}%</p>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full bg-accent-btn" style={{ width: `${making * 100}%` }} />
          </div>
          <button type="button" className={btnSecondary} onClick={() => job.current?.cancel()}>
            Annulla
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {made ? (
            <button type="button" className={btnPrimary} onClick={() => void saveVideo(made)}>
              Salva il video ({fmtNum(made.size / 1e6, 0)} MB)
            </button>
          ) : (
            <button type="button" className={btnPrimary} onClick={make}>
              Crea il video con i dati
            </button>
          )}
          {changeButton}
        </div>
      )}
      {error && <p className="text-sm text-critical">{error}</p>}
    </div>
  )
}
