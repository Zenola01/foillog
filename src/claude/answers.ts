import { gearAdvice, type GearCombo } from '../lib/advice'
import { gearInOrder, gearLine, noteLines, READING, scoresOf, sessionLines, windOf, type ExportSession } from '../lib/exportText'
import { gearLabel, gearUse, type GearUse } from '../lib/gear'
import { NOTE_KINDS, noteKind } from '../lib/noteKinds'
import { windValue } from '../lib/polars'
import { ownTitle } from '../lib/sessionLine'
import type { GearItem, Note, NoteKind } from '../lib/types'
import { fmtDayYear, fmtDist, fmtDuration, fmtPct, fmtSpeed, fmtTime, isoDay, MS_TO_KN } from '../lib/units'
import { waterText } from '../lib/water'

// What Claude reads when it asks for the rider's sessions, gear or notes: text in the app's own words,
// with speeds in knots and distances in km (the units the rider picked stay on their device).

/** A session as Claude is told of it. */
export interface AskedSession extends ExportSession {
  /** False when the place is only a position: no word finds it. */
  named: boolean
}

const kn = (ms: number | null | undefined) => `${fmtSpeed(ms, 'kn')} kn`
/** Rounded: 12 kn typed in and turned into m/s comes back as 11.999…, which is not 12. */
const knots = (ms: number) => Math.round(ms * MS_TO_KN * 10) / 10
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const sessionsN = (n: number) => count(n, 'uscita', 'uscite')
const total = <T>(list: T[], of: (x: T) => number) => list.reduce((a, x) => a + of(x), 0)
const dayOf = (s: ExportSession) => isoDay(s.summary.start)
const newestFirst = <T extends ExportSession>(all: T[]) => [...all].sort((a, b) => b.summary.start - a.summary.start)

/** An answer longer than this (characters) is cut: Claude takes about 150,000. */
const LONGEST = 100_000
const answer = (lines: string[]) => {
  const text = lines.join('\n')
  return text.length <= LONGEST ? text : `${text.slice(0, text.lastIndexOf('\n', LONGEST))}\n\nIl resto non ci sta: chiedi meno cose alla volta.`
}

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
/** Whether every word asked for is somewhere in `texts`, whatever its accents and capitals. */
const has = (asked: string | undefined, texts: (string | null)[]) => {
  const text = plain(texts.filter(Boolean).join(' '))
  return plain(asked ?? '')
    .split(/\s+/)
    .every((w) => text.includes(w))
}

export interface SessionsAsked {
  dal?: string
  al?: string
  vento_min?: number
  vento_max?: number
  cerca?: string
  quante: number
}

/** The sessions asked for, one on each line, the newest first. */
export function sessionList(all: AskedSession[], q: SessionsAsked, now: number): string {
  const inDays = newestFirst(all).filter((s) => (!q.dal || dayOf(s) >= q.dal) && (!q.al || dayOf(s) <= q.al))
  const named = inDays.filter((s) => has(q.cerca, [s.title, s.named ? s.place : null, s.notes, waterText(s.water), ...s.gear.map(gearLabel)]))
  const byWind = q.vento_min != null || q.vento_max != null
  const found = named.filter((s) => !byWind || (s.windSpeed != null && knots(s.windSpeed) >= (q.vento_min ?? 0) && knots(s.windSpeed) <= (q.vento_max ?? Infinity)))
  const left = found.length - q.quante
  const noWind = byWind ? named.filter((s) => s.windSpeed == null).length : 0
  const unnamed = q.cerca ? inDays.filter((s) => !s.named && !named.includes(s)).length : 0
  return answer([
    `Oggi è il ${isoDay(now)}. ${found.length ? `${sessionsN(found.length)}: ${fmtDuration(total(found, (s) => s.summary.duration))} in acqua, ${fmtDist(total(found, (s) => s.summary.distance), 'km')}.` : 'Nessuna uscita trovata.'}`,
    ...(noWind ? [`Senza contare ${sessionsN(noWind)} in cui il rider non ha scritto il vento.`] : []),
    ...(unnamed ? [`Di ${sessionsN(unnamed)} si conosce solo la posizione, non il nome del posto: la ricerca non le trova.`] : []),
    ...(found.length ? [...READING, ''] : []),
    ...found.slice(0, q.quante).map(sessionLine),
    ...(left > 0 ? ['', `Ce ne sono altre ${left}, più vecchie: chiedile con «quante» o con «al».`] : []),
  ])
}

function sessionLine(s: AskedSession): string {
  const m = s.summary
  const own = ownTitle(s.title)
  const course = (name: string, c: { vmg: number; twa: number } | null | undefined) => c && `${name} VMG ${kn(c.vmg)} a ${Math.round(c.twa)}°`
  const scores = scoresOf(s)
  const facts = [
    `vento ${windOf(s, 'kn') || 'non noto'}`,
    s.windSpeed == null && m.modelWindSpeed != null && `modello meteo ${kn(m.modelWindSpeed)}`,
    waterText(s.water),
    `${fmtDuration(m.duration)}, ${fmtDist(m.distance, 'km')}, in foil ${fmtPct(m.foilShare)}`,
    course('bolina', m.perf?.up),
    course('poppa', m.perf?.down),
    m.records.s2 != null && `velocità massima ${kn(m.records.s2)} su 2 s, ${kn(m.records.s10)} su 10 s`,
    [m.tacks && `virate ${m.tacks} (${m.tacksFoiled} in foil)`, m.jibes && `strambate ${m.jibes} (${m.jibesFoiled} in foil)`, m.windDir != null && `cadute ${m.falls}`].filter(Boolean).join(', '),
    scores && `punteggi: ${scores}`,
    s.gear.length > 0 && `attrezzatura: ${s.gear.map(gearLabel).join(', ')}`,
    s.notes.trim() && 'ha delle note',
  ]
  return `- ${[`${dayOf(s)} ${fmtTime(m.start)}`, s.place, own && `«${own}»`].filter(Boolean).join(', ')}: ${facts.filter(Boolean).join('; ')}`
}

/** More sessions than this, told in full, are too many for one answer. */
export const MAX_DETAILS = 10

/** All there is to say of the sessions of a day, or of some days. */
export function sessionDetails(all: AskedSession[], q: { giorno: string; fino_a?: string }): string {
  const to = q.fino_a ?? q.giorno
  const sorted = newestFirst(all)
  const found = sorted.filter((s) => dayOf(s) >= q.giorno && dayOf(s) <= to)
  if (!found.length) {
    const near = [sorted.find((s) => dayOf(s) < q.giorno), sorted.findLast((s) => dayOf(s) > to)].filter((s) => s != null).map(dayOf)
    return `Nessuna uscita ${to === q.giorno ? `il ${to}` : `dal ${q.giorno} al ${to}`}.${near.length ? ` Le più vicine: ${near.join(' e ')}.` : ''}`
  }
  const left = found.length - MAX_DETAILS
  return answer([
    ...READING,
    ...found.slice(0, MAX_DETAILS).flatMap((s) => ['', ...sessionLines(s, { speedUnit: 'kn', distUnit: 'km' })]),
    ...(left > 0 ? ['', `In quei giorni ce ne sono altre ${left}, più vecchie: chiedile con giorni più stretti.`] : []),
  ])
}

const history = (all: ExportSession[]) =>
  all.map(({ gear, windSpeed, summary: m }) => ({
    id: String(m.start),
    start: m.start,
    windSpeed,
    gear,
    perf: m.perf,
    s10: m.records.s10,
    duration: m.duration,
    foilTime: m.foilTime,
    movingTime: m.movingTime,
    distance: m.distance,
  }))

/** The rider's gear, and how much each piece was used. */
export function gearList(gear: GearItem[], all: ExportSession[]): string {
  if (!gear.length) return 'Il rider non ha ancora inserito la sua attrezzatura.'
  const use = gearUse(history(all))
  const { inUse, retired } = gearInOrder(gear)
  const line = (g: GearItem) => `${gearLine(g)}: ${wearOf(use.get(g.id))}`
  return answer([...inUse.map(line), ...(retired.length ? ['', 'Non più in uso:', ...retired.map(line)] : [])])
}

function wearOf(u: GearUse | undefined): string {
  if (!u) return 'mai scelta in un’uscita'
  const [first, last] = [fmtDayYear(u.first), fmtDayYear(u.last)]
  return [
    sessionsN(u.sessions),
    `${fmtDuration(u.duration)} in acqua di cui ${fmtDuration(u.foilTime)} in foil`,
    fmtDist(u.distance, 'km'),
    u.best10s != null && `velocità massima ${kn(u.best10s)} su 10 s`,
    first === last ? `il ${last}` : `dal ${first} al ${last}`,
  ]
    .filter(Boolean)
    .join(', ')
}

/** «Che attrezzatura metto?»: the gear that went best in a wind like that one (kn), and the rider's own notes on settings. */
export function gearFor(wind: number, gear: GearItem[], all: ExportSession[], notes: Note[]): string {
  const a = gearAdvice(history(all), wind / MS_TO_KN, gear)
  const range = `tra ${windValue(a.from, 'kn')} e ${windValue(a.to, 'kn')} kn`
  const setting = notes.filter((n) => noteKind(n.kind) === 'setting')
  return answer([
    a.combos.length
      ? `Combinazioni usate dal rider con un vento ${range}, da quella andata meglio (punteggio medio delle uscite):`
      : `Nessuna uscita con un vento ${range} e l’attrezzatura scelta.`,
    ...a.combos.map((c, k) => `${k + 1}. ${comboOf(c)}`),
    ...(a.noGear ? [`Con quel vento anche ${sessionsN(a.noGear)} senza l’attrezzatura.`] : []),
    ...(setting.length ? ['', 'I suoi appunti di setting:', ...noteLines(withPhotos(setting))] : []),
  ])
}

const comboOf = (c: GearCombo) =>
  `${c.gear.map(gearLabel).join(', ')}: ${[
    sessionsN(c.sessions),
    c.score != null && `punteggio ${c.score}`,
    c.vmgUp != null && `VMG in bolina ${kn(c.vmgUp)}`,
    c.vmgDown != null && `VMG in poppa ${kn(c.vmgDown)}`,
    c.best10s != null && `velocità massima ${kn(c.best10s)} su 10 s`,
    c.foilShare != null && `in foil ${fmtPct(c.foilShare)}`,
    `l’ultima il ${fmtDayYear(c.last)}`,
  ]
    .filter(Boolean)
    .join(', ')}`

/** The photos stay in the app: Claude is told that there are some. */
const withPhotos = (notes: Note[]) =>
  notes.map((n) => (n.photos.length ? { ...n, body: [n.body.trim(), `(${n.photos.length} foto, da guardare in FoilLog)`].filter(Boolean).join('\n') } : n))

/** The rider's notes, of a kind or with some words. */
export function noteList(notes: Note[], q: { tipo?: NoteKind; cerca?: string }): string {
  if (!notes.length) return 'Il rider non ha ancora scritto appunti.'
  const found = notes.filter((n) => (!q.tipo || noteKind(n.kind) === q.tipo) && has(q.cerca, [n.title, n.body]))
  if (found.length) return answer([`${count(found.length, 'appunto', 'appunti')}, con il giorno dell’ultima modifica.`, ...noteLines(withPhotos(found))])
  const kinds = NOTE_KINDS.map((k) => ({ k, n: notes.filter((n) => noteKind(n.kind) === k.key).length })).filter((x) => x.n)
  return `Nessun appunto così. Il rider ne ha ${notes.length}: ${kinds.map((x) => `${x.k.label} ${x.n}`).join(', ')}.`
}
