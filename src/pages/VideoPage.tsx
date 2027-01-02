import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useConfirm } from '../components/Confirm'
import { IconBack, IconChevron, IconPause, IconPlay, IconShare, IconTrash } from '../components/icons'
import { btnGhost, btnIcon, btnPrimary, btnSecondary, card, Segmented } from '../components/ui'
import { useCloser } from '../lib/closer'
import { useLibrary } from '../lib/library'
import { useObjectUrl } from '../lib/objectUrl'
import { usePlace } from '../lib/places'
import { fileOf, useRecordings, type Recording } from '../lib/recordings'
import { fmtClockDuration, fmtDate, fmtNum, fmtTime, fmtTimeSec } from '../lib/units'
import { videoInSession, wholeMinutes } from '../lib/videoData'
import { readFrames, saveVideo } from '../lib/videoFile'
import { fmtExact, fmtPosition } from '../lib/videoStamp'

/** /video/:id — a video filmed with the app, to be gone through frame by frame with its exact time. */
export default function VideoPage() {
  const { id = '' } = useParams()
  const { list, remove } = useRecordings()
  const r = list?.find((x) => x.id === id)
  if (!list) return <p className="py-16 text-center text-ink-2">Carico il video…</p>
  if (!r || r.unfinished) {
    return (
      <div className={`${card} space-y-3 p-5`}>
        <p className="font-display text-[19px] leading-tight font-semibold">{r ? 'Sto ancora salvando questo video' : 'Questo video non è su questo dispositivo'}</p>
        <Link to="/video" className={btnSecondary}>
          Torna ai video
        </Link>
      </div>
    )
  }
  return <Review key={r.id} r={r} remove={remove} />
}

function Review({ r, remove }: { r: Recording; remove: (r: Recording) => Promise<void> }) {
  const navigate = useNavigate()
  const confirm = useConfirm()
  const place = usePlace(r.pos)
  const { sessions } = useLibrary()
  const session = sessions?.find((s) => videoInSession(r.start, r.duration, [s.summary.start, s.summary.end]))
  const [file, setFile] = useState<File | null>(null)
  /** Where each frame is in the file (s). */
  const [at, setAt] = useState<Float64Array | null>(null)
  useEffect(() => {
    let alive = true
    void fileOf(r).then(async (f) => {
      if (!alive) return
      setFile(f)
      const found = await readFrames(f).catch(() => null)
      if (alive) setAt(found?.at ?? null)
    })
    return () => {
      alive = false
    }
  }, [r])

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1.5">
        <Link to="/video" aria-label="Torna ai video" className={`${btnIcon} -ml-2.5`}>
          <IconBack />
        </Link>
        <div className="min-w-0">
          <h1 className="truncate font-display text-[22px] leading-tight font-semibold first-letter:uppercase">{[fmtDate(r.start), place].filter(Boolean).join(', ')}</h1>
          {r.pos && <p className="text-sm text-ink-2 tabular">{fmtPosition(r.pos)}</p>}
        </div>
      </div>

      <Player file={file} at={at} start={r.start} sure={r.within != null} aspect={r.width / r.height} duration={r.duration} />

      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnPrimary} disabled={!file} onClick={() => file && void saveVideo(file)}>
          <IconShare width={20} height={20} />
          Salva ({fmtNum(r.size / 1e6, r.size < 1e7 ? 1 : 0)} MB)
        </button>
        {session && (
          <Link to={`/s/${session.id}`} state={{ video: r.id }} className={btnSecondary}>
            Con i dati dell’uscita
          </Link>
        )}
        <button
          type="button"
          className={`${btnGhost} text-critical`}
          onClick={async () => {
            if (!(await confirm(`Eliminare il video delle ${fmtTimeSec(r.start)}?`, { confirmLabel: 'Elimina', danger: true }))) return
            navigate('/video', { replace: true })
            await remove(r)
          }}
        >
          <IconTrash width={20} height={20} />
          Elimina
        </button>
      </div>
    </div>
  )
}

const SPEEDS = [
  { value: 1, label: '1×' },
  { value: 0.5, label: '½×' },
  { value: 0.25, label: '¼×' },
]

/** The video with its exact time large under it, its whole minutes to jump to, and a frame at a time. */
function Player({ file, at, start, sure, aspect, duration }: { file: File | null; at: Float64Array | null; start: number; sure: boolean; aspect: number; duration: number }) {
  const url = useObjectUrl(file)
  const video = useRef<HTMLVideoElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const closer = useCloser(box)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  /** The frame on the screen. */
  const [shown, setShown] = useState(0)
  const minutes = useMemo(() => (at ? wholeMinutes(start, at) : []), [at, start])
  /** Where to go once the browser has got where it was last sent. */
  const wanted = useRef<number | null>(null)

  useEffect(() => {
    const v = video.current
    if (!v || !url || !at) return
    let next = 0
    const onFrame = (_: number, m: VideoFrameCallbackMetadata) => {
      next = v.requestVideoFrameCallback(onFrame)
      setShown(frameAt(at, m.mediaTime))
    }
    next = v.requestVideoFrameCallback(onFrame)
    return () => v.cancelVideoFrameCallback(next)
  }, [url, at])

  const seek = (s: number) => {
    const v = video.current
    if (!v) return
    if (v.seeking) wanted.current = s
    else v.currentTime = s
  }
  /** To a frame, in the middle of its time: right at its beginning some browsers still show the one before. */
  const go = (k: number) => {
    if (!at) return
    const i = Math.max(0, Math.min(at.length - 1, k))
    video.current?.pause()
    setShown(i)
    seek((at[i] + (at[i + 1] ?? at[i] + 0.02)) / 2)
  }
  const shownNow = useRef(shown)
  shownNow.current = shown
  const step = (by: number) => go(shownNow.current + by)
  const toggle = () => {
    const v = video.current
    if (!v) return
    if (v.paused) {
      v.playbackRate = speed
      void v.play().catch(() => {})
    } else v.pause()
  }

  return (
    <div className="space-y-3 md:grid md:grid-cols-[minmax(0,1fr)_300px] md:items-start md:gap-4 md:space-y-0">
      <div
        ref={box}
        {...closer.hands}
        // On a phone held upright, no taller than lets the buttons under it be seen too.
        className={`relative mx-auto w-full overflow-hidden bg-black [--tall:max(40vh,100vh_-_460px)] md:rounded-2xl md:[--tall:70vh] ${aspect < 1 ? 'rounded-2xl' : 'max-md:-mx-4 max-md:w-auto'}`}
        style={{ ...closer.hands.style, maxWidth: `calc(var(--tall) * ${aspect})`, aspectRatio: aspect }}
      >
        {url && (
          <video
            ref={video}
            src={url}
            playsInline
            preload="auto"
            className="absolute inset-0 size-full"
            style={closer.style}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onSeeked={(e) => {
              const s = wanted.current
              wanted.current = null
              if (s != null) e.currentTarget.currentTime = s
            }}
          />
        )}
        {closer.view.scale > 1 && (
          <button type="button" onClick={closer.whole} aria-label="Torna al video intero" className="absolute top-2.5 right-2.5 min-h-9 rounded-full bg-black/70 px-3.5 font-display text-[16px] font-semibold text-white">
            {fmtNum(closer.view.scale)}×
          </button>
        )}
      </div>

      <div className={`${card} space-y-3 p-3.5`}>
        <p className="big-number text-[clamp(56px,19vw,76px)] md:text-[62px]" role="timer" aria-label="Ora esatta">
          {at ? fmtExact(start + at[shown] * 1000) : '–'}
        </p>
        {!sure && <p className="text-sm text-ink-2">Ora del telefono, non controllata</p>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <Repeating onStep={() => step(-1)} label="Un fotogramma indietro">
              <IconChevron className="-scale-x-100" />
            </Repeating>
            <button type="button" onClick={toggle} aria-label={playing ? 'Metti in pausa' : 'Avvia'} className="press flex size-12 items-center justify-center rounded-full bg-accent-btn text-on-accent">
              {playing ? <IconPause /> : <IconPlay />}
            </button>
            <Repeating onStep={() => step(1)} label="Un fotogramma avanti">
              <IconChevron />
            </Repeating>
          </div>
          <Segmented
            label="Velocità del video"
            compact
            value={speed}
            options={SPEEDS}
            onChange={(s) => {
              setSpeed(s)
              if (video.current) video.current.playbackRate = s
            }}
          />
        </div>
        <div>
          <input
            type="range"
            min={0}
            max={duration}
            step={0.01}
            value={at ? at[shown] : 0}
            aria-label="Posizione nel video"
            className="w-full accent-[var(--accent-btn)]"
            onChange={(e) => {
              const s = Number(e.target.value)
              if (at) setShown(frameAt(at, s))
              seek(s)
            }}
          />
          <p className="text-xs text-ink-2 tabular">
            {fmtClockDuration(Math.floor(at ? at[shown] : 0))} / {fmtClockDuration(Math.floor(duration))}
          </p>
        </div>
        {minutes.length > 0 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Vai al minuto">
            {minutes.map((m) => (
              <button key={m.ms} type="button" onClick={() => go(m.frame)} className="press min-h-9 rounded-full bg-surface-2 px-3.5 font-display text-[16px] font-semibold tabular hover:bg-[var(--axis)]">
                {fmtTime(m.ms)}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/** The frame on the screen at a moment of the file (s). */
function frameAt(at: Float64Array, s: number): number {
  let lo = 0
  let hi = at.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    // A hair of tolerance: the same moment comes back rounded.
    if (at[mid] <= s + 0.0015) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** A button that goes on for as long as it is held. */
function Repeating({ onStep, label, children }: { onStep: () => void; label: string; children: ReactNode }) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const step = useRef(onStep)
  step.current = onStep
  const stop = () => clearTimeout(timer.current)
  useEffect(() => stop, [])
  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => onStep()}
      onPointerDown={() => {
        const again = () => {
          step.current()
          timer.current = setTimeout(again, 90)
        }
        timer.current = setTimeout(again, 450)
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      className="press flex size-12 items-center justify-center rounded-full bg-surface-2 select-none hover:bg-[var(--axis)]"
    >
      {children}
    </button>
  )
}
