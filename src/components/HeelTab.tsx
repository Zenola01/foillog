import { useMemo, useState } from 'react'
import type { HeelAnalysis, HeelSide } from '../lib/analysis/heel'
import type { Course } from '../lib/analysis/pointsOfSail'
import { heelSpeedOption, orientationOption } from '../lib/charts'
import type { ThemeColors } from '../lib/theme'
import type { Track } from '../lib/types'
import { SPEED_SHORT, type SpeedUnit } from '../lib/units'
import { EChart } from './EChart'
import { card, Segmented } from './ui'

const COURSE: Record<Course, string> = { up: 'Bolina', reach: 'Traverso', down: 'Poppa' }
const ORDER: Course[] = ['up', 'reach', 'down']

const deg = (v: number) => `${Math.round(v)}°`

/** Heel and pitch through the session, as the device recorded them. */
export function Orientation({ tr, colors, coarse }: { tr: Track; colors: ThemeColors; coarse: boolean }) {
  const option = useMemo(() => orientationOption(tr, colors, coarse), [tr, colors, coarse])
  return (
    <div className={`${card} p-3`}>
      <p className="card-title">Sbandamento e beccheggio</p>
      <p className="text-xs text-ink-2">Dall'orientamento registrato dal Vakaros, in gradi.</p>
      <EChart option={option} height={240} label="Sbandamento e beccheggio nel tempo" />
    </div>
  )
}

function Cell({ side }: { side: HeelSide | null }) {
  if (!side) return <td className="px-3 py-2 text-right text-ink-2">–</td>
  return (
    <td className="px-3 py-2 text-right whitespace-nowrap tabular">
      <span className="font-semibold">{deg(side.median)}</span>
      <span className="block text-xs text-ink-2">
        {deg(side.low)} … {deg(side.high)}
      </span>
    </td>
  )
}

/** A session's heel: on each course and tack, the speed at each heel, and the whole of it in time. */
export function HeelTab({ heel, tr, unit, colors, coarse }: { heel: HeelAnalysis | null; tr: Track; unit: SpeedUnit; colors: ThemeColors; coarse: boolean }) {
  const courses = heel ? ORDER.filter((c) => heel.sides[c].S || heel.sides[c].P) : []
  const charted = heel ? ORDER.filter((c) => heel.steps[c].length >= 2) : []
  const [wanted, setCourse] = useState<Course>('up')
  const course = charted.includes(wanted) ? wanted : charted[0]
  const reach = course === 'reach'
  const steps = heel && course ? heel.steps[course] : null
  const usual = heel && course ? heel.usual[course] : null
  const option = useMemo(() => (steps ? heelSpeedOption(steps, usual, reach, unit, colors) : null), [steps, usual, reach, unit, colors])
  const u = SPEED_SHORT[unit]

  return (
    <div className="space-y-4">
      {!heel ? (
        <p className={`${card} p-4 text-sm text-ink-2`}>Imposta il vento per vedere lo sbandamento in bolina, al traverso e in poppa.</p>
      ) : courses.length === 0 ? (
        <p className={`${card} p-4 text-sm text-ink-2`}>Troppo pochi bordi in foil per leggere lo sbandamento per andatura.</p>
      ) : (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <caption className="px-3 pt-3 text-left text-sm font-semibold">Sbandamento in andatura</caption>
            <thead className="text-xs text-ink-2">
              <tr>
                <th className="py-2 pr-1 pl-3 text-left font-medium" />
                <th className="px-3 py-2 text-right font-medium">Mure a dritta</th>
                <th className="px-3 py-2 text-right font-medium">Mure a sinistra</th>
              </tr>
            </thead>
            <tbody>
              {courses.map((c) => (
                <tr key={c} className="border-t border-line">
                  <td className="py-2 pr-1 pl-3 text-ink-2">{COURSE[c]}</td>
                  <Cell side={heel.sides[c].S} />
                  <Cell side={heel.sides[c].P} />
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-3 pb-3 text-xs text-ink-2">
            Verso il vento in positivo. Sui bordi in foil, lontano dalle manovre; sotto, l'intervallo in cui stai 8 volte su 10.
          </p>
        </div>
      )}

      {heel && course && option && (
        <div className={`${card} space-y-2 p-3`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="card-title">
              {reach ? 'Velocità' : 'VMG'} per sbandamento ({u})
            </p>
            {charted.length > 1 && (
              <Segmented compact label="Andatura" value={course} onChange={setCourse} options={charted.map((c) => ({ value: c, label: COURSE[c] }))} />
            )}
          </div>
          <EChart option={option} height={220} label={`${reach ? 'Velocità' : 'VMG'} per grado di sbandamento, ${COURSE[course].toLowerCase()}`} />
          <p className="text-xs text-ink-2">In arancione lo sbandamento a cui sei andato più forte.</p>
        </div>
      )}

      <Orientation tr={tr} colors={colors} coarse={coarse} />
    </div>
  )
}
