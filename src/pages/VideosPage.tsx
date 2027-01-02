import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Camera, timeWords } from '../components/Camera'
import { IconVideo } from '../components/icons'
import { btnPrimary, card, Skeleton } from '../components/ui'
import { useExactTime } from '../lib/exactTime'
import { useObjectUrl } from '../lib/objectUrl'
import { usePlaces } from '../lib/places'
import { finishLeft } from '../lib/recorder'
import { lasting, useRecordings, type Recording } from '../lib/recordings'
import { fmtClockDuration, fmtDate, fmtNum, fmtTimeSec } from '../lib/units'

/** /video — the exact time, filming with it written on the picture, and the videos filmed so far. */
export default function VideosPage() {
  const time = useExactTime()
  const { list } = useRecordings()
  const places = usePlaces(list?.map((r) => r.pos) ?? [])
  const [filming, setFilming] = useState(false)
  const [goes, setGoes] = useState(false)
  useEffect(() => {
    finishLeft()
    void lasting().then((l) => setGoes(!l))
  }, [])

  return (
    <div className="space-y-5">
      <h1 className="page-title">Video</h1>
      <div className="space-y-4">
        <div>
          <Clock shift={time.shift} />
          <p className="mt-2.5 text-sm text-ink-2">{timeWords(time)}</p>
        </div>
        <button type="button" className={btnPrimary} onClick={() => setFilming(true)}>
          <IconVideo />
          Registra
        </button>
      </div>
      {goes && <p className="max-w-prose text-[15px] text-ink-2">In una finestra privata i video spariscono chiudendo la pagina: salvali prima.</p>}
      {!list ? (
        <Skeleton label="Carico i video" />
      ) : list.length === 0 ? (
        <p className="max-w-prose text-[15px] text-ink-2">Filma le partenze: l’ora esatta e il posto restano scritti nel video.</p>
      ) : (
        <ul className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
          {list.map((r, k) => (
            <li key={r.id}>
              <Row r={r} place={places[k]} />
            </li>
          ))}
        </ul>
      )}
      {filming && <Camera onClose={() => setFilming(false)} />}
    </div>
  )
}

/** The time going by, to check the watches against before a start. */
function Clock({ shift }: { shift: number }) {
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    let raf = 0
    let shown = ''
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const now = fmtTimeSec(performance.now() + shift)
      if (now !== shown && ref.current) ref.current.textContent = shown = now
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [shift])
  return <p ref={ref} role="timer" aria-label="Ora esatta" className="big-number text-[clamp(72px,24vw,112px)] leading-[0.85]" />
}

function Row({ r, place }: { r: Recording; place: string | null }) {
  const poster = useObjectUrl(r.poster)
  const body = (
    <>
      <span className="block aspect-video w-32 shrink-0 overflow-hidden rounded-xl bg-black">{poster && <img src={poster} alt="" className="size-full object-cover" />}</span>
      <span className="min-w-0 flex-1">
        <span className="big-number block text-[28px]">{fmtTimeSec(r.start)}</span>
        <span className="mt-1 block truncate text-sm text-ink-2 first-letter:uppercase">{[fmtDate(r.start), place].filter(Boolean).join(', ')}</span>
        <span className="block text-sm text-ink-2 tabular">{r.unfinished ? 'Lo salvo…' : `${fmtClockDuration(r.duration)}, ${fmtNum(r.size / 1e6, r.size < 1e7 ? 1 : 0)} MB`}</span>
      </span>
    </>
  )
  const box = `${card} flex items-center gap-3.5 p-2.5`
  return r.unfinished ? (
    <div className={`${box} opacity-70`}>{body}</div>
  ) : (
    <Link to={`/video/${r.id}`} className={`press ${box} hover:bg-surface-2`}>
      {body}
    </Link>
  )
}
