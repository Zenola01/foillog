import { sessionScores } from './analysis/scores'
import { currentGear } from './gear'
import type { CoursePerf, GearItem, SessionGear, SessionPerf } from './types'
import { MS_TO_KN } from './units'

// «Che attrezzatura metto?»: the rider's sessions in a wind like the one forecast, gear set by gear
// set, the one that went best first. Worked out from the sessions alone, no guessing.

/** One of the rider's sessions, as the advice needs it. */
export interface AdviceSession {
  id: string
  start: number
  /** Mean wind on the water as typed in (m/s): sessions without it are left out. */
  windSpeed: number | null | undefined
  gear: SessionGear[] | null | undefined
  perf: SessionPerf | null | undefined
  /** Best 10 s speed (m/s). */
  s10: number | null | undefined
  foilTime: number
  movingTime: number
}

/** Gear sailed together, and how those sessions went. */
export interface GearCombo {
  key: string
  /** As it reads now: renamed items take their new name. */
  gear: SessionGear[]
  sessions: number
  /** The average of the sessions' overall scores; null when none has one. */
  score: number | null
  /** VMG (m/s) over all the time sailed that way in those sessions; null without any. */
  vmgUp: number | null
  vmgDown: number | null
  best10s: number | null
  /** Time on the foil over time moving, 0..1. */
  foilShare: number | null
  last: number
}

export interface GearAdvice {
  /** The wind looked at (m/s), from and to. */
  from: number
  to: number
  /** The best first. */
  combos: GearCombo[]
  /** Sessions in that wind with no gear picked. */
  noGear: number
}

/**
 * How far from the forecast (kn) a session's wind may be: the narrow span when it holds enough
 * sessions with their gear, else the wide one.
 */
const SPANS_KN = [3, 5]
const ENOUGH = 2

/** Kn, rounded: 12 kn typed in and turned into m/s comes back as 11.999…, which is not 12. */
const kn = (ms: number) => Math.round(ms * MS_TO_KN * 100) / 100

export function gearAdvice(all: AdviceSession[], windMs: number, list: GearItem[]): GearAdvice {
  const want = kn(windMs)
  const within = (span: number) => all.filter((s) => s.windSpeed != null && Number.isFinite(s.windSpeed) && Math.abs(kn(s.windSpeed) - want) <= span)
  const span = SPANS_KN.find((sp) => within(sp).filter((s) => s.gear?.length).length >= ENOUGH) ?? SPANS_KN[SPANS_KN.length - 1]
  const inWind = within(span)
  const sets = new Map<string, AdviceSession[]>()
  for (const s of inWind) {
    if (!s.gear?.length) continue
    const key = [...new Set(s.gear.map((g) => g.id))].sort().join('+')
    sets.set(key, [...(sets.get(key) ?? []), s])
  }
  const combos = [...sets].map(([key, of]) => comboOf(key, of, list)).sort(best)
  return {
    from: Math.max(0, want - span) / MS_TO_KN,
    to: (want + span) / MS_TO_KN,
    combos,
    noGear: inWind.filter((s) => !s.gear?.length).length,
  }
}

function comboOf(key: string, of: AdviceSession[], list: GearItem[]): GearCombo {
  const newest = of.reduce((a, b) => (b.start > a.start ? b : a))
  const scores = of.flatMap((s) => sessionScores(s.perf, s.windSpeed)?.overall ?? [])
  const s10 = of.flatMap((s) => (s.s10 != null && Number.isFinite(s.s10) ? [s.s10] : []))
  const moving = of.reduce((a, s) => a + s.movingTime, 0)
  return {
    key,
    gear: currentGear(newest.gear ?? [], list),
    sessions: of.length,
    score: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    vmgUp: vmgOver(of.map((s) => s.perf?.up)),
    vmgDown: vmgOver(of.map((s) => s.perf?.down)),
    best10s: s10.length ? Math.max(...s10) : null,
    foilShare: moving > 0 ? Math.min(1, of.reduce((a, s) => a + s.foilTime, 0) / moving) : null,
    last: newest.start,
  }
}

/** The VMG of all that sailing together: each session counts for the time it sailed that way. */
function vmgOver(courses: (CoursePerf | null | undefined)[]): number | null {
  const sailed = courses.filter((c): c is CoursePerf => c != null && c.seconds > 0 && Number.isFinite(c.vmg))
  const time = sailed.reduce((a, c) => a + c.seconds, 0)
  return time > 0 ? sailed.reduce((a, c) => a + c.vmg * c.seconds, 0) / time : null
}

/** The higher score first; then what was sailed more often, then more lately. */
function best(a: GearCombo, b: GearCombo): number {
  if (a.score != null || b.score != null) {
    if (a.score == null) return 1
    if (b.score == null) return -1
    if (a.score !== b.score) return b.score - a.score
  }
  return b.sessions - a.sessions || b.last - a.last
}
