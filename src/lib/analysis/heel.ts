import type { Tack, Track } from '../types'
import { courseOf, type Course } from './pointsOfSail'
import { pointWeights, weightedPercentile } from './series'

/** Width of the heel steps the speed is read in (deg). */
const STEP = 2
/** A step with less sailing in it than this (s) says nothing about the speed there. */
const MIN_STEP_SECONDS = 8
/** Less sailing than this (s) on a course and tack: no figure for it. */
const MIN_SIDE_SECONDS = 20

/** Heel on one course and tack: the usual one, and the range it mostly stays in. */
export interface HeelSide {
  median: number
  /** 10th and 90th percentiles. */
  low: number
  high: number
  seconds: number
}

/** The sailing done at one heel (from `heel` to `heel` + STEP), and how fast it went. */
export interface HeelStep {
  heel: number
  seconds: number
  /** m/s */
  speed: number
  /** Towards the wind upwind, away from it downwind (m/s); on a reach, the speed. */
  vmg: number
}

export interface HeelAnalysis {
  sides: Record<Course, Record<Tack, HeelSide | null>>
  steps: Record<Course, HeelStep[]>
  /** The usual heel on each course, both tacks together. */
  usual: Record<Course, number | null>
}

const COURSES: Course[] = ['up', 'reach', 'down']

/**
 * Heel on the steady legs on the foil, away from the manoeuvres (the moments the polar uses), turned
 * so that leaning towards the wind counts positive on either tack. Roll is positive with the
 * starboard side down, and on starboard tack (positive TWA) the wind comes over that side.
 */
export function heelAnalysis(tr: Track, steady: Uint8Array, twa: Float32Array, vmg: Float32Array): HeelAnalysis | null {
  const roll = tr.roll
  if (!roll) return null
  const w = pointWeights(tr)
  const sides = {} as HeelAnalysis['sides']
  const steps = {} as HeelAnalysis['steps']
  const usual = {} as HeelAnalysis['usual']
  for (const course of COURSES) {
    const byTack: Record<Tack, [number, number][]> = { S: [], P: [] }
    const acc = new Map<number, { s: number; v: number; g: number }>()
    for (let i = 0; i < roll.length; i++) {
      if (!steady[i] || !(w[i] > 0) || !Number.isFinite(roll[i]) || courseOf(twa[i]) !== course) continue
      const tack: Tack = twa[i] > 0 ? 'S' : 'P'
      const heel = tack === 'S' ? roll[i] : -roll[i]
      byTack[tack].push([heel, w[i]])
      const k = Math.floor(heel / STEP)
      const a = acc.get(k) ?? { s: 0, v: 0, g: 0 }
      a.s += w[i]
      a.v += tr.spd[i] * w[i]
      a.g += (course === 'reach' ? tr.spd[i] : Math.abs(vmg[i])) * w[i]
      acc.set(k, a)
    }
    const side = (pairs: [number, number][]): HeelSide | null => {
      const seconds = pairs.reduce((s, p) => s + p[1], 0)
      if (seconds < MIN_SIDE_SECONDS) return null
      return { median: weightedPercentile(pairs, 0.5), low: weightedPercentile(pairs, 0.1), high: weightedPercentile(pairs, 0.9), seconds }
    }
    sides[course] = { S: side(byTack.S), P: side(byTack.P) }
    const both = [...byTack.S, ...byTack.P]
    usual[course] = both.reduce((s, p) => s + p[1], 0) >= MIN_SIDE_SECONDS ? weightedPercentile(both, 0.5) : null
    steps[course] = [...acc.entries()]
      .filter(([, a]) => a.s >= MIN_STEP_SECONDS)
      .sort((x, y) => x[0] - y[0])
      .map(([k, a]) => ({ heel: k * STEP, seconds: a.s, speed: a.v / a.s, vmg: a.g / a.s }))
  }
  return { sides, steps, usual }
}

export const HEEL_STEP = STEP
