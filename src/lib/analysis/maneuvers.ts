import { angDiff, circularMean, norm180, norm360 } from '../geo'
import type { Maneuver, Stop, Tack, Track } from '../types'
import { meanBetween, movingAverage, segmentIds } from './series'
import { windOf, type WindField } from './windShift'

const LEG_MIN_SPEED = 2.0 // m/s, about 4 kn
const LEG_HALF_WINDOW = 3000
const LEG_SPREAD = 20 // deg
const LEG_MIN_MS = 8000
const LEG_MERGE_MS = 3000
/** Longest transition between two legs read as one continuous turn (used for the wind estimate). */
export const TURN_MAX_MS = 45_000
/** Longest change of tack still counted as a manoeuvre: a fall and the water start can take two minutes. */
export const MANEUVER_MAX_MS = 150_000
/** Below this 3 s average speed (m/s) the rider is stopped: in the water or standing. */
const STOP_SPEED = 1.2

/** Seconds spent stopped between two indices (3 s average speed, so GPS jitter does not count as moving). */
function stoppedSeconds(t: Float64Array, s3: Float32Array, i0: number, i1: number): number {
  let secs = 0
  for (let i = i0 + 1; i <= i1; i++) if (s3[i] < STOP_SPEED) secs += (t[i] - t[i - 1]) / 1000
  return secs
}
const TURN_MIN_ANGLE = 60

/** A stretch on a steady course. */
export interface RawLeg {
  i0: number
  i1: number
  course: number
}

/** The transition between two consecutive legs. */
export interface Turn {
  leg: number
  i0: number
  i1: number
  /** Signed course change (deg), positive = turned clockwise (to starboard). */
  delta: number
  /** Course halfway through the turn: head to wind for a tack, dead downwind for a jibe. */
  apex: number
}

export function findLegs(tr: Track): RawLeg[] {
  const { t, crs, spd, gap } = tr
  const n = t.length
  const seg = segmentIds(gap)
  const stable = new Uint8Array(n)
  let lo = 0
  let hi = 0
  for (let i = 0; i < n; i++) {
    while (t[lo] < t[i] - LEG_HALF_WINDOW || seg[lo] !== seg[i]) lo++
    if (hi < i) hi = i
    while (hi + 1 < n && t[hi + 1] <= t[i] + LEG_HALF_WINDOW && seg[hi + 1] === seg[i]) hi++
    if (spd[i] < LEG_MIN_SPEED) continue
    let ok = true
    for (let k = lo; k <= hi; k++) {
      if (spd[k] < LEG_MIN_SPEED * 0.75 || Math.abs(angDiff(crs[i], crs[k])) > LEG_SPREAD) {
        ok = false
        break
      }
    }
    if (ok) stable[i] = 1
  }

  const runs: RawLeg[] = []
  let s = -1
  for (let i = 0; i <= n; i++) {
    const inRun = i < n && stable[i] === 1 && (s < 0 || seg[i] === seg[s])
    if (inRun) {
      if (s < 0) s = i
      continue
    }
    if (s >= 0) runs.push({ i0: s, i1: i - 1, course: circularMean(crs, undefined, s, i - 1).mean })
    s = i < n && stable[i] === 1 ? i : -1
  }

  // Join runs split by a brief wobble on the same course, then drop the short ones.
  const merged: RawLeg[] = []
  for (const r of runs) {
    const last = merged[merged.length - 1]
    if (
      last &&
      seg[last.i1] === seg[r.i0] &&
      t[r.i0] - t[last.i1] <= LEG_MERGE_MS &&
      Math.abs(angDiff(last.course, r.course)) <= LEG_SPREAD
    ) {
      last.i1 = r.i1
      last.course = circularMean(crs, undefined, last.i0, last.i1).mean
    } else merged.push({ ...r })
  }
  return merged.filter((l) => t[l.i1] - t[l.i0] >= LEG_MIN_MS)
}

function transitionOk(tr: Track, a: RawLeg, b: RawLeg): boolean {
  if (tr.t[b.i0] - tr.t[a.i1] > TURN_MAX_MS) return false
  for (let i = a.i1 + 1; i <= b.i0; i++) if (tr.gap[i]) return false
  return true
}

export function findTurns(tr: Track, legs: RawLeg[]): Turn[] {
  const { crs, spd } = tr
  const s3 = movingAverage(tr, spd, 1500)
  const turns: Turn[] = []
  for (let k = 0; k + 1 < legs.length; k++) {
    const a = legs[k]
    const b = legs[k + 1]
    if (!transitionOk(tr, a, b)) continue
    // After a fall the board's heading while getting going again says nothing about the turn.
    if (stoppedSeconds(tr.t, s3, a.i1, b.i0) >= 3) continue
    const short = angDiff(a.course, b.course)
    // Which way did the rider actually turn? Follow the course through the transition.
    let integ = 0
    let used = 0
    let prev = a.course
    for (let i = a.i1; i <= b.i0; i++) {
      if (spd[i] < 1) continue
      integ += angDiff(prev, crs[i])
      prev = crs[i]
      used++
    }
    integ += angDiff(prev, b.course)
    let delta = short
    if (used >= 2) {
      const long = short > 0 ? short - 360 : short + 360
      if (Math.abs(integ - long) < Math.abs(integ - short)) delta = long
    }
    if (Math.abs(delta) < TURN_MIN_ANGLE) continue
    turns.push({ leg: k, i0: a.i1, i1: b.i0, delta, apex: norm360(a.course + delta / 2) })
  }
  return turns
}

/** Starboard when the wind comes over the right side. Near dead up/downwind the tack is undefined. */
export function tackOf(windDir: number, course: number): Tack | null {
  const twa = norm180(windDir - course)
  if (Math.abs(twa) < 12 || Math.abs(twa) > 168) return null
  return twa > 0 ? 'S' : 'P'
}

/** True when sweeping `delta` degrees from `from` passes through direction `x`. */
function inArc(from: number, delta: number, x: number): boolean {
  const u = norm360((x - from) * Math.sign(delta))
  return u <= Math.abs(delta)
}

/** What a session's changes of tack turn out to be. */
export interface FoundManeuvers {
  maneuvers: Maneuver[]
  /**
   * Falls on a straight course after which the rider set off on the other tack: they changed tack in
   * the water, without trying a tack or a jibe, so they count among the falls and not the manoeuvres.
   */
  falls: Stop[]
}

/**
 * A manoeuvre is a change of tack between two legs; it is a tack if the bow passed through the wind.
 * `wind`: one direction, or one per point when it turned (each manoeuvre is judged on the wind then).
 */
export function findManeuvers(tr: Track, legs: RawLeg[], turns: Turn[], foil: Uint8Array, wind: WindField): FoundManeuvers {
  const { t, spd } = tr
  const s3 = movingAverage(tr, spd, 1500)
  const byLeg = new Map(turns.map((x) => [x.leg, x]))
  const out: Maneuver[] = []
  const falls: Stop[] = []
  // What was looked at already, so that the next passes do not find it again. Of a good manoeuvre only
  // the passage: with no straight leg in between, others can follow a few seconds later.
  const taken: [number, number][] = []
  const dropped: [number, number][] = []
  const keep = (m: Maneuver) => {
    out.push(m)
    const at = crossing(tr, s3, wind, m.i0, m.i1 + 1)?.at ?? m.at
    taken.push(m.fell ? [m.i0, m.i1] : [at, at])
  }
  const add = (i0: number, i1: number, kind: Maneuver['kind'], from: Tack, to: Tack) => {
    const m = measure(tr, s3, foil, wind, i0, i1, kind, from, to)
    if (m && 'kind' in m) return keep(m)
    dropped.push([i0, i1])
    if (m) falls.push(m)
  }
  for (let k = 0; k + 1 < legs.length; k++) {
    const a = legs[k]
    const b = legs[k + 1]
    // Gaps are allowed here: a watch under water during a fall loses the GPS.
    if (t[b.i0] - t[a.i1] > MANEUVER_MAX_MS) continue
    const windDir = windOf(wind, a.i1)
    const from = tackOf(windDir, a.course)
    const to = tackOf(windDir, b.course)
    if (!from || !to || from === to) continue

    const turn = byLeg.get(k)
    const meanTwa = (Math.abs(norm180(windDir - a.course)) + Math.abs(norm180(windDir - b.course))) / 2
    let kind: Maneuver['kind']
    if (turn) {
      const up = inArc(a.course, turn.delta, windDir)
      const down = inArc(a.course, turn.delta, windDir + 180)
      kind = up && !down ? 'tack' : down && !up ? 'jibe' : Math.abs(angDiff(turn.apex, windDir)) < 90 ? 'tack' : 'jibe'
    } else kind = meanTwa < 90 ? 'tack' : 'jibe'
    add(a.i1, b.i0, kind, from, to)
  }

  // Second pass, point by point: changes of tack with no straight leg on one side (two jibes a few
  // seconds apart, the first turn of the session) never show up between legs.
  const among = (c: TackChange, windows: [number, number][]) => windows.some(([i0, i1]) => i0 - 3 <= c.i1 && c.i0 <= i1 + 3)
  for (const c of tackChanges(tr, s3, wind)) {
    if (among(c, taken) || among(c, dropped)) continue
    add(c.i0, c.i1, c.through, c.from, c.to)
  }
  // Third pass: through the wind or dead downwind, in the water, and off again on the old tack. No
  // change of tack, so the passes above miss it, but it is a tack or a jibe that failed.
  for (const c of failedPassages(tr, s3, foil, wind)) {
    if (among(c, taken) || among(c, dropped)) continue
    add(c.i0, c.i1, c.through, c.from, c.to)
  }
  // Fourth pass: in the water while still turning, before getting through. A manoeuvre that failed,
  // whatever tack the rider set off on afterwards, and even if the session ended there.
  for (const c of cutShort(tr, s3, foil, wind)) {
    if (among(c, taken)) continue
    const m = measure(tr, s3, foil, wind, c.i0, c.i1, c.through, c.from, c.to)
    if (m && 'kind' in m && m.fell) keep(m)
  }
  out.sort((x, y) => x.i0 - y.i0)
  // A failed manoeuvre takes in the fall that ended it: nothing else found in it counts.
  const kept: Maneuver[] = []
  for (const m of out) {
    const prev = kept[kept.length - 1]
    if (prev?.fell && m.i0 <= prev.i1) continue
    kept.push(m)
  }
  const failed = kept.filter((m) => m.fell)
  return { maneuvers: kept, falls: falls.filter((f) => !failed.some((m) => f.i0 <= m.i1 && m.i0 <= f.i1)) }
}

/** A crash rather than a turn: this share of the speed lost within a second. */
const CRASH_LOSS = 0.3
/**
 * A fall before getting through the wind (or dead downwind) still counts as that manoeuvre when the
 * rider had already turned this much towards it (deg)…
 */
const TRY_TURN = 15
/** …and come this close to it (deg). */
const TRY_WITHIN = 40
/**
 * When nothing else says it was a manoeuvre (the rider set off again on the same tack, or not at all),
 * the turn itself has to: this much towards it (deg)…
 */
const SWING = 30
/**
 * …within this long (ms). Real tacks and jibes take one to two seconds for it, on the sessions this was
 * set on (2026-12-30); heading up to stop took over three.
 */
const SWING_MS = 3000
/** This close to the wind (deg) nobody sails: the rider was tacking, however slowly. */
const NO_SAIL = 20
/** The last moments before the speed went, where the turn is read (ms). */
const LAST_MOMENTS_MS = 1500
/** The speed goes at most this long before the rider comes off the foil (ms). */
const CRASH_BACK_MS = 6000
/** Sailing on for this long after crossing over (ms), the manoeuvre is over. */
const SETTLE_MS = 8000
/**
 * Off the foil or in the water within this long (ms) of crossing over, the manoeuvre failed: the rider
 * came out of it but could not stay up…
 */
const HOLD_MS = 15_000
/** …unless they were back to this share of the speed they turned in with… */
const BACK_SHARE = 0.9
/** …for this long (ms): then a fall is another matter. */
const BACK_MS = 3000
/** Down to this share of the speed they turned in with, the rider is still getting out of the manoeuvre… */
const LOST_SHARE = 0.5
/** …until they pick up this much (m/s)… */
const PICK_UP = 1
/** …for this long at most (ms). */
const SLOW_HOLD_MS = 30_000
/** Off the foil and stopping within this long (ms), without getting back on it, is a fall. */
const OFF_MS = 20_000
/** Going into a turn, the rider is at least this share of the speed of a moment before. */
const TURN_SPEED_SHARE = 0.75
/** The turn into a passage is looked for this far back (ms). */
const TURN_BACK_MS = 12_000
/** Before a passage, or a fall, the track must have no holes for this long (ms). */
const SEEN_MS = 8000

/** Where the rider stopped sailing between i0 and i1: stopped, lost the GPS or crashed; i1 + 1 if never. */
function sailedUntil(tr: Track, s3: Float32Array, i0: number, i1: number): number {
  const { t, spd, gap } = tr
  let back = i0
  for (let i = i0 + 1; i <= i1; i++) {
    if (gap[i] || s3[i] < STOP_SPEED) return i
    while (back + 1 < i && t[back + 1] <= t[i] - 1000) back++
    if (spd[i] < (1 - CRASH_LOSS) * spd[back]) return i
  }
  return i1 + 1
}

/** Where the rider stopped (or lost the GPS) between i0 and i1; i1 + 1 if never. */
function stoppedAt(tr: Track, s3: Float32Array, i0: number, i1: number): number {
  for (let i = i0 + 1; i <= i1; i++) if (tr.gap[i] || s3[i] < STOP_SPEED) return i
  return i1 + 1
}

/**
 * Where the course crossed from one tack to the other, before `end` and while moving: through the wind
 * (a tack) or through dead downwind (a jibe). Null if it only turned round in the water.
 */
function crossing(tr: Track, s3: Float32Array, wind: WindField, i0: number, end: number): { at: number; kind: Maneuver['kind'] } | null {
  let prev = NaN
  for (let i = i0; i < end; i++) {
    if (s3[i] < STOP_SPEED) continue
    const twa = norm180(windOf(wind, i) - tr.crs[i])
    if (!Number.isNaN(prev) && twa !== 0 && Math.sign(twa) !== Math.sign(prev)) {
      return { at: i, kind: Math.abs(twa) + Math.abs(prev) < 180 ? 'tack' : 'jibe' }
    }
    prev = twa
  }
  return null
}

/** Where the course started turning into the passage at `at` (its first point on the new side). */
function turnStart(tr: Track, windDir: number, at: number, kind: Maneuver['kind']): number {
  const { t, crs, gap } = tr
  const target = kind === 'tack' ? windDir : windDir + 180
  const off = (i: number) => Math.abs(angDiff(crs[i], target))
  let k = at - 1
  let steady = 0
  while (k > 0 && !gap[k] && t[at] - t[k - 1] <= TURN_BACK_MS) {
    const d = off(k - 1) - off(k)
    // Turning the other way just before: the turn into the passage starts here.
    if (d <= -3) break
    // Two points on the same course: the course before the turn.
    if (d < 2) {
      if (++steady >= 2) return k + 1
    } else steady = 0
    k--
  }
  return Math.max(0, k)
}

/** Whether the track has no hole in the moments before i: across one, nobody knows what happened. */
function seenBefore(tr: Track, i: number): boolean {
  const { t, gap } = tr
  for (let k = i; k >= 0 && t[i] - t[k] <= SEEN_MS; k--) if (gap[k] || (k > 0 && t[k] - t[k - 1] > 3000)) return false
  return true
}

interface Passage {
  at: number
  kind: Maneuver['kind']
  /** Where the course started turning into it. */
  start: number
  /** The speed going into the turn (m/s). */
  entry: number
}

/**
 * The first passage through the wind or dead downwind between i0 and `end` that the rider turned into
 * on the foil and went through at speed. After a crash the board turns round too, but at a crawl.
 */
function passage(tr: Track, s3: Float32Array, foil: Uint8Array, wind: WindField, i0: number, end: number): Passage | null {
  const { t, spd } = tr
  let from = i0
  for (;;) {
    const c = crossing(tr, s3, wind, from, end)
    if (!c) return null
    from = c.at
    if (spd[c.at] < SAILING_SPEED) continue
    // How fast the rider went into it.
    let entry = 0
    for (let k = c.at; k >= 0 && t[c.at] - t[k] <= SEEN_MS; k--) entry = Math.max(entry, s3[k])
    if (!seenBefore(tr, c.at) || entry < SAILING_SPEED) continue
    // On the foil going into the turn, at about the speed of its start.
    let hi = c.at - 1
    while (hi > 0 && t[c.at] - t[hi - 1] <= 4000 && s3[hi] < TURN_SPEED_SHARE * entry) hi--
    if (hi < 0 || s3[hi] < TURN_SPEED_SHARE * entry || !foil[hi]) continue
    return { ...c, start: turnStart(tr, windOf(wind, c.at), c.at, c.kind), entry }
  }
}

/**
 * In the water at i: stopped for a few seconds (a moment that slow is the board touching down), or
 * with the GPS lost, as a watch does under water, and not on the foil when it comes back.
 */
function inWater(tr: Track, s3: Float32Array, foil: Uint8Array, i: number): boolean {
  const { t, gap } = tr
  if (gap[i]) return !foil[i]
  let j = i - 1
  while (j + 1 < t.length && (j < i || !gap[j + 1]) && s3[j + 1] < STOP_SPEED) j++
  return j >= i && t[j] - t[i] >= 2000
}

/**
 * How the rider came out of a passage: null when back up to speed on the foil (or still on it after
 * HOLD_MS, later if they lost half of the speed and never picked up); otherwise where they came off the
 * foil and, if they then stopped before getting back on it, where they went in the water.
 */
function afterPassage(tr: Track, s3: Float32Array, foil: Uint8Array, wind: WindField, p: Passage): { off: number; stop: number | null } | null {
  const { t, crs, gap } = tr
  const side = Math.sign(norm180(windOf(wind, p.at) - crs[p.at]))
  let off = -1
  let fast = -1
  let slowest = Infinity
  let pickedUp = false
  for (let i = p.at; i < t.length; i++) {
    // With the GPS lost under water, the fall came just after the last point: the hole can last longer
    // than the time allowed.
    const now = gap[i] ? t[i - 1] + 1 : t[i]
    const hold = !pickedUp && slowest < LOST_SHARE * p.entry ? SLOW_HOLD_MS : HOLD_MS
    if (off < 0 ? now - t[p.at] > hold : now - t[off] > OFF_MS) break
    if (inWater(tr, s3, foil, i)) return { off: off >= 0 ? off : i, stop: i }
    if (gap[i]) break
    slowest = Math.min(slowest, s3[i])
    if (s3[i] >= slowest + PICK_UP) pickedUp = true
    if (off >= 0) {
      // Back on the foil after touching down: going again.
      if (foil[i]) break
      continue
    }
    // Clearly back on the old tack and sailing: the next manoeuvre, not the end of this one.
    const twa = norm180(windOf(wind, i) - crs[i])
    const clear = Math.abs(twa) >= CLEAR_MIN && Math.abs(twa) <= CLEAR_MAX
    if (t[i] - t[p.at] >= 3000 && clear && Math.sign(twa) === -side && s3[i] >= SAILING_SPEED) break
    if (!foil[i]) off = i
    if (s3[i] >= BACK_SHARE * p.entry) {
      if (fast < 0) fast = i
      if (t[i] - t[fast] >= BACK_MS) break
    } else fast = -1
  }
  return off >= 0 ? { off, stop: null } : null
}

/** The last point of a stop from i, across short GPS gaps (a watch under water). */
function backUp(tr: Track, s3: Float32Array, i: number): number {
  const { t } = tr
  let end = i
  while (end + 1 < t.length && s3[end + 1] < STOP_SPEED && t[end + 1] - t[end] <= 60_000) end++
  return end
}

/** The manoeuvre a fall cut short: towards dead downwind a jibe, towards the wind a tack; null if neither. */
function attempt(tr: Track, wind: WindField, i0: number, end: number): Maneuver['kind'] | null {
  const start = Math.abs(norm180(windOf(wind, i0) - tr.crs[i0]))
  let up = start
  let down = 180 - start
  for (let i = i0; i < end; i++) {
    const x = Math.abs(norm180(windOf(wind, i) - tr.crs[i]))
    up = Math.min(up, x)
    down = Math.min(down, 180 - x)
  }
  const jibe = 180 - start - down >= TRY_TURN && down <= TRY_WITHIN
  const tack = start - up >= TRY_TURN && up <= TRY_WITHIN
  return jibe === tack ? null : jibe ? 'jibe' : 'tack'
}

/**
 * Metrics of a manoeuvre between i0 and i1, shared by all the ways of finding it. Null when it started
 * off the foil (sailing slowly after a fall, or getting going), and a stop when the rider fell without
 * having started to turn.
 */
function measure(
  tr: Track,
  s3: Float32Array,
  foil: Uint8Array,
  wind: WindField,
  i0: number,
  i1: number,
  kind: Maneuver['kind'],
  from: Tack,
  to: Tack,
): Maneuver | Stop | null {
  const { t, spd, crs } = tr
  const wentIn = (a: number, b: number) => {
    for (let i = a + 1; i <= b; i++) if (tr.gap[i]) return true
    // A stop (or a GPS gap) means the rider went in the water.
    return stoppedSeconds(t, s3, a, b) >= 3
  }
  const crash = sailedUntil(tr, s3, i0, i1)
  const fall = (): Stop => ({ i0: Math.min(crash, i1), i1, duration: stoppedSeconds(t, s3, i0, i1) })
  // Not a foiling manoeuvre. A fall in it still counts, as a fall.
  if (!foil[i0]) return wentIn(i0, i1) ? fall() : null
  // Which manoeuvre it was: where the course crossed over, turned into on the foil.
  const p = passage(tr, s3, foil, wind, i0, stoppedAt(tr, s3, i0, i1))
  let fell: boolean
  let touched = false
  if (p) {
    kind = p.kind
    // A long run-up (a touchdown, some wobbling on the old tack) is not part of the manoeuvre: it
    // starts a couple of seconds before the turn.
    if (t[p.start] - t[i0] > 4000) while (i0 < p.start && t[p.start] - t[i0 + 1] >= 2000) i0++
    const out = afterPassage(tr, s3, foil, wind, p)
    fell = out?.stop != null
    if (out?.stop != null) {
      // In the water before getting going again: the manoeuvre failed, and the fall is part of it.
      i1 = backUp(tr, s3, out.stop)
    } else {
      // Sailing on for a few seconds on the new tack, the manoeuvre was over: a fall after getting
      // back up to speed is another matter.
      let cut = p.at
      while (cut < i1 && t[cut + 1] - t[p.at] <= SETTLE_MS) cut++
      if (cut < stoppedAt(tr, s3, i0, i1)) i1 = cut
      // Off the foil before getting back up to speed: touched.
      touched = out != null
    }
  } else {
    fell = wentIn(i0, i1)
    if (fell) {
      // Turned round in the water: the manoeuvre it was going to be, if the rider had started turning.
      const tried = attempt(tr, wind, i0, crash) ?? turningInto(tr, wind, crash)?.kind
      if (!tried) return fall()
      kind = tried
    } else {
      const crossed = crossing(tr, s3, wind, i0, i1 + 1)
      if (crossed) {
        kind = crossed.kind
        let cut = crossed.at
        while (cut < i1 && t[cut + 1] - t[crossed.at] <= SETTLE_MS) cut++
        i1 = cut
      }
    }
  }

  let minSpeed = Infinity
  let minAt = i0
  let foiled = !touched
  let at = Math.round((i0 + i1) / 2)
  let bestApex = Infinity
  for (let i = i0; i <= i1; i++) {
    const target = kind === 'tack' ? windOf(wind, i) : windOf(wind, i) + 180
    if (spd[i] < minSpeed) {
      minSpeed = spd[i]
      minAt = i
    }
    if (!foil[i]) foiled = false
    const d = Math.abs(angDiff(crs[i], target))
    if (d < bestApex) {
      bestApex = d
      at = i
    }
  }
  return {
    kind,
    from,
    to,
    i0,
    i1,
    at: fell ? minAt : at,
    duration: (t[i1] - t[i0]) / 1000,
    entrySpeed: meanBetween(t, spd, t[i0] - 3000, t[i0], i0),
    minSpeed,
    exitSpeed: meanBetween(t, spd, t[i1], t[i1] + 3000, i1),
    foiled: foiled && !fell,
    fell,
  }
}

/**
 * Passages through the wind or dead downwind, turned into on the foil from a clear tack, that ended in
 * the water before the rider got going again (in a window from the turn to sailing again).
 */
function failedPassages(tr: Track, s3: Float32Array, foil: Uint8Array, wind: WindField): TackChange[] {
  const { t, crs } = tr
  const n = t.length
  const out: TackChange[] = []
  let from = 0
  for (;;) {
    const p = passage(tr, s3, foil, wind, from, n)
    if (!p) break
    from = p.at
    const before = norm180(windOf(wind, p.start) - crs[p.start])
    if (Math.abs(before) < CLEAR_MIN || Math.abs(before) > CLEAR_MAX) continue
    const stop = afterPassage(tr, s3, foil, wind, p)?.stop
    if (stop == null) continue
    const end = backUp(tr, s3, stop)
    const side: Tack = before > 0 ? 'S' : 'P'
    out.push({ i0: p.start, i1: end, from: side, to: side === 'S' ? 'P' : 'S', through: p.kind })
    from = end
  }
  return out
}

/**
 * The manoeuvre the rider was turning into when they fell at `crash`, from the course alone: swinging
 * towards the wind (a tack) or dead downwind (a jibe) as quickly as a real one does. Null for a fall on
 * a straight course, or heading up slowly to stop.
 */
function turningInto(tr: Track, wind: WindField, crash: number): { kind: Maneuver['kind']; start: number } | null {
  const { t, crs } = tr
  const last = crash - 1
  if (last < 0 || !seenBefore(tr, last)) return null
  for (const kind of ['tack', 'jibe'] as const) {
    const off = (i: number) => {
      const x = Math.abs(norm180(windOf(wind, i) - crs[i]))
      return kind === 'tack' ? x : 180 - x
    }
    let near = last
    for (let i = last; i > 0 && t[last] - t[i - 1] <= LAST_MOMENTS_MS; i--) if (off(i - 1) < off(near)) near = i - 1
    if (off(near) > TRY_WITHIN) continue
    let i = near
    while (i > 0 && t[near] - t[i - 1] <= SWING_MS && off(i) - off(near) < SWING) i--
    if (off(i) - off(near) >= SWING || (kind === 'tack' && off(near) <= NO_SAIL)) {
      // From where the course was swinging: at the very end it may already have stopped.
      return { kind, start: turnStart(tr, windOf(wind, near), i + 1, kind) }
    }
  }
  return null
}

/**
 * Falls while turning into a tack or a jibe, before getting through it (in a window from the turn to
 * the end of the stop), one for each time the rider came off the foil and went in the water.
 */
function cutShort(tr: Track, s3: Float32Array, foil: Uint8Array, wind: WindField): TackChange[] {
  const { t, crs, gap } = tr
  const n = t.length
  const out: TackChange[] = []
  for (let e = 0; e + 1 < n; e++) {
    if (!foil[e] || foil[e + 1]) continue
    let stop = e + 1
    while (stop < n && !foil[stop] && !inWater(tr, s3, foil, stop) && t[stop] - t[e] <= OFF_MS) stop++
    if (stop >= n || !inWater(tr, s3, foil, stop)) continue
    let from = e
    while (from > 0 && !gap[from] && t[e] - t[from - 1] <= CRASH_BACK_MS) from--
    const tried = turningInto(tr, wind, sailedUntil(tr, s3, from, stop))
    if (!tried) continue
    const side: Tack = norm180(windOf(wind, tried.start) - crs[tried.start]) > 0 ? 'S' : 'P'
    out.push({ i0: tried.start, i1: backUp(tr, s3, stop), from: side, to: side === 'S' ? 'P' : 'S', through: tried.kind })
  }
  return out
}

/** Wind angles counted as clearly on one tack (deg): away from head to wind and dead downwind. */
const CLEAR_MIN = 15
const CLEAR_MAX = 165
/** Seconds on the new tack before a change counts. */
const SETTLE_S = 5
/** Sailing speed (3 s average, m/s, about 6 kn): slower, the rider may be swimming or walking the board out. */
const SAILING_SPEED = 3

interface TackChange {
  i0: number
  i1: number
  from: Tack
  to: Tack
  through: Maneuver['kind']
}

/**
 * Changes of tack followed point by point: a change counts once the rider has been clearly on the
 * other tack, at sailing speed, for 5 s. The window is then widened to the whole turn, as long as the course keeps
 * turning the same way.
 */
function tackChanges(tr: Track, s3: Float32Array, wind: WindField): TackChange[] {
  const { t, crs } = tr
  const n = t.length
  const twa = new Float32Array(n)
  const side = new Int8Array(n)
  for (let i = 0; i < n; i++) {
    twa[i] = norm180(windOf(wind, i) - crs[i])
    const x = Math.abs(twa[i])
    if (s3[i] >= SAILING_SPEED && x >= CLEAR_MIN && x <= CLEAR_MAX) side[i] = twa[i] > 0 ? 1 : -1
  }
  const out: TackChange[] = []
  let cur = 0
  let lastCur = -1
  let cand = -1
  let candPrev = -1
  let candSecs = 0
  for (let i = 0; i < n; i++) {
    const sd = side[i]
    if (sd === 0) continue
    if (sd === cur) {
      lastCur = i
      cand = -1
      continue
    }
    if (cand < 0 || side[cand] !== sd) {
      cand = i
      candPrev = i
      candSecs = 0
      continue
    }
    candSecs += (t[i] - t[candPrev]) / 1000
    candPrev = i
    if (candSecs < SETTLE_S) continue
    if (cur !== 0 && t[cand] - t[lastCur] <= MANEUVER_MAX_MS) {
      const a = lastCur
      const b = cand
      // Which way it crossed: through head to wind (small angles) or through dead downwind.
      let through: Maneuver['kind'] = 'jibe'
      let flipped = false
      let prev = NaN
      let turned = 0
      let prevCrs = crs[a]
      for (let k = a; k <= b; k++) {
        if (s3[k] < STOP_SPEED) continue
        turned += angDiff(prevCrs, crs[k])
        prevCrs = crs[k]
        if (!flipped && !Number.isNaN(prev) && twa[k] !== 0 && Math.sign(twa[k]) !== Math.sign(prev)) {
          through = Math.abs(twa[k]) + Math.abs(prev) < 180 ? 'tack' : 'jibe'
          flipped = true
        }
        prev = twa[k]
      }
      const dir = Math.sign(turned) || 1
      out.push({
        i0: widen(tr, a, dir, -1),
        i1: widen(tr, b, dir, 1),
        from: cur > 0 ? 'S' : 'P',
        to: sd > 0 ? 'S' : 'P',
        through,
      })
    }
    cur = sd
    lastCur = i
    cand = -1
  }
  return out
}

/** Moves from index i in `step` direction while the course keeps turning in `dir` (≥ 2°/s), up to 10 s. */
function widen(tr: Track, i: number, dir: number, step: -1 | 1): number {
  const { t, crs, gap } = tr
  let k = i
  for (;;) {
    const nk = k + step
    if (nk < 0 || nk >= t.length || Math.abs(t[nk] - t[i]) > 10_000) break
    const lo = Math.min(k, nk)
    const hi = Math.max(k, nk)
    if (gap[hi]) break
    const d = angDiff(crs[lo], crs[hi])
    const rate = Math.abs(d) / ((t[hi] - t[lo]) / 1000)
    if (Math.sign(d) !== dir || rate < 2) break
    k = nk
  }
  return k
}

/**
 * Stops after foiling (a fall, or a rest) that are not part of a manoeuvre: at least 5 s below
 * walking pace within 40 s of having been on the foil. The window is that long because a watch
 * under water after a fall loses the GPS for 10–30 s before the stop shows up in the data. `falls`
 * are those already found among the changes of tack. Stopping again without having been back on the
 * foil is the same fall: drifting, dragged by the wing or changing tack in the water in between.
 */
export function findStops(tr: Track, foil: Uint8Array, maneuvers: Maneuver[], falls: Stop[] = []): Stop[] {
  const { t, gap } = tr
  const n = t.length
  const s3 = movingAverage(tr, tr.spd, 1500)
  const inManeuver = new Uint8Array(n)
  for (const m of [...maneuvers, ...falls]) inManeuver.fill(1, m.i0, m.i1 + 1)
  const found: Stop[] = [...falls]
  let lastFoil = -Infinity
  let s = -1
  for (let i = 0; i <= n; i++) {
    const slow = i < n && s3[i] < STOP_SPEED && !gap[i]
    if (i < n && foil[i]) lastFoil = t[i]
    if (slow) {
      if (s < 0) s = i
      continue
    }
    if (s >= 0) {
      const e = i - 1
      const duration = (t[e] - t[s]) / 1000
      if (duration >= 5 && t[s] - lastFoil <= 40_000 && !inManeuver[s] && !inManeuver[e]) found.push({ i0: s, i1: e, duration })
      s = -1
    }
  }
  // Points on the foil up to each one: the same number at two moments means none in between.
  const foiled = new Int32Array(n + 1)
  for (let i = 0; i < n; i++) foiled[i + 1] = foiled[i] + foil[i]
  const out: Stop[] = []
  const failed = maneuvers.filter((m) => m.fell)
  for (const f of found.sort((x, y) => x.i0 - y.i0)) {
    if (failed.some((m) => m.i1 <= f.i0 && foiled[m.i1] === foiled[f.i0])) continue
    const prev = out[out.length - 1]
    if (prev && foiled[prev.i1] === foiled[f.i0]) {
      prev.i1 = Math.max(prev.i1, f.i1)
      prev.duration += f.duration
    } else out.push({ ...f })
  }
  return out
}
