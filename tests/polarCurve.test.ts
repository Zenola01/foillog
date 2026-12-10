import { describe, expect, it } from 'vitest'
import { curveThrough, runsOf, solidSectors, tackOf } from '../src/lib/polarCurve'

const bin = (twa: number, speed = 10, seconds = 30) => ({ twa, speed, seconds })

describe('the sectors of a polar that are drawn', () => {
  it('leaves out those sailed only for a moment', () => {
    expect(solidSectors([bin(47.5), bin(152.5, 9, 7), bin(157.5, 3, 9.9), bin(-47.5, 10, 10)]).map((b) => b.twa)).toEqual([47.5, -47.5])
  })

  it('keeps them all when there is nothing better', () => {
    const short = [bin(47.5, 10, 6), bin(52.5, 10, 8)]
    expect(solidSectors(short)).toEqual(short)
    expect(solidSectors([])).toEqual([])
  })

  it('splits them by tack, from the wind down', () => {
    expect(tackOf(47.5)).toBe('S')
    expect(tackOf(-47.5)).toBe('P')
    const bins = [bin(-52.5), bin(-47.5), bin(42.5), bin(47.5), bin(52.5)]
    expect(runsOf(bins, 'S').map((r) => r.map((b) => b.twa))).toEqual([[42.5, 47.5, 52.5]])
    expect(runsOf(bins, 'P').map((r) => r.map((b) => b.twa))).toEqual([[-47.5, -52.5]])
  })

  it('runs on over one missing sector, and opens at a wider hole', () => {
    const runs = (angles: number[]) => runsOf(angles.map((a) => bin(a)), angles[0] > 0 ? 'S' : 'P').map((r) => r.map((b) => b.twa))
    expect(runs([42.5, 52.5, 57.5])).toEqual([[42.5, 52.5, 57.5]])
    expect(runs([42.5, 57.5, 62.5])).toEqual([[42.5], [57.5, 62.5]])
    expect(runs([-42.5, -57.5])).toEqual([[-42.5], [-57.5]])
    expect(runsOf([bin(42.5)], 'P')).toEqual([])
  })
})

describe('the curve of a polar', () => {
  // Uneven on purpose: up, down, level, a spike.
  const speeds = [18, 19.5, 19.5, 17, 26, 20, 20.4]
  const points = speeds.map((v, i): [number, number] => [42.5 + i * 5, v])

  for (const [side, sign] of [
    ['starboard', 1],
    ['port', -1],
  ] as const) {
    const p = points.map(([a, v]): [number, number] => [a * sign, v])
    const curve = curveThrough(p)

    it(`goes exactly through every sector (${side})`, () => {
      for (const [a, v] of p) expect(curve.find(([x]) => Math.abs(x - a) < 1e-9)?.[1]).toBeCloseTo(v, 9)
    })

    it(`has a point every degree, in order (${side})`, () => {
      expect(curve).toHaveLength(31)
      for (let i = 1; i < curve.length; i++) expect((curve[i][0] - curve[i - 1][0]) * sign).toBeCloseTo(1, 9)
    })

    it(`never shows a speed past the two sectors it runs between (${side})`, () => {
      for (const [a, v] of curve) {
        const i = Math.min(points.length - 2, Math.floor((Math.abs(a) - 42.5) / 5))
        expect(v).toBeGreaterThanOrEqual(Math.min(speeds[i], speeds[i + 1]) - 1e-9)
        expect(v).toBeLessThanOrEqual(Math.max(speeds[i], speeds[i + 1]) + 1e-9)
      }
    })
  }

  it('is a straight change of speed between two sectors alone', () => {
    const curve = curveThrough([
      [60, 10],
      [65, 15],
    ])
    expect(curve.map(([, v]) => Math.round(v * 1e6) / 1e6)).toEqual([10, 11, 12, 13, 14, 15])
    expect(curveThrough([[60, 10]])).toEqual([[60, 10]])
    expect(curveThrough([])).toEqual([])
  })
})
