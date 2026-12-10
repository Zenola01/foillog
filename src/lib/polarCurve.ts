import { MIN_SECTOR_SECONDS } from './polars'
import type { PolarBin, Tack } from './types'

// How a polar becomes a line to draw: which sectors, where the line breaks, how it bends.

/** A line runs on over one missing sector (degrees from a sector to the next); a wider hole leaves it open. */
const MAX_HOLE = 10

export const tackOf = (twa: number): Tack => (twa > 0 ? 'S' : 'P')

/**
 * The sectors sailed long enough to count, as when polars are compared: a couple of seconds in one
 * draw a spike that means nothing. All of them when none was.
 */
export function solidSectors<T extends PolarBin>(bins: T[]): T[] {
  const solid = bins.filter((b) => b.seconds >= MIN_SECTOR_SECONDS)
  return solid.length ? solid : bins
}

/** The sectors of one tack from the wind down, one list for each line to draw. */
export function runsOf<T extends PolarBin>(bins: T[], tack: Tack): T[][] {
  const runs: T[][] = []
  const side = bins.filter((b) => tackOf(b.twa) === tack).sort((a, b) => Math.abs(a.twa) - Math.abs(b.twa))
  for (const b of side) {
    const run = runs[runs.length - 1]
    if (run && Math.abs(b.twa - run[run.length - 1].twa) <= MAX_HOLE) run.push(b)
    else runs.push([b])
  }
  return runs
}

/**
 * A curve through the points, one every degree: exactly through each of them, and between two never
 * past either, so that it shows no speed nobody sailed at (Fritsch and Butland's monotone cubic).
 */
export function curveThrough(points: [angle: number, value: number][]): [angle: number, value: number][] {
  if (points.length < 2) return points
  const slope = (i: number) => (points[i + 1][1] - points[i][1]) / (points[i + 1][0] - points[i][0])
  const last = points.length - 1
  // How steep the curve is at each point: level at a peak and at a dip.
  const steep = points.map((_, i) => {
    if (i === 0) return slope(0)
    if (i === last) return slope(last - 1)
    const a = slope(i - 1)
    const b = slope(i)
    return a * b > 0 ? (2 * a * b) / (a + b) : 0
  })
  const out: [number, number][] = [points[0]]
  for (let i = 0; i < last; i++) {
    const [a0, v0] = points[i]
    const [a1, v1] = points[i + 1]
    const span = a1 - a0
    const n = Math.max(1, Math.round(Math.abs(span)))
    for (let k = 1; k < n; k++) {
      const t = k / n
      const t2 = t * t
      const t3 = t2 * t
      const v = (2 * t3 - 3 * t2 + 1) * v0 + (t3 - 2 * t2 + t) * span * steep[i] + (3 * t2 - 2 * t3) * v1 + (t3 - t2) * span * steep[i + 1]
      out.push([a0 + span * t, v])
    }
    out.push([a1, v1])
  }
  return out
}
