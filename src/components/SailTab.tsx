import { useMemo } from 'react'
import { bestLegs, legMade, legPool } from '../lib/analysis/bestLegs'
import { legHeel } from '../lib/analysis/heel'
import { pointWeights } from '../lib/analysis/series'
import { polarOption, type PolarLine } from '../lib/charts'
import { windText } from '../lib/polars'
import { useSettings, type Settings } from '../lib/settings'
import type { ThemeColors } from '../lib/theme'
import type { Leg, SessionAnalysis, Tack, Track, WindBand } from '../lib/types'
import { fmtNum, fmtShortDate, fmtSpeed, SPEED_SHORT, toUnit } from '../lib/units'
import { BestLegsCard } from './BestLegs'
import { Distribution, type DistGroup } from './Distribution'
import { EChart } from './EChart'
import { bandNote, VsBestSummary, type VsBest, type Whose } from './Polars'
import { btnSecondary, card, StatTile, zones } from './ui'

type Course = 'up' | 'down'
const COURSE: Record<Course, string> = { up: 'Bolina', down: 'Poppa' }
const TACK: Record<Tack, string> = { S: 'dritta', P: 'sinistra' }
const legsWord = (n: number) => (n === 1 ? '1 bordo' : `${n} bordi`)

/** Andature: how upwind and downwind went, from the best legs to the polar. */
export function SailTab({
  a,
  tr,
  unit,
  colors,
  onSetWind,
  vs,
  band,
  windSpeed,
  who,
  onEditWind,
  readOnly,
  legsOnMap,
}: {
  a: SessionAnalysis
  tr: Track
  unit: Settings['speedUnit']
  colors: ThemeColors
  onSetWind: () => void
  vs: VsBest | null
  band: WindBand | null
  /** Mean wind on the water, as typed in (m/s). */
  windSpeed: number | null
  who: Whose
  onEditWind?: () => void
  readOnly: boolean
  /** The best legs picked out on the map, or not: only when asked for. */
  legsOnMap?: { shown: boolean; toggle: () => void }
}) {
  const u = SPEED_SHORT[unit]
  const option = useMemo(() => {
    if (!a.polar) return null
    const lines: PolarLine[] = [{ name: 'Questa uscita', color: colors.series[0], bins: a.polar }]
    if (vs?.best.length) lines.push({ name: who.title, color: colors.ink2, bins: vs.best.map((b) => ({ ...b, note: fmtShortDate(b.from.start) })), dashed: true })
    return polarOption(lines, unit, colors)
  }, [a.polar, vs, who.title, unit, colors])
  if (!a.sail || !option) {
    return (
      <div className={`${card} space-y-2 p-4 text-sm`}>
        <p className="text-ink-2">Per bolina, poppa e polare serve la direzione del vento.</p>
        {!readOnly && (
          <button type="button" className={btnSecondary} onClick={onSetWind}>
            Imposta il vento
          </button>
        )}
      </div>
    )
  }
  return (
    <div className="space-y-4">
      <div className={`${zones} [--cols:2]`}>
        <StatTile
          label="Miglior VMG in bolina"
          value={fmtSpeed(a.sail.bestVmgUp?.v, unit)}
          unit={u}
          sub={vs?.vmg.up ? `${who.short}: ${fmtSpeed(vs.vmg.up.v, unit)} ${u}` : 'media su 10 s'}
        />
        <StatTile
          label="Miglior VMG in poppa"
          value={fmtSpeed(a.sail.bestVmgDown?.v, unit)}
          unit={u}
          sub={vs?.vmg.down ? `${who.short}: ${fmtSpeed(vs.vmg.down.v, unit)} ${u}` : 'media su 10 s'}
        />
      </div>
      <BestLegsCard legs={a.legs} unit={unit} onSetWind={readOnly ? undefined : onSetWind} onMap={legsOnMap} />
      <LegCandles legs={a.legs} unit={unit} />
      {tr.roll && <HeelCard tr={tr} legs={a.legs} />}
      <div className={`${card} space-y-3 p-3`}>
        <div>
          <p className="card-title">Polare</p>
          <p className="text-xs text-ink-2">Velocità in foil (90° percentile, {u}) per angolo dal vento. Vento dall'alto.</p>
        </div>
        {windSpeed != null && band && (
          <p className="text-sm">
            Vento in acqua: <b>{windText(windSpeed, unit)}</b> <span className="text-ink-2">{bandNote(band, unit)}</span>
            {onEditWind && (
              <>
                {' '}
                <button type="button" className="font-medium text-accent" onClick={onEditWind}>
                  Cambia
                </button>
              </>
            )}
          </p>
        )}
        <div>
          <EChart option={option} height={320} label="Diagramma polare della velocità rispetto al vento" />
          <p className="flex justify-between px-2 text-xs text-ink-2">
            <span>← mure a sinistra</span>
            <span>mure a dritta →</span>
          </p>
        </div>
        <VsBestSummary vs={vs} band={band} who={who} unit={unit} perf={a.summary.perf} onEditWind={onEditWind} />
      </div>
    </div>
  )
}

/**
 * Every leg upwind and downwind, starboard against port: its VMG and its angle to the wind. Where most
 * legs went, and how far the best ones got.
 */
function LegCandles({ legs, unit }: { legs: Leg[]; unit: Settings['speedUnit'] }) {
  const u = SPEED_SHORT[unit]
  const charts = (['up', 'down'] as const).flatMap((course) => {
    const pool = legPool(legs, course)
    const by = (get: (l: Leg) => number): DistGroup[] =>
      (['S', 'P'] as const).map((tack) => {
        const of = pool.filter((l) => l.tack === tack)
        return { key: tack, label: TACK[tack], note: legsWord(of.length), values: of.map(get) }
      })
    const vmg = by((l) => toUnit(legMade(l, course), unit))
    return vmg.some((g) => g.values.length) ? [{ course, vmg, angle: by((l) => Math.abs(l.twa!)) }] : []
  })
  if (!charts.length) return null
  const where = (course: Course) => (course === 'up' ? 'in bolina' : 'in poppa')
  return (
    <div className={`${card} space-y-2 p-3`}>
      <div>
        <p className="card-title">VMG e angolo al vento dei bordi</p>
        <p className="text-xs text-ink-2">Per mure: la candela va dal 25% al 75% dei bordi, la riga è la mediana. Tocca una candela per i numeri.</p>
      </div>
      <div className="grid grid-cols-2 gap-x-2 gap-y-3">
        {charts.map(({ course, vmg }) => (
          <div key={`vmg-${course}`} className="min-w-0">
            <p className="px-1 text-sm font-semibold">
              VMG {where(course)} ({u})
            </p>
            <Distribution groups={vmg} unit={u} better="max" height={200} label={`VMG dei bordi ${where(course)}, mure a dritta e a sinistra`} />
          </div>
        ))}
        {charts.map(({ course, angle }) => (
          <div key={`angle-${course}`} className="min-w-0">
            <p className="px-1 text-sm font-semibold">Angolo {where(course)}</p>
            {/* No best or worst: the angle alone wins nothing, the VMG does. */}
            <Distribution groups={angle} unit="°" digits={0} minSpan={10} height={200} label={`Angolo al vento dei bordi ${where(course)}, mure a dritta e a sinistra`} />
          </div>
        ))}
      </div>
    </div>
  )
}

/** Degrees towards the wind; leaning away from it shows a minus. */
const heelText = (v: number | null) => (v == null ? '–' : `${v < -0.5 ? '−' : ''}${fmtNum(Math.abs(v), 0)}°`)

/**
 * The heel upwind and downwind, on each tack: on all the legs and on the best ones, to see whether
 * the best legs were sailed flatter or more heeled than usual.
 */
function HeelCard({ tr, legs }: { tr: Track; legs: Leg[] }) {
  const { settings } = useSettings()
  const share = settings.topShare
  const { rows, courses } = useMemo(() => {
    const w = pointWeights(tr)
    const heels = new Map(legs.map((l) => [l, legHeel(tr, l, w)]))
    // Weighted by time, like the other averages of the legs.
    const mean = (ls: Leg[]) => {
      const xs = ls.flatMap((l) => (heels.get(l) == null ? [] : [[heels.get(l)!, l.duration] as const]))
      const t = xs.reduce((s, x) => s + x[1], 0)
      return t > 0 ? xs.reduce((s, x) => s + x[0] * x[1], 0) / t : null
    }
    const courses = (['up', 'down'] as const).map((course) => {
      const pool = legPool(legs, course)
      const best = share < 1 ? (bestLegs(legs, course, share)?.chosen ?? []) : pool
      const rows = (['S', 'P'] as const).map((tack) => {
        const all = pool.filter((l) => l.tack === tack)
        return {
          course,
          tack,
          all: mean(all),
          best: mean(best.filter((l) => l.tack === tack)),
          values: all.flatMap((l) => heels.get(l) ?? []),
        }
      })
      return { course, rows, all: mean(pool), best: mean(best) }
    })
    return { rows: courses.flatMap((c) => c.rows), courses }
  }, [tr, legs, share])
  // Only the courses and tacks sailed in foil long enough to have legs.
  const sailed = rows.filter((r) => r.all != null)
  if (!sailed.length) return null

  // On each course, the best legs against all of them: flatter, more heeled, or about the same.
  const reading = courses.flatMap(({ course, all, best }) => {
    if (all == null || best == null || share >= 1) return []
    const diff = best - all
    const how = Math.abs(diff) < 2 ? 'sbandata come negli altri' : diff > 0 ? 'più sbandata' : 'più piatta'
    return [`${COURSE[course]}: nei bordi migliori la tavola era ${how} (${heelText(best)} contro ${heelText(all)} di media).`]
  })

  return (
    <div className={`${card} space-y-3 p-3`}>
      <div>
        <p className="card-title">Sbandamento</p>
        <p className="text-xs text-ink-2">Gradi di sbandamento verso il vento, dal Vakaros; con il meno, sottovento.</p>
      </div>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full text-sm">
          <thead className="text-xs text-ink-2">
            <tr>
              <th className="px-3 py-2 text-left font-medium" />
              <th className="px-2 py-2 text-right font-medium">Media</th>
              {share < 1 && <th className="px-3 py-2 text-right font-medium">Bordi migliori</th>}
            </tr>
          </thead>
          <tbody>
            {sailed.map((r) => (
              <tr key={`${r.course}${r.tack}`} className="border-t border-line">
                <td className="px-3 py-2">
                  {COURSE[r.course]}, mure a {TACK[r.tack]}
                </td>
                <td className="px-2 py-2 text-right tabular">{heelText(r.all)}</td>
                {share < 1 && <td className="px-3 py-2 text-right font-semibold tabular">{heelText(r.best)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {reading.length > 0 && (
        <div className="space-y-1 text-sm">
          {reading.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
      <Distribution
        groups={sailed.map((r) => ({ key: `${r.course}${r.tack}`, label: `${COURSE[r.course]} ${r.tack === 'S' ? 'dx' : 'sx'}`, note: legsWord(r.values.length), values: r.values }))}
        unit="°"
        digits={0}
        minSpan={10}
        height={200}
        label="Sbandamento dei bordi, per andatura e mure"
      />
      <p className="text-xs text-ink-2">
        {share < 1 ? `Bordi migliori: il top ${Math.round(share * 100)}% per VMG, come sopra. ` : ''}Le candele mostrano lo sbandamento di ogni bordo.
      </p>
    </div>
  )
}
