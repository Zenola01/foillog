import { describe, expect, it } from 'vitest'
import { analyzeTrack } from '../src/lib/analysis/analyze'
import { bestLegs } from '../src/lib/analysis/bestLegs'
import { tackOf, type RawLeg } from '../src/lib/analysis/maneuvers'
import { cutStretches } from '../src/lib/analysis/stretches'
import { norm180, RAD } from '../src/lib/geo'
import type { SimLeg } from '../src/lib/sim'
import type { Leg, Track } from '../src/lib/types'
import { kn, simTrack } from './helpers'

/** A leg sailed on `course` at `speed` m/s, with the wind from the north. */
function leg(course: number, speed: number, duration = 30, foilShare = 1, wind = 0): Leg {
  const twa = norm180(wind - course)
  return {
    i0: 0,
    i1: 1,
    course,
    duration,
    distance: speed * duration,
    avgSpeed: speed,
    maxSpeed: speed,
    foilShare,
    tack: tackOf(wind, course),
    twa,
    vmg: speed * Math.cos(twa * RAD),
  }
}

describe('best legs', () => {
  // Ten upwind legs at 50° off the wind, speeds 6..15 m/s, alternating tacks.
  const upwind = Array.from({ length: 10 }, (_, k) => leg(k % 2 ? 50 : 310, 6 + k))
  const others = [leg(90, 20), leg(160, 12), leg(200, 13), leg(50, 30, 5), leg(310, 30, 30, 0.2)]

  it('ranks the upwind legs by VMG and keeps the top share', () => {
    const b = bestLegs([...others, ...upwind], 'up', 0.2)!
    expect(b.of).toBe(10)
    expect(b.chosen.map((l) => l.avgSpeed)).toEqual([15, 14])
    expect(b.speed).toBeCloseTo(14.5)
    expect(b.angle).toBeCloseTo(50)
    expect(b.vmg).toBeCloseTo(14.5 * Math.cos(50 * RAD))
    // 15 m/s on port (course 50° with the wind from the north), 14 on starboard.
    expect(b.byTack.P?.speed).toBeCloseTo(15)
    expect(b.byTack.S?.speed).toBeCloseTo(14)
  })

  it('ranks each tack by itself, so that the two compare', () => {
    // Every leg on port beats every leg on starboard.
    const legs = [10, 11, 12, 13, 14].flatMap((v) => [leg(50, v + 10), leg(310, v)])
    const b = bestLegs(legs, 'up', 0.4)!
    expect(b.chosen.every((l) => l.tack === 'P')).toBe(true)
    expect(b.byTack.P?.chosen.map((l) => l.avgSpeed)).toEqual([24, 23])
    expect(b.byTack.S?.chosen.map((l) => l.avgSpeed)).toEqual([14, 13])
    expect(bestLegs(legs.filter((l) => l.tack === 'P'), 'up', 0.4)!.byTack.S).toBeNull()
  })

  it('weights the averages by time and makes downwind VMG positive', () => {
    const b = bestLegs([leg(160, 12, 60), leg(200, 13, 20), ...upwind], 'down', 1)!
    expect(b.legs).toBe(2)
    expect(b.seconds).toBe(80)
    expect(b.speed).toBeCloseTo((12 * 60 + 13 * 20) / 80)
    expect(b.vmg).toBeGreaterThan(0)
    expect(b.angle).toBeCloseTo(160)
  })

  it('keeps at least one leg, and nothing without the wind', () => {
    expect(bestLegs(upwind, 'up', 0.01)!.chosen).toHaveLength(1)
    expect(bestLegs(upwind.map((l) => ({ ...l, twa: null, vmg: null })), 'up', 0.2)).toBeNull()
    expect(bestLegs(upwind, 'down', 0.2)).toBeNull()
  })

  it('puts the reaching in a class of its own, ranked by speed', () => {
    const legs = [...upwind, leg(75, 9), leg(285, 12), leg(115, 14), leg(90, 11)]
    // 75° and 115° off the wind are reaches now: neither upwind nor downwind.
    expect(bestLegs(legs, 'up', 1)!.of).toBe(10)
    expect(bestLegs(legs, 'down', 1)).toBeNull()
    const r = bestLegs(legs, 'reach', 0.5)!
    expect(r.of).toBe(4)
    expect(r.chosen.map((l) => l.avgSpeed)).toEqual([14, 12])
  })
})

describe('stretches', () => {
  // A point a second, always on the same course.
  const tr = { t: Float64Array.from({ length: 60 }, (_, i) => i * 1000), crs: new Float32Array(60).fill(45) } as unknown as Track
  const raw = (i0: number, i1: number): RawLeg => ({ i0, i1, course: 45 })
  const cut = (legs: RawLeg[], steady: Uint8Array) => cutStretches(tr, legs, steady).map((l) => [l.i0, l.i1])

  it('cuts a leg every ten seconds, the last one taking in what is left', () => {
    const steady = new Uint8Array(60).fill(1)
    expect(cut([raw(0, 34)], steady)).toEqual([[0, 10], [10, 20], [20, 34]])
    expect(cut([raw(0, 30)], steady)).toEqual([[0, 10], [10, 20], [20, 30]])
    // Held for less than that, it says little.
    expect(cut([raw(0, 9)], steady)).toEqual([])
  })

  it('keeps to one leg, and to what is steady in it', () => {
    const steady = new Uint8Array(60).fill(1)
    steady.fill(0, 0, 5)
    steady[20] = 0
    expect(cut([raw(0, 40), raw(41, 55)], steady)).toEqual([[5, 19], [21, 40], [41, 55]])
    expect(cut([raw(0, 4)], steady)).toEqual([])
  })

  // On every leg, close to the wind at first (48°, 17 kn), then a little wider and slower (63°, 14 kn): one leg each.
  const sailed: SimLeg[] = [1, -1, 1, -1].flatMap((side) => [
    { twa: 48 * side, seconds: 40, kn: 17 },
    { twa: 63 * side, seconds: 40, kn: 14 },
  ])
  const track = simTrack({ windFrom: 270, legs: sailed, noiseM: 0 })
  const a = analyzeTrack(track, null, { foilOnKn: 7, windOverride: 270 })

  it('reads the best moments of a leg by themselves', () => {
    expect(a.legs).toHaveLength(4)
    // Whole legs mix the two.
    expect(bestLegs(a.legs, 'up', 0.1)!.angle).toBeGreaterThan(53)
    const best = bestLegs(a.stretches, 'up', 0.2)!
    expect(best.angle).toBeCloseTo(48, 0)
    expect(kn(best.vmg)).toBeCloseTo(17 * Math.cos(48 * RAD), 0)
  })

  it('leaves the manoeuvres out, and the seconds around them', () => {
    expect(a.maneuvers).toHaveLength(3)
    expect(a.stretches.length).toBeGreaterThan(20)
    for (const l of a.stretches) {
      expect(l.duration).toBeGreaterThanOrEqual(10)
      expect(l.duration).toBeLessThan(20)
      for (const m of a.maneuvers) expect(track.t[l.i1] < track.t[m.i0] - 4000 || track.t[l.i0] > track.t[m.i1] + 4000).toBe(true)
    }
  })

  it('needs the wind', () => {
    const still = analyzeTrack(simTrack({ windFrom: 0, legs: [{ twa: 90, seconds: 60, kn: 15 }] }), null, { foilOnKn: 7 })
    expect(still.wind.dir).toBeNull()
    expect(still.stretches).toEqual([])
  })
})
