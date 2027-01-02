import { describe, expect, it } from 'vitest'
import { analyzeTrack } from '../src/lib/analysis/analyze'
import { bestLegs } from '../src/lib/analysis/bestLegs'
import { processTrack } from '../src/lib/analysis/clean'
import { findLegs, findTurns } from '../src/lib/analysis/maneuvers'
import { lacksPolar, pointsOfSail, POLAR_VERSION } from '../src/lib/analysis/pointsOfSail'
import { estimateWind, sharedWind, surestWind } from '../src/lib/analysis/wind'
import { curveMean, ownWind } from '../src/lib/analysis/windShift'
import { angDiff, axialDist, bearing, haversine, norm180 } from '../src/lib/geo'
import { TrackBuilder } from '../src/lib/parsers/trackBuilder'
import { simulate, type SimLeg, type SimOptions } from '../src/lib/sim'
import { kn, simRaw, simTrack, T0 } from './helpers'

const KN = 1852 / 3600

describe('geo', () => {
  it('measures distances and angles', () => {
    expect(haversine(45, 10, 45, 10.01)).toBeCloseTo(786.3, 0)
    expect(angDiff(350, 10)).toBe(20)
    expect(angDiff(10, 350)).toBe(-20)
    expect(axialDist(10, 185)).toBe(5)
  })
})

describe('cleaning', () => {
  it('drops a GPS spike and averages a 25 Hz log down to 5 Hz', () => {
    const b = new TrackBuilder()
    for (let k = 0; k < 25 * 60; k++) {
      const spike = k === 700
      b.push(T0 + k * 40, 45.605 + (spike ? 0.05 : k * 2e-6), 10.64, { sog: 5 })
    }
    const { track, rateHz, warnings } = processTrack(b.build())
    expect(rateHz).toBeCloseTo(25, 0)
    expect(track.t.length).toBeGreaterThan(290)
    expect(track.t.length).toBeLessThan(310)
    expect(Math.max(...track.lat)).toBeLessThan(45.61)
    expect(warnings.join()).toMatch(/anomali/)
  })
})

describe('speed records', () => {
  it('a steady 20 kn run gives 20 kn on every record', () => {
    const tr = simTrack({ windFrom: 0, legs: [{ twa: 90, seconds: 300, kn: 20 }], noiseM: 0 })
    const a = analyzeTrack(tr, null, { foilOnKn: 7 })
    for (const key of ['s2', 's5', 's10', 's5x10', 'm100', 'm200', 'm500', 'nm'] as const) {
      expect(kn(a.summary.records[key])).toBeCloseTo(20, 0)
    }
    expect(kn(a.summary.records.s10)).toBeGreaterThan(19.8)
  })

  it('a burst counts more on the short windows than on the long ones', () => {
    // 60 s at 20 kn, 6 s at 30 kn, then 60 s at 20 kn again.
    const tr = simTrack({ windFrom: 0, legs: [{ twa: 90, seconds: 60, kn: 20 }, { twa: 90, seconds: 6, kn: 30 }, { twa: 90, seconds: 60, kn: 20 }], noiseM: 0 })
    const r = analyzeTrack(tr, null, { foilOnKn: 7 }).summary.records
    expect(kn(r.s5)).toBeCloseTo(30, 0)
    expect(kn(r.s2)).toBeGreaterThanOrEqual(kn(r.s5) - 0.1)
    expect(kn(r.s5)).toBeGreaterThan(kn(r.s10) + 1)
    expect(kn(r.m100)).toBeGreaterThan(kn(r.m200))
    expect(kn(r.m200)).toBeGreaterThan(kn(r.m500))
  })

  it('uses device speed when the file has it', () => {
    const tr = simTrack({ windFrom: 0, legs: [{ twa: 90, seconds: 120, kn: 18 }], noiseM: 3, seed: 4 }, true)
    const a = analyzeTrack(tr, null, { foilOnKn: 7 })
    expect(kn(a.summary.records.s2)).toBeCloseTo(18, 0)
  })
})

describe('foil detection', () => {
  it('counts a single flight between slow sections', () => {
    const tr = simTrack({ windFrom: 0, legs: [{ twa: 90, seconds: 120, kn: 15 }], slowSeconds: 60, noiseM: 1 })
    const a = analyzeTrack(tr, null, { foilOnKn: 7 })
    expect(a.summary.takeoffs).toBe(1)
    expect(a.summary.foilTime).toBeGreaterThan(115)
    expect(a.summary.foilTime).toBeLessThan(130)
  })
})

// Upwind with tacks, then downwind with jibes, wind from 270°.
const zigzag: SimLeg[] = [
  { twa: 55, seconds: 40, kn: 16 },
  { twa: -55, seconds: 40, kn: 16 },
  { twa: 55, seconds: 40, kn: 16 },
  { twa: -55, seconds: 40, kn: 16 },
  { twa: -140, seconds: 35, kn: 20 },
  { twa: 140, seconds: 35, kn: 20 },
  { twa: -140, seconds: 35, kn: 20 },
  { twa: 140, seconds: 35, kn: 20 },
]

describe('wind and manoeuvres', () => {
  it('finds the wind axis from the turns and the direction with a model prior', () => {
    const tr = simTrack({ windFrom: 270, legs: zigzag, noiseM: 1.5, seed: 7 })
    const legs = findLegs(tr)
    const turns = findTurns(tr, legs)
    expect(turns.length).toBe(7)
    const w = estimateWind(tr, legs, turns, { modelDir: 250 })
    expect(w.source).toBe('track')
    expect(Math.abs(angDiff(w.dir!, 270))).toBeLessThan(5)
    expect(w.confidence).toBeGreaterThan(0.8)
  })

  it('classifies tacks and jibes and their foiling', () => {
    const tr = simTrack({
      windFrom: 270,
      legs: zigzag,
      noiseM: 1.5,
      seed: 3,
      turns: { 1: { minKn: 3, seconds: 12 }, 5: { minKn: 2, seconds: 14 } },
    })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 270 })
    const tacks = a.maneuvers.filter((m) => m.kind === 'tack')
    const jibes = a.maneuvers.filter((m) => m.kind === 'jibe')
    expect(tacks.length).toBe(3)
    expect(jibes.length).toBe(3)
    expect(a.summary.tacksFoiled).toBe(2)
    expect(a.summary.jibesFoiled).toBe(2)
    expect(a.summary.upwindAngle!).toBeGreaterThan(50)
    expect(a.summary.upwindAngle!).toBeLessThan(60)
    expect(a.summary.downwindAngle!).toBeGreaterThan(134)
    expect(a.summary.downwindAngle!).toBeLessThan(146)
    expect(kn(a.summary.bestVmgUp)).toBeCloseTo(16 * Math.cos((55 * Math.PI) / 180), 0)
    // The bear-away between the upwind and downwind parts is on the same tack: not a manoeuvre.
    expect(a.maneuvers.length).toBe(6)
  })

  it('reads the wind from the legs, and keeps a tack the rider sails better', () => {
    // Better on starboard: 5° higher upwind and 5° deeper downwind than on port.
    const legs: SimLeg[] = []
    for (let k = 0; k < 12; k++) legs.push(k % 2 ? { twa: -60, seconds: 50, kn: 16 } : { twa: 50, seconds: 50, kn: 16 })
    for (let k = 0; k < 12; k++) legs.push(k % 2 ? { twa: 145, seconds: 45, kn: 20 } : { twa: -135, seconds: 45, kn: 20 })
    const tr = simTrack({ windFrom: 270, legs, noiseM: 1, seed: 13 })
    const foil = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 270 }).foil
    const raw = findLegs(tr)
    const turns = findTurns(tr, raw)
    const read = (guess: number) => curveMean(ownWind(tr, foil, raw, turns, guess)!, tr.t[0], tr.t[tr.t.length - 1])
    for (const guess of [262, 270, 277]) expect(Math.abs(angDiff(read(guess), 270))).toBeLessThan(1.5)
    // The better tack is still there with that wind.
    const a = analyzeTrack(tr, null, { foilOnKn: 7, modelWind: { dir: 280, speed: 7, gust: 9, hourly: [], label: 'test' } })
    expect(Math.abs(angDiff(a.wind.dir!, 270))).toBeLessThan(1.5)
    expect(a.sail!.upwind.P!.angle! - a.sail!.upwind.S!.angle!).toBeGreaterThan(6)
  })

  it('takes the best VMG from steady sailing only', () => {
    const tr = simTrack({ windFrom: 0, legs: [{ twa: 50, seconds: 60, kn: 14 }, { twa: 50, seconds: 30, kn: 20 }, { twa: 50, seconds: 60, kn: 14 }], noiseM: 0, slowSeconds: 0 })
    const legs = [{ i0: 0, i1: tr.t.length - 1 }]
    const foil = new Uint8Array(tr.t.length).fill(1)
    const best = (f: Uint8Array, turns: { i0: number; i1: number }[] = []) => kn(pointsOfSail(tr, f, 0, legs, turns).stats.bestVmgUp?.v)
    const vmg = (speed: number) => speed * Math.cos((50 * Math.PI) / 180)
    expect(best(foil)).toBeCloseTo(vmg(20), 0)
    // The fast part through a manoeuvre, or off the foil.
    expect(best(foil, [{ i0: 64, i1: 100 }])).toBeCloseTo(vmg(14), 0)
    expect(best(foil.map((_, i) => (i > 58 && i < 106 ? 0 : 1)))).toBeCloseTo(vmg(14), 0)
  })

  it('handles back-and-forth reaching with jibes only', () => {
    const legs: SimLeg[] = []
    for (let k = 0; k < 8; k++) legs.push({ twa: k % 2 ? -100 : 95, seconds: 50, kn: 19 })
    const tr = simTrack({ windFrom: 200, legs, noiseM: 1.5, seed: 11 })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, modelWind: { dir: 220, speed: 7, gust: 9, hourly: [], label: 'test' } })
    expect(Math.abs(angDiff(a.wind.dir!, 200))).toBeLessThan(8)
    expect(a.maneuvers.length).toBe(7)
    expect(a.maneuvers.every((m) => m.kind === 'jibe' && m.foiled)).toBe(true)
  })

  it('is not misled by bearing away and heading up more often than tacking and jibing', () => {
    // As in a real session (4/12/2026): up and down again and again on the same tack, a jibe or a tack now and then.
    // Halfway through, those turns point across the wind: the turns alone give the axis across it.
    const session = (up: number, down: number): SimLeg[] => {
      const [su, sd] = [{ twa: up, seconds: 40, kn: 16 }, { twa: down, seconds: 30, kn: 22 }]
      const [pu, pd] = [{ ...su, twa: -up }, { ...sd, twa: -down }]
      return Array.from({ length: 3 }, () => [su, sd, su, sd, pd, pu, pd, pu]).flat()
    }
    const model = (dir: number) => ({ dir, speed: 7, gust: 9, hourly: [], label: 'test' })
    const tr = simTrack({ windFrom: 70, legs: session(58, 135), noiseM: 1.5, seed: 2, wobble: true })
    const legs = findLegs(tr)
    expect(axialDist(estimateWind(tr, legs, findTurns(tr, legs), { modelDir: 82 }).dir!, 160)).toBeLessThan(10)
    // That way much of the steady sailing would be closer than 35° to the wind: the axis across is the one.
    for (const m of [model(82), model(50)]) expect(Math.abs(angDiff(analyzeTrack(tr, null, { foilOnKn: 7, modelWind: m }).wind.dir!, 70))).toBeLessThan(5)
    expect(axialDist(analyzeTrack(tr, null, { foilOnKn: 7 }).wind.dir!, 70)).toBeLessThan(5)
    // Closer upwind and deeper downwind, the wind across reads 47° upwind: only the model can tell.
    const deep = simTrack({ windFrom: 70, legs: session(50, 145), noiseM: 1.5, seed: 3, wobble: true })
    for (const m of [model(82), model(50)]) expect(Math.abs(angDiff(analyzeTrack(deep, null, { foilOnKn: 7, modelWind: m }).wind.dir!, 70))).toBeLessThan(5)
  })

  it('without a model it still guesses, but asks for confirmation', () => {
    const tr = simTrack({ windFrom: 270, legs: zigzag, noiseM: 1.5, seed: 9 })
    const a = analyzeTrack(tr, null, { foilOnKn: 7 })
    expect(a.wind.dir).not.toBeNull()
    expect(axialDist(a.wind.dir!, 270)).toBeLessThan(5)
    expect(a.wind.confidence).toBeLessThan(0.6)
  })

  it('reports per-tack upwind angles and a polar', () => {
    const tr = simTrack({ windFrom: 270, legs: zigzag, noiseM: 1, seed: 5 })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 270 })
    expect(a.sail?.upwind.S?.angle).toBeCloseTo(55, -1)
    expect(a.sail?.upwind.P?.angle).toBeCloseTo(55, -1)
    expect(a.polar!.length).toBeGreaterThan(4)
    const up = a.polar!.find((b) => Math.abs(b.twa - 57.5) < 3)
    // A high percentile of a noisy 16 kn: a little over it, more so without the slow seconds around the turns.
    expect(kn(up?.speed)).toBeGreaterThan(15.5)
    expect(kn(up?.speed)).toBeLessThan(17)
    // The summary keeps the same polar, compact, for the best polars over many sessions.
    expect(a.summary.polar).toHaveLength(a.polar!.length)
    const kept = a.summary.polar!.find(([twa]) => twa === up!.twa)!
    expect(kept[1]).toBeCloseTo(up!.speed, 2)
    expect(kept[2]).toBe(Math.round(up!.seconds))
    expect(analyzeTrack(tr, null, { foilOnKn: 7, windOverride: null }).summary.polar === undefined).toBe(false)
  })

  it('leaves the manoeuvres out of the polar, and a few seconds on either side of them', () => {
    const legs: SimLeg[] = [
      { twa: 140, seconds: 60, kn: 20 },
      { twa: -140, seconds: 60, kn: 20 },
      { twa: 140, seconds: 60, kn: 20 },
    ]
    const tr = simTrack({ windFrom: 270, legs })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 270 })
    expect(a.maneuvers).toHaveLength(2)
    const raw = findLegs(tr)
    const seconds = (r: ReturnType<typeof pointsOfSail>) => r.polar.reduce((s, b) => s + b.seconds, 0)
    const all = seconds(pointsOfSail(tr, a.foil, 270, raw))
    const kept = seconds(pointsOfSail(tr, a.foil, 270, raw, a.maneuvers))
    // About 4 s before and 4 s after each of the two jibes.
    expect(all - kept).toBeGreaterThan(10)
    expect(all - kept).toBeLessThan(24)
    // What the analysis keeps is the polar without them, marked as such.
    expect(a.polar!.reduce((s, b) => s + b.seconds, 0)).toBeCloseTo(kept, 5)
    expect(a.summary.polarV).toBe(POLAR_VERSION)
    expect(lacksPolar(a.summary)).toBe(false)
    expect(lacksPolar({ ...a.summary, polarV: undefined })).toBe(true)
  })
})

describe('points of sail', () => {
  it('keeps the reaching (waiting for friends) out of the upwind and downwind numbers', () => {
    // Upwind at 55°, then a long while back and forth across the wind (75° and 105°), then downwind at 140°.
    const legs: SimLeg[] = [...zigzag.slice(0, 4)]
    for (let k = 0; k < 4; k++) legs.push({ twa: 75, seconds: 60, kn: 15 }, { twa: -105, seconds: 60, kn: 18 })
    legs.push(...zigzag.slice(4))
    const tr = simTrack({ windFrom: 270, legs, noiseM: 1, seed: 21 })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 270 })
    expect(a.summary.upwindAngle!).toBeGreaterThan(50)
    expect(a.summary.upwindAngle!).toBeLessThan(60)
    expect(a.summary.downwindAngle!).toBeGreaterThan(134)
    expect(a.summary.downwindAngle!).toBeLessThan(146)
    expect(a.sail?.reach.S?.angle).toBeCloseTo(75, -1)
    expect(a.sail?.reach.P?.angle).toBeCloseTo(105, -1)
    expect(bestLegs(a.legs, 'reach', 1)?.legs).toBeGreaterThanOrEqual(6)
    expect(bestLegs(a.legs, 'up', 1)?.angle).toBeLessThan(60)
  })
})

describe('raw tracks', () => {
  it('positional speed matches the simulated speed', () => {
    const raw = simRaw({ windFrom: 0, legs: [{ twa: 60, seconds: 60, kn: 14 }], noiseM: 0 })
    const { track } = processTrack(raw)
    const mid = Math.floor(track.t.length / 2)
    expect(track.spd[mid] / KN).toBeCloseTo(14, 0)
  })
})

describe('back-and-forth reaching', () => {
  it('trusts the model rotation when the faster board is the broader one, and asks to confirm', () => {
    // Wind from 70°: one board sailed high (70°) and slow, the other broad (116°) and fast, turning by jibes.
    const legs: SimLeg[] = []
    for (let k = 0; k < 8; k++) legs.push(k % 2 ? { twa: -116, seconds: 50, kn: 24 } : { twa: 70, seconds: 50, kn: 17 })
    const tr = simTrack({ windFrom: 70, legs, noiseM: 1.5, seed: 13 })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, modelWind: { dir: 75, speed: 6, gust: 9, hourly: [], label: 'test' } })
    expect(a.wind.source).toBe('mixed')
    expect(Math.abs(angDiff(a.wind.dir!, 70))).toBeLessThan(8)
    expect(a.wind.confidence).toBeLessThan(0.6)
    expect(a.maneuvers.every((m) => m.kind === 'jibe')).toBe(true)
  })
})

describe('placeholder device data', () => {
  it('ignores a course column that is all zeros (Waterspeed) and still finds wind and manoeuvres', () => {
    const pts = simulate({ start: [45.61, 13.73], t0: T0, windFrom: 61, legs: zigzag.map((l) => ({ ...l })), noiseM: 1.5, seed: 17 })
    const b = new TrackBuilder()
    for (const p of pts) b.push(p.t, p.lat, p.lon, { sog: p.speed, cog: 0 })
    const { track, warnings } = processTrack(b.build())
    expect(warnings.join()).toMatch(/rotta del dispositivo ignorata/)
    const a = analyzeTrack(track, null, { foilOnKn: 7, modelWind: { dir: 61, speed: 8, gust: 14, hourly: [], label: 'test' } })
    expect(Math.abs(angDiff(a.wind.dir!, 61))).toBeLessThan(8)
    expect(a.maneuvers.filter((m) => m.kind === 'tack')).toHaveLength(3)
    expect(a.maneuvers.filter((m) => m.kind === 'jibe')).toHaveLength(3)
  })

  it('keeps a real device course', () => {
    const pts = simulate({ start: [45.61, 13.73], t0: T0, windFrom: 61, legs: zigzag, noiseM: 1, seed: 19 })
    const b = new TrackBuilder()
    for (let i = 0; i < pts.length; i++) {
      const j = Math.min(i + 1, pts.length - 1)
      const k = Math.max(i - 1, 0)
      b.push(pts[i].t, pts[i].lat, pts[i].lon, { cog: bearing(pts[k].lat, pts[k].lon, pts[j].lat, pts[j].lon) })
    }
    expect(processTrack(b.build()).warnings.join()).not.toMatch(/rotta/)
  })
})

describe('falls', () => {
  /** The tacks and jibes of a made-up session with the wind from 270°, and the falls outside them. */
  const session = (legs: SimLeg[], turns: NonNullable<SimOptions['turns']>, seed: number) => {
    const a = analyzeTrack(simTrack({ windFrom: 270, legs, noiseM: 0.5, seed, slowSeconds: 0, turns }), null, { foilOnKn: 7, windOverride: 270 })
    expect(a.summary.falls).toBe(a.maneuvers.filter((m) => m.fell).length + a.falls.length)
    return [...a.maneuvers.map((m) => `${m.kind} ${m.from}>${m.to} ${m.fell ? 'fell' : m.foiled ? 'foiled' : 'touched'}`), ...a.falls.map(() => 'fall')]
  }

  it('counts a change of tack with a long stop in the water as a failed manoeuvre', () => {
    // Second jibe: the rider falls on the way out and needs a minute to water start.
    const legs: SimLeg[] = [
      { twa: 130, seconds: 60, kn: 18 },
      { twa: -130, seconds: 60, kn: 18 },
      { twa: 150, seconds: 1, kn: 12 },
      { twa: 150, seconds: 60, kn: 0.5 },
      { twa: 130, seconds: 60, kn: 18 },
      { twa: -130, seconds: 60, kn: 18 },
    ]
    const turns = { 1: { seconds: 4, minKn: 12 }, 2: { minKn: 0.5, seconds: 2 }, 3: { minKn: 0.5, seconds: 4 } }
    expect(session(legs, turns, 23)).toEqual(['jibe S>P foiled', 'jibe P>S fell', 'jibe S>P foiled'])
  })

  it('tells a jibe from a tack by where the course crossed over, when the rider fell on the way out', () => {
    // From close-hauled through dead downwind to a reach, then in the water before settling: a jibe,
    // though both sides are closer to the wind than across it.
    const legs: SimLeg[] = [
      { twa: 45, seconds: 60, kn: 16 },
      { twa: -100, seconds: 1, kn: 14 },
      { twa: -100, seconds: 20, kn: 0.5 },
      { twa: -100, seconds: 60, kn: 16 },
    ]
    const turns = { 0: { via: 'jibe' as const, seconds: 6, minKn: 13 }, 1: { minKn: 0.5, seconds: 2 }, 2: { minKn: 0.5, seconds: 4 } }
    const tr = simTrack({ windFrom: 270, legs, noiseM: 1, seed: 37, slowSeconds: 0, turns })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 270 })
    expect(a.maneuvers.map((m) => `${m.kind} ${m.from}>${m.to} ${m.fell}`)).toEqual(['jibe S>P true'])
    expect(a.summary.falls).toBe(1)
  })

  it('does not count a jibe as missed for a fall well after it', () => {
    // A jibe, some wobbly seconds on the new tack (no straight leg yet), then a fall.
    const legs: SimLeg[] = [
      { twa: 45, seconds: 60, kn: 16 },
      { twa: -100, seconds: 2, kn: 15 },
      { twa: -70, seconds: 2, kn: 15 },
      { twa: -100, seconds: 2, kn: 15 },
      { twa: -70, seconds: 2, kn: 15 },
      { twa: -70, seconds: 20, kn: 0.5 },
      { twa: -70, seconds: 60, kn: 16 },
    ]
    const wobble = { seconds: 2, minKn: 14 }
    const turns = { 0: { via: 'jibe' as const, seconds: 6, minKn: 13 }, 1: wobble, 2: wobble, 3: wobble, 4: { minKn: 0.5, seconds: 2 }, 5: { minKn: 0.5, seconds: 4 } }
    const tr = simTrack({ windFrom: 270, legs, noiseM: 0.5, seed: 41, slowSeconds: 0, turns })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 270 })
    expect(a.maneuvers.map((m) => `${m.kind} ${m.from}>${m.to} ${m.foiled}`)).toEqual(['jibe S>P true'])
    expect(a.falls).toHaveLength(1)
    expect(a.summary.falls).toBe(1)
  })

  it('counts stopping all of a sudden as a fall, on a straight course too', () => {
    const crash = { minKn: 0.5, seconds: 2 }
    const reach = (kn: number, twa = -120): SimLeg => ({ twa, seconds: 60, kn })
    const water: SimLeg = { twa: -120, seconds: 30, kn: 0.5 }
    // Off again on the same tack, on the other one (the board turned round in the water), or not at all.
    expect(session([reach(19), water, reach(19)], { 0: crash, 1: crash }, 43)).toEqual(['fall'])
    expect(session([reach(19), water, reach(19, 120)], { 0: crash, 1: { minKn: 0.5, seconds: 4 } }, 43)).toEqual(['fall'])
    expect(session([reach(19), water], { 0: crash }, 43)).toEqual(['fall'])
    // Nor does heading up a little make it a stop for the end of the session.
    expect(session([reach(19), { twa: -108, seconds: 2, kn: 19 }, { ...water, twa: -108 }], { 0: { seconds: 4, minKn: 18 }, 1: crash }, 43)).toEqual(['fall'])
    // A light day: slower, but still flying.
    expect(session([reach(13.5), water, reach(13.5)], { 0: crash, 1: crash }, 43)).toEqual(['fall'])
    // Turned up before, but going straight by then: no tack, even when off again on the other one.
    expect(
      session(
        [{ twa: -75, seconds: 60, kn: 17 }, { twa: -38, seconds: 7, kn: 14 }, { ...water, twa: -38 }, { twa: 75, seconds: 60, kn: 17 }],
        { 0: { seconds: 4, minKn: 14 }, 1: crash, 2: { minKn: 0.5, seconds: 4 } },
        53,
      ),
    ).toEqual(['fall'])
  })

  it('does not count slowing down to the least speed that keeps the board up, and then stopping', () => {
    const down = { minKn: 0.5, seconds: 2 }
    const reach = (twa = -120): SimLeg => ({ twa, seconds: 60, kn: 19 })
    const water: SimLeg = { twa: -120, seconds: 30, kn: 0.5 }
    // From 19 to 10.5 kn little by little; then down, at once or after flying on for a while.
    for (const seconds of [1, 15]) {
      const slowly = (...then: SimLeg[]) =>
        session([reach(), { twa: -120, seconds, kn: 10.5 }, water, ...then], { 0: { minKn: 10.5, seconds: 12 }, 1: down, 2: { minKn: 0.5, seconds: 4 } }, 47)
      expect(slowly(reach())).toEqual([])
      expect(slowly(reach(120))).toEqual([])
      expect(slowly()).toEqual([])
    }
    // Or all the way down without a break, some 2 kn a second.
    const evenly = [17, 15.5, 14, 12.5, 10, 7.5, 5, 2.5].map((kn): SimLeg => ({ twa: -120, seconds: 0, kn }))
    expect(session([reach(), ...evenly, water], Object.fromEntries([...evenly, water].map((_, k) => [k, { seconds: 1 }])), 47)).toEqual([])
    // Slowed down in a moment, but then flying on.
    expect(session([reach(), { twa: -120, seconds: 6, kn: 10.5 }, water, reach()], { 0: { minKn: 10.5, seconds: 2 }, 1: down, 2: down }, 47)).toEqual([])
    // Off the foil and slogging, heading up in the water.
    expect(session([{ twa: -135, seconds: 60, kn: 19 }, { twa: -57, seconds: 60, kn: 16 }], { 0: { minKn: 0, seconds: 40 } }, 29)).toEqual([])
    // Heading up or bearing away a little in the meantime.
    for (const twa of [-85, -130]) expect(session([reach(-105), { twa, seconds: 1, kn: 9 }, { ...water, twa }, reach()], { 0: { minKn: 9, seconds: 8 }, 1: down, 2: down }, 61)).toEqual([])
  })

  it('tells a fall when a watch loses the GPS under water', () => {
    const legs: SimLeg[] = [
      { twa: -110, seconds: 60, kn: 15 },
      { twa: -110, seconds: 60, kn: 0.5 },
      { twa: -110, seconds: 60, kn: 15 },
    ]
    const raw = simRaw({ windFrom: 270, legs, noiseM: 0.5, seed: 67, slowSeconds: 0, turns: { 0: { minKn: 0.5, seconds: 1 }, 1: { minKn: 0.5, seconds: 2 } } }, true)
    // Still sailing 64 s in, stopped a second later.
    const falls = (...lost: [number, number][]) => {
      const b = new TrackBuilder()
      raw.t.forEach((t, i) => {
        if (!lost.some(([from, seconds]) => t >= T0 + from * 1000 && t <= T0 + (from + seconds) * 1000)) b.push(t, raw.lat[i], raw.lon[i], { sog: raw.sog![i] })
      })
      return analyzeTrack(processTrack(b.build()).track, null, { foilOnKn: 7, windOverride: 270 }).summary.falls
    }
    // For long, or for a few seconds.
    expect(falls([65, 30])).toBe(1)
    expect(falls([65, 6])).toBe(1)
    // A hole a little before does not hide it.
    expect(falls([56, 4])).toBe(1)
    // Lost while still sailing: nobody knows how it stopped.
    expect(falls([56, 30])).toBe(0)
  })

  it('counts heading up or bearing away into the water as a fall, once each time off the foil', () => {
    const slow = { minKn: 0.5, seconds: 2 }
    const reach = (twa: number): SimLeg => ({ twa, seconds: 60, kn: 18 })
    const water = (twa: number): SimLeg => ({ twa, seconds: 20, kn: 0.5 })
    const into = (from: number, to: number, then: SimLeg[]) =>
      session(
        [{ twa: from, seconds: 60, kn: 18 }, { twa: to, seconds: 1, kn: 15 }, { twa: to, seconds: 8, kn: 0.5 }, { twa: to, seconds: 18, kn: 3.5 }, { twa: to, seconds: 12, kn: 0.5 }, ...then],
        { 0: { seconds: 3, minKn: 15 }, 1: slow, 2: slow, 3: slow, 4: { minKn: 0.5, seconds: 4 } },
        103,
      )
    const on: SimLeg[] = [{ twa: 60, seconds: 60, kn: 16 }]
    expect(into(95, 130, on)).toEqual(['fall'])
    expect(into(105, 60, on)).toEqual(['fall'])
    // Off on the other tack: changed in the water, neither a tack nor a jibe.
    expect(into(105, 60, [{ twa: -60, seconds: 60, kn: 16 }])).toEqual(['fall'])
    // Hardly up on the foil after a water start, and heading up: no tack, just getting going, unless it
    // went wrong at speed.
    const gettingGoing = (kn: number) =>
      session(
        [reach(80), { ...water(80), kn: 4 }, { twa: 25, seconds: 1, kn }, water(25), reach(60)],
        { 0: { minKn: 4, seconds: 10 }, 1: { minKn: 9, seconds: 4 }, 2: slow, 3: slow },
        107,
      )
    expect(gettingGoing(9)).toEqual([])
    expect(gettingGoing(14)).toEqual(['fall'])
    // Off the foil and slow for a while before stopping; or sailing again, and then stopping.
    const off = (...then: SimLeg[]) =>
      session([reach(105), { twa: 60, seconds: 1, kn: 12 }, ...then, water(60), reach(60)], { 0: { seconds: 3, minKn: 13 }, 1: slow, 2: slow, 3: slow, 4: slow }, 109)
    expect(off({ twa: 60, seconds: 12, kn: 3.5 })).toEqual(['fall'])
    expect(off({ twa: 60, seconds: 4, kn: 3.5 }, { twa: 60, seconds: 5, kn: 6.6 })).toEqual([])
    // The session ends there: heading up was to stop.
    expect(into(105, 60, [])).toEqual([])
    expect(into(95, 130, [])).toEqual(['fall'])
  })

  it('leaves out a change of tack that starts off the foil', () => {
    // Down off the foil, a slow jibe while sailing in the water, then up again.
    const legs: SimLeg[] = [
      { twa: -120, seconds: 60, kn: 18 },
      { twa: -120, seconds: 20, kn: 5 },
      { twa: 120, seconds: 60, kn: 18 },
    ]
    const tr = simTrack({ windFrom: 270, legs, noiseM: 1, seed: 47, slowSeconds: 0, turns: { 0: { minKn: 5, seconds: 6 }, 1: { minKn: 4, seconds: 8 } } })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 270 })
    expect(a.maneuvers).toHaveLength(0)
    expect(a.summary.jibes).toBe(0)
  })

  it('counts a jibe as failed when the rider goes in and sets off again on the same tack', () => {
    // Through dead downwind on the foil, in the water a few seconds later, the board turned back round
    // there and off again on starboard: no change of tack, but a jibe that failed.
    const legs: SimLeg[] = [
      { twa: 110, seconds: 60, kn: 18 },
      { twa: -150, seconds: 2, kn: 11 },
      { twa: -150, seconds: 20, kn: 0.5 },
      { twa: 110, seconds: 5, kn: 1 },
      { twa: 110, seconds: 60, kn: 17 },
    ]
    const turns = {
      0: { via: 'jibe' as const, seconds: 4, minKn: 14 },
      1: { minKn: 0.5, seconds: 3 },
      2: { minKn: 0.5, seconds: 6 },
      3: { minKn: 1, seconds: 4 },
    }
    const tr = simTrack({ windFrom: 270, legs, noiseM: 1, seed: 53, slowSeconds: 0, turns })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 270 })
    expect(a.maneuvers.map((m) => `${m.kind} ${m.from}>${m.to} ${m.fell}`)).toEqual(['jibe S>P true'])
    expect(a.falls).toHaveLength(0)
    expect(a.summary.falls).toBe(1)
  })

  it('counts a tack as failed when the rider falls before getting back up to speed', () => {
    // Out of the tack on the foil, but slower, bearing away to stay up, and in the water 12 s later.
    const legs: SimLeg[] = [
      { twa: 50, seconds: 60, kn: 18 },
      { twa: -100, seconds: 9, kn: 10 },
      { twa: -100, seconds: 20, kn: 0.5 },
      { twa: -60, seconds: 60, kn: 17 },
    ]
    const turns = { 0: { via: 'tack' as const, seconds: 4, minKn: 9 }, 1: { minKn: 0.5, seconds: 3 }, 2: { minKn: 0.5, seconds: 4 } }
    const tr = simTrack({ windFrom: 270, legs, noiseM: 1, seed: 59, slowSeconds: 0, turns })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 270 })
    expect(a.maneuvers.map((m) => `${m.kind} ${m.from}>${m.to} ${m.fell}`)).toEqual(['tack S>P true'])
    expect(a.falls).toHaveLength(0)
    expect(a.summary.falls).toBe(1)
  })

  it('counts a tack as failed when the rider comes off the foil after it and stops soon after', () => {
    // Out of the tack, down off the foil 10 s later, a few seconds slogging, then stopped.
    const legs: SimLeg[] = [
      { twa: 50, seconds: 60, kn: 18 },
      { twa: -90, seconds: 8, kn: 10 },
      { twa: -90, seconds: 6, kn: 3.5 },
      { twa: -90, seconds: 30, kn: 0.5 },
      { twa: -60, seconds: 60, kn: 17 },
    ]
    const turns = {
      0: { via: 'tack' as const, seconds: 4, minKn: 9 },
      1: { minKn: 3.5, seconds: 3 },
      2: { minKn: 0.5, seconds: 3 },
      3: { minKn: 0.5, seconds: 4 },
    }
    const tr = simTrack({ windFrom: 270, legs, noiseM: 1, seed: 61, slowSeconds: 0, turns })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 270 })
    expect(a.maneuvers.map((m) => `${m.kind} ${m.from}>${m.to} ${m.fell}`)).toEqual(['tack S>P true'])
    expect(a.summary.falls).toBe(1)
  })

  it('does not take a crash for a tack when the board swings through the wind after it', () => {
    // Close-hauled, a crash on a straight course, the board blown round through the wind at a crawl,
    // in the water, then off again on the old tack.
    const legs: SimLeg[] = [
      { twa: 35, seconds: 60, kn: 18 },
      { twa: 35, seconds: 1, kn: 4 },
      { twa: -80, seconds: 1, kn: 2.5 },
      { twa: -80, seconds: 20, kn: 0.5 },
      { twa: 45, seconds: 60, kn: 17 },
    ]
    const turns = {
      0: { minKn: 4, seconds: 2 },
      1: { via: 'tack' as const, minKn: 2.5, seconds: 2 },
      2: { minKn: 0.5, seconds: 2 },
      3: { minKn: 0.5, seconds: 8 },
    }
    const tr = simTrack({ windFrom: 270, legs, noiseM: 1, seed: 71, slowSeconds: 0, turns })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 270 })
    expect(a.maneuvers).toHaveLength(0)
    expect(a.summary.falls).toBe(1)
  })

  it('counts a jibe cut short by a fall, though the rider sets off again on the same tack', () => {
    // Bearing away quickly from a reach, in the water before dead downwind, then off again on starboard.
    const legs: SimLeg[] = [
      { twa: 100, seconds: 60, kn: 18 },
      { twa: 150, seconds: 1, kn: 13 },
      { twa: 150, seconds: 25, kn: 0.5 },
      { twa: 100, seconds: 60, kn: 17 },
    ]
    const turns = { 0: { seconds: 3, minKn: 15 }, 1: { minKn: 0.5, seconds: 2 }, 2: { minKn: 0.5, seconds: 6 } }
    const tr = simTrack({ windFrom: 270, legs, noiseM: 0.5, seed: 73, slowSeconds: 0, turns })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 270 })
    expect(a.maneuvers.map((m) => `${m.kind} ${m.from}>${m.to} ${m.fell}`)).toEqual(['jibe S>P true'])
    expect(a.falls).toHaveLength(0)
    expect(a.summary.falls).toBe(1)
  })

  it('counts half a tack as failed, unless the session ends with it', () => {
    // Heading up, quickly or slowly, and in the water before getting through the wind.
    const half = (seconds: number, then: SimLeg[]) =>
      session(
        [{ twa: -75, seconds: 60, kn: 16 }, { twa: -15, seconds: 1, kn: 11 }, { twa: -15, seconds: 30, kn: 0.5 }, ...then],
        { 0: { seconds, minKn: 12 }, 1: { minKn: 0.5, seconds: 2 }, 2: { minKn: 0.5, seconds: 6 } },
        79,
      )
    for (const seconds of [3, 10, 20]) {
      expect(half(seconds, [{ twa: -75, seconds: 60, kn: 16 }])).toEqual(['tack P>S fell'])
      expect(half(seconds, [{ twa: 75, seconds: 60, kn: 16 }])).toEqual(['tack P>S fell'])
      // Made to stop before the shallows, whether or not the rider then drifts ashore.
      expect(half(seconds, [])).toEqual([])
      expect(half(seconds, [{ twa: 100, seconds: 40, kn: 4 }])).toEqual([])
    }
  })

  it('counts a whole tack that ends in the water as failed, even at the end of the session', () => {
    const legs: SimLeg[] = [
      { twa: -55, seconds: 60, kn: 16 },
      { twa: 70, seconds: 2, kn: 9 },
      { twa: 70, seconds: 40, kn: 0.5 },
    ]
    expect(session(legs, { 0: { via: 'tack', seconds: 4, minKn: 9 }, 1: { minKn: 0.5, seconds: 2 } }, 83)).toEqual(['tack P>S fell'])
  })

  it('counts a jibe as failed when the watch loses the GPS under water for a long time', () => {
    // In the water 5 s after dead downwind; the watch finds the GPS again 40 s later.
    const legs: SimLeg[] = [
      { twa: 120, seconds: 60, kn: 18 },
      { twa: -120, seconds: 3, kn: 13 },
      { twa: -120, seconds: 60, kn: 0.5 },
      { twa: -120, seconds: 60, kn: 17 },
    ]
    const turns = { 0: { via: 'jibe' as const, seconds: 4, minKn: 13 }, 1: { minKn: 0.5, seconds: 1 }, 2: { minKn: 0.5, seconds: 4 } }
    const raw = simRaw({ windFrom: 270, legs, noiseM: 0.5, seed: 89, slowSeconds: 0, turns })
    const under = T0 + (4 + 60 + 4 + 3) * 1000
    const b = new TrackBuilder()
    raw.t.forEach((t, i) => {
      if (t < under || t > under + 40_000) b.push(t, raw.lat[i], raw.lon[i])
    })
    const a = analyzeTrack(processTrack(b.build()).track, null, { foilOnKn: 7, windOverride: 270 })
    expect(a.maneuvers.map((m) => `${m.kind} ${m.from}>${m.to} ${m.fell}`)).toEqual(['jibe S>P true'])
    expect(a.summary.falls).toBe(1)
  })

  it('ends a jibe once the rider goes straight again at a good speed', () => {
    // Out of the same jibe, and in the water after some seconds on a straight course.
    const after = (kn: number, seconds: number, turning = 5) =>
      session(
        [{ twa: 130, seconds: 60, kn: 20 }, { twa: -110, seconds, kn }, { twa: -110, seconds: 30, kn: 0.5 }, { twa: -60, seconds: 60, kn: 16 }],
        { 0: { via: 'jibe', seconds: turning, minKn: kn }, 1: { minKn: 0.5, seconds: 2 }, 2: { minKn: 0.5, seconds: 4 } },
        97,
      )
    // Never got its speed back.
    expect(after(9, 9)).toEqual(['jibe S>P fell'])
    // Hardly on the new course.
    expect(after(15, 2)).toEqual(['jibe S>P fell'])
    // Sailing again: then it was a fall of its own.
    expect(after(15, 9)).toEqual(['jibe S>P foiled', 'fall'])
    expect(after(20, 5, 2)).toEqual(['jibe S>P foiled', 'fall'])
    // Slow, but up for long enough: then the rider stopped.
    expect(after(9, 17)).toEqual(['jibe S>P foiled'])
  })
})

describe('manoeuvres close together', () => {
  it('counts three jibes in a row, with no straight leg between them, as three', () => {
    const legs: SimLeg[] = [
      { twa: -95, seconds: 60, kn: 17 },
      { twa: 115, seconds: 6, kn: 17 },
      { twa: -100, seconds: 6, kn: 17 },
      { twa: 130, seconds: 60, kn: 18 },
    ]
    const turn = { via: 'jibe' as const, seconds: 7, minKn: 14 }
    const tr = simTrack({ windFrom: 270, legs, noiseM: 0.5, seed: 103, turns: { 0: turn, 1: turn, 2: turn } })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 270 })
    expect(a.maneuvers.map((m) => `${m.kind} ${m.from}>${m.to} ${m.foiled}`)).toEqual(['jibe P>S true', 'jibe S>P true', 'jibe P>S true'])
  })

  it('finds two jibes a few seconds apart with no straight leg between them', () => {
    const legs: SimLeg[] = [
      { twa: 75, seconds: 60, kn: 18 },
      { twa: -110, seconds: 6, kn: 18 },
      { twa: 75, seconds: 60, kn: 18 },
    ]
    const tr = simTrack({ windFrom: 83, legs, noiseM: 1, seed: 31, turns: { 0: { seconds: 7, minKn: 14 }, 1: { seconds: 7, minKn: 14 } } })
    const a = analyzeTrack(tr, null, { foilOnKn: 7, windOverride: 83 })
    expect(a.maneuvers.map((m) => `${m.kind} ${m.from}>${m.to} ${m.foiled}`)).toEqual(['jibe S>P true', 'jibe P>S true'])
  })
})

describe('shared wind', () => {
  it('averages estimates that agree, across north', () => {
    const w = sharedWind([
      { dir: 350, weight: 1 },
      { dir: 10, weight: 1 },
    ])!
    expect(Math.abs(angDiff(w, 0))).toBeLessThan(0.5)
  })

  it('leans towards the more confident estimate', () => {
    const w = sharedWind([
      { dir: 80, weight: 0.9 },
      { dir: 100, weight: 0.3 },
    ])!
    expect(w).toBeGreaterThan(80)
    expect(w).toBeLessThan(90)
  })

  it('gives up when the riders disagree, and ignores unknown winds', () => {
    expect(sharedWind([{ dir: 80, weight: 1 }, { dir: 200, weight: 1 }])).toBeNull()
    expect(sharedWind([{ dir: null, weight: 1 }])).toBeNull()
    expect(sharedWind([{ dir: 82, weight: 0.6 }, { dir: null, weight: 0 }])).toBeCloseTo(82)
  })

  it('leaves the surest of them when they disagree', () => {
    expect(surestWind([{ dir: 80, weight: 0.5 }, { dir: null, weight: 1 }, { dir: 200, weight: 0.9 }])).toBe(200)
    expect(surestWind([{ dir: null, weight: 1 }])).toBeNull()
  })
})

describe('heel', () => {
  const legs: SimLeg[] = [
    { twa: 55, seconds: 60, kn: 16 },
    { twa: -55, seconds: 60, kn: 16 },
    { twa: 55, seconds: 60, kn: 20 },
    { twa: -55, seconds: 60, kn: 20 },
  ]
  const base = simTrack({ windFrom: 270, legs })
  const windward = (deg: (i: number) => number) => Float32Array.from(base.t, (_, i) => (norm180(270 - base.crs[i]) > 0 ? deg(i) : -deg(i)))

  it('reads the heel towards the wind on either tack', () => {
    // Roll is positive with the starboard side down: on starboard tack that is towards the wind.
    const a = analyzeTrack({ ...base, roll: windward(() => 15) }, null, { foilOnKn: 7, windOverride: 270 })
    expect(a.heel!.up!.heel).toBeCloseTo(15, 0)
    expect(a.heel!.up!.S).toBeCloseTo(15, 0)
    expect(a.heel!.up!.P).toBeCloseTo(15, 0)
    expect(a.heel!.down).toBeNull()
    expect(analyzeTrack(base, null, { foilOnKn: 7, windOverride: 270 }).heel).toBeNull()
  })

  it('tells the tacks apart, and leaning away from the wind', () => {
    const starboard = (i: number) => norm180(270 - base.crs[i]) > 0
    const a = analyzeTrack({ ...base, roll: windward((i) => (starboard(i) ? 10 : 20)) }, null, { foilOnKn: 7, windOverride: 270 })
    expect(a.heel!.up!.S).toBeCloseTo(10, 0)
    expect(a.heel!.up!.P).toBeCloseTo(20, 0)
    const away = analyzeTrack({ ...base, roll: windward(() => -5) }, null, { foilOnKn: 7, windOverride: 270 })
    expect(away.heel!.up!.heel).toBeCloseTo(-5, 0)
  })
})
