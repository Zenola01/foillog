import { angDiff, circularMean, norm360 } from '../geo'
import type { GroupWind, OwnWind, SessionSummary, Track, WindCurve } from '../types'
import type { RawLeg, Turn } from './maneuvers'
import { indexAtTime, pointWeights, weightedPercentile } from './series'
import { sharedWind, steadyForWind, tackAngles } from './wind'

// The wind turns during a session, often by 10-20° in an hour. One direction for all of it reads as the
// rider sailing higher on one tack at the start and on the other at the end. The balance that refines the
// session's wind (balanceWind) is worked out again every five minutes, on a quarter of an hour around
// each moment: a rider's habits do not change from one quarter of an hour to the next, the wind does.

/** The wind: one direction (deg it blows from) for the whole session, or one per point when it turned. */
export type WindField = number | ArrayLike<number>

export const windOf = (wind: WindField, i: number): number => (typeof wind === 'number' ? wind : wind[i])

/** The stretch of the session each estimate is worked out on (ms)… */
const WINDOW_MS = 15 * 60_000
/** …one every this often (ms). */
export const WIND_STEP_MS = 5 * 60_000
/** Each of the four (upwind and downwind, on each tack) needs this much steady sailing (s) in a window. */
const WINDOW_MIN_SECONDS = 45
/** A window this far (deg) from the session's wind says more about the window than about the wind. */
const WINDOW_MAX_OFF = 35
/** How uncertain a median angle is (deg² per second of sailing behind it), as measured on real tracks. */
const ANGLE_NOISE = 1200
/** The estimates are smoothed over about this long (ms). */
const SMOOTH_MS = 5 * 60_000
/** How far (deg) the wind is expected to stray from the session's: a window with little sailing stays near it. */
const PRIOR_SD = 6
/** On their own, a session's wind counts as turning when it moved this much (deg); less is noise. */
export const TURN_MIN = 8
/** How much riders' habits move their own winds (deg): how much a crew's wind trusts each one. */
const HABIT_SD = 2
/** A rider's wind this far (deg) from the others is not the same wind: left out of the crew's. */
const CREW_AGREE = 30

const round1 = (x: number) => Math.round(x * 10) / 10

interface Settled {
  dir: number
  /** Starboard minus port upwind, less the same downwind, halved (deg): the rider's better tack. */
  habit: number | null
  /** How uncertain `dir` is (deg²). */
  v: number
}

/**
 * The wind balanced on points i0..i1 (see balanceWind). With all four (upwind and downwind, on each
 * tack) the rider's better tack cancels out; with upwind or downwind only it does not, and the
 * session's `habit` is taken off. Null without enough sailing, or with `allFour` and not all four.
 */
function settle(
  tr: Track,
  steady: Uint8Array,
  w: Float32Array,
  start: number,
  i0: number,
  i1: number,
  habit: number | null,
  allFour: boolean,
): Settled | null {
  let W = start
  let out: Settled | null = null
  for (let round = 0; round < 10; round++) {
    const { med, secs } = tackAngles(tr, steady, w, W, 70, 120, i0, i1)
    const [a, b, c, d] = med
    const up = secs[0] >= WINDOW_MIN_SECONDS && secs[1] >= WINDOW_MIN_SECONDS
    const down = secs[2] >= WINDOW_MIN_SECONDS && secs[3] >= WINDOW_MIN_SECONDS
    let off: number
    if (up && down) {
      off = (a - b + c - d) / 4
      out = { dir: W, habit: (a - b - (c - d)) / 2, v: (ANGLE_NOISE / 16) * secs.reduce((s, x) => s + 1 / x, 0) }
    } else if (!allFour && up && habit != null) {
      off = (a - b - habit) / 2
      out = { dir: W, habit: null, v: (ANGLE_NOISE / 4) * (1 / secs[0] + 1 / secs[1]) + 1 }
    } else if (!allFour && down && habit != null) {
      off = (c - d + habit) / 2
      out = { dir: W, habit: null, v: (ANGLE_NOISE / 4) * (1 / secs[2] + 1 / secs[3]) + 1 }
    } else return null
    W = norm360(W - off)
    if (Math.abs(angDiff(start, W)) > WINDOW_MAX_OFF) return null
    if (Math.abs(off) < 0.05) break
  }
  return out && { ...out, dir: W }
}

/**
 * The rider's wind every five minutes, from the track alone: balanced on the quarter of an hour around
 * each moment, then smoothed. `dir` is the session's wind, which each estimate starts from and which a
 * window with little sailing stays close to. Null when no window has enough sailing.
 */
export function ownWind(tr: Track, foil: Uint8Array, legs: RawLeg[], turns: Turn[], dir: number): OwnWind | null {
  const { t } = tr
  const n = t.length
  if (n < 2) return null
  const steady = steadyForWind(tr, foil, legs, turns)
  const w = pointWeights(tr)
  const windows: [number, number, number][] = []
  for (let s = t[0] - WINDOW_MS / 2; s + WINDOW_MS / 2 <= t[n - 1]; s += WIND_STEP_MS) {
    const i0 = s <= t[0] ? 0 : indexAtTime(t, s) + 1
    const i1 = indexAtTime(t, s + WINDOW_MS)
    windows.push([s + WINDOW_MS / 2, i0, i1])
  }
  // The rider's better tack, from the windows with all four: where upwind or downwind is missing it
  // would read as wind.
  const habits = windows.flatMap(([, i0, i1]) => {
    const e = settle(tr, steady, w, dir, i0, i1, null, true)
    return e?.habit != null ? [[e.habit, 1 / e.v] as [number, number]] : []
  })
  const habit = habits.length >= 2 ? weightedPercentile(habits, 0.5) : (settle(tr, steady, w, dir, 0, n - 1, null, true)?.habit ?? null)
  const raw = windows.flatMap(([at, i0, i1]) => {
    const e = settle(tr, steady, w, dir, i0, i1, habit, false)
    return e ? [{ t: at, off: angDiff(dir, e.dir), v: e.v }] : []
  })
  if (!raw.length) return null
  // Each estimate averaged with its neighbours, the more certain ones counting more.
  const smooth = raw.map((k) => {
    let sw = 1 / PRIOR_SD ** 2
    let se = 0
    for (const r of raw) {
      const kw = Math.exp(-0.5 * ((k.t - r.t) / SMOOTH_MS) ** 2) / r.v
      sw += kw
      se += kw * r.off
    }
    return { off: se / sw, sd: Math.sqrt(1 / sw) }
  })
  return {
    t: raw.map((k) => Math.round(k.t)),
    dir: smooth.map((k) => round1(norm360(dir + k.off))),
    sd: smooth.map((k) => round1(k.sd)),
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

/** How far the wind moved along a curve between two times (deg, from its lowest to its highest). */
export function curveRange(curve: WindCurve, from: number, to: number): number {
  const s = curveSpan(curve, from, to)
  return Math.abs(angDiff(s.lo, s.hi))
}

/** The mean of a curve between two times (deg). */
export function curveMean(curve: WindCurve, from: number, to: number): number {
  const base = windAtTime(0, curve, from)
  const steps = Math.max(1, Math.ceil((to - from) / 30_000))
  let sum = 0
  for (let k = 0; k <= steps; k++) sum += angDiff(base, windAtTime(0, curve, from + ((to - from) * k) / steps))
  return norm360(base + sum / (steps + 1))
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
  // Read from one track only, it counts as turning only past TURN_MIN, as on that session's page.
  if (!crew || (crew.used.length < 2 && curveRange(crew.curve, from, to) < TURN_MIN)) return { dir, curve: null }
  return { dir: curveMean(crew.curve, from, to), curve: crew.curve }
}
