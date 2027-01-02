import { describe, expect, it } from 'vitest'
import { analyzeTrack } from '../src/lib/analysis/analyze'
import { averageSeries, averageSpan, bestManeuver, detailAverages, maneuverDetails, rateSeriesOf, type ManeuverDetail } from '../src/lib/analysis/maneuverDetail'
import type { SimLeg } from '../src/lib/sim'
import type { Track } from '../src/lib/types'
import { kn, simTrack } from './helpers'

const WIND = 270

/** One manoeuvre between two long legs, at 5 Hz: a turn of known size and length. */
function oneTurn(twaA: number, twaB: number, seconds = 6, extra: (tr: Track) => Track = (x) => x) {
  const legs: SimLeg[] = [
    { twa: twaA, seconds: 40, kn: 20 },
    { twa: twaB, seconds: 40, kn: 20 },
  ]
  const tr = extra(simTrack({ windFrom: WIND, hz: 5, legs, turns: { 0: { seconds, minKn: 15 } } }))
  const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: WIND })
  expect(a.maneuvers).toHaveLength(1)
  return maneuverDetails(tr, a.maneuvers, WIND)[0]!
}

const at = (d: { t: number[] }, s: number) => d.t.reduce((best, x, i) => (Math.abs(x - s) < Math.abs(d.t[best] - s) ? i : best), 0)

describe('path of a manoeuvre', () => {
  it('draws a jibe with the wind from the top: going down, the turn on the side it starts from', () => {
    const d = oneTurn(140, -140)
    expect(d.maneuver.kind).toBe('jibe')
    const first = 0
    const last = d.t.length - 1
    // From starboard tack: it comes from the upper right, turns on the left and leaves to the lower right.
    expect(d.y[first]).toBeGreaterThan(20)
    expect(d.x[first]).toBeGreaterThan(10)
    expect(d.y[last]).toBeLessThan(-20)
    expect(d.x[last]).toBeGreaterThan(10)
    // The passage through dead downwind is the origin.
    const p = at(d, 0)
    expect(Math.abs(d.x[p])).toBeLessThan(3)
    expect(Math.abs(d.y[p])).toBeLessThan(3)
  })

  it('mirrors from the other tack, and a tack goes up', () => {
    const j = oneTurn(-140, 140)
    expect(j.x[0]).toBeLessThan(-10)
    expect(j.x[j.x.length - 1]).toBeLessThan(-10)
    const t = oneTurn(50, -50)
    expect(t.maneuver.kind).toBe('tack')
    expect(t.y[0]).toBeLessThan(-20)
    expect(t.y[t.y.length - 1]).toBeGreaterThan(20)
    expect(t.x[0]).toBeGreaterThan(10)
  })

  it('keeps the stretch around the turn and stops halfway to the next manoeuvre', () => {
    const d = oneTurn(140, -140)
    expect(d.t[0]).toBeLessThan(d.turnStart - 2)
    expect(d.t[d.t.length - 1]).toBeGreaterThan(d.turnEnd + 2)
    const legs: SimLeg[] = [
      { twa: 75, seconds: 60, kn: 18 },
      { twa: -110, seconds: 6, kn: 18 },
      { twa: 75, seconds: 60, kn: 18 },
    ]
    const tr = simTrack({ windFrom: 83, hz: 5, legs, turns: { 0: { seconds: 7, minKn: 14 }, 1: { seconds: 7, minKn: 14 } } })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 83 })
    const [p, q] = maneuverDetails(tr, a.maneuvers, 83)
    const end = tr.t[a.maneuvers[0].at] + p!.t[p!.t.length - 1] * 1000
    const start = tr.t[a.maneuvers[1].at] + q!.t[0] * 1000
    expect(end).toBeLessThanOrEqual(start + 1000)
  })

  it('leaves out the falls', () => {
    const legs: SimLeg[] = [
      { twa: 140, seconds: 60, kn: 20 },
      { twa: -150, seconds: 1, kn: 12 },
      { twa: -150, seconds: 60, kn: 0.5 },
      { twa: -140, seconds: 60, kn: 20 },
    ]
    const tr = simTrack({ windFrom: WIND, legs, noiseM: 1, seed: 23, turns: { 0: { minKn: 12, seconds: 4 }, 1: { minKn: 0.5, seconds: 2 }, 2: { minKn: 0.5, seconds: 4 } } })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: WIND })
    expect(a.maneuvers[0].fell).toBe(true)
    expect(maneuverDetails(tr, a.maneuvers, WIND)).toEqual([null])
  })
})

describe('turn rate', () => {
  it('gives one figure for the whole turn: the angle turned over the time taken', () => {
    // 80° in 6 s on an S curve: 13°/s over the whole of it, a little more without its slow ends.
    const d = oneTurn(140, -140)
    expect(d.dir).toBe(-1)
    expect(d.turnEnd - d.turnStart).toBeGreaterThan(3.5)
    expect(d.turnEnd - d.turnStart).toBeLessThan(7.5)
    expect(d.turnRate).toBeGreaterThan(12)
    expect(d.turnRate).toBeLessThan(19)
    // The same turn in half the time is about twice as fast.
    const quick = oneTurn(140, -140, 3)
    expect(quick.turnRate! / d.turnRate!).toBeGreaterThan(1.6)
    expect(quick.turnRate! / d.turnRate!).toBeLessThan(2.4)
  })

  it('times the turn so that rate and time give back the angle, also at one point per second', () => {
    for (const hz of [5, 1]) {
      const legs: SimLeg[] = [
        { twa: 140, seconds: 40, kn: 20 },
        { twa: -120, seconds: 40, kn: 20 },
      ]
      const tr = simTrack({ windFrom: WIND, hz, legs, turns: { 0: { seconds: 5, minKn: 15 } } })
      const d = maneuverDetails(tr, analyzeTrack(tr, null, { foilOnKn: 7, windOverride: WIND }).maneuvers, WIND)[0]!
      // 40° up to dead downwind and 60° after it.
      expect(d.turnRate! * d.turnSeconds).toBeGreaterThan(85)
      expect(d.turnRate! * d.turnSeconds).toBeLessThan(115)
    }
  })

  it('reads about the same at one point per second as at five', () => {
    for (const [twaA, twaB, seconds] of [
      [140, -140, 3],
      [140, -140, 6],
      [50, -50, 3],
      [50, -50, 5],
    ]) {
      const legs: SimLeg[] = [
        { twa: twaA, seconds: 40, kn: 20 },
        { twa: twaB, seconds: 40, kn: 20 },
      ]
      const rate = (hz: number) => {
        const tr = simTrack({ windFrom: WIND, hz, legs, turns: { 0: { seconds, minKn: 15 } } })
        return maneuverDetails(tr, analyzeTrack(tr, null, { foilOnKn: 7, windOverride: WIND }).maneuvers, WIND)[0]!.turnRate!
      }
      expect(rate(1) / rate(5)).toBeGreaterThan(0.8)
      expect(rate(1) / rate(5)).toBeLessThan(1.25)
    }
  })

  it('does the same for a tack, whatever the share before and after the passage', () => {
    const d = oneTurn(40, -120)
    expect(d.maneuver.kind).toBe('tack')
    // 160° in 6 s.
    expect(d.turnRate).toBeGreaterThan(25)
    expect(d.turnRate).toBeLessThan(38)
  })

  it('follows the turn second by second in the rate curve', () => {
    // At the passage an S curve of 80° in 6 s turns at 20°/s.
    const d = oneTurn(140, -140)
    const p = at(d, 0)
    expect(d.rate[p]).toBeGreaterThan(15)
    expect(d.rate[p]).toBeLessThan(23)
    // Well before the turn the track is straight.
    expect(Math.abs(d.rate[0])).toBeLessThan(2)
  })

  it('gives the radius of the turn', () => {
    // 80° at about 16 kn (8 m/s) in about 5 s: 40 m along an arc of 1.4 rad.
    const d = oneTurn(140, -140)
    expect(d.radius).toBeGreaterThan(20)
    expect(d.radius).toBeLessThan(40)
  })

  it('draws the rate curve from the compass when the device has one', () => {
    const d = oneTurn(140, -140, 6, (tr) => ({ ...tr, hdg: Float32Array.from(tr.crs) }))
    expect(d.yaw).not.toBeNull()
    expect(rateSeriesOf(d, 'compass')).toBe(d.yaw)
    expect(rateSeriesOf(d, 'track')).toBe(d.rate)
    // Without a compass both read the track.
    const g = oneTurn(140, -140)
    expect(g.yaw).toBeNull()
    expect(rateSeriesOf(g, 'compass')).toBe(g.rate)
  })
})

describe('angle from the wind', () => {
  it('reads it on the way into the turn and on the way out', () => {
    const jibe = oneTurn(150, -100)
    expect(jibe.entryAngle).toBeGreaterThan(146)
    expect(jibe.entryAngle).toBeLessThan(154)
    expect(jibe.exitAngle).toBeGreaterThan(96)
    expect(jibe.exitAngle).toBeLessThan(104)
    const tack = oneTurn(40, -120)
    expect(tack.entryAngle).toBeGreaterThan(36)
    expect(tack.entryAngle).toBeLessThan(44)
    expect(tack.exitAngle).toBeGreaterThan(116)
    expect(tack.exitAngle).toBeLessThan(124)
  })

  it('does not depend on the tack', () => {
    const a = oneTurn(140, -120)
    const b = oneTurn(-140, 120)
    expect(a.entryAngle).toBeCloseTo(b.entryAngle!, 0)
    expect(a.exitAngle).toBeCloseTo(b.exitAngle!, 0)
  })

  it('reads the same at one point per second', () => {
    const legs: SimLeg[] = [
      { twa: 150, seconds: 40, kn: 20 },
      { twa: -100, seconds: 40, kn: 20 },
    ]
    const tr = simTrack({ windFrom: WIND, legs, turns: { 0: { seconds: 6, minKn: 15 } } })
    const d = maneuverDetails(tr, analyzeTrack(tr, null, { foilOnKn: 7, windOverride: WIND }).maneuvers, WIND)[0]!
    expect(Math.abs(d.entryAngle! - 150)).toBeLessThan(6)
    expect(Math.abs(d.exitAngle! - 100)).toBeLessThan(6)
  })

  it('averages over the manoeuvres', () => {
    const avg = detailAverages([oneTurn(150, -100), oneTurn(130, -120)])
    expect(avg.entryAngle).toBeGreaterThan(136)
    expect(avg.entryAngle).toBeLessThan(144)
    expect(avg.exitAngle).toBeGreaterThan(106)
    expect(avg.exitAngle).toBeLessThan(114)
  })
})

describe('speed and VMG in a manoeuvre', () => {
  // The simulated legs run at 20 kn.
  it('reads them on the way in and on the way out, along the wind', () => {
    const jibe = oneTurn(150, -100)
    expect(kn(jibe.entrySpeed)).toBeGreaterThan(19)
    expect(kn(jibe.entrySpeed)).toBeLessThan(20.5)
    expect(kn(jibe.exitSpeed)).toBeGreaterThan(19)
    expect(kn(jibe.exitSpeed)).toBeLessThan(20.5)
    // Downwind in a jibe: 20 kn at 150° from the wind make 17.3 kn of VMG, at 100° only 3.5.
    expect(Math.abs(kn(jibe.entryVmg) - 17.3)).toBeLessThan(1)
    expect(Math.abs(kn(jibe.exitVmg) - 3.5)).toBeLessThan(1)
    // Upwind in a tack: 15.3 kn at 40°; coming out at 120° loses ground.
    const tack = oneTurn(40, -120)
    expect(Math.abs(kn(tack.entryVmg) - 15.3)).toBeLessThan(1)
    expect(Math.abs(kn(tack.exitVmg) + 10)).toBeLessThan(1)
  })

  it('gives the mean VMG from the way in to the way out', () => {
    // Slowed to 15 kn in the jibe, but heading straight downwind there: about what the legs make.
    const jibe = oneTurn(140, -140)
    expect(jibe.vmgTurnOnly).toBe(false)
    expect(kn(jibe.meanVmg)).toBeGreaterThan(14)
    expect(kn(jibe.meanVmg)).toBeLessThan(16.5)
    const tack = oneTurn(50, -50)
    expect(tack.vmgTurnOnly).toBe(false)
    expect(kn(tack.meanVmg)).toBeGreaterThan(12)
    expect(kn(tack.meanVmg)).toBeLessThan(16)
  })

  it('reads a jibe from one reach to another over the turn alone, one from downwind in full', () => {
    const reaches = oneTurn(100, -100)
    expect(reaches.vmgTurnOnly).toBe(true)
    // The ground made downwind between the start and the end of the turn, over its time.
    const s = at(reaches, reaches.turnStart)
    const e = at(reaches, reaches.turnEnd)
    const overTurn = -(reaches.y[e] - reaches.y[s]) / (reaches.t[e] - reaches.t[s])
    expect(kn(reaches.meanVmg)).toBeCloseTo(kn(overTurn), 0)
    // Its way in and out at 100° make next to nothing downwind: the whole way would read much less.
    expect(kn(reaches.meanVmg)).toBeGreaterThan(kn(reaches.entryVmg) + 3)
    // Downwind on one side is enough to read the whole way, and a tack always is.
    expect(oneTurn(140, -100).vmgTurnOnly).toBe(false)
    expect(oneTurn(80, -80).vmgTurnOnly).toBe(false)
    // For jibes the reach runs to 120°, though downwind starts at 115° elsewhere.
    expect(oneTurn(117, -117).vmgTurnOnly).toBe(true)
    expect(oneTurn(126, -117).vmgTurnOnly).toBe(false)
    expect(detailAverages([reaches, oneTurn(140, -140)]).vmgSpan).toBe('mixed')
    expect(detailAverages([reaches]).vmgSpan).toBe('turn')
  })

  it('averages over the manoeuvres', () => {
    const a = oneTurn(150, -100)
    const b = oneTurn(130, -120)
    const avg = detailAverages([a, b])
    expect(avg.entryVmg).toBeCloseTo((a.entryVmg! + b.entryVmg!) / 2, 5)
    expect(avg.exitSpeed).toBeCloseTo((a.exitSpeed! + b.exitSpeed!) / 2, 5)
    expect(avg.meanVmg).toBeCloseTo((a.meanVmg! + b.meanVmg!) / 2, 5)
  })
})

describe('the average manoeuvre', () => {
  const fake = (t: number[], x: number[]) => ({ t, x }) as unknown as ManeuverDetail

  it('averages the same manoeuvres all along, where four in five reach', () => {
    const p = fake([-2, -1, 0, 1, 2], [0, 1, 2, 3, 4])
    const q = fake([-1, 0, 1], [10, 20, 30])
    const r = fake([-3, -2, -1, 0, 1, 2, 3], [5, 5, 5, 5, 5, 5, 5])
    // Three of them: all must reach, so the stretch is the shortest one.
    const span = averageSpan([p, q, r], 1)
    expect(span.times).toEqual([-1, 0, 1])
    expect(span.ds).toHaveLength(3)
    const xs = averageSeries(span.ds, (d) => d.x, span.times)
    expect(xs[0]).toBeCloseTo((1 + 10 + 5) / 3, 5)
    expect(xs[1]).toBeCloseTo(9, 5)
    // Among five, one short manoeuvre is left out rather than cutting the others short.
    const wide = averageSpan([p, q, r, r, r], 1)
    expect(wide.times).toEqual([-2, -1, 0, 1, 2])
    expect(wide.ds).not.toContain(q)
  })

  it('reads each curve between its own points', () => {
    const p = fake([-2, -1, 0, 1, 2], [0, 1, 2, 3, 4])
    const q = fake([-1, 0, 1], [10, 20, 30])
    expect(averageSeries([p, q], (d) => d.x, [0.5])[0]).toBeCloseTo((2.5 + 25) / 2, 5)
  })

  it('passes through the passage, like each of them', () => {
    const { times, ds } = averageSpan([oneTurn(140, -140), oneTurn(140, -140, 3), oneTurn(150, -130)])
    const k = times.indexOf(0)
    expect(k).toBeGreaterThan(0)
    expect(ds).toHaveLength(3)
    expect(Math.abs(averageSeries(ds, (d) => d.x, times)[k])).toBeLessThan(3)
    expect(Math.abs(averageSeries(ds, (d) => d.y, times)[k])).toBeLessThan(3)
  })

  it('gives a single manoeuvre its own figures', () => {
    const d = oneTurn(150, -100)
    const own = detailAverages([d])
    expect(own.entryVmg).toBe(d.entryVmg)
    expect(own.minSpeed).toBe(d.maneuver.minSpeed)
    expect(own.turnSeconds).toBe(d.turnSeconds)
  })
})

describe('heel in a manoeuvre', () => {
  it('counts the heel towards the inside of the turn as positive', () => {
    // Anticlockwise turn: port side down (negative roll) leans in.
    const inward = oneTurn(140, -140, 6, (tr) => ({ ...tr, roll: Float32Array.from(tr.t, () => -15) }))
    expect(inward.dir).toBe(-1)
    expect(inward.heelIn).toBeCloseTo(15, 1)
    expect(inward.heel![0]).toBeCloseTo(15, 1)
    const outward = oneTurn(140, -140, 6, (tr) => ({ ...tr, roll: Float32Array.from(tr.t, () => 15) }))
    expect(outward.heelIn).toBeCloseTo(-15, 1)
  })

  it('has none without the sensor', () => {
    const d = oneTurn(140, -140)
    expect(d.heel).toBeNull()
    expect(d.heelIn).toBeNull()
  })
})

describe('comparing manoeuvres', () => {
  it('averages the turn rate and picks the one that made the most ground on the foil, not the fastest', () => {
    const a = oneTurn(140, -140)
    const b = oneTurn(140, -140, 3)
    const avg = detailAverages([a, b])
    expect(avg.turnRate).toBeCloseTo((a.turnRate! + b.turnRate!) / 2, 5)
    expect(avg.heelIn).toBeNull()
    const fastLow = { ...a, meanVmg: 4, maneuver: { ...a.maneuver, minSpeed: 9 } }
    const ground = { ...b, meanVmg: 6, maneuver: { ...b.maneuver, minSpeed: 7 } }
    const touched = { ...b, meanVmg: 8, maneuver: { ...b.maneuver, foiled: false } }
    expect(bestManeuver([fastLow, ground, touched])).toBe(ground)
    expect(bestManeuver([touched])).toBeNull()
  })
})
