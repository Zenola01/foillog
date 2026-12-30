import { sessionScores, type ScoreAverages, type SessionScores } from '../lib/analysis/scores'
import { useCountUp, useSeen } from '../lib/motion'
import { usePlace } from '../lib/places'
import type { Settings } from '../lib/settings'
import type { SessionPerf, SessionSummary } from '../lib/types'
import { fmtDist, fmtDuration, fmtSpeed, SPEED_SHORT } from '../lib/units'
import { CoastThumb } from './CoastThumb'
import { DayStamp } from './DayStamp'
import { LedBar, StatTile, zones } from './ui'
import { WindMark } from './Wind'

const TICKS = 50
/** One mark of the dial, in a 100×100 box: the k-th along a sweep from half past seven to half past four. */
const tick = (k: number, inner: number) => {
  const a = ((135 + (k / TICKS) * 270) * Math.PI) / 180
  const at = (r: number) => `${(50 + r * Math.cos(a)).toFixed(2)} ${(50 + r * Math.sin(a)).toFixed(2)}`
  return `M${at(inner)}L${at(47)}`
}
const MARKS = Array.from({ length: TICKS + 1 }, (_, k) => tick(k, k % 10 === 0 ? 37 : 40))
const ALL_MARKS = MARKS.join('')

/** A line across the dial at a score, from radius `inner` to `outer` (100×100 box). */
const across = (score: number, inner: number, outer: number) => {
  const a = ((135 + (score / 100) * 270) * Math.PI) / 180
  const at = (r: number) => `${(50 + r * Math.cos(a)).toFixed(2)} ${(50 + r * Math.sin(a)).toFixed(2)}`
  return `M${at(inner)}L${at(outer)}`
}

/** The overall score as a rev counter: its marks light up to the number climbing in the middle; `mark` is the rider's average. */
export function ScoreDial({ value, mark, size, run }: { value: number | null; mark?: number | null; size: number; run: boolean }) {
  const shown = useCountUp(value ?? 0, run)
  const lit = Math.round((shown / 100) * TICKS)
  return (
    <span
      role="img"
      aria-label={
        value == null ? 'Punteggio non disponibile' : `Punteggio ${value} su 100${mark != null ? `, media delle uscite ${mark}` : ''}`
      }
      className="relative block shrink-0"
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 100 100" className="size-full" fill="none" strokeWidth="2.2" aria-hidden="true">
        <path d={ALL_MARKS} stroke="var(--bar-track)" />
        {value != null && <path d={MARKS.slice(0, lit + 1).join('')} stroke="var(--bar)" />}
        {value != null && mark != null && <path d={across(mark, 33, 48.5)} stroke="var(--good)" strokeWidth="3" strokeLinecap="round" />}
        {value != null && run && <path d={tick(lit, 36)} stroke="var(--ink)" strokeWidth="2.8" />}
      </svg>
      <span aria-hidden className={`big-number absolute inset-0 flex items-center justify-center pb-[5%] ${value == null ? 'text-muted' : ''}`} style={{ fontSize: size * 0.42 }}>
        {value == null ? '–' : shown}
      </span>
      <span aria-hidden className="absolute inset-x-0 bottom-[5%] text-center font-display text-[14px] font-semibold text-ink-2">
        Punteggio
      </span>
    </span>
  )
}

/** The parts of a score, each with a row of segments lighting up one after the other, and the rider's average on it. */
function ScoreParts({ scores, average, className }: { scores: SessionScores; average?: ScoreAverages | null; className: string }) {
  const parts = [
    { label: 'Bolina', value: scores.up, mean: average?.up },
    { label: 'Poppa', value: scores.down, mean: average?.down },
    { label: 'Virate', value: scores.tack, mean: average?.tack },
    { label: 'Strambate', value: scores.jibe, mean: average?.jibe },
  ]
  return (
    <dl className={`font-display text-[17px] leading-tight font-semibold ${className}`}>
      {parts.map((p, k) => (
        <div key={p.label}>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="truncate text-ink-2">{p.label}</dt>
            <dd className="tabular">
              {p.value ?? '–'}
              {p.value != null && p.mean != null && <span className="sr-only">, media {p.mean}</span>}
            </dd>
          </div>
          <LedBar value={p.value ?? 0} mark={p.value != null ? p.mean : null} delay={k * 90} className="mt-1" />
        </div>
      ))}
    </dl>
  )
}

/** How many sessions the green notches average, when a session shows any; otherwise null. */
const notchedOver = (scores: SessionScores, average: ScoreAverages | null | undefined) =>
  average && (['overall', 'up', 'down', 'tack', 'jibe'] as const).some((k) => scores[k] != null && average[k] != null) ? average.sessions : null

/** What the green notches are. */
function AverageKey({ sessions, className = '' }: { sessions: number; className?: string }) {
  return (
    <p className={`text-xs text-ink-2 ${className}`}>
      <span aria-hidden className="mr-1.5 inline-block h-3 w-[3px] rounded-sm bg-good align-[-2px]" />
      media di {sessions} uscite
    </p>
  )
}

/** The scores on a session's page; nothing without a wind direction or with too little sailing to score. */
export function ScoreCard({
  perf,
  windSpeed,
  average,
}: {
  perf: SessionPerf | null | undefined
  windSpeed: number | null | undefined
  /** Over the rider's sessions, shown as green notches. */
  average?: ScoreAverages | null
}) {
  const [ref, seen] = useSeen<HTMLDivElement>()
  const scores = sessionScores(perf, windSpeed)
  if (!scores) return null
  const over = notchedOver(scores, average)
  return (
    <div className="space-y-1.5">
      <div ref={ref} className="flex items-center gap-4 rounded-3xl bg-surface p-4">
        <ScoreDial value={scores.overall} mark={average?.overall} size={132} run={seen} />
        <ScoreParts scores={scores} average={average} className="min-w-0 flex-1 space-y-2" />
      </div>
      {(over != null || windSpeed == null) && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 px-1">
          {over != null && <AverageKey sessions={over} />}
          {windSpeed == null && <p className="text-xs text-ink-2">Vento in acqua non inserito: calcolato come vento medio.</p>}
        </div>
      )}
    </div>
  )
}

/** A number climbing on its own, so that the rest of the row is not drawn again at every step. */
function Climbing({ to, run }: { to: number; run: boolean }) {
  return <>{useCountUp(to, run)}</>
}

/** What a list says of a session: from its spot or place, what heads it and what goes under it. */
type LineText = (spot: string | null) => { heading: string; about?: (string | false | null | undefined)[] }

interface LineProps {
  s: { preview: [number, number][]; summary: SessionSummary }
  windSpeed: number | null | undefined
  /** The crew's spot. Without one, the place the session started from, once the map has named it. */
  spot: string | null | undefined
  /**
   * The text, from the spot or the place: the first line in large print (the name the rider gave the
   * session, or else the spot or the time) and what goes under it (the spot, the time, whose it is…).
   */
  line: LineText
  settings: Settings
}

/**
 * The head of your own list, your last session: its day as the list writes it, the water it was sailed
 * on, large, with the track drawing itself, and its scores, or a few figures when there is nothing to
 * score. On a phone the picture fills the top of the screen, behind the name of the page.
 */
export function LastSession({ s, at, windSpeed, spot, line, average, settings }: LineProps & { at: number; average?: ScoreAverages | null }) {
  const [ref, seen] = useSeen<HTMLDivElement>()
  const place = usePlace(spot ? null : s.preview[0], seen)
  const { heading, about = [] } = line(spot || place)
  const rest = about.filter(Boolean).join(', ')
  const scores = sessionScores(s.summary.perf, windSpeed)
  const over = scores && notchedOver(scores, average)
  return (
    <div ref={ref} className="md:overflow-hidden md:rounded-3xl md:bg-surface">
      <div className="water-hero">
        <CoastThumb points={s.preview} draw={seen} runner weight={2.2} className="water-hero-track size-full" />
        <span aria-hidden className="water-hero-shade absolute inset-0" />
        <div className="absolute inset-x-4 bottom-3 flex items-end gap-3.5 text-white">
          <DayStamp at={at} quiet="text-white/80" className="w-11 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="line-clamp-2 font-display text-[32px] leading-[1.02] font-bold text-balance">{heading}</p>
            <p className="mt-1 flex items-baseline gap-2.5 leading-tight">
              <WindMark dir={s.summary.windDir} speed={windSpeed} unit={settings.speedUnit} className="shrink-0 font-display text-[20px] font-semibold" />
              {rest && <span className="min-w-0 truncate text-[15px] text-white/80">{rest}</span>}
            </p>
          </div>
        </div>
      </div>
      {scores ? (
        <div className="flex items-center gap-4 pt-3 md:p-4">
          <ScoreDial value={scores.overall} mark={average?.overall} size={136} run={seen} />
          <div className="min-w-0 flex-1">
            <ScoreParts scores={scores} average={average} className="space-y-2" />
            {over != null && <AverageKey sessions={over} className="mt-2.5" />}
          </div>
        </div>
      ) : (
        <div className="pt-3 md:p-4">
          <div className={`${zones} [--cols:3] md:[--zone:var(--surface-2)]`}>
            <StatTile small label="Durata" value={fmtDuration(s.summary.duration)} />
            <StatTile small label="Distanza" value={fmtDist(s.summary.distance, settings.distUnit)} />
            <StatTile small label="Velocità max" value={fmtSpeed(s.summary.records.s2, settings.speedUnit)} unit={SPEED_SHORT[settings.speedUnit]} />
          </div>
        </div>
      )}
    </div>
  )
}

/** A session in a list: its track on the coast where it was sailed, where and when, the wind, and its overall score. Goes inside a link. */
export function SessionLine({ s, windSpeed, spot, line, settings }: LineProps) {
  const [ref, seen] = useSeen<HTMLSpanElement>()
  // Asked only once the card is on the screen.
  const place = usePlace(spot ? null : s.preview[0], seen)
  const { heading, about = [] } = line(spot || place)
  const score = sessionScores(s.summary.perf, windSpeed)?.overall
  const rest = about.filter(Boolean).join(', ')
  return (
    <>
      <span ref={ref} className="block h-[84px] w-[92px] shrink-0 overflow-hidden rounded-2xl">
        <CoastThumb points={s.preview} draw={seen} weight={1.4} className="size-full" />
      </span>
      <span className="block min-w-0 flex-1">
        <span className="block truncate font-display text-[20px] leading-tight font-semibold">{heading}</span>
        <WindMark dir={s.summary.windDir} speed={windSpeed} unit={settings.speedUnit} className="mt-0.5 font-display text-[16px] leading-tight font-semibold" />
        {rest && <span className="mt-0.5 block truncate text-sm leading-tight text-ink-2">{rest}</span>}
      </span>
      {score != null && (
        <span className="big-number shrink-0 text-[40px]">
          <span className="sr-only">Punteggio </span>
          <Climbing to={score} run={seen} />
        </span>
      )}
    </>
  )
}

/** A session in the feed: the same, over a wide picture of its water. Goes inside a link. */
export function SessionPicture({ s, windSpeed, spot, line, settings }: LineProps) {
  const [ref, seen] = useSeen<HTMLSpanElement>()
  const place = usePlace(spot ? null : s.preview[0], seen)
  const { heading, about = [] } = line(spot || place)
  const score = sessionScores(s.summary.perf, windSpeed)?.overall
  const rest = about.filter(Boolean).join(', ')
  return (
    <span ref={ref} className="relative block h-[186px] overflow-hidden rounded-2xl md:h-60">
      <CoastThumb points={s.preview} draw={seen} weight={1.8} className="size-full px-6 pt-4 pb-[72px]" />
      <span aria-hidden className="absolute inset-x-0 bottom-0 h-32 bg-linear-to-t from-black/85 via-black/50 to-transparent" />
      <span className="absolute inset-x-3.5 bottom-2.5 flex items-end gap-3 text-white">
        <span className="block min-w-0 flex-1">
          <span className="block truncate font-display text-[23px] leading-tight font-bold">{heading}</span>
          <span className="flex items-baseline gap-2.5 text-white/85">
            <WindMark dir={s.summary.windDir} speed={windSpeed} unit={settings.speedUnit} className="font-display text-[17px] leading-tight font-semibold text-white" />
            {rest && <span className="block min-w-0 truncate text-sm leading-tight">{rest}</span>}
          </span>
        </span>
        {score != null && (
          <span className="big-number shrink-0 text-[52px] leading-[0.86]">
            <span className="sr-only">Punteggio </span>
            <Climbing to={score} run={seen} />
          </span>
        )}
      </span>
    </span>
  )
}
