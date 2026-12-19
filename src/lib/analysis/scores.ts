import { RAD } from '../geo'
import { bandOfSpeed } from '../polars'
import type { CoursePerf, Leg, Maneuver, SessionPerf, SessionSummary, Track, TurnPerf, WindBand } from '../types'
import { MS_TO_KN } from '../units'
import { legMade, legPool } from './bestLegs'
import { maneuverDetails } from './maneuverDetail'
import type { WindField } from './windShift'

// Scores from 1 to 100 for each part of a session, against what the wind allowed. As in a race, VMG
// counts above all. Upwind and downwind look at the legs sailed that way, less the worst third of the
// time on each tack (sailing around, waiting for friends): the average of the rest, its VMG, then the
// angle to the wind, so that at the same VMG closer and slower beats wider and faster (speed for
// itself counts for nothing). Tacks and jibes look at the VMG through the turn: the
// ground made towards the wind, or away from it, while turning. Each number is measured as a share
// of a top value; the score is the square root of that share, so that points get dearer the higher
// they are.

/**
 * Raised when what SessionPerf holds changes: sessions with an older one get analysed again. 7: the
 * wind of each moment, read from all the sailing. 8: downwind from 115°, the worst third left out.
 */
export const PERF_VERSION = 8

/**
 * Legs further off the wind than this (deg) are reaches for the upwind score. Downwind is downwind
 * as everywhere else (DOWNWIND_MIN): the worst third, left out, takes away the slow wide ones.
 */
const UPWIND_WITHIN = 60

/**
 * On each tack, the share of the time on a course the scores read: the legs with the best VMG. The
 * rest is mostly sailing around or waiting for friends (the user, 2026-12-19). On each tack by
 * itself, so that a weaker tack still counts for what it is.
 */
const SERIOUS_SHARE = 2 / 3

/**
 * With less sailing on a course, or fewer manoeuvres of a kind, there is nothing to score. A minute:
 * a session of reaches with a few real runs still gets a downwind score (one of 19/12/2026 had 70 s).
 */
export const MIN_COURSE_SECONDS = 60
export const MIN_TURNS = 3
/** What a course is compared with to say what VMG was lost on wants more: a short one can be luck. */
const ADVICE_SECONDS = 120
/** With fewer parts than this, an overall score would only repeat them. */
const MIN_PARTS_FOR_OVERALL = 2

/**
 * The top values in a medium wind, in knots and degrees (the angle off the wind upwind, off dead
 * downwind downwind). The VMG upwind and downwind was fitted again on 2026-12-19, downwind from 115°
 * and the worst third left out, on two real sessions with known scores, in the test file. The VMG
 * through the turns was set on a real session of 22/10/2026 so that its turns keep about the scores
 * they had when the lowest speed was scored instead (78 and 82).
 */
const FULL_MARKS = {
  up: { vmg: 15.1, angle: 39.9 },
  down: { vmg: 23, angle: 27.4 },
  tack: 8.2,
  jibe: 17.9,
}

/** On a course, VMG weighs this much; the angle to the wind the rest. */
const VMG_WEIGHT = 0.85

/**
 * How much of those top values each wind asks for, as the user set it (2026-12-19): a strong wind
 * asks no more than a medium one, a light one 5% less.
 */
const WIND_DEMAND: Record<WindBand, number> = { calm: 0.95, light: 0.95, medium: 1, strong: 1 }

/** Legs are most of the sailing, so they weigh more than the turns. */
const OVERALL_WEIGHT = { up: 0.3, down: 0.3, tack: 0.2, jibe: 0.2 }

const stored = (v: number) => Math.round(v * 100) / 100

/**
 * The averages over the best SERIOUS_SHARE of the time on `course` (by VMG, on each tack), the leg
 * at the edge counted for the part of it that fits; `seconds`: all the time on the course.
 */
function coursePerf(legs: Leg[], course: 'up' | 'down'): CoursePerf | null {
  const sailed = legPool(legs, course).filter((l) => course === 'down' || Math.abs(l.twa!) < UPWIND_WITHIN)
  let seconds = 0
  let kept = 0
  let vmg = 0
  let sog = 0
  let twa = 0
  for (const starboard of [true, false]) {
    const side = sailed.filter((l) => l.twa! > 0 === starboard).sort((a, b) => legMade(b, course) - legMade(a, course))
    const total = side.reduce((s, l) => s + l.duration, 0)
    seconds += total
    let left = total * SERIOUS_SHARE
    for (const l of side) {
      if (left <= 0) break
      const w = Math.min(l.duration, left)
      left -= w
      kept += w
      vmg += legMade(l, course) * w
      sog += (l.distance / l.duration) * w
      twa += Math.abs(l.twa!) * w
    }
  }
  return kept > 0 ? { vmg: stored(vmg / kept), sog: stored(sog / kept), twa: stored(twa / kept), seconds: Math.round(seconds) } : null
}

/**
 * The mean VMG through the turns of a kind, as the manoeuvres tab shows it. A fall made no ground,
 * and a turn that lost ground counts as one that made none: nothing scores below a fall.
 */
function turnPerf(maneuvers: Maneuver[], vmgs: (number | null)[], kind: Maneuver['kind']): TurnPerf | null {
  let n = 0
  let sum = 0
  maneuvers.forEach((m, k) => {
    if (m.kind !== kind) return
    n++
    sum += Math.max(0, vmgs[k] ?? 0)
  })
  return n ? { n, vmg: stored(sum / n) } : null
}

/** `wind`: the direction the wind blows from (one, or one per point), which the VMG through the turns is measured against. */
export function sessionPerf(legs: Leg[], maneuvers: Maneuver[], tr: Track, wind: WindField): SessionPerf {
  const vmgs = maneuverDetails(tr, maneuvers, wind).map((d) => d?.meanVmg ?? null)
  return {
    v: PERF_VERSION,
    up: coursePerf(legs, 'up'),
    down: coursePerf(legs, 'down'),
    tack: turnPerf(maneuvers, vmgs, 'tack'),
    jibe: turnPerf(maneuvers, vmgs, 'jibe'),
  }
}

/** Whether a stored summary still has to get what the scores need, or holds it in an older form. */
export const lacksPerf = (s: SessionSummary) => s.windDir != null && s.perf?.v !== PERF_VERSION

/** Whether a stored summary still has to get its own wind (see ownWind), or holds one read the older way. */
export const lacksOwnWind = (s: SessionSummary) => s.windOwn === undefined || lacksPerf(s)

/** On each course, the average of the session with the best average VMG among `sessions` sailed in `band`. */
export function bestCourses(
  sessions: { band: WindBand | null; perf?: SessionPerf | null }[],
  band: WindBand,
): Record<'up' | 'down', CoursePerf | null> {
  const best: Record<'up' | 'down', CoursePerf | null> = { up: null, down: null }
  for (const s of sessions) {
    if (s.band !== band || s.perf?.v !== PERF_VERSION) continue
    for (const c of ['up', 'down'] as const) {
      const p = s.perf[c]
      const top = best[c]
      if (p && p.seconds >= ADVICE_SECONDS && (!top || p.vmg > top.vmg)) best[c] = p
    }
  }
  return best
}

/** VMG a session must lose to the best one before the advice says what it lost it on. */
const ADVICE_LOSS = 0.03
/** Average angles to the wind closer than this (deg) are the same angle. */
const ADVICE_DEGREES = 3

/** What cost VMG on a course against the session with the best average VMG. */
export interface CourseAdvice {
  course: 'up' | 'down'
  /** The angle to the wind or the speed: whichever lost more. */
  lack: 'angle' | 'speed'
  mine: CoursePerf
  best: CoursePerf
  /** Steering 'up' towards the wind or 'away' from it would help; null when the angle was the same. */
  steer: 'up' | 'away' | null
}

/**
 * VMG is speed times the cosine of the angle to the wind (to dead downwind, downwind): against the
 * best session, the smaller of the two shares is what the VMG was lost on.
 */
export function courseAdvice(course: 'up' | 'down', mine: CoursePerf | null | undefined, best: CoursePerf | null): CourseAdvice | null {
  if (!mine || !best || mine.seconds < ADVICE_SECONDS || !(best.vmg > 0) || !(best.sog > 0)) return null
  if (mine.vmg > best.vmg * (1 - ADVICE_LOSS)) return null
  const along = (twa: number) => Math.abs(Math.cos(twa * RAD))
  const speed = mine.sog / best.sog
  const angle = along(mine.twa) / along(best.twa)
  // Degrees further from the wind upwind, or from dead downwind downwind, than the best session.
  const wider = course === 'up' ? mine.twa - best.twa : best.twa - mine.twa
  if (angle < speed) return wider >= ADVICE_DEGREES ? { course, lack: 'angle', mine, best, steer: course === 'up' ? 'up' : 'away' } : null
  if (speed > 1 - ADVICE_LOSS) return null
  // Slower and higher upwind, or deeper downwind: the angle the speed was given up for.
  const steer = wider > -ADVICE_DEGREES ? null : course === 'up' ? 'away' : 'up'
  return { course, lack: 'speed', mine, best, steer }
}

/** A key for what was worked out from a session, which an older form must not answer to. */
export const perfKey = (id: string, ...from: unknown[]) => [id, PERF_VERSION, ...from].join('|')

export interface SessionScores {
  /** Null when too few parts have a score. */
  overall: number | null
  up: number | null
  down: number | null
  tack: number | null
  jibe: number | null
}

/**
 * `windSpeed`: the mean wind the rider typed in (m/s); without it the session counts as a medium
 * wind. Null when there is nothing to score. The overall counts only the parts that have a score.
 */
export const sessionScores = (perf: SessionPerf | null | undefined, windSpeed: number | null | undefined) => scoresInBand(perf, bandOfSpeed(windSpeed))

/**
 * The wind riders on the water together are scored in: they all sailed in the same one, so the mean of
 * what they typed in. Each with their own, a rider who typed in a stronger wind would be asked for more
 * in the same conditions. Null when nobody typed one in.
 */
export function sharedWindSpeed(typed: (number | null | undefined)[]): number | null {
  const known = typed.filter((v): v is number => v != null && Number.isFinite(v))
  return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null
}

/** As `sessionScores`, from the band of the wind typed in (null: none typed in). */
export function scoresInBand(perf: SessionPerf | null | undefined, band: WindBand | null): SessionScores | null {
  if (perf?.v !== PERF_VERSION) return null
  const demand = WIND_DEMAND[band ?? 'medium']
  const shareOf = (ratio: number) => Math.max(0, Math.min(1, ratio / demand))
  const course = (p: CoursePerf | null, full: { vmg: number; angle: number }, angle: (twa: number) => number) =>
    p && p.seconds >= MIN_COURSE_SECONDS
      ? 100 * Math.sqrt(VMG_WEIGHT * shareOf((p.vmg * MS_TO_KN) / full.vmg) + (1 - VMG_WEIGHT) * shareOf(full.angle / angle(p.twa)))
      : null
  const turn = (p: TurnPerf | null, full: number) => (p && p.n >= MIN_TURNS ? 100 * Math.sqrt(shareOf((p.vmg * MS_TO_KN) / full)) : null)
  const parts = {
    up: course(perf.up, FULL_MARKS.up, (twa) => twa),
    down: course(perf.down, FULL_MARKS.down, (twa) => 180 - twa),
    tack: turn(perf.tack, FULL_MARKS.tack),
    jibe: turn(perf.jibe, FULL_MARKS.jibe),
  }
  let total = 0
  let weight = 0
  let count = 0
  for (const k of ['up', 'down', 'tack', 'jibe'] as const) {
    const v = parts[k]
    if (v == null) continue
    total += v * OVERALL_WEIGHT[k]
    weight += OVERALL_WEIGHT[k]
    count++
  }
  if (!count) return null
  const shown = (v: number | null) => (v == null ? null : Math.max(1, Math.round(v)))
  return {
    overall: count >= MIN_PARTS_FOR_OVERALL ? shown(total / weight) : null,
    up: shown(parts.up),
    down: shown(parts.down),
    tack: shown(parts.tack),
    jibe: shown(parts.jibe),
  }
}

/** A score's average is shown beside a session only over at least this many sessions with that score. */
export const MIN_SESSIONS_FOR_AVERAGE = 3

export type ScoreAverages = SessionScores & {
  /** How many sessions have a score at all. */
  sessions: number
}

/** The average of each score over the sessions that have it (rounded); null with too few of them. */
export function averageScores(all: (SessionScores | null)[]): ScoreAverages {
  const scored = all.filter((x): x is SessionScores => x != null)
  const avg = (k: keyof SessionScores) => {
    const xs = scored.flatMap((x) => x[k] ?? [])
    return xs.length >= MIN_SESSIONS_FOR_AVERAGE ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null
  }
  return { overall: avg('overall'), up: avg('up'), down: avg('down'), tack: avg('tack'), jibe: avg('jibe'), sessions: scored.length }
}

/** A trend that moves less than this (points) from the first session to the last is steady. */
export const STEADY_POINTS = 3

/**
 * The straight line that best fits the scores over time (least squares), as its values at the first
 * and the last session; null with fewer than three sessions, too few to tell a trend from chance.
 */
export function scoreTrend(points: { t: number; v: number }[]): { from: number; to: number } | null {
  if (points.length < 3) return null
  const t0 = points[0].t
  const xs = points.map((p) => (p.t - t0) / 86_400_000)
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length
  const my = points.reduce((a, p) => a + p.v, 0) / points.length
  let sxy = 0
  let sxx = 0
  points.forEach((p, k) => {
    sxy += (xs[k] - mx) * (p.v - my)
    sxx += (xs[k] - mx) ** 2
  })
  // All on the same day: no time for a trend.
  if (sxx === 0) return null
  const slope = sxy / sxx
  const at = (x: number) => my + slope * (x - mx)
  return { from: at(xs[0]), to: at(xs[xs.length - 1]) }
}
