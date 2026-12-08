import type { LineString } from 'geojson'
import { describe, expect, it } from 'vitest'
import { EARTH_RADIUS, RAD } from '../src/lib/geo'
import { feetOnLine, leaderLines, raceOrder, type RacePoint } from '../src/lib/race'

const LAT = 45.7
const LON = 10.7
const KY = EARTH_RADIUS * RAD
const KX = KY * Math.cos(LAT * RAD)

/** A point `e` metres east and `n` north of the spot. */
const at = (e: number, n: number): [number, number] => [LON + e / KX, LAT + n / KY]
/** Web Mercator, as the map draws: what is straight there is straight on the screen. */
const merc = ([lon, lat]: number[]) => [lon * RAD, Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2))]
/** Metres in the map's units, here. */
const M = EARTH_RADIUS * Math.cos(LAT * RAD)
/** How far (m) point c lies off the straight line drawn through a and b. */
function off(a: number[], b: number[], c: number[]) {
  const [ax, ay] = merc(a)
  const [bx, by] = merc(b)
  const [cx, cy] = merc(c)
  return (((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / Math.hypot(bx - ax, by - ay)) * M
}
/** The sine of the angle between the line from a to b, as drawn, and the wind. */
function acrossWind(a: number[], b: number[], wind: number) {
  const [ax, ay] = merc(a)
  const [bx, by] = merc(b)
  return ((bx - ax) * Math.cos(wind * RAD) - (by - ay) * Math.sin(wind * RAD)) / Math.hypot(bx - ax, by - ay)
}

/** A rider now at (e, n), who came there by (de, dn) metres since a little earlier. */
function rider(e: number, n: number, de: number, dn: number): RacePoint {
  const [lon, lat] = at(e, n)
  const [lonBefore, latBefore] = at(e - de, n - dn)
  return { lon, lat, lonBefore, latBefore }
}

describe('who leads, and by how much', () => {
  it('beating, leads whoever is furthest upwind', () => {
    // Wind from the north: both riders made ground north.
    const o = raceOrder([rider(0, 0, 30, 60), rider(40, 120, -30, 60)], 0)!
    expect(o.upwind).toBe(true)
    expect(o.leader).toBe(1)
    expect(o.gaps[0]).toBeCloseTo(120, 1)
    expect(o.gaps[1]).toBe(0)
  })

  it('running, leads whoever is furthest downwind', () => {
    const o = raceOrder([rider(0, 0, 30, -80), rider(40, 120, -30, -80), rider(-60, 50, 0, -80)], 0)!
    expect(o.upwind).toBe(false)
    expect(o.leader).toBe(0)
    expect(o.gaps[1]).toBeCloseTo(120, 1)
    expect(o.gaps[2]).toBeCloseTo(50, 1)
  })

  it('measures along the wind only, not across it', () => {
    // Wind from the east: a rider far to the north but level along the wind is not behind.
    const o = raceOrder([rider(100, 0, 50, 0), rider(100, 300, 50, 0), rider(20, 0, 50, 0)], 90)!
    expect(o.leader === 0 || o.leader === 1).toBe(true)
    expect(o.gaps[0]).toBeCloseTo(0, 1)
    expect(o.gaps[1]).toBeCloseTo(0, 1)
    expect(o.gaps[2]).toBeCloseTo(80, 1)
  })

  it('needs two riders', () => {
    expect(raceOrder([rider(0, 0, 0, 10)], 0)).toBeNull()
  })
})

describe('the leader line on the map', () => {
  const wind = 35
  // Furthest upwind, the second: 124 m towards where the wind comes from, against 101 and 0.
  const pts = [rider(0, 0, 20, 50), rider(-70, 200, 10, 50), rider(90, 60, 0, 50)]
  const order = raceOrder(pts, wind)!
  const lines = leaderLines(pts, order, wind, ['#a00', '#0a0', '#00a'])
  const [a, b] = (lines[0].geometry as LineString).coordinates
  const leader = [pts[1].lon, pts[1].lat]

  it('runs square to the wind through the leader, in their colour, across the whole lake', () => {
    expect(lines[0].properties).toEqual({ kind: 'lead', c: '#0a0' })
    expect(Math.abs(off(a, b, leader))).toBeLessThan(0.001)
    expect(Math.abs(acrossWind(a, b, wind))).toBeGreaterThan(0.99999)
    expect(Math.hypot((b[0] - a[0]) * KX, (b[1] - a[1]) * KY)).toBeCloseTo(40_000, -2)
  })

  it('draws every other rider to it along the wind, from right on the line drawn, as long as their gap', () => {
    const gaps = lines.slice(1)
    expect(gaps.map((g) => g.properties)).toEqual([
      { kind: 'gap', c: '#a00' },
      { kind: 'gap', c: '#00a' },
    ])
    ;[0, 2].forEach((k, j) => {
      const [foot, boat] = (gaps[j].geometry as LineString).coordinates
      expect(boat).toEqual([pts[k].lon, pts[k].lat])
      // Starting on the line, the dashes touch it.
      expect(Math.abs(off(a, b, foot))).toBeLessThan(0.001)
      expect(Math.abs(acrossWind(foot, boat, wind))).toBeLessThan(1e-6)
      expect(Math.hypot((boat[0] - foot[0]) * KX, (boat[1] - foot[1]) * KY)).toBeCloseTo(order.gaps[k], 0)
    })
  })

  it('puts the leader on their own line', () => {
    const feet = feetOnLine(pts, order, wind)
    expect(feet[1][0]).toBeCloseTo(leader[0], 9)
    expect(feet[1][1]).toBeCloseTo(leader[1], 9)
  })
})
