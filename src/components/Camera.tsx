import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useExactTime, type CheckedTime } from '../lib/exactTime'
import { usePlace } from '../lib/places'
import { filmSize, openCamera, setZoom, startTake, zoomRange, type Take } from '../lib/recorder'
import { useRecordings, type Recording } from '../lib/recordings'
import { useSettings, type StampStyle } from '../lib/settings'
import { fmtClockDuration, fmtNum } from '../lib/units'
import { drawStamp } from '../lib/videoStamp'
import { useObjectUrl } from '../lib/objectUrl'
import { ColorPicker, PercentSlider } from './StyleControls'
import { card } from './ui'

/** How much closer, as the phone's own camera offers it. */
const ZOOMS = [0.5, 1, 2, 5]

/** What is known of the time, in a few words. */
export function timeWords({ within, checking }: CheckedTime): string {
  // Never better than it is: rounded up.
  if (within != null) return `Ora esatta ±${fmtNum(Math.max(0.01, Math.ceil(within / 10) / 100), 2)} s`
  return checking ? 'Controllo l’ora…' : 'Ora del telefono, non controllata'
}

/** The camera over the whole screen, the exact time and the place written on the picture: what is seen is what is recorded. */
export function Camera({ onClose }: { onClose: () => void }) {
  const time = useExactTime()
  const [camera, setCamera] = useState<MediaStream | null>(null)
  const [error, setError] = useState<string | null>(null)
  const pos = usePosition(camera != null)
  const place = usePlace(pos)
  const [zoom, zoomTo] = useState(1)
  const [since, setSince] = useState<number | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  // Filmed since the camera was opened.
  const [opened] = useState(() => Date.now())
  const last = useRecordings().list?.find((r) => r.poster && r.start > opened - 60_000) ?? null
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const take = useRef<Take | null>(null)
  /** When the last frame drawn was taken (performance.now()). */
  const drawn = useRef(0)
  const { settings, update } = useSettings()
  const style = settings.stampStyle
  const [styling, setStyling] = useState(false)
  const facts = useRef({ time, place, style })
  facts.current = { time, place, style }
  useAwake()

  useEffect(() => {
    let alive = true
    let mine: MediaStream | null = null
    openCamera().then(
      (c) => {
        mine = c
        if (!alive) return c.getTracks().forEach((t) => t.stop())
        c.getVideoTracks()[0].onended = () => {
          take.current?.stop()
          setError('La fotocamera si è chiusa: riaprila per filmare ancora.')
        }
        setCamera(c)
      },
      (e: Error) => alive && setError(e.message),
    )
    // A phone in the pocket or another app stop the camera: what was filmed is kept.
    const onHide = () => document.visibilityState === 'hidden' && take.current?.stop()
    document.addEventListener('visibilitychange', onHide)
    return () => {
      alive = false
      document.removeEventListener('visibilitychange', onHide)
      take.current?.stop()
      mine?.getTracks().forEach((t) => t.stop())
    }
  }, [])

  // Every frame of the camera goes on the canvas with its time: what is recorded is the canvas.
  useEffect(() => {
    const v = video.current
    const c = canvas.current
    const ctx = c?.getContext('2d', { alpha: false })
    if (!camera || !v || !c || !ctx) return
    for (const weight of [600, 700]) void document.fonts?.load(`${weight} 40px "Barlow Condensed"`)
    let next = 0
    const onFrame = (now: number, { captureTime }: VideoFrameCallbackMetadata) => {
      next = v.requestVideoFrameCallback(onFrame)
      const t = take.current
      if (t?.holding(performance.now())) return
      if (!t) {
        const [w, h] = filmSize(v)
        if (c.width !== w || c.height !== h) Object.assign(c, { width: w, height: h })
      }
      const clock = t?.time(facts.current.time) ?? facts.current.time
      const at = captureTime ?? now
      drawWhole(ctx, v, c.width, c.height)
      drawStamp(ctx, c.width, c.height, { at: at + clock.shift, sure: clock.within != null, place: facts.current.place }, facts.current.style)
      drawn.current = at
      t?.frame(at)
    }
    next = v.requestVideoFrameCallback(onFrame)
    v.srcObject = camera
    void v.play().catch(() => {})
    return () => {
      v.cancelVideoFrameCallback(next)
      v.srcObject = null
    }
  }, [camera])

  const toggle = () => {
    if (take.current) return take.current.stop()
    if (!camera || !canvas.current || !drawn.current) return
    setProblem(null)
    setStyling(false)
    try {
      take.current = startTake(canvas.current, camera, { time, before: drawn.current, pos: pos ?? null }, (why) => {
        take.current = null
        setSince(null)
        setProblem(why)
      })
      setSince(performance.now())
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
    }
  }

  const range = camera && zoomRange(camera)
  const zooms = range ? ZOOMS.filter((z) => z >= range.min && z <= range.max) : []
  const filming = since != null

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Fotocamera"
      className="safe-top fixed inset-x-0 top-0 z-40 flex h-[var(--app-h)] flex-col bg-black text-white landscape:flex-row landscape:pl-[env(safe-area-inset-left)]"
    >
      <div className="relative min-h-0 min-w-0 flex-1">
        <video ref={video} muted playsInline className="absolute inset-0 size-full opacity-0" />
        <canvas ref={canvas} className={`absolute inset-0 size-full object-contain ${camera && !error ? '' : 'invisible'}`} />
        {camera && !error && !filming && (
          <button
            type="button"
            aria-expanded={styling}
            onClick={() => setStyling((s) => !s)}
            className="press absolute top-3 right-3 min-h-11 rounded-full bg-surface-2/85 px-4 font-display text-[17px] font-semibold"
          >
            Scritte {styling ? '▴' : '▾'}
          </button>
        )}
        {styling && !filming && <Writing style={style} onChange={(patch) => update({ stampStyle: { ...style, ...patch } })} />}
        {!error && !styling && zooms.length > 1 && (
          <div role="radiogroup" aria-label="Zoom" className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5 landscape:top-1/2 landscape:right-3 landscape:bottom-auto landscape:left-auto landscape:translate-x-0 landscape:-translate-y-1/2 landscape:flex-col">
            {zooms.map((z) => (
              <button
                key={z}
                type="button"
                role="radio"
                aria-checked={z === zoom}
                onClick={() => {
                  zoomTo(z)
                  void setZoom(camera!, z)
                }}
                className={`press size-10 rounded-full font-display text-[16px] font-semibold ${z === zoom ? 'bg-white text-black' : 'bg-surface-2/85'}`}
              >
                {fmtNum(z, z < 1 ? 1 : 0)}×
              </button>
            ))}
          </div>
        )}
        {error && <p className="absolute inset-0 flex items-center justify-center px-8 text-center text-[17px]">{error}</p>}
      </div>

      <div className="pb-safe flex shrink-0 flex-col items-center gap-3 px-5 pt-3 landscape:w-40 landscape:justify-between landscape:pr-[max(0.75rem,env(safe-area-inset-right))] landscape:pl-3">
        <div className="flex min-h-10 flex-col items-center justify-center text-center font-display text-[16px] leading-tight font-semibold" aria-live="polite">
          {problem ? <p>{problem}</p> : filming ? <Elapsed since={since} /> : camera && !error && <p className="text-white/80">{timeWords(time)}</p>}
          {!filming && !problem && camera && !error && pos === null && <p className="text-white/80">Senza posizione</p>}
        </div>

        <div className="grid w-full max-w-sm grid-cols-3 items-center landscape:flex landscape:flex-col-reverse landscape:gap-4">
          <div className="justify-self-start">
            {!filming && (
              <button type="button" onClick={onClose} className="press min-h-11 rounded-full bg-white/15 px-4 font-display text-[17px] font-semibold">
                Chiudi
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={toggle}
            disabled={!camera || !!error}
            aria-label={filming ? 'Ferma' : 'Registra'}
            className="press flex size-[74px] items-center justify-center justify-self-center rounded-full border-4 border-white disabled:opacity-30"
          >
            <span className={`block bg-accent-btn transition-all duration-200 ${filming ? 'size-7 rounded-md' : 'size-[58px] rounded-full'}`} />
          </button>
          <div className="justify-self-end">{last && !filming && <LastOne r={last} onOpen={onClose} />}</div>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** How the time and the place are written, seen at once on the picture behind. */
function Writing({ style, onChange }: { style: StampStyle; onChange: (patch: Partial<StampStyle>) => void }) {
  return (
    <div
      role="group"
      aria-label="Aspetto delle scritte"
      className={`${card} absolute inset-x-3 bottom-3 space-y-2.5 p-3.5 text-sm landscape:top-1/2 landscape:bottom-auto landscape:left-auto landscape:w-[18.5rem] landscape:-translate-y-1/2`}
    >
      <PercentSlider label="Dimensione" value={style.size} min={0.6} max={1.6} step={0.1} onChange={(size) => onChange({ size })} />
      <PercentSlider label="Trasparenza dello sfondo" value={style.clear} min={0} max={1} step={0.05} onChange={(clear) => onChange({ clear })} />
      <ColorPicker label="Colore" value={style.color} onChange={(color) => onChange({ color })} />
    </div>
  )
}

/** The picture whole inside w×h: it changes shape when the phone is turned while filming. */
function drawWhole(ctx: CanvasRenderingContext2D, v: HTMLVideoElement, w: number, h: number) {
  const scale = Math.min(w / v.videoWidth, h / v.videoHeight)
  const dw = v.videoWidth * scale
  const dh = v.videoHeight * scale
  if (w - dw > 2 || h - dh > 2) {
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, w, h)
  }
  ctx.drawImage(v, (w - dw) / 2, (h - dh) / 2, dw, dh)
}

/** How long it has been filming. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(since)
  useEffect(() => {
    const t = setInterval(() => setNow(performance.now()), 250)
    return () => clearInterval(t)
  }, [])
  return (
    <p className="flex items-center gap-2 text-[20px] tabular" aria-live="off">
      <span aria-hidden className="size-2.5 animate-pulse rounded-full bg-accent-btn" />
      {fmtClockDuration(Math.floor((now - since) / 1000))}
    </p>
  )
}

/** The last one filmed, to go and see it. */
function LastOne({ r, onOpen }: { r: Recording; onOpen: () => void }) {
  const url = useObjectUrl(r.poster)
  const picture = url && <img src={url} alt="" className="size-full object-cover" />
  const box = 'block size-14 overflow-hidden rounded-xl bg-white/15'
  return r.unfinished ? (
    <span className={`${box} animate-pulse`} role="status" aria-label="Salvo il video…">
      {picture}
    </span>
  ) : (
    <Link to={`/video/${r.id}`} onClick={onOpen} aria-label="Rivedi l’ultimo video" className={`press ${box}`}>
      {picture}
    </Link>
  )
}

/** Where the phone is, [lat, lon], as long as `on`: undefined until it is known, null when it cannot be. */
function usePosition(on: boolean): [number, number] | null | undefined {
  const [pos, setPos] = useState<[number, number] | null>()
  useEffect(() => {
    if (!on) return
    if (!navigator.geolocation) return setPos(null)
    const id = navigator.geolocation.watchPosition(
      ({ coords }) => setPos([coords.latitude, coords.longitude]),
      // No signal yet is not a no.
      (e) => e.code === e.PERMISSION_DENIED && setPos(null),
      { enableHighAccuracy: true, maximumAge: 10_000 },
    )
    return () => navigator.geolocation.clearWatch(id)
  }, [on])
  return pos
}

/** Keeps the screen on. */
function useAwake() {
  useEffect(() => {
    let alive = true
    let lock: WakeLockSentinel | null = null
    const ask = () => {
      if (document.visibilityState === 'hidden') return
      navigator.wakeLock?.request('screen').then(
        (l) => {
          if (alive) lock = l
          else void l.release()
        },
        () => {},
      )
    }
    ask()
    // The phone lets go of it every time the app is left.
    document.addEventListener('visibilitychange', ask)
    return () => {
      alive = false
      document.removeEventListener('visibilitychange', ask)
      void lock?.release()
    }
  }, [])
}
