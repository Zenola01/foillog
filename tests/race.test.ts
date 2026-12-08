import type { LineString } from 'geojson'
import { describe, expect, it } from 'vitest'
import { EARTH_RADIUS, RAD } from '../src/lib/geo'
import { leaderLines, raceOrder, type RacePoint } from '../src/lib/race'

const LAT = 45.7
const LON = 10.7
const KY = EARTH_RADIUS * RAD
const KX = KY * Math.cos(LAT * RAD)

/** A point `e` metres east and `n` north of the spot. */
const at = (e: number, n: number): [number, number] => [LON + e / KX, LAT + n / KY]
/** Metres towards where the wind comes from. */
const up = ([lon, lat]: number[], wind: number) => (lon - LON) * KX * Math.sin(wind * RAD) + (lat - LAT) * KY * Math.cos(wind * RAD)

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
  const lines = leaderLines(pts, order, wind, ['#a00', '#0a0', '#00a'], 5000)
  const leadUp = up([pts[order.leader].lon, pts[order.leader].lat], wind)

  it('runs square to the wind through the leader, in their colour', () => {
    const [line] = lines
    expect(line.properties).toEqual({ kind: 'lead', c: '#0a0' })
    // 5 km either side: within a few centimetres, the earth being flat only near the leader.
    for (const p of (line.geometry as LineString).coordinates) expect(up(p, wind)).toBeCloseTo(leadUp, 0)
  })

  it('draws every other rider to it along the wind, as long as their gap', () => {
    const gaps = lines.slice(1)
    expect(gaps.map((g) => g.properties)).toEqual([
      { kind: 'gap', c: '#a00' },
      { kind: 'gap', c: '#00a' },
    ])
    ;[0, 2].forEach((k, j) => {
      const [from, foot] = (gaps[j].geometry as LineString).coordinates
      expect(from).toEqual([pts[k].lon, pts[k].lat])
      expect(up(foot, wind)).toBeCloseTo(leadUp, 1)
      const len = Math.hypot((foot[0] - from[0]) * KX, (foot[1] - from[1]) * KY)
      expect(len).toBeCloseTo(order.gaps[k], 0)
    })
  })
})
