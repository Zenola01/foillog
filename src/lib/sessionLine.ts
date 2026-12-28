import { fmtShortDate, fmtTime } from './units'

// How a session reads in a list: what heads it, and what goes under it.

const GENERIC_NAMES = /^(uscita|activity|track|traccia|workout|allenamento|untitled|senza titolo|esempio.*)$/i
/** Names an app made up: an id, «Activity», or Strava's sport and time of day («Morning Kitesurf», «Kitesurf serale»). */
const MACHINE_MADE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}|\b(activity|workout|attività|morning|lunch|afternoon|evening|night|mattutin[oa]|pranzo|pomeridian[oa]|serale|notturn[oa])\b/i

/** A new session's title: the name in its file if somebody chose it, else the day and time, which the lists leave out. */
export function fileTitle(name: string | undefined, start: number): string {
  const n = name?.trim()
  if (n && !GENERIC_NAMES.test(n) && !MACHINE_MADE.test(n)) return n
  return `Uscita del ${fmtShortDate(start)}, ${fmtTime(start)}`
}

/** The name the app gives a session it was given none for: nothing to show, the day and time say it already. */
export const ownTitle = (title: string) => (title.startsWith('Uscita del ') ? '' : title)

/**
 * How a session reads in a list grouped by day: the name the rider gave it in large print, else the
 * spot, else the time; under the wind, the spot when the name heads it, the time if it is not up there
 * already, and the rest.
 */
export function lineOf(s: { title: string; summary: { start: number } }, spot: string | null | undefined, ...rest: (string | false | null | undefined)[]) {
  const time = fmtTime(s.summary.start)
  const own = ownTitle(s.title)
  const heading = own || spot || time
  return { heading, about: [own && spot, heading !== time && time, ...rest] }
}
