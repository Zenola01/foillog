import { useMemo, useState, type ReactNode } from 'react'
import { bestLegs, legPool, type BestLegs, type LegAverages } from '../lib/analysis/bestLegs'
import { legHeel } from '../lib/analysis/heel'
import { DOWNWIND_MIN, UPWIND_MAX, type Course } from '../lib/analysis/pointsOfSail'
import { pointWeights } from '../lib/analysis/series'
import { STRETCH_SECONDS } from '../lib/analysis/stretches'
import { useSettings, type Settings } from '../lib/settings'
import type { Leg, Track } from '../lib/types'
import { rankValues, type Rank } from '../lib/stats'
import { fmtClockDuration, fmtDuration, fmtSpeed, SPEED_SHORT, toUnit } from '../lib/units'
import { Distribution } from './Distribution'
import { btnSecondary, card, LineKey, Segmented, StatTile, zones } from './ui'

const SHARES = [
  { value: 1, label: 'Tutti' },
  { value: 0.5, label: 'Top 50%' },
  { value: 0.2, label: 'Top 20%' },
  { value: 0.1, label: 'Top 10%' },
]

const COURSE: Record<Course, string> = { up: 'Bolina', reach: 'Traverso', down: 'Poppa' }
/** Bolina and poppa first: they are what the best moments are about; the reaching comes after. */
const ORDER: Course[] = ['up', 'down', 'reach']
const deg = (v: number | null | undefined) => (v == null ? '–' : `${Math.round(v)}°`)

/** How much of the sailing the averages use: all of it, or the best share. The choice is kept in the settings. */
export function TopShareToggle() {
  const { settings, update } = useSettings()
  return <Segmented label="Quali momenti" value={settings.topShare} onChange={(topShare) => update({ topShare })} options={SHARES} />
}

const rule =
  `Bolina: a meno di ${UPWIND_MAX}° dal vento; traverso tra ${UPWIND_MAX}° e ${DOWNWIND_MIN}°; poppa oltre ${DOWNWIND_MIN}°. ` +
  `Conta il tempo in foil lontano dalle manovre, ${STRETCH_SECONDS} secondi alla volta: bolina e poppa ordinati per VMG, il traverso per velocità.`

/**
 * Session page: averages of the best moments upwind and downwind, with all of them for reference; picked
 * out on the map only when asked for (`onMap`). `legs`: the session's stretches.
 */
export function BestLegsCard({
  legs,
  unit,
  onMap,
}: {
  legs: Leg[]
  unit: Settings['speedUnit']
  onMap?: { shown: boolean; toggle: () => void }
}) {
  const { settings } = useSettings()
  const share = settings.topShare
  const u = SPEED_SHORT[unit]
  const sp = (v: number | null | undefined) => fmtSpeed(v, unit)

  const groups = ORDER.map((course) => ({ course, best: bestLegs(legs, course, share), all: bestLegs(legs, course, 1) }))
  const ref = (all: BestLegs | null, text: (a: BestLegs) => string) => (share < 1 && all ? `tutti: ${text(all)}` : undefined)
  // «dritta» and «sinistra» under the name of the course: short enough for the VMG to fit on a phone.
  const sideRow = (key: string, label: string, s: LegAverages | null, vmg: boolean) => (
    <tr key={key} className="border-t border-line">
      <th scope="row" className="py-2 pr-2 pl-5 text-left font-normal text-ink-2">
        {label}
      </th>
      <td className="px-2 py-2 text-right tabular">{deg(s?.angle)}</td>
      <td className="px-2 py-2 text-right tabular">{sp(s?.speed)}</td>
      <td className="px-2 py-2 text-right tabular">{vmg ? sp(s?.vmg) : '–'}</td>
      <td className="px-3 py-2 text-right tabular">{s ? fmtClockDuration(s.seconds) : '–'}</td>
    </tr>
  )

  return (
    <div className={`${card} space-y-3 p-3.5`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-display text-[19px] leading-tight font-semibold">Momenti migliori</p>
          <p className="text-xs text-ink-2">La loro media: gli angoli e le velocità a cui puntare.</p>
        </div>
        <TopShareToggle />
      </div>

      {groups.map(({ course, best, all }) => (
        <section key={course} className="space-y-1.5" aria-label={COURSE[course]}>
          <p className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
            <span className="font-semibold">{COURSE[course]}</span>
            <span className="text-xs text-ink-2 tabular">
              {best && all ? `${share < 1 ? `${fmtClockDuration(best.seconds)} su ` : ''}${fmtClockDuration(all.seconds)}` : 'nessun dato'}
            </span>
          </p>
          {best && course !== 'reach' && (
            <div className={`${zones} [--cols:3] [--zone:var(--surface-2)]`}>
              <StatTile label="VMG" value={sp(best.vmg)} unit={u} sub={ref(all, (a) => sp(a.vmg))} />
              <StatTile label="Velocità" value={sp(best.speed)} unit={u} sub={ref(all, (a) => sp(a.speed))} />
              <StatTile label="Angolo" value={deg(best.angle)} sub={ref(all, (a) => deg(a.angle))} />
            </div>
          )}
          {best && course === 'reach' && (
            <div className={`${zones} [--cols:2] [--zone:var(--surface-2)]`}>
              <StatTile label="Velocità" value={sp(best.speed)} unit={u} sub={ref(all, (a) => sp(a.speed))} />
              <StatTile label="Angolo" value={deg(best.angle)} sub={ref(all, (a) => deg(a.angle))} />
            </div>
          )}
        </section>
      ))}

      {onMap && share < 1 && groups.some((g) => g.best) && (
        <button type="button" aria-pressed={onMap.shown} onClick={onMap.toggle} className={`${btnSecondary} w-full`}>
          {onMap.shown ? 'Togli dalla mappa' : 'Mostra sulla mappa'}
        </button>
      )}

      {groups.some((g) => g.best) && (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-sm">
            <caption className="px-3 pt-2.5 text-left text-sm font-semibold">Per mure ({u})</caption>
            <thead className="text-xs text-ink-2">
              <tr>
                <th className="px-3 py-2 text-left font-medium" />
                <th className="px-2 py-2 text-right font-medium">Angolo</th>
                <th className="px-2 py-2 text-right font-medium">Velocità</th>
                <th className="px-2 py-2 text-right font-medium">VMG</th>
                <th className="px-3 py-2 text-right font-medium">Tempo</th>
              </tr>
            </thead>
            <tbody>
              {groups.flatMap(({ course, best }) => [
                <tr key={course} className="border-t border-line">
                  <th scope="rowgroup" colSpan={5} className="px-3 pt-2 pb-1 text-left font-semibold">
                    {COURSE[course]}
                  </th>
                </tr>,
                sideRow(`${course}S`, 'dritta', best?.byTack.S ?? null, course !== 'reach'),
                sideRow(`${course}P`, 'sinistra', best?.byTack.P ?? null, course !== 'reach'),
              ])}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-ink-2">{rule}</p>
    </div>
  )
}

type RiderLegs = Record<Course, BestLegs | null>

interface Row {
  label: string
  get: (s: RiderLegs) => number | null
  fmt: (v: number | null) => ReactNode
  /** The value as written, to tell the best from the worst; none for the numbers with no better. */
  rank?: (v: number | null) => number | null
}

/** Green for the best, red for the worst, as on the map. */
const toneClass = (r: Rank | undefined) => (r === 'best' ? 'font-semibold text-good-text' : r === 'worst' ? 'font-semibold text-critical-text' : '')

/** Compare page: each rider's best moments drawn against the wind, then all the numbers side by side. */
export function BestLegsCompare({
  riders,
  unit,
  sharedWind,
}: {
  /** `legs`: the session's stretches. `track`, when given, brings their heel where the device measures it. */
  riders: { id: string; name: string; color: string; legs: Leg[]; track?: Track }[]
  unit: Settings['speedUnit']
  /** True when one wind for everybody was used. */
  sharedWind: boolean
}) {
  const { settings } = useSettings()
  const share = settings.topShare
  const u = SPEED_SHORT[unit]
  const sp = (v: number | null) => fmtSpeed(v, unit)
  const shown = (v: number | null) => (v == null ? null : Math.round(toUnit(v, unit) * 10) / 10)
  const stats: RiderLegs[] = riders.map((r) => ({
    up: bestLegs(r.legs, 'up', share),
    down: bestLegs(r.legs, 'down', share),
    reach: bestLegs(r.legs, 'reach', share),
  }))
  if (stats.every((s) => !s.up && !s.down && !s.reach)) return null
  const rows: Row[] = [
    { label: 'Bolina, VMG', get: (s) => s.up?.vmg ?? null, fmt: sp, rank: shown },
    { label: 'Bolina, velocità', get: (s) => s.up?.speed ?? null, fmt: sp, rank: shown },
    { label: 'Bolina, angolo', get: (s) => s.up?.angle ?? null, fmt: deg },
    { label: 'Poppa, VMG', get: (s) => s.down?.vmg ?? null, fmt: sp, rank: shown },
    { label: 'Poppa, velocità', get: (s) => s.down?.speed ?? null, fmt: sp, rank: shown },
    { label: 'Poppa, angolo', get: (s) => s.down?.angle ?? null, fmt: deg },
    { label: 'Traverso, velocità', get: (s) => s.reach?.speed ?? null, fmt: sp, rank: shown },
  ]

  return (
    <div className={`${card} space-y-3 p-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="card-title">Andature a confronto</p>
        <TopShareToggle />
      </div>
      <div className="grid grid-cols-2 gap-3">
        {(['up', 'down'] as const).map((course) => (
          <CourseRays key={course} course={course} riders={riders.map((r, k) => ({ ...r, best: stats[k][course] }))} unit={unit} />
        ))}
      </div>
      <p className="text-xs text-ink-2">
        Vento dall’alto. Ogni linea va nella direzione dei momenti migliori ed è lunga quanto la loro velocità: in bolina fa più VMG il
        pallino più in alto, in poppa il più in basso.
      </p>
      <LegCandles riders={riders} />
      <details className="group rounded-lg border border-line">
        <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Tutti i numeri ({u})</summary>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-ink-2">
                <th className="px-3 py-2 text-left font-medium" />
                {riders.map((r) => (
                  <th key={r.id} className="px-2 py-2 text-right font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      <LineKey color={r.color} />
                      <span className="max-w-[7rem] truncate text-ink">{r.name}</span>
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => {
                const vals = stats.map(m.get)
                const ranks = m.rank ? rankValues(vals.map(m.rank), 'max') : []
                return (
                  <tr key={m.label} className="border-t border-line">
                    <td className="px-3 py-2 text-ink-2">{m.label}</td>
                    {vals.map((v, k) => (
                      <td key={k} className={`px-2 py-2 text-right tabular ${toneClass(ranks[k])}`}>
                        {m.fmt(v)}
                        {ranks[k] && <span className="sr-only"> ({ranks[k] === 'best' ? 'migliore' : 'peggiore'})</span>}
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="px-3 pt-1 pb-3 text-xs text-ink-2">
          {share < 1 ? `Media del top ${Math.round(share * 100)}% di ognuno. ` : 'Media di tutti i momenti. '}
          {rule}
          {sharedWind && ' Eravate in acqua insieme: angoli e VMG usano lo stesso vento per tutti.'}
        </p>
      </details>
    </div>
  )
}

type Measure = { key: 'angle' | 'heel'; title: string; of: (rider: number, leg: Leg) => number | null }

/**
 * All the sailing upwind and downwind on one tack, not only the best, one candle per rider: the angle to
 * the wind (who sailed higher or deeper, and how steadily) and, where the device measures it, the heel.
 * No colours, since neither wins anything alone.
 */
function LegCandles({ riders }: { riders: { id: string; name: string; color: string; legs: Leg[]; track?: Track }[] }) {
  const [tack, setTack] = useState<'S' | 'P'>('S')
  // The heel of each stretch, towards the wind positive, for the riders whose device measures it.
  const heels = useMemo(
    () =>
      riders.map((r) => {
        const tr = r.track
        if (!tr?.roll) return null
        const w = pointWeights(tr)
        return new Map(r.legs.map((l) => [l, legHeel(tr, l, w)]))
      }),
    [riders],
  )
  const measures: Measure[] = [
    { key: 'angle', title: 'Angolo al vento', of: (_, l) => Math.abs(l.twa!) },
    ...(heels.some(Boolean) ? [{ key: 'heel', title: 'Sbandamento', of: (k: number, l: Leg) => heels[k]?.get(l) ?? null } as Measure] : []),
  ]
  const side = tack === 'S' ? 'dritta' : 'sinistra'
  const charts = measures.flatMap((m) =>
    (['up', 'down'] as const).flatMap((course) => {
      const groups = riders.map((r, k) => {
        const pool = legPool(r.legs, course).filter((l) => (tack === 'S' ? l.twa! > 0 : l.twa! < 0))
        const values = pool.flatMap((l) => m.of(k, l) ?? [])
        const time = pool.reduce((s, l) => s + (m.of(k, l) == null ? 0 : l.duration), 0)
        const note = m.key === 'heel' && !heels[k] ? 'non misurato' : values.length ? fmtDuration(time) : 'nessun dato'
        return { key: r.id, label: r.name, color: r.color, note, values }
      })
      return groups.some((g) => g.values.length) ? [{ m, course, groups }] : []
    }),
  )
  // Nothing to show on either tack: no card. On one only, the other says so and its button stays.
  if (!charts.length && !riders.some((r) => legPool(r.legs, 'up').length + legPool(r.legs, 'down').length)) return null
  const withHeel = measures.length > 1
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">{withHeel ? 'Angolo e sbandamento' : 'Angolo al vento'}</p>
        <Segmented
          compact
          label="Quali mure"
          value={tack}
          onChange={setTack}
          options={[
            { value: 'S', label: 'Mure a dritta' },
            { value: 'P', label: 'Mure a sinistra' },
          ]}
        />
      </div>
      <p className="text-xs text-ink-2">
        La candela va dal 25% al 75% del tempo, la riga è la mediana. Tocca una candela per i numeri.
        {withHeel && ' Sbandamento in gradi verso il vento, dal Vakaros; con il meno, sottovento.'}
      </p>
      {!charts.length && <p className="text-sm text-ink-2">Nessun dato con mure a {side}.</p>}
      <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2">
        {charts.map(({ m, course, groups }) => (
          <div key={`${m.key}${course}`} className="min-w-0">
            <p className="px-1 text-sm text-ink-2">{withHeel ? `${m.title}, ${COURSE[course].toLowerCase()}` : COURSE[course]}</p>
            <Distribution
              groups={groups}
              unit="°"
              digits={0}
              minSpan={10}
              height={200}
              label={`${m.title} in ${COURSE[course].toLowerCase()} con mure a ${side}, rider per rider`}
            />
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * One course for every rider: a line from where they start, in the direction of their best moments and as
 * long as their speed, the wind blowing from the top. How high (upwind) or how low (downwind) its end
 * gets is the VMG, marked by a dashed line back to the wind's line.
 */
function CourseRays({
  course,
  riders,
  unit,
}: {
  course: 'up' | 'down'
  riders: { id: string; name: string; color: string; best: BestLegs | null }[]
  unit: Settings['speedUnit']
}) {
  const u = SPEED_SHORT[unit]
  const sp = (v: number | null | undefined) => fmtSpeed(v, unit)
  const up = course === 'up'
  // Each line from the start: across (away from the wind's line) and along the wind, in m/s.
  const drawn = riders.flatMap((r) => {
    if (r.best?.angle == null || r.best.speed == null) return []
    const a = ((up ? r.best.angle : 180 - r.best.angle) * Math.PI) / 180
    return [{ r, across: r.best.speed * Math.sin(a), along: r.best.speed * Math.cos(a) }]
  })
  // As large as the box allows, the same scale for everybody; the box no taller than the lines need.
  const far = Math.max(...drawn.map((d) => d.along), 1e-9)
  const scale = Math.min(136 / Math.max(...drawn.map((d) => d.across), 1e-9), 132 / far)
  const h = Math.max(80, Math.min(160, Math.ceil(far * scale) + 28))
  const ranks = rankValues(
    riders.map((r) => (r.best?.vmg == null ? null : Math.round(toUnit(r.best.vmg, unit) * 10) / 10)),
    'max',
  )
  // The start at the bottom upwind (the lines climb), at the top downwind (they go down).
  const ox = 14
  const oy = up ? h - 12 : 12
  return (
    <section aria-label={COURSE[course]} className="min-w-0 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">{COURSE[course]}</p>
        {/* The wind, out of the way of the lines: at about 45° one of them ends in that corner. */}
        {drawn.length > 0 && (
          <svg viewBox="0 0 10 16" className="mr-1.5 h-4 w-2.5 shrink-0" aria-hidden="true">
            <path d="M5 1.5V14.5M1 10.5L5 14.5L9 10.5" fill="none" stroke="var(--ink-2)" strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </div>
      {drawn.length > 0 && (
        <svg viewBox={`0 0 160 ${h}`} className="block w-full" aria-hidden="true">
          {/* Thin lines, as thin on a wide screen as on a phone: the drawing grows, the strokes do not. */}
          <line x1={ox} x2={ox} y1={4} y2={h - 4} stroke="var(--grid)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          {/* The longest first, the shortest on top: two riders at the same angle still show both lines. */}
          {[...drawn].sort((p, q) => Math.hypot(q.across, q.along) - Math.hypot(p.across, p.along)).map(({ r, across, along }) => {
            const x = ox + across * scale
            const y = up ? oy - along * scale : oy + along * scale
            return (
              <g key={r.id}>
                <line x1={ox} y1={y} x2={x} y2={y} stroke={r.color} strokeOpacity={0.7} strokeWidth={1} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
                <line x1={ox} y1={oy} x2={x} y2={y} stroke={r.color} strokeWidth={1.75} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                <circle cx={x} cy={y} r={3.5} fill={r.color} stroke="var(--surface)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
              </g>
            )
          })}
          <circle cx={ox} cy={oy} r={2.5} fill="var(--ink-2)" />
        </svg>
      )}
      <ul className="space-y-1 text-xs">
        {riders.map((r, k) => (
          <li key={r.id} className="min-w-0">
            <span className="flex items-center gap-1.5">
              <LineKey color={r.color} />
              <span className="truncate font-medium">{r.name}</span>
            </span>
            <span className="block pl-[1.375rem] text-ink-2 tabular">
              {r.best ? (
                <>
                  <span className={toneClass(ranks[k]) || 'font-semibold text-ink'}>VMG {sp(r.best.vmg)}</span> · {deg(r.best.angle)} · {sp(r.best.speed)} {u}
                </>
              ) : (
                'nessun dato'
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
