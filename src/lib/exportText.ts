import { sessionScores } from './analysis/scores'
import { currentGear, gearLabel, kindInfo, sortGear } from './gear'
import { byKind } from './noteKinds'
import { windText } from './polars'
import { ownTitle } from './sessionLine'
import type { GearItem, Note, RecordKey, SessionGear, SessionSummary, WaterState } from './types'
import { compass, fmtDayYear, fmtDist, fmtDuration, fmtNum, fmtPct, fmtSpeed, fmtTime, SPEED_LABEL, SPEED_SHORT, type DistUnit, type SpeedUnit } from './units'
import { waterText } from './water'

// The rider's sessions, gear and notes written out so that they can be read without the app: as a text
// file, for an assistant that answers from its sources (NotebookLM), and piece by piece for Claude
// (src/claude), which asks for what it needs.

/** One of the rider's sessions, as the file needs it. */
export interface ExportSession {
  title: string
  /** The spot or the place, when known. */
  place: string | null
  notes: string
  /** Mean wind on the water as typed in (m/s). */
  windSpeed: number | null | undefined
  /** As it reads now: renamed items take their new name. */
  gear: SessionGear[]
  /** Waves, current and seaweed, as the rider said. */
  water?: WaterState | null
  summary: SessionSummary
}

/** What it is made from, of a session kept in the account. */
export interface ExportRow {
  title: string
  notes: string
  wind_speed: number | null
  gear: SessionGear[] | null
  water: WaterState | null
  summary: SessionSummary
}

export const fromRow = (r: ExportRow, place: string | null, gear: GearItem[]): ExportSession => ({
  title: r.title,
  place,
  notes: r.notes,
  windSpeed: r.wind_speed,
  gear: currentGear(r.gear ?? [], gear),
  water: r.water,
  summary: r.summary,
})

export interface ExportUnits {
  speedUnit: SpeedUnit
  distUnit: DistUnit
}

export interface ExportInput extends ExportUnits {
  /** The rider's name; empty when none was given. */
  rider: string
  sessions: ExportSession[]
  gear: GearItem[]
  notes: Note[]
  now: number
}

const RECORDS: { key: RecordKey; label: string }[] = [
  { key: 's2', label: 'su 2 s' },
  { key: 's5', label: 'su 5 s' },
  { key: 's10', label: 'su 10 s' },
  { key: 's5x10', label: 'su 5×10 s' },
  { key: 'm100', label: 'su 100 m' },
  { key: 'm200', label: 'su 200 m' },
  { key: 'm500', label: 'su 500 m' },
  { key: 'nm', label: 'su 1 miglio' },
]

/** «foillog-2026-12-28.txt»: the day it was made. */
export const exportFileName = (now: number) => {
  const d = new Date(now)
  const two = (v: number) => String(v).padStart(2, '0')
  return `foillog-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.txt`
}

/** How to read what follows: where the numbers come from and what they are measured against. */
export const READING = [
  'Il vento in acqua (quello medio), l’altezza delle onde (a mezzo metro), la corrente e le alghe sono scritti dal rider; la direzione del vento è quella da cui soffia. Il VMG è la velocità guadagnata verso il vento in bolina o sottovento in poppa; l’angolo è quello rispetto al vento.',
  'I punteggi vanno da 1 a 100 rispetto a quello che quel vento permetteva: contano soprattutto il VMG in bolina e in poppa e quello guadagnato nelle virate e nelle strambate.',
]

export function exportText(o: ExportInput): string {
  const out: string[] = [
    `# FoilLog: uscite e appunti${o.rider ? ` di ${o.rider}` : ''}`,
    '',
    `Esportato da FoilLog il ${fmtDayYear(o.now)} alle ${fmtTime(o.now)}. Velocità in ${SPEED_LABEL[o.speedUnit]}, distanze in ${o.distUnit === 'nm' ? 'miglia nautiche' : 'chilometri'}.`,
    ...READING,
  ]
  if (o.gear.length) {
    const { inUse, retired } = gearInOrder(o.gear)
    out.push('', '## Attrezzatura', '', ...inUse.map(gearLine), ...retired.map((g) => `${gearLine(g)} (non più in uso)`))
  }
  const sessions = [...o.sessions].sort((a, b) => b.summary.start - a.summary.start)
  out.push('', `## Uscite (${sessions.length})`)
  if (!sessions.length) out.push('', 'Nessuna uscita.')
  for (const s of sessions) out.push('', ...sessionLines(s, o))
  out.push('', `## Appunti (${o.notes.length})`)
  if (!o.notes.length) out.push('', 'Nessun appunto.')
  out.push(...noteLines(o.notes))
  return `${out.join('\n')}\n`
}

/** Kind by kind, as the gear page lists it; what is no longer used apart. */
export const gearInOrder = (gear: GearItem[]) => ({ inUse: sortGear(gear.filter((g) => !g.retired)), retired: sortGear(gear.filter((g) => g.retired)) })

export const gearLine = (g: SessionGear) => `- ${kindInfo(g.kind).name}: ${gearLabel(g)}`

/** «15 kn in acqua, da O (270°)»: what is known of a session's wind, but for the weather model's. */
export const windOf = (s: ExportSession, unit: SpeedUnit) =>
  [
    s.windSpeed != null && `${windText(s.windSpeed, unit)} in acqua`,
    s.summary.windDir != null && `da ${compass(s.summary.windDir)} (${(Math.round(s.summary.windDir) + 360) % 360}°)`,
  ]
    .filter(Boolean)
    .join(', ')

/** «complessivo 74, bolina 78…»; null when there is nothing to score. */
export function scoresOf(s: ExportSession): string | null {
  const sc = sessionScores(s.summary.perf, s.windSpeed)
  if (!sc) return null
  const parts = [
    ['complessivo', sc.overall],
    ['bolina', sc.up],
    ['poppa', sc.down],
    ['virate', sc.tack],
    ['strambate', sc.jibe],
  ].filter(([, v]) => v != null)
  return parts.map(([k, v]) => `${k} ${v}`).join(', ')
}

/** All there is to say of a session, under its day, time and place. */
export function sessionLines(s: ExportSession, { speedUnit, distUnit }: ExportUnits): string[] {
  const sp = (ms: number | null | undefined) => `${fmtSpeed(ms, speedUnit)} ${SPEED_SHORT[speedUnit]}`
  const m = s.summary
  const perf = m.perf
  const out = [`### ${[`${fmtDayYear(m.start)}, ${fmtTime(m.start)}`, s.place].filter(Boolean).join(' · ')}`]
  const own = ownTitle(s.title)
  if (own) out.push(`- Titolo: ${own}`)
  const wind = [windOf(s, speedUnit), m.modelWindSpeed != null && `modello meteo ${sp(m.modelWindSpeed)}${m.modelGust != null ? `, raffiche ${sp(m.modelGust)}` : ''}`].filter(Boolean)
  out.push(`- Vento: ${wind.length ? wind.join('; ') : 'non noto'}`)
  out.push(`- Acqua: ${waterText(s.water) ?? 'non inserita'}`)
  out.push(`- Attrezzatura: ${s.gear.length ? sortGear(s.gear).map(gearLabel).join(', ') : 'non scelta'}`)
  out.push(
    `- ${[
      `Durata ${fmtDuration(m.duration)}`,
      `distanza ${fmtDist(m.distance, distUnit)}`,
      `in foil ${fmtPct(m.foilShare)} (${fmtDuration(m.foilTime)})`,
      m.avgFoilSpeed != null && `media in foil ${sp(m.avgFoilSpeed)}`,
      m.takeoffs === 1 ? '1 decollo' : `${m.takeoffs} decolli`,
      m.longestFlight && `volo più lungo ${fmtDuration(m.longestFlight.duration)}`,
    ]
      .filter(Boolean)
      .join(', ')}`,
  )
  const records = RECORDS.filter((r) => m.records[r.key] != null).map((r) => `${r.label} ${sp(m.records[r.key])}`)
  if (records.length) out.push(`- Velocità massima ${records.join(', ')}`)
  for (const [name, c] of [
    ['Bolina', perf?.up],
    ['Poppa', perf?.down],
  ] as const) {
    if (c) out.push(`- ${name}: VMG ${sp(c.vmg)}, angolo ${Math.round(c.twa)}°, velocità ${sp(c.sog)}, per ${fmtDuration(c.seconds)}`)
  }
  const turns = [
    m.tacks ? `virate ${m.tacks}, ${m.tacksFoiled} in foil${perf?.tack ? `, VMG nella virata ${sp(perf.tack.vmg)}` : ''}` : null,
    m.jibes ? `strambate ${m.jibes}, ${m.jibesFoiled} in foil${perf?.jibe ? `, VMG nella strambata ${sp(perf.jibe.vmg)}` : ''}` : null,
    m.windDir != null ? `cadute ${m.falls}` : null,
  ].filter(Boolean) as string[]
  if (turns.length) out.push(`- ${turns.join('; ').replace(/^./, (c) => c.toUpperCase())}`)
  const scores = scoresOf(s)
  if (scores) out.push(`- Punteggi: ${scores}`)
  if (m.avgHr != null) out.push(`- Battito medio ${fmtNum(m.avgHr, 0)} bpm${m.maxHr != null ? `, massimo ${fmtNum(m.maxHr, 0)} bpm` : ''}`)
  const notes = s.notes.trim()
  if (notes) out.push(`- Note: ${notes.split(/\r?\n/).join('\n  ')}`)
  return out
}

/** The notes under a heading for each kind, the latest changed first. */
export const noteLines = (notes: Note[]): string[] =>
  byKind(notes).flatMap((g) => [
    '',
    `### ${g.label}`,
    ...g.notes.flatMap((n) => ['', `#### ${n.title.trim() || 'Senza titolo'} (${fmtDayYear(n.updatedAt)})`, ...(n.body.trim() ? [n.body.trim()] : [])]),
  ])
