import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { Course } from '../lib/analysis/pointsOfSail'
import { bestCourses, courseAdvice, type CourseAdvice } from '../lib/analysis/scores'
import type { PastSession } from '../lib/history'
import {
  bandName,
  bandRange,
  bandText,
  bestPolar,
  bestVmg,
  isPolarBand,
  MIN_SECTOR_SECONDS,
  WIND_BANDS,
  type BestBin,
  type PolarBand,
} from '../lib/polars'
import type { ThemeColors } from '../lib/theme'
import type { CoursePerf, SessionPerf, WindBand } from '../lib/types'
import { fmtNum, fmtShortDate, fmtSpeed, MS_TO_KN, SPEED_SHORT, toUnit, type SpeedUnit } from '../lib/units'
import { PolarChart, type PolarLine } from './PolarChart'
import { btnSecondary, card, CardTitle, Segmented, StatTile, zones } from './ui'

const COURSE: Record<Course, string> = { up: 'Bolina', reach: 'Traverso', down: 'Poppa' }
const calmBelow = (unit: SpeedUnit) => `${fmtNum(toUnit(WIND_BANDS[0].fromKn / MS_TO_KN, unit), unit === 'ms' ? 1 : 0)} ${SPEED_SHORT[unit]}`

/** Whose best a session is compared with, in the words each sentence needs. */
export interface Whose {
  /** The rider's own session: the advice speaks to them. */
  mine: boolean
  /** «Il tuo meglio» */
  title: string
  /** «il tuo meglio» */
  the: string
  /** «tuo meglio» */
  short: string
  /** «nella tua uscita migliore» */
  bestSession: string
}

export const whose = (mine: boolean, rider: string): Whose =>
  mine
    ? { mine, title: 'Il tuo meglio', the: 'il tuo meglio', short: 'tuo meglio', bestSession: 'nella tua uscita migliore' }
    : {
        mine,
        title: `Il meglio di ${rider}`,
        the: `il meglio di ${rider}`,
        short: `meglio di ${rider}`,
        bestSession: 'nella sua uscita migliore',
      }

export interface VsBest {
  band: PolarBand
  best: BestBin[]
  vmg: ReturnType<typeof bestVmg>
  /** Upwind and downwind averages of the session with the best average VMG. */
  courses: Record<'up' | 'down', CoursePerf | null>
  /** Other sessions in the same wind with a polar. */
  count: number
}

/** The best of the rider's other sessions in the same wind, to set a session against; null until those are known. */
export function useVsBest(band: WindBand | null, others: PastSession[] | null): VsBest | null {
  return useMemo(() => {
    if (!isPolarBand(band) || !others) return null
    const best = bestPolar(others, band)
    return {
      band,
      best,
      vmg: bestVmg(others, band),
      courses: bestCourses(others, band),
      count: others.filter((o) => o.band === band && o.polar?.length).length,
    }
  }, [band, others])
}

/** What the dashed line of a session's polar is, behind the «?» of the card; nothing when there is none. */
export const dashedNote = (vs: VsBest | null, who: Whose, unit: SpeedUnit) =>
  vs?.best.length
    ? ` Linea tratteggiata: ${who.the}, ${vs.count === 1 ? 'dall’altra uscita' : `angolo per angolo la più veloce delle altre ${vs.count} uscite`} con ${bandText(vs.band, unit)}.`
    : ''

/** Under the session's polar: the advice on the angle or the speed, or why there is none. */
export function VsBestSummary({
  vs,
  band,
  who,
  unit,
  perf,
  onEditWind,
}: {
  vs: VsBest | null
  band: WindBand | null
  who: Whose
  unit: SpeedUnit
  /** The session's upwind and downwind averages, for the advice. */
  perf: SessionPerf | null | undefined
  /** Opens the wind input; absent on a crewmate's session. */
  onEditWind?: () => void
}) {
  const note = (text: ReactNode) => <p className="border-t border-line pt-3 text-sm text-ink-2">{text}</p>
  if (band === 'calm') return note(`Sotto i ${calmBelow(unit)} le uscite restano fuori dalle polari migliori.`)
  if (!isPolarBand(band)) {
    if (!onEditWind) return note('Manca il vento medio in acqua: senza, questa polare non si confronta.')
    return (
      <div className="space-y-2 border-t border-line pt-3">
        <p className="text-sm text-ink-2">Con il vento medio in acqua la confronti con {who.the}.</p>
        <button type="button" className={btnSecondary} onClick={onEditWind}>
          Inserisci il vento
        </button>
      </div>
    )
  }
  if (!vs) return note('Carico le altre uscite…')
  if (!vs.best.length) return note(`Nessun’altra uscita con ${bandText(band, unit)}: questa farà da riferimento per le prossime.`)
  return (
    <Advice
      courses={(['up', 'down'] as const).map((c) => courseAdvice(c, perf?.[c], vs.courses[c])).filter((x): x is CourseAdvice => x != null)}
      who={who}
      unit={unit}
    />
  )
}

/**
 * On each course, what the VMG was lost on against the best session, the angle to the wind or the
 * speed, and which way to steer.
 */
function Advice({ courses, who, unit }: { courses: CourseAdvice[]; who: Whose; unit: SpeedUnit }) {
  if (!courses.length) return null
  return (
    <ul className="space-y-1 border-t border-line pt-3 text-sm">
      {courses.map(({ course, lack, mine, best, steer }) => (
        <li key={course}>
          <b>
            {lack === 'angle' ? 'Angolo' : 'Velocità'} in {COURSE[course].toLowerCase()}
          </b>
          :{' '}
          {lack === 'angle'
            ? `${Math.round(mine.twa)}° dal vento in media, ${Math.round(best.twa)}° ${who.bestSession}.`
            : `${fmtSpeed(mine.sog, unit)} ${SPEED_SHORT[unit]} in media, ${fmtSpeed(best.sog, unit)} ${who.bestSession}.`}
          {steer && ` ${STEER[lack][steer][who.mine ? 0 : 1]}`}
        </li>
      ))}
    </ul>
  )
}

/** Which way to steer, said to the rider and about a crewmate. */
const STEER = {
  angle: { up: ['Stringi di più.', 'Poteva stringere di più.'], away: ['Poggia di più.', 'Poteva poggiare di più.'] },
  speed: {
    up: ['Orza un po’ per andare più veloce.', 'Poteva orzare un po’ per andare più veloce.'],
    away: ['Poggia un po’ per andare più veloce.', 'Poteva poggiare un po’ per andare più veloce.'],
  },
} as const

/** Records page: the best polar of a rider, one wind strength at a time. */
export function BestPolarsCard({
  sessions,
  unit,
  colors,
  footer,
}: {
  sessions: PastSession[]
  unit: SpeedUnit
  colors: ThemeColors
  /** Extra notes (sessions to analyse again…). */
  footer?: ReactNode
}) {
  const u = SPEED_SHORT[unit]
  const counts = useMemo(() => {
    const c: Record<PolarBand, number> = { light: 0, medium: 0, strong: 0 }
    for (const s of sessions) if (isPolarBand(s.band) && s.polar?.length) c[s.band]++
    return c
  }, [sessions])
  const [picked, setPicked] = useState<PolarBand | null>(null)
  // Until the rider picks one, the wind they sail most.
  const band = picked ?? WIND_BANDS.reduce<PolarBand>((x, b) => (counts[b.id] > counts[x] ? b.id : x), 'medium')
  const best = useMemo(() => bestPolar(sessions, band), [sessions, band])
  const vmg = useMemo(() => bestVmg(sessions, band), [sessions, band])
  const lines = useMemo<PolarLine[]>(
    () => [{ name: 'Polare migliore', color: colors.series[0], bins: best.map((b) => ({ ...b, note: fmtShortDate(b.from.start) })) }],
    [best, colors],
  )
  const calm = sessions.filter((s) => s.band === 'calm').length
  const date = (h: { id: string; start: number }) => (
    <Link key={h.id} to={`/c/${h.id}`} className="underline decoration-[var(--axis)] underline-offset-2">
      {fmtShortDate(h.start)}
    </Link>
  )

  return (
    <div className={`${card} space-y-3 p-3.5`}>
      <CardTitle
        help={`Per ogni angolo dal vento, la velocità in foil (${u}) superata solo nel 10% del tempo: la migliore tra le uscite con lo stesso vento. Tocca il grafico per i numeri.${calm > 0 ? ` Sotto i ${calmBelow(unit)} le uscite restano fuori.` : ''}`}
      >
        Polari migliori
      </CardTitle>
      <Segmented label="Intensità del vento" value={band} onChange={setPicked} options={WIND_BANDS.map((b) => ({ value: b.id, label: b.short }))} />
      <p className="text-sm text-ink-2">
        {bandRange(band, unit)} {u}, {counts[band] === 0 ? 'nessuna uscita' : counts[band] === 1 ? '1 uscita' : `${counts[band]} uscite`}
      </p>
      {best.length ? (
        <>
          <PolarChart lines={lines} unit={unit} label={`Polare migliore con ${bandName(band).toLowerCase()}, velocità per angolo dal vento`} />
          <div className={`${zones} [--cols:2] [--zone:var(--surface-2)]`}>
            <StatTile label="VMG max su 10 s, bolina" value={fmtSpeed(vmg.up?.v, unit)} unit={u} sub={vmg.up && date(vmg.up)} />
            <StatTile label="VMG max su 10 s, poppa" value={fmtSpeed(vmg.down?.v, unit)} unit={u} sub={vmg.down && date(vmg.down)} />
          </div>
        </>
      ) : (
        counts[band] > 0 && (
          <p className="text-sm text-ink-2">
            Ancora nessuna polare: servono tratti in foil di almeno {MIN_SECTOR_SECONDS} secondi allo stesso angolo.
          </p>
        )
      )}
      {footer}
    </div>
  )
}
