import { describe, expect, it } from 'vitest'
import { analyzeTrack } from '../src/lib/analysis/analyze'
import { crewWind, curveMean, curveSpan, groupWind, keptWind, windAtTime, windGuess, windPerPoint, type WindGuess } from '../src/lib/analysis/windShift'
import { crewFor, crewKey, sameWater, type WindCandidate } from '../src/lib/crewWind'
import { angDiff } from '../src/lib/geo'
import type { SimLeg } from '../src/lib/sim'
import type { OwnWind, Track } from '../src/lib/types'
import { simTrack, T0 } from './helpers'

const MIN = 60_000
const OPTS = { foilOnKn: 7 }

/**
 * A rider going round upwind and downwind on both tacks for `minutes`, in a wind turning steadily from
 * `from` to `to` (deg). `habit`: how much higher (deg) they sail with starboard tack than with port,
 * upwind and downwind alike.
 */
function session(minutes: number, from: number, to: number, habit = 0): Track {
  const windAt = (s: number) => from + ((to - from) * s) / (minutes * 60)
  // Upwind on starboard, tack, upwind on port, bear away, downwind on port, jibe, downwind on starboard.
  const round: [number, number][] = [
    [50 - habit / 2, 1],
    [50 + habit / 2, -1],
    [140 + habit / 2, -1],
    [140 - habit / 2, 1],
  ]
  const legs: SimLeg[] = []
  // After the slow start; each leg and the turn after it take 66 s.
  for (let s = 24; s < minutes * 60 - 100; ) {
    for (const [angle, side] of round) {
      // The same angle to the wind of the moment: the simulator's wind stays at `from`.
      legs.push({ twa: side * angle - (windAt(s + 30) - from), seconds: 60, kn: angle < 90 ? 16 : 20 })
      s += 66
    }
  }
  return simTrack({ windFrom: from, legs })
}

const end = (tr: Track) => tr.t[tr.t.length - 1]

describe('a wind that turns during the session', () => {
  it('is followed moment by moment', () => {
    const tr = session(60, 80, 100)
    const a = analyzeTrack(tr, null, OPTS)
    expect(a.wind.curve).toBeTruthy()
    for (const m of [15, 30, 45]) expect(Math.abs(angDiff(80 + m / 3, windAtTime(a.wind.dir!, a.wind.curve, T0 + m * MIN)))).toBeLessThan(2.5)
    const { lo, hi } = curveSpan(a.wind.curve!, tr.t[0], end(tr))
    expect(angDiff(lo, hi)).toBeGreaterThan(14)
    // Each point is measured against the wind of its moment.
    expect(a.windAt![0]).toBeLessThan(a.windAt![a.windAt!.length - 1] - 10)
    // The headline wind is the session's mean.
    expect(Math.abs(angDiff(90, a.wind.dir!))).toBeLessThan(2)
  })

  it('stays one wind when it did not turn', () => {
    const a = analyzeTrack(session(45, 90, 90), null, OPTS)
    expect(a.windAt!.every((w) => Math.abs(angDiff(90, w)) < 1)).toBe(true)
    expect(Math.abs(angDiff(90, a.wind.dir!))).toBeLessThan(0.5)
  })

  it('is not read from going back and forth on one line', () => {
    const legs: SimLeg[] = []
    for (let k = 0; k < 7; k++) legs.push({ twa: 50, seconds: 60, kn: 16 }, { twa: -50, seconds: 60, kn: 16 }, { twa: -140, seconds: 60, kn: 20 }, { twa: 140, seconds: 60, kn: 20 })
    // Not square to the wind: out it looks like sailing upwind on one tack, back like downwind on the other.
    for (let k = 0; k < 15; k++) legs.push({ twa: 64, seconds: 60, kn: 22 }, { twa: -116, seconds: 60, kn: 22 })
    for (const seed of [5, 7]) {
      const a = analyzeTrack(simTrack({ windFrom: 90, legs, noiseM: 1, seed }), null, OPTS)
      expect(a.windAt!.every((w) => Math.abs(angDiff(90, w)) < 2.5)).toBe(true)
      expect(Math.abs(angDiff(90, a.wind.dir!))).toBeLessThan(1)
      // Nor does the best VMG come from there.
      expect(((a.summary.bestVmgUp ?? 0) * 3600) / 1852).toBeLessThan(11)
    }
  })

  it('is not known with too little to go by', () => {
    const tr = simTrack({ windFrom: 90, legs: [{ twa: 50, seconds: 60, kn: 16 }, { twa: -100, seconds: 60, kn: 20 }, { twa: 100, seconds: 60, kn: 20 }, { twa: -100, seconds: 60, kn: 20 }] })
    const a = analyzeTrack(tr, null, { ...OPTS, windOverride: 90 })
    expect(a.summary.windOwn).toBeNull()
    expect(a.wind.curve).toBeNull()
    expect(a.windAt!.every((w) => w === 90)).toBe(true)
  })

  it("tells a rider's better tack from the wind with a crew", () => {
    // Starboard 4° higher than port for one, port 4° higher for the other: alone, each reads it as wind.
    const tr = session(60, 80, 100, 4)
    const alone = analyzeTrack(tr, null, OPTS)
    expect(Math.abs(alone.sail!.upwind.S!.angle - alone.sail!.upwind.P!.angle)).toBeLessThan(1)
    const mate = analyzeTrack(session(60, 80, 100, -4), null, OPTS)
    const a = analyzeTrack(tr, null, { ...OPTS, crewWind: [mate.summary.windOwn!] })
    expect(a.wind.crew).toEqual([0])
    expect(Math.abs(a.wind.habit! - 4)).toBeLessThan(1)
    expect(Math.abs(a.sail!.upwind.S!.angle - 48)).toBeLessThan(1)
    expect(Math.abs(a.sail!.upwind.P!.angle - 52)).toBeLessThan(1)
    expect(Math.abs(a.sail!.downwind.S!.angle - 138)).toBeLessThan(1)
    expect(Math.abs(a.sail!.downwind.P!.angle - 142)).toBeLessThan(1)
    expect(Math.abs(angDiff(90, windAtTime(a.wind.dir!, a.wind.curve, T0 + 30 * MIN)))).toBeLessThan(1.5)
  })

  it('keeps the wind set by hand, turning as the track says', () => {
    const tr = session(60, 80, 100)
    const a = analyzeTrack(tr, null, { ...OPTS, windOverride: 95 })
    expect(a.wind.dir).toBe(95)
    expect(a.wind.curve).toBeTruthy()
    expect(Math.abs(angDiff(95, curveMean(a.wind.curve!, tr.t[0], end(tr))))).toBeLessThan(0.5)
  })
})

/** A rider's own wind, one value every five minutes from T0. */
const own = (dirs: number[], sd = 1): OwnWind => ({ t: dirs.map((_, k) => T0 + k * 5 * MIN), dir: dirs, sd: dirs.map(() => sd) })

describe("the crew's wind", () => {
  it('averages out the riders’ habits', () => {
    const c = crewWind(own([90, 92, 94, 96]), [own([92, 94, 96, 98])], 93)!
    expect(c.curve.t).toEqual(own([0, 0, 0, 0]).t)
    expect(c.curve.dir).toEqual([91, 93, 95, 97])
    expect(c.offset).toBeCloseTo(-1)
    expect(c.used).toEqual([0])
  })

  it('turns a wind guessed the wrong way round and leaves out one that is not the same wind', () => {
    const c = crewWind(own([90, 92, 94, 96]), [own([140, 142, 144, 146]), own([272, 274, 276, 278])], 93)!
    expect(c.used).toEqual([1])
    expect(c.curve.dir).toEqual([91, 93, 95, 97])
    expect(crewWind(own([90, 92]), [own([150, 150])], 91)).toBeNull()
  })

  it('takes the riders on the same water at the same time, once each', () => {
    const where = { start: T0, end: T0 + 60 * MIN, bbox: [45.6, 10.6, 45.62, 10.65] as [number, number, number, number] }
    let k = 0
    const cand = (id: string, rider: string, over: Partial<WindCandidate['summary']> = {}): WindCandidate => ({
      id,
      rider,
      name: id,
      summary: { ...where, windOwn: own([90 + k, 91 + k++]), ...over },
    })
    const adri = cand('adri', 'user:a')
    const c = crewFor({ ids: ['s1', 'c1'], rider: 'me', summary: where }, [
      cand('s1', 'me'),
      cand('c1', 'me'),
      // Another device of the same rider.
      cand('mine2', 'me'),
      adri,
      // The same track kept on this device too.
      { ...adri, id: 'adri-here', rider: 'name:Adri' },
      cand('far', 'user:b', { bbox: [45.7, 10.6, 45.72, 10.65] }),
      cand('late', 'user:c', { start: T0 + 57 * MIN, end: T0 + 90 * MIN }),
      cand('before', 'user:d', { windOwn: null }),
      { ...cand('example', 'name:Amico'), demo: true },
      cand('gio', 'name:Gio', { start: T0 + 30 * MIN, end: T0 + 80 * MIN }),
    ])
    expect(c.names).toEqual(['adri', 'gio'])
    expect(crewKey(c)).toContain('adri')
    expect(crewKey(null)).toBeNull()
  })
})

describe('one wind for riders side by side', () => {
  const guess = (dir: number | null, track: OwnWind | null = null, weight = 0.6): WindGuess => ({ dir, weight, own: track })
  const wind = (...riders: WindGuess[]) => groupWind(riders, [], T0, T0 + 15 * MIN)

  it('is the one their tracks agree on, whatever each one’s page says', () => {
    // Set by hand by one of them, a few degrees off.
    const w = wind(guess(101, own([90, 92, 94, 96]), 1), guess(95, own([92, 94, 96, 98])))!
    expect(w.curve!.dir).toEqual([91, 93, 95, 97])
    expect(w.dir).toBeCloseTo(94)
  })

  it('goes by whoever else was on the water', () => {
    const w = groupWind([guess(90, own([90, 90])), guess(92, own([92, 92]))], [own([100, 100])], T0, T0 + 5 * MIN)!
    expect(w.dir).toBeCloseTo(94)
  })

  it('is between their winds when the tracks say no more', () => {
    const w = wind(guess(350), guess(10))!
    expect(Math.abs(angDiff(w.dir, 0))).toBeLessThan(0.5)
    expect(w.curve).toBeNull()
    // One track only: the wind it was read from, turning as on its own page.
    expect(wind(guess(90, own([90, 92, 94, 96])), guess(94))!.curve!.dir).toEqual([90, 92, 94, 96])
  })

  it('is none when they disagree', () => {
    expect(wind(guess(80, own([80, 80])), guess(200, own([200, 200])))).toBeNull()
    expect(wind(guess(null), guess(null))).toBeNull()
  })

  it('measures everybody alike', () => {
    // Starboard 4° higher than port for one, port 4° higher for the other, who set the wind by hand.
    const tracks = [session(60, 80, 100, 4), session(60, 80, 100, -4)]
    const [mine, theirs] = tracks.map((tr) => analyzeTrack(tr, null, OPTS).summary)
    const w = groupWind([windGuess(null, mine), windGuess(97, theirs)], [], T0, end(tracks[0]))!
    const [a, b] = tracks.map((tr) => analyzeTrack(tr, null, { ...OPTS, groupWind: w }))
    expect(a.wind.curve).toEqual(w.curve)
    expect(b.wind.curve).toEqual(w.curve)
    expect(b.wind.dir).toBe(a.wind.dir)
    expect(Math.abs(angDiff(90, windAtTime(w.dir, w.curve, T0 + 30 * MIN)))).toBeLessThan(1.5)
    for (const [x, starboard, port] of [[a, 48, 52], [b, 52, 48]] as const) {
      expect(Math.abs(x.sail!.upwind.S!.angle - starboard)).toBeLessThan(1)
      expect(Math.abs(x.sail!.upwind.P!.angle - port)).toBeLessThan(1)
    }
  })

  it('is for the same water', () => {
    expect(sameWater([[45.6, 10.6, 45.62, 10.65], [45.63, 10.6, 45.65, 10.65]])).toBe(true)
    expect(sameWater([[45.6, 10.6, 45.62, 10.65], [45.7, 10.6, 45.72, 10.65]])).toBe(false)
  })
})

describe('reading a wind curve', () => {
  const c = { t: [T0, T0 + 10 * MIN, T0 + 20 * MIN], dir: [350, 10, 0] }

  it('is read between its points, across north, and held at its ends', () => {
    expect(windAtTime(50, null, T0)).toBe(50)
    expect(windAtTime(50, c, T0 - MIN)).toBe(350)
    expect(windAtTime(50, c, T0 + 5 * MIN)).toBeCloseTo(0)
    expect(windAtTime(50, c, T0 + 15 * MIN)).toBeCloseTo(5)
    expect(windAtTime(50, c, T0 + 30 * MIN)).toBe(0)
    expect(Array.from(windPerPoint([T0, T0 + 5 * MIN], 50, null))).toEqual([50, 50])
    expect(windPerPoint([T0, T0 + 15 * MIN], 50, c)[1]).toBeCloseTo(5)
  })

  it('is kept with a session, around the direction set by hand', () => {
    const at = [T0, T0 + 10 * MIN, T0 + 20 * MIN]
    const kept = { t: at, dir: [90, 95, 100], sd: [1, 1, 1] }
    expect(Array.from(keptWind(at, 105, kept)!)).toEqual([100, 105, 110])
    expect(Array.from(keptWind(at, 105, null)!)).toEqual([105, 105, 105])
    expect(keptWind(at, null, kept)).toBeNull()
  })

  it('says where it started and ended, how far it went and its mean', () => {
    expect(curveSpan(c, T0, T0 + 20 * MIN)).toEqual({ first: 350, last: 0, lo: 350, hi: 10 })
    expect(curveMean(c, T0, T0 + 20 * MIN)).toBeCloseTo(2.3, 1)
  })
})
