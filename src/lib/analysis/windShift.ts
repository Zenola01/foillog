import { angDiff, circularMean, norm180, norm360, RAD } from '../geo'
import type { GroupWind, OwnWind, SessionSummary, Track, WindCurve, WindEstimate } from '../types'
import type { RawLeg, Turn } from './maneuvers'
import { weightedPercentile } from './series'
import { cutStretches } from './stretches'
import { estimateWind, sharedWind, steadyForWind } from './wind'

// Where the wind blew from is the one thing about VMG and angles that the GPS does not measure. It is
// read from the courses, which about the wind are mirror images: those upwind on the two tacks, and
// those downwind. And it turns during a session, often by 10-20° in an hour: one direction for all of
// it reads as the rider sailing higher on one tack at the start and on the other at the end.

/** The wind: one direction (deg it blows from) for the whole session, or one per point when it turned. */
export type WindField = number | ArrayLike<number>

export const windOf = (wind: WindField, i: number): number => (typeof wind === 'number' ? wind : wind[i])

/** The wind is worked out every this often (ms). */
export const WIND_STEP_MS = 5 * 60_000
/** Sailing that tells the wind: upwind and downwind, between these angles off it (deg). */
const UPWIND = [15, 70]
const DOWNWIND = [120, 165]
/**
 * The two tacks mirror each other where the rider sails for VMG, less so on a wide leg. A piece counts
 * by its VMG, as a share of one that nine pieces in ten stay under, to this power.
 */
const VMG_POWER = 4
/** How far a piece's course is from what wind and tack say (deg² per second of sailing behind it), on real tracks. */
const ANGLE_NOISE = 2000
/** Where each starts from before the track is looked at (deg): the wind from a guess, the angles upwind and off dead downwind from these. */
const ANGLE_UP = 50
const ANGLE_DOWN = 45
/** How far (deg) a session's may be from there. */
const SESSION_SD = 8
/** How far (deg) each strays from the session's, and how soon (ms) it comes back: the wind slowly, the angles as the rider likes. */
const WIND_STRAY = { sd: 8, ms: 40 * 60_000 }
const ANGLE_STRAY = { sd: 15, ms: 15 * 60_000 }
/** How much wider upwind, and less deep downwind, a rider may sail on one tack (deg). */
const WORSE_TACK_SD = 4
/**
 * A course sailed on one tack only says nothing: back and forth on a line at a slant to the wind looks
 * just like upwind on one tack and downwind on the other, in another wind. So a tack counts at most
 * this many times what the other counts, around then (ms).
 */
const ONE_TACK_MAX = 2
const AROUND_MS = 15 * 60_000
/** With the wind never surer than this (deg), the track says too little of it. */
const MAX_SD = 5
/** During a session a wind that moved this much (deg) is said to have turned. */
export const TURN_MIN = 8
/** How much riders' habits move their own winds (deg): how much a crew's wind trusts each one. */
const HABIT_SD = 2
/** A rider's wind this far (deg) from the others is not the same wind: left out of the crew's. */
const CREW_AGREE = 30
/** Closer to the wind than this (deg) no foil holds a course. */
const NO_GO = 35
/** A wind that puts more than this share of the steady sailing that close to it is not the real one. */
const TOO_CLOSE = 0.1
/** A wind read this far (deg) from the weather model's is checked against the one across it. */
const ACROSS_MODEL = 60

const round1 = (x: number) => Math.round(x * 10) / 10

type Matrix = Float64Array[]
const matrix = (n: number, at: (i: number, j: number) => number = () => 0): Matrix =>
  Array.from({ length: n }, (_, i) => Float64Array.from({ length: n }, (_, j) => at(i, j)))

/** Turns a symmetric positive-definite matrix into its inverse, in place. */
function invert(m: Matrix): Matrix {
  const n = m.length
  for (let k = 0; k < n; k++) {
    const row = m[k]
    const p = 1 / row[k]
    row[k] = 1
    for (let j = 0; j < n; j++) row[j] *= p
    for (let i = 0; i < n; i++) {
      const f = m[i][k]
      if (i === k || f === 0) continue
      m[i][k] = 0
      for (let j = 0; j < n; j++) m[i][j] -= f * row[j]
    }
  }
  return m
}

/**
 * The rider's wind every five minutes, from the track alone, starting from a guess at the session's
 * wind (`guess`, deg). The course of a piece of steady sailing is the wind then, less the angle the
 * rider sails at then, on the side of their tack: by least squares, the winds and the angles that fit
 * all the pieces best. The angles may change more than the wind does, or a while of reaching back and
 * forth would pass for a shift. And a rider may sail one tack worse than the other, wider upwind and
 * less deep downwind, where a wind off to one side makes the tack wider upwind but deeper downwind.
 * Null when the track says too little.
 */
export function ownWind(tr: Track, foil: Uint8Array, legs: RawLeg[], turns: Turn[], guess: number): OwnWind | null {
  const { t, dist } = tr
  const start = t[0]
  const knots = Math.max(2, Math.ceil((t[t.length - 1] - start) / WIND_STEP_MS) + 1)
  const pieces = cutStretches(tr, legs, steadyForWind(tr, foil, legs, turns)).map(({ i0, i1, course }) => {
    const at = ((t[i0] + t[i1]) / 2 - start) / WIND_STEP_MS
    const k = Math.min(Math.floor(at), knots - 2)
    const seconds = (t[i1] - t[i0]) / 1000
    return { course, seconds, speed: (dist[i1] - dist[i0]) / seconds, k, f: at - k }
  })

  // To work out: at each knot the wind (off the guess), the angle upwind and the one off dead downwind,
  // in this order; and how much wider starboard is than port.
  const UP = knots
  const DOWN = 2 * knots
  const WIDER = 3 * knots
  const size = WIDER + 1
  const fading = (ms: number) => (i: number, j: number) => Math.exp((-Math.abs(i - j) * WIND_STEP_MS) / ms)
  const near = ({ sd, ms }: { sd: number; ms: number }) => {
    const stray = fading(ms)
    return invert(matrix(knots, (i, j) => SESSION_SD ** 2 + sd ** 2 * stray(i, j)))
  }
  const windPrior = near(WIND_STRAY)
  const anglePrior = near(ANGLE_STRAY)
  const around = matrix(knots, fading(AROUND_MS))
  const prior = matrix(size, (i, j) => {
    if (i === WIDER || j === WIDER) return i === j ? 1 / WORSE_TACK_SD ** 2 : 0
    if (Math.floor(i / knots) !== Math.floor(j / knots)) return 0
    return (i < UP ? windPrior : anglePrior)[i % knots][j % knots]
  })
  const usual = Array.from({ length: size }, (_, i) => (i === WIDER || i < UP ? 0 : i < DOWN ? ANGLE_UP : ANGLE_DOWN))
  const times = (m: Matrix, x: ArrayLike<number>) => m.map((row) => row.reduce((sum, a, j) => sum + a * x[j], 0))
  const priorSum = times(prior, usual)

  let wind = new Array<number>(knots).fill(0)
  let spread = prior
  // Which pieces are upwind or downwind, and on which tack, depends on the wind: over and over, until it settles.
  for (let round = 0; round < 20; round++) {
    const sides = pieces.map((p) => {
      const twa = norm180(guess + wind[p.k] + p.f * (wind[p.k + 1] - wind[p.k]) - p.course)
      const a = Math.abs(twa)
      const angle = a > UPWIND[0] && a < UPWIND[1] ? UP : a > DOWNWIND[0] && a < DOWNWIND[1] ? DOWN : null
      return { angle, side: twa > 0 ? 1 : -1, vmg: p.speed * Math.abs(Math.cos(twa * RAD)), weight: 0 }
    })
    for (const angle of [UP, DOWN]) {
      const there = pieces.map((p, n) => ({ ...p, ...sides[n], n })).filter((p) => p.angle === angle)
      const good = weightedPercentile(there.map((p): [number, number] => [p.vmg, p.seconds]), 0.9)
      for (const p of there) sides[p.n].weight = (p.seconds * Math.min(1, p.vmg / good) ** VMG_POWER) / ANGLE_NOISE
      // How much each tack counts around each knot.
      const [port, starboard] = [-1, 1].map((side) => {
        const at = new Float64Array(knots)
        for (const p of there) {
          if (p.side !== side) continue
          at[p.k] += sides[p.n].weight * (1 - p.f)
          at[p.k + 1] += sides[p.n].weight * p.f
        }
        return times(around, at)
      })
      for (const p of there) {
        const here = (x: number[]) => x[p.k] + p.f * (x[p.k + 1] - x[p.k])
        const [mine, other] = p.side < 0 ? [port, starboard] : [starboard, port]
        sides[p.n].weight *= Math.min(1, (ONE_TACK_MAX * here(other)) / here(mine))
      }
    }
    const sum = prior.map((row) => row.slice())
    const rhs = [...priorSum]
    pieces.forEach(({ course, k, f }, n) => {
      const { angle, side, weight } = sides[n]
      if (angle == null || !weight) return
      const down = angle === DOWN
      // The course off the guess (turned about, downwind), and what it is made of.
      const y = angDiff(guess, down ? course + 180 : course)
      const x = down ? side : -side
      const parts: [number, number][] = [
        [k, 1 - f],
        [k + 1, f],
        [angle + k, x * (1 - f)],
        [angle + k + 1, x * f],
        [WIDER, down ? 0.5 : -0.5],
      ]
      for (const [i, a] of parts) {
        rhs[i] += weight * a * y
        for (const [j, b] of parts) sum[i][j] += weight * a * b
      }
    })
    spread = invert(sum)
    const fit = times(spread, rhs)
    const moved = Math.max(...wind.map((x, k) => Math.abs(fit[k] - x)))
    // Going back and forth between two answers: halfway.
    wind = wind.map((x, k) => (round < 6 ? fit[k] : (x + fit[k]) / 2))
    if (moved < 0.05) break
  }
  const sd = wind.map((_, k) => Math.sqrt(spread[k][k]))
  if (Math.min(...sd) > MAX_SD) return null
  return {
    t: wind.map((_, k) => Math.round(start + k * WIND_STEP_MS)),
    dir: wind.map((x) => round1(norm360(guess + x))),
    sd: sd.map(round1),
  }
}

/** Position of time `t` among the knots: the knot at or before it and how far towards the next (0..1). */
function locate(ts: number[], t: number): [number, number] {
  const last = ts.length - 1
  if (t <= ts[0]) return [0, 0]
  if (t >= ts[last]) return [last, 0]
  let lo = 0
  let hi = last
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (ts[mid] <= t) lo = mid
    else hi = mid
  }
  return [lo, (t - ts[lo]) / (ts[lo + 1] - ts[lo])]
}

/** The wind at time `t`: on the curve when there is one, `dir` otherwise. */
export function windAtTime(dir: number, curve: WindCurve | null | undefined, t: number): number {
  if (!curve?.t.length) return dir
  const [j, f] = locate(curve.t, t)
  return f === 0 ? curve.dir[j] : norm360(curve.dir[j] + f * angDiff(curve.dir[j], curve.dir[j + 1]))
}

/**
 * Share of the steady sailing (by time) that wind `dir`, turning as `curve` says, puts closer to the
 * wind than a foil can hold a course: 0-7% on real tracks in the real wind, 13-54% in the one across it.
 */
function tooCloseShare(tr: Track, foil: Uint8Array, legs: RawLeg[], turns: Turn[], dir: number, curve: WindCurve | null): number {
  let close = 0
  let total = 0
  for (const { i0, i1, course } of cutStretches(tr, legs, steadyForWind(tr, foil, legs, turns))) {
    const seconds = (tr.t[i1] - tr.t[i0]) / 1000
    total += seconds
    if (Math.abs(norm180(windAtTime(dir, curve, (tr.t[i0] + tr.t[i1]) / 2) - course)) < NO_GO) close += seconds
  }
  return total ? close / total : 0
}

/**
 * Bearing away and heading up by 60-90° on one tack, halfway through the turn the board points across
 * the wind. When these outnumber the tacks and jibes, the turns give the axis across the real one
 * (a crew's real session on 4/12/2026: 156° for 71°). Such a wind puts much of the steady sailing closer to the wind than
 * a foil can sail, or is far from the weather model's: then the axis across is tried, and taken if it
 * fits far better, or as well with the model on its side. Null: the wind read stands.
 */
export function windAcross(
  tr: Track,
  foil: Uint8Array,
  legs: RawLeg[],
  turns: Turn[],
  dir: number,
  own: OwnWind | null,
  modelDir: number | null | undefined,
): { estimate: WindEstimate; dir: number; own: OwnWind | null } | null {
  const close = tooCloseShare(tr, foil, legs, turns, dir, own)
  const offModel = modelDir == null ? 0 : Math.abs(angDiff(dir, modelDir))
  if (close <= TOO_CLOSE && offModel <= ACROSS_MODEL) return null
  const estimate = estimateWind(tr, legs, turns, { modelDir, axis: dir + 90 })
  if (estimate.dir == null) return null
  const across = ownWind(tr, foil, legs, turns, estimate.dir)
  const acrossClose = tooCloseShare(tr, foil, legs, turns, estimate.dir, across)
  const fitsBetter = acrossClose < Math.min(TOO_CLOSE, close / 2)
  const modelSide = modelDir != null && offModel > ACROSS_MODEL && Math.abs(angDiff(estimate.dir, modelDir)) <= 45 && acrossClose <= close
  return fitsBetter || modelSide ? { estimate, dir: estimate.dir, own: across } : null
}

/** The wind at each of the times `t` (a track's), as `windAtTime`. */
export function windPerPoint(t: ArrayLike<number>, dir: number, curve: WindCurve | null | undefined): Float32Array {
  const out = new Float32Array(t.length)
  if (!curve?.t.length) return out.fill(dir)
  for (let i = 0; i < t.length; i++) out[i] = windAtTime(dir, curve, t[i])
  return out
}

/** The wind along a curve between two times: where it started and ended, and how far it went each way. */
export function curveSpan(curve: WindCurve, from: number, to: number): { first: number; last: number; lo: number; hi: number } {
  const first = windAtTime(0, curve, from)
  const last = windAtTime(0, curve, to)
  let lo = 0
  let hi = angDiff(first, last)
  if (hi < lo) [lo, hi] = [hi, lo]
  curve.t.forEach((at, k) => {
    if (at <= from || at >= to) return
    const off = angDiff(first, curve.dir[k])
    lo = Math.min(lo, off)
    hi = Math.max(hi, off)
  })
  return { first, last, lo: norm360(first + lo), hi: norm360(first + hi) }
}

/** The mean of a curve between two times (deg). */
export function curveMean(curve: WindCurve, from: number, to: number): number {
  const base = windAtTime(0, curve, from)
  const steps = Math.max(1, Math.ceil((to - from) / 30_000))
  let sum = 0
  for (let k = 0; k <= steps; k++) sum += angDiff(base, windAtTime(0, curve, from + ((to - from) * k) / steps))
  return norm360(base + sum / (steps + 1))
}

/** A session's wind at each of the times `t` of its track, as its summary keeps it: turning as its own does, around `dir`. */
export function keptWind(t: ArrayLike<number>, dir: number | null, own: OwnWind | null | undefined): Float32Array | null {
  if (dir == null) return null
  return windPerPoint(t, dir, own && t.length ? shiftCurve(own, angDiff(curveMean(own, t[0], t[t.length - 1]), dir)) : null)
}

export const shiftCurve = (curve: WindCurve, by: number): WindCurve => ({ t: curve.t, dir: curve.dir.map((d) => round1(norm360(d + by))) })

/**
 * One wind for riders on the same water: each rider's own wind, less their habit (how far their own
 * wind sits from everybody else's, which a single track cannot tell from the wind), averaged every five
 * minutes over the riders on the water then. The habits average out: the crew's wind sits at the
 * riders' mean. `ref` is the rider's own direction: another wind the other way round (180° out, a
 * guess the wrong way) is turned; one further than CREW_AGREE from it is left out. Null with nobody
 * else's wind to go by. `offset`: how far the rider's own wind sits from the crew's (deg).
 */
export function crewWind(
  own: OwnWind | null,
  others: OwnWind[],
  ref: number,
): { curve: WindCurve; offset: number | null; used: number[] } | null {
  const riders: { k: number; off: number[]; t: number[]; v: number[] }[] = []
  const take = (c: OwnWind, k: number) => {
    if (!c.t.length) return
    const turned = Math.abs(angDiff(ref, circularMean(c.dir).mean)) > 90
    const off = c.dir.map((d) => angDiff(ref, turned ? d + 180 : d))
    if (Math.abs(off.reduce((s, x) => s + x, 0) / off.length) > CREW_AGREE) return
    riders.push({ k, off, t: c.t, v: c.sd.map((sd) => sd * sd + HABIT_SD * HABIT_SD) })
  }
  if (own) take(own, -1)
  others.forEach(take)
  const used = riders.filter((r) => r.k >= 0).map((r) => r.k)
  if (!used.length) return null

  // Every five minutes (on the clock, so every rider's analysis uses the same moments), where each rider was.
  const from = Math.floor(Math.min(...riders.map((r) => r.t[0])) / WIND_STEP_MS) * WIND_STEP_MS
  const to = Math.ceil(Math.max(...riders.map((r) => r.t[r.t.length - 1])) / WIND_STEP_MS) * WIND_STEP_MS
  const grid: number[] = []
  for (let at = from; at <= to; at += WIND_STEP_MS) grid.push(at)
  const at = riders.map((r) =>
    grid.map((g) => {
      if (g < r.t[0] - WIND_STEP_MS / 2 || g > r.t[r.t.length - 1] + WIND_STEP_MS / 2) return null
      const [j, f] = locate(r.t, g)
      const pick = (x: number[]) => (f === 0 ? x[j] : x[j] + f * (x[j + 1] - x[j]))
      return { off: pick(r.off), w: 1 / pick(r.v) }
    }),
  )
  const level = riders.map(() => 0)
  let crew: (number | null)[] = []
  for (let round = 0; round < 12; round++) {
    crew = grid.map((_, j) => {
      let sw = 0
      let se = 0
      at.forEach((r, k) => {
        const x = r[j]
        if (!x) return
        sw += x.w
        se += x.w * (x.off - level[k])
      })
      return sw > 0 ? se / sw : null
    })
    at.forEach((r, k) => {
      let sw = 0
      let se = 0
      r.forEach((x, j) => {
        if (!x || crew[j] == null) return
        sw += x.w
        se += x.w * (x.off - crew[j]!)
      })
      level[k] = sw > 0 ? se / sw : 0
    })
    const mean = level.reduce((s, x) => s + x, 0) / level.length
    for (let k = 0; k < level.length; k++) level[k] -= mean
  }
  const curve: WindCurve = { t: [], dir: [] }
  crew.forEach((c, j) => {
    if (c == null) return
    curve.t.push(grid[j])
    curve.dir.push(round1(norm360(ref + c)))
  })
  const mine = riders.findIndex((r) => r.k < 0)
  return { curve, offset: mine >= 0 ? level[mine] : null, used }
}

/** What a session says of the wind: where it blew from, how sure that is and how it turned. */
export interface WindGuess {
  dir: number | null
  /** 0..1; set by hand, the surest. */
  weight: number
  own?: OwnWind | null
}

export const windGuess = (override: number | null | undefined, s: Pick<SessionSummary, 'windDir' | 'windConfidence' | 'windOwn'>): WindGuess => ({
  dir: override ?? s.windDir,
  weight: override != null ? 1 : s.windConfidence,
  own: s.windOwn,
})

/**
 * One wind for riders seen side by side from `from` to `to`, so that their numbers compare fairly:
 * when their winds agree (see sharedWind), the crew's, from their tracks and those of the `others` on
 * the water; between theirs when no track says more. Null when they disagree: each keeps their own.
 */
export function groupWind(riders: WindGuess[], others: OwnWind[], from: number, to: number): GroupWind | null {
  const dir = sharedWind(riders)
  if (dir == null) return null
  const crew = crewWind(null, [...riders.flatMap((r) => (r.own ? [r.own] : [])), ...others], dir)
  return crew ? { dir: curveMean(crew.curve, from, to), curve: crew.curve } : { dir, curve: null }
}
