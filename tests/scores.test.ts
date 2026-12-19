import { describe, expect, it } from 'vitest'
import { analyzeTrack } from '../src/lib/analysis/analyze'
import { maneuverDetails } from '../src/lib/analysis/maneuverDetail'
import { averageScores, bestCourses, courseAdvice, lacksPerf, PERF_VERSION, scoreTrend, sessionPerf, sessionScores, sharedWindSpeed } from '../src/lib/analysis/scores'
import type { SimLeg } from '../src/lib/sim'
import type { Leg, SessionPerf, SessionSummary } from '../src/lib/types'
import { MS_TO_KN } from '../src/lib/units'
import { simTrack } from './helpers'

const kn = (v: number) => v / MS_TO_KN

const MEDIUM = kn(15)
const STRONG = kn(22)
const LIGHT = kn(9)

/** What a session holds: courses in knots and degrees, turns as the VMG through them in knots. */
function perfOf(up: [number, number, number] | null, down: [number, number, number] | null, tack: number | null, jibe: number | null): SessionPerf {
  const course = (p: [number, number, number] | null) => p && { vmg: kn(p[0]), sog: kn(p[1]), twa: p[2], seconds: 600 }
  return { v: PERF_VERSION, up: course(up), down: course(down), tack: tack == null ? null : { n: 10, vmg: kn(tack) }, jibe: jibe == null ? null : { n: 10, vmg: kn(jibe) } }
}

/**
 * The sessions upwind and downwind were fitted on, as analysed, with their known scores. Their known
 * turn scores read the lowest speed through the turn, which no longer counts: the turns are left out.
 * A third, 18/10/2026 in a strong wind, was scored asking 10% more, which a strong wind no longer does.
 * Downwind from 115° (2026-12-19), the wide runs of 22/10 put it a little under its known downwind
 * score and 29/10 a little over: the two together where they were.
 */
const known = [
  {
    name: '22/10/2026, medium wind',
    wind: MEDIUM,
    perf: perfOf([11.74, 18.0, 49.05], [14.85, 22.65, 130.86], null, null),
    scores: { up: 89, down: 83 },
  },
  {
    name: '29/10/2026, medium wind',
    wind: MEDIUM,
    perf: perfOf([12.25, 17.67, 46.12], [16.25, 23.17, 134.68], null, null),
    scores: { up: 90, down: 80 },
  },
]
/** The first of them, with the VMG of the tacks and jibes made on the foil in a session of that day. */
const reference: SessionPerf = { ...known[0].perf, tack: { n: 10, vmg: kn(6.9) }, jibe: { n: 10, vmg: kn(13.2) } }

function leg(twa: number, knots: number, duration = 30): Leg {
  const speed = kn(knots)
  return {
    i0: 0,
    i1: 1,
    course: 0,
    duration,
    distance: speed * duration,
    avgSpeed: speed,
    maxSpeed: speed,
    foilShare: 1,
    tack: 'S',
    twa,
    vmg: speed * Math.cos((twa * Math.PI) / 180),
  }
}

describe('session scores', () => {
  it.each(known)('stays close to the known scores of $name', ({ perf, wind, scores }) => {
    const s = sessionScores(perf, wind)!
    for (const k of ['up', 'down'] as const) {
      expect(Math.abs(s[k]! - scores[k])).toBeLessThanOrEqual(3)
    }
  })

  it('weighs upwind and downwind 30% each, tacks and jibes 20% each', () => {
    const s = sessionScores(reference, MEDIUM)!
    expect(Math.abs(s.overall! - (0.3 * s.up! + 0.3 * s.down! + 0.2 * s.tack! + 0.2 * s.jibe!))).toBeLessThanOrEqual(1)
  })

  it('asks as much in a strong wind as in a medium one, and 5% less in a light one', () => {
    const light = sessionScores(reference, LIGHT)!
    const medium = sessionScores(reference, MEDIUM)!
    expect(sessionScores(reference, STRONG)).toEqual(medium)
    for (const k of ['overall', 'up', 'down', 'tack', 'jibe'] as const) {
      expect(light[k]!).toBeGreaterThan(medium[k]!)
      // Each share a fraction of 0.95 instead of 1: the score is its square root.
      expect(Math.abs(light[k]! - medium[k]! / Math.sqrt(0.95))).toBeLessThan(1.5)
    }
  })

  it('scores riders on the water together in one wind: the mean of what they typed in', () => {
    expect(sharedWindSpeed([kn(20), kn(14)])).toBeCloseTo(kn(17))
    expect(sharedWindSpeed([kn(20), null, undefined])).toBeCloseTo(kn(20))
    expect(sharedWindSpeed([null, undefined])).toBeNull()
    // One typed in 13 kn (a medium wind), the other 10 (a light one): both are scored at 11.5, light.
    expect(sessionScores(reference, sharedWindSpeed([kn(13), kn(10)]))).toEqual(sessionScores(reference, LIGHT))
    expect(sessionScores(reference, sharedWindSpeed([kn(13), kn(10)]))).not.toEqual(sessionScores(reference, kn(13)))
  })

  it('counts a session without the wind typed in as a medium wind', () => {
    expect(sessionScores(reference, null)).toEqual(sessionScores(reference, MEDIUM))
    expect(sessionScores(reference, undefined)).toEqual(sessionScores(reference, MEDIUM))
  })

  it('rewards VMG the most, then a closer angle, and speed for itself not at all', () => {
    const base = sessionScores(reference, MEDIUM)!
    const up = reference.up!
    const betterVmg = sessionScores({ ...reference, up: { ...up, vmg: up.vmg * 1.1 } }, MEDIUM)!
    const faster = sessionScores({ ...reference, up: { ...up, sog: up.sog * 1.1 } }, MEDIUM)!
    const closer = sessionScores({ ...reference, up: { ...up, twa: up.twa * 0.9 } }, MEDIUM)!
    expect(betterVmg.up! - base.up!).toBeGreaterThan(closer.up! - base.up!)
    expect(closer.up!).toBeGreaterThan(base.up!)
    expect(faster.up).toBe(base.up)
  })

  it('puts closer and slower ahead of wider and faster at the same VMG, but more VMG first', () => {
    const up = (vmg: number, twa: number) => sessionScores(perfOf([vmg, vmg / Math.cos((twa * Math.PI) / 180), twa], null, null, null), MEDIUM)!.up!
    expect(up(10, 45)).toBeGreaterThan(up(10, 55))
    expect(up(11, 55)).toBeGreaterThan(up(10, 45))
  })

  it('measures the downwind angle from dead downwind', () => {
    const base = sessionScores(reference, MEDIUM)!
    const deeper = sessionScores({ ...reference, down: { ...reference.down!, twa: 155 } }, MEDIUM)!
    const shallower = sessionScores({ ...reference, down: { ...reference.down!, twa: 120 } }, MEDIUM)!
    expect(deeper.down!).toBeGreaterThan(base.down!)
    expect(shallower.down!).toBeLessThan(base.down!)
  })

  it('stays low for a rider who falls in every turn', () => {
    const falls = sessionScores({ ...reference, tack: { n: 5, vmg: kn(0.5) } }, MEDIUM)!
    expect(falls.tack!).toBeLessThan(30)
  })

  it('stays between 1 and 100', () => {
    const fast = perfOf([30, 40, 20], [50, 60, 180], 30, 30)
    expect(sessionScores(fast, STRONG)).toEqual({ overall: 100, up: 100, down: 100, tack: 100, jibe: 100 })
    const stopped = perfOf(null, null, 0, 0)
    expect(sessionScores(stopped, MEDIUM)).toEqual({ overall: 1, up: null, down: null, tack: 1, jibe: 1 })
  })

  it('leaves out of the overall what has no score, with the weights in proportion', () => {
    const all = sessionScores(reference, MEDIUM)!
    const s = sessionScores({ ...reference, tack: null, jibe: null }, MEDIUM)!
    expect(s.tack).toBeNull()
    expect(s.jibe).toBeNull()
    expect(Math.abs(s.overall! - (all.up! + all.down!) / 2)).toBeLessThanOrEqual(1)
  })

  it('has no overall from a single part', () => {
    const jibesOnly = sessionScores(perfOf(null, null, null, 14), MEDIUM)!
    expect(jibesOnly.overall).toBeNull()
    expect(jibesOnly.jibe).toBeGreaterThan(1)
  })

  it('needs a minute on a course and three manoeuvres of a kind', () => {
    const short: SessionPerf = {
      v: PERF_VERSION,
      up: { ...reference.up!, seconds: 59 },
      down: { ...reference.down!, seconds: 60 },
      tack: { n: 2, vmg: kn(7) },
      jibe: { n: 3, vmg: kn(13) },
    }
    const s = sessionScores(short, MEDIUM)!
    expect(s.up).toBeNull()
    expect(s.down).not.toBeNull()
    expect(s.tack).toBeNull()
    expect(s.jibe).not.toBeNull()
  })

  it('has no scores without a wind direction, with nothing to score or from an older form', () => {
    expect(sessionScores(null, MEDIUM)).toBeNull()
    expect(sessionScores(undefined, MEDIUM)).toBeNull()
    expect(sessionScores(perfOf(null, null, null, null), MEDIUM)).toBeNull()
    expect(sessionScores({ ...reference, v: PERF_VERSION - 1 }, MEDIUM)).toBeNull()
  })

  it('asks for a new analysis of what is missing or in an older form, with a wind direction only', () => {
    const lacks = (windDir: number | null, perf?: SessionPerf | null) => lacksPerf({ windDir, perf } as SessionSummary)
    expect(lacks(90)).toBe(true)
    expect(lacks(90, { ...reference, v: PERF_VERSION - 1 })).toBe(true)
    expect(lacks(90, reference)).toBe(false)
    expect(lacks(null)).toBe(false)
    expect(lacks(null, null)).toBe(false)
  })
})

describe('what a session is scored on', () => {
  /** Legs alone, without manoeuvres: the track only measures turns. */
  const noTurns = simTrack({ windFrom: 0, legs: [{ twa: 90, seconds: 10, kn: 10 }], noiseM: 0 })

  it('leaves out the worst third of the time on each tack, and averages the rest', () => {
    // Starboard: a fast leg, three steady ones and a slow one, waiting for a friend. 150 s, 100 counted.
    const starboard = [leg(40, 20), leg(50, 16), leg(50, 16), leg(50, 16), leg(55, 8)]
    // Port, slower all along: still counted, by its own best two thirds. 90 s, 60 counted.
    const port = [leg(-50, 14), leg(-50, 14), leg(-55, 13)]
    const downwind = [leg(150, 25), leg(135, 17), leg(135, 17), leg(135, 17)]
    const perf = sessionPerf([...starboard, ...port, ...downwind], [], noTurns, 0)
    expect(perf.up!.seconds).toBe(240)
    expect(perf.up!.sog * MS_TO_KN).toBeCloseTo((20 * 30 + 16 * 70 + 14 * 60) / 160, 1)
    expect(perf.up!.twa).toBeCloseTo((40 * 30 + 50 * 70 + 50 * 60) / 160, 1)
    expect(perf.down!.seconds).toBe(120)
    expect(perf.down!.twa).toBeCloseTo((150 * 30 + 135 * 50) / 80, 1)
  })

  it('leaves reaches out, also close to upwind or downwind', () => {
    // The session of 7/9/2026: all reaches, the closest at 65°, with no upwind to speak of.
    const reaches = [leg(65, 20, 141), leg(68, 19, 285), leg(100, 22, 117), leg(112, 22, 180), leg(110, 24, 60)]
    const perf = sessionPerf(reaches, [], noTurns, 0)
    expect(perf.up).toBeNull()
    expect(perf.down).toBeNull()
    expect(sessionScores(perf, MEDIUM)).toBeNull()
    // Downwind starts at 115°.
    expect(sessionPerf([leg(115, 22, 180)], [], noTurns, 0).down!.seconds).toBe(180)
  })

  it('averages the VMG through every turn, as the manoeuvres tab shows it, a fall as no ground made', () => {
    const legs: SimLeg[] = Array.from({ length: 5 }, (_, k) => ({ twa: k % 2 ? -45 : 45, seconds: 30, kn: 18 }))
    const tr = simTrack({ windFrom: 270, legs, noiseM: 0 })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 270 })
    const tacks = a.maneuvers.flatMap((m, k) => (m.kind === 'tack' ? [k] : []))
    expect(tacks.length).toBe(4)
    const vmg = maneuverDetails(tr, a.maneuvers, 270).map((d) => d?.meanVmg ?? 0)
    const mean = tacks.reduce((s, k) => s + vmg[k], 0) / tacks.length
    const perf = sessionPerf(a.legs, a.maneuvers, tr, 270)
    expect(perf.tack!.n).toBe(4)
    expect(perf.tack!.vmg).toBeCloseTo(mean, 1)
    expect(perf.tack!.vmg * MS_TO_KN).toBeGreaterThan(8)
    const fell = a.maneuvers.map((m, k) => (k === tacks[0] ? { ...m, fell: true } : m))
    const withFall = sessionPerf(a.legs, fell, tr, 270)
    expect(withFall.tack!.n).toBe(4)
    expect(withFall.tack!.vmg).toBeCloseTo(mean - vmg[tacks[0]] / 4, 1)
  })

  it('gives less to a turn that stops than to one that keeps its speed through the wind', () => {
    const legs: SimLeg[] = Array.from({ length: 4 }, (_, k) => ({ twa: k % 2 ? -45 : 45, seconds: 30, kn: 18 }))
    const vmgOf = (minKn: number) => {
      const tr = simTrack({ windFrom: 270, legs, noiseM: 0, turns: { 0: { minKn }, 1: { minKn }, 2: { minKn } } })
      const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 270 })
      return sessionPerf(a.legs, a.maneuvers, tr, 270).tack!.vmg
    }
    expect(vmgOf(4)).toBeLessThan(vmgOf(16))
  })

  it('comes out of the analysis once the wind is known', () => {
    const legs: SimLeg[] = [
      ...Array.from({ length: 4 }, (_, k) => ({ twa: k % 2 ? -45 : 45, seconds: 40, kn: 18 })),
      ...Array.from({ length: 4 }, (_, k) => ({ twa: k % 2 ? 140 : -140, seconds: 40, kn: 24 })),
    ]
    const { perf } = analyzeTrack(simTrack({ windFrom: 270, legs, noiseM: 0 }), null, { foilOnKn: 7, windOverride: 270 }).summary
    expect(perf!.v).toBe(PERF_VERSION)
    expect(perf!.up!.twa).toBeCloseTo(45, 0)
    expect(perf!.up!.sog * MS_TO_KN).toBeCloseTo(18, 0)
    expect(perf!.up!.vmg * MS_TO_KN).toBeCloseTo(18 * Math.SQRT1_2, 0)
    expect(perf!.down!.twa).toBeCloseTo(140, 0)
    expect(perf!.tack!.n).toBe(3)
    expect(perf!.jibe!.n).toBe(3)
    expect(sessionScores(perf, MEDIUM)!.overall).toBeGreaterThan(1)

    const adrift = simTrack({ windFrom: 0, legs: [{ twa: 90, seconds: 20, kn: 2 }], noiseM: 0 })
    const unknown = analyzeTrack(adrift, null, { foilOnKn: 7 }).summary
    expect(unknown.windDir).toBeNull()
    expect(unknown.perf).toBeNull()
  })
})

describe('what the VMG was lost on', () => {
  /** Upwind or downwind averages in knots and degrees, over ten minutes. */
  const course = (vmg: number, sog: number, twa: number, seconds = 600) => ({ vmg: kn(vmg), sog: kn(sog), twa, seconds })

  it('takes the session with the best average VMG, in the same wind and the current form', () => {
    const a = { band: 'medium' as const, perf: perfOf([10, 16, 51], [18, 24, 140], null, null) }
    const b = { band: 'medium' as const, perf: perfOf([11, 17, 50], [17, 25, 133], null, null) }
    const strong = { band: 'strong' as const, perf: perfOf([14, 21, 48], [22, 30, 140], null, null) }
    const older = { band: 'medium' as const, perf: { ...perfOf([13, 20, 49], null, null, null), v: 1 } }
    const best = bestCourses([a, b, strong, older, { band: 'medium', perf: undefined }], 'medium')
    expect(best.up!.vmg).toBeCloseTo(kn(11))
    expect(best.down!.vmg).toBeCloseTo(kn(18))
    expect(bestCourses([a, b], 'light')).toEqual({ up: null, down: null })
  })

  it('says when the angle cost more than the speed, and which way to steer', () => {
    // Upwind as fast, but 6° further off the wind: head up.
    const up = courseAdvice('up', course(9.3, 17, 57), course(10.5, 17, 51))!
    expect(up).toMatchObject({ lack: 'angle', steer: 'up' })
    // Downwind as fast, but 12° higher than the best session: bear away.
    expect(courseAdvice('down', course(15.3, 24.5, 128), course(18.4, 24, 140))).toMatchObject({ lack: 'angle', steer: 'away' })
  })

  it('says when the speed cost more, and to steer for speed when the angle was given it up for', () => {
    // Upwind 5° higher than the best session but much slower: bear away a little.
    expect(courseAdvice('up', course(9.2, 14, 46), course(10.5, 17, 51))).toMatchObject({ lack: 'speed', steer: 'away' })
    // Downwind deeper and slower: head up a little.
    expect(courseAdvice('down', course(15.6, 19, 145), course(18.4, 24, 140))).toMatchObject({ lack: 'speed', steer: 'up' })
    // Slower at the same angle: nothing to steer.
    expect(courseAdvice('up', course(9.3, 15, 51), course(10.5, 17, 51))).toMatchObject({ lack: 'speed', steer: null })
  })

  it('says nothing without a real loss, an angle that differs or enough time', () => {
    // 2% under the best VMG.
    expect(courseAdvice('up', course(10.3, 16.7, 51), course(10.5, 17, 51))).toBeNull()
    // Better than the best.
    expect(courseAdvice('down', course(19, 25, 140), course(18.4, 24, 140))).toBeNull()
    // The angle cost more, but it is 2° off: the same angle.
    expect(courseAdvice('up', course(10, 17.2, 53), course(10.5, 17, 51))).toBeNull()
    expect(courseAdvice('up', course(9, 15, 51, 60), course(10.5, 17, 51))).toBeNull()
    expect(courseAdvice('up', course(9, 15, 51), null)).toBeNull()
  })
})

describe('scores over many sessions', () => {
  const day = (d: number) => Date.UTC(2026, 8, d)
  const scores = (overall: number | null, tack: number | null) => ({ overall, up: null, down: null, tack, jibe: null })

  it('averages each score over the sessions that have it, from three on', () => {
    const a = averageScores([scores(70, 80), scores(80, null), scores(75, 60), null])
    expect(a.sessions).toBe(3)
    expect(a.overall).toBe(75)
    // Only two sessions with tacks scored: too few for an average.
    expect(a.tack).toBeNull()
    expect(averageScores([scores(70, 80), scores(80, 70), scores(75, 60)]).tack).toBe(70)
  })

  it('draws the trend through the sessions, rising, falling or flat', () => {
    expect(scoreTrend([{ t: day(1), v: 60 }, { t: day(2), v: 70 }])).toBeNull()
    const up = scoreTrend([{ t: day(1), v: 60 }, { t: day(11), v: 66 }, { t: day(21), v: 70 }])!
    expect(up.from).toBeCloseTo(60.33, 1)
    expect(up.to).toBeCloseTo(70.33, 1)
    const flat = scoreTrend([{ t: day(1), v: 70 }, { t: day(5), v: 74 }, { t: day(9), v: 70 }])!
    expect(flat.to - flat.from).toBeCloseTo(0, 5)
    expect(scoreTrend([{ t: day(1), v: 60 }, { t: day(1), v: 70 }, { t: day(1), v: 80 }])).toBeNull()
  })
})
