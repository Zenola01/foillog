import { circularMean } from '../geo'
import type { Track } from '../types'
import type { RawLeg } from './maneuvers'

/** How long (s) an angle and a speed must be held to count, as for the best VMG. */
export const STRETCH_SECONDS = 10

/**
 * The steady sailing of the legs (see pointsOfSail) cut into stretches of 10 s; the last of each run
 * takes in what is left, up to 20. A leg runs from one turn to the next: getting back up to speed, a
 * lull, a wide moment drag its average down, and the best legs read well under what the rider really
 * held. So the best of a course is picked among these, not among whole legs.
 */
export function cutStretches(tr: Track, legs: RawLeg[], steady: Uint8Array): RawLeg[] {
  const { t, crs } = tr
  const length = STRETCH_SECONDS * 1000
  const out: RawLeg[] = []
  const add = (i0: number, i1: number) => out.push({ i0, i1, course: circularMean(crs, undefined, i0, i1).mean })
  const cut = (i0: number, i1: number) => {
    let from = i0
    for (let i = i0 + 1; i <= i1; i++) {
      if (t[i] - t[from] < length) continue
      // Too little left for another one.
      if (t[i1] - t[i] < length) {
        add(from, i1)
        return
      }
      add(from, i)
      from = i
    }
  }
  for (const l of legs) {
    let from = -1
    for (let i = l.i0; i <= l.i1; i++) {
      if (steady[i] && from < 0) from = i
      if (steady[i] || from < 0) continue
      cut(from, i - 1)
      from = -1
    }
    if (from >= 0) cut(from, l.i1)
  }
  return out
}
