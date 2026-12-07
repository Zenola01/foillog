import type { Tack, Track } from '../types'
import { courseOf } from './pointsOfSail'
import { pointWeights, weightedPercentile } from './series'

/** Less sailing than this (s) on a course or a tack: no figure for it. */
const MIN_SECONDS = 20

/** The usual heel on one course, both tacks together and each on its own (deg, towards the wind positive). */
export interface CourseHeel {
  heel: number
  S: number | null
  P: number | null
}

export type HeelAnalysis = Record<'up' | 'down', CourseHeel | null>

/**
 * The usual heel upwind and downwind, on the steady legs on the foil away from the manoeuvres (the
 * moments the polar uses), turned so that leaning towards the wind counts positive on either tack.
 * Roll is positive with the starboard side down, and on starboard tack (positive TWA) the wind comes
 * over that side.
 */
export function heelAnalysis(tr: Track, steady: Uint8Array, twa: Float32Array): HeelAnalysis | null {
  const roll = tr.roll
  if (!roll) return null
  const w = pointWeights(tr)
  const pairs: Record<'up' | 'down', Record<Tack, [number, number][]>> = { up: { S: [], P: [] }, down: { S: [], P: [] } }
  for (let i = 0; i < roll.length; i++) {
    if (!steady[i] || !(w[i] > 0) || !Number.isFinite(roll[i])) continue
    const course = courseOf(twa[i])
    if (course !== 'up' && course !== 'down') continue
    const tack: Tack = twa[i] > 0 ? 'S' : 'P'
    pairs[course][tack].push([tack === 'S' ? roll[i] : -roll[i], w[i]])
  }
  const usual = (p: [number, number][]) => (p.reduce((s, x) => s + x[1], 0) >= MIN_SECONDS ? weightedPercentile(p, 0.5) : null)
  const course = (c: 'up' | 'down'): CourseHeel | null => {
    const heel = usual([...pairs[c].S, ...pairs[c].P])
    return heel == null ? null : { heel, S: usual(pairs[c].S), P: usual(pairs[c].P) }
  }
  return { up: course('up'), down: course('down') }
}
