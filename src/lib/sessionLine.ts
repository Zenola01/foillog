import { fmtTime } from './units'

// How a session reads in a list: what heads it, and what goes under it.

/** The name the app gives a session it was given none for: nothing to show, the day and time say it already. */
export const ownTitle = (title: string) => (title.startsWith('Uscita del ') ? '' : title)

/**
 * How a session reads in a list grouped by day: the spot in large print, else the name the rider gave it,
 * else the time; then the time if it is not up there already, and the rest.
 */
export function lineOf(s: { title: string; summary: { start: number } }, spot: string | null | undefined, ...rest: (string | false | null | undefined)[]) {
  const time = fmtTime(s.summary.start)
  const own = ownTitle(s.title)
  const heading = spot || own || time
  return { heading, about: [heading !== time && time, ...rest], note: spot && own }
}
