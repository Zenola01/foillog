import { sessionScores } from './analysis/scores'
import { gearLabel, GEAR_KINDS, kindInfo, sortGear } from './gear'
import { byKind } from './noteKinds'
import { windText } from './polars'
import { ownTitle } from './sessionLine'
import type { GearItem, Note, RecordKey, SessionGear, SessionSummary, WaterState } from './types'
import { compass, fmtDayYear, fmtDist, fmtDuration, fmtNum, fmtPct, fmtSpeed, fmtTime, SPEED_LABEL, SPEED_SHORT, type DistUnit, type SpeedUnit } from './units'
import { waterText } from './water'

// A text file of the rider's sessions, gear and notes, for an assistant that answers from its sources
// (NotebookLM) or any other: what the app shows, written out so that it can be read without the app.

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

export interface ExportInput {
  /** The rider's name; empty when none was given. */
  rider: string
  sessions: ExportSession[]
  gear: GearItem[]
  notes: Note[]
  speedUnit: SpeedUnit
  distUnit: DistUnit
  now: number
}

const RECORDS: { key: RecordKey; label: string }[] = [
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

export function exportText(o: ExportInput): string {
  const sp = (ms: number | null | undefined) => `${fmtSpeed(ms, o.speedUnit)} ${SPEED_SHORT[o.speedUnit]}`
  const out: string[] = [
    `# FoilLog: uscite e appunti${o.rider ? ` di ${o.rider}` : ''}`,
    '',
    `Esportato da FoilLog il ${fmtDayYear(o.now)} alle ${fmtTime(o.now)}. Velocità in ${SPEED_LABEL[o.speedUnit]}, distanze in ${o.distUnit === 'nm' ? 'miglia nautiche' : 'chilometri'}.`,
    'Il vento in acqua (quello medio), l’altezza delle onde (a mezzo metro), la corrente e le alghe sono scritti dal rider; la direzione del vento è quella da cui soffia. Il VMG è la velocità guadagnata verso il vento in bolina o sottovento in poppa; l’angolo è quello rispetto al vento.',
    'I punteggi vanno da 1 a 100 rispetto a quello che quel vento permetteva: contano soprattutto il VMG in bolina e in poppa e quello guadagnato nelle virate e nelle strambate.',
  ]

  if (o.gear.length) {
    out.push('', '## Attrezzatura', '')
    for (const k of GEAR_KINDS) for (const g of sortGear(o.gear.filter((x) => !x.retired && x.kind === k.id))) out.push(`- ${k.name}: ${gearLabel(g)}`)
    for (const g of sortGear(o.gear.filter((x) => x.retired))) out.push(`- ${kindInfo(g.kind).name}: ${gearLabel(g)} (non più in uso)`)
  }

  const sessions = [...o.sessions].sort((a, b) => b.summary.start - a.summary.start)
  out.push('', `## Uscite (${sessions.length})`)
  if (!sessions.length) out.push('', 'Nessuna uscita.')
  for (const s of sessions) {
    const m = s.summary
    const perf = m.perf
    out.push('', `### ${[`${fmtDayYear(m.start)}, ${fmtTime(m.start)}`, s.place].filter(Boolean).join(' · ')}`)
    const own = ownTitle(s.title)
    if (own) out.push(`- Titolo: ${own}`)
    const wind = [
      [s.windSpeed != null && `${windText(s.windSpeed, o.speedUnit)} in acqua`, m.windDir != null && `da ${compass(m.windDir)} (${(Math.round(m.windDir) + 360) % 360}°)`]
        .filter(Boolean)
        .join(', '),
      m.modelWindSpeed != null && `modello meteo ${sp(m.modelWindSpeed)}${m.modelGust != null ? `, raffiche ${sp(m.modelGust)}` : ''}`,
    ].filter(Boolean)
    out.push(`- Vento: ${wind.length ? wind.join('; ') : 'non noto'}`)
    out.push(`- Acqua: ${waterText(s.water) ?? 'non inserita'}`)
    out.push(`- Attrezzatura: ${s.gear.length ? sortGear(s.gear).map(gearLabel).join(', ') : 'non scelta'}`)
    out.push(
      `- ${[
        `Durata ${fmtDuration(m.duration)}`,
        `distanza ${fmtDist(m.distance, o.distUnit)}`,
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
      `cadute e soste ${m.falls}`,
    ].filter(Boolean) as string[]
    out.push(`- ${turns.join('; ').replace(/^./, (c) => c.toUpperCase())}`)
    const sc = sessionScores(perf, s.windSpeed)
    if (sc) {
      const parts = [
        ['complessivo', sc.overall],
        ['bolina', sc.up],
        ['poppa', sc.down],
        ['virate', sc.tack],
        ['strambate', sc.jibe],
      ].filter(([, v]) => v != null)
      out.push(`- Punteggi: ${parts.map(([k, v]) => `${k} ${v}`).join(', ')}`)
    }
    if (m.avgHr != null) out.push(`- Battito medio ${fmtNum(m.avgHr, 0)} bpm${m.maxHr != null ? `, massimo ${fmtNum(m.maxHr, 0)} bpm` : ''}`)
    const notes = s.notes.trim()
    if (notes) out.push(`- Note: ${notes.split(/\r?\n/).join('\n  ')}`)
  }

  out.push('', `## Appunti (${o.notes.length})`)
  if (!o.notes.length) out.push('', 'Nessun appunto.')
  for (const g of byKind(o.notes)) {
    out.push('', `### ${g.label}`)
    for (const n of g.notes) {
      out.push('', `#### ${n.title.trim() || 'Senza titolo'} (${fmtDayYear(n.updatedAt)})`)
      if (n.body.trim()) out.push(n.body.trim())
    }
  }
  return `${out.join('\n')}\n`
}
