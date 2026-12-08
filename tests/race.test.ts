import { describe, expect, it } from 'vitest'
import { EARTH_RADIUS, RAD } from '../src/lib/geo'
import { gapChange, leadOnScreen, raceOrder, type RacePoint } from '../src/lib/race'

const LAT = 45.7
const LON = 10.7
const KY = EARTH_RADIUS * RAD
const KX = KY * Math.cos(LAT * RAD)

/** A point `e` metres east and `n` north of the spot. */
const at = (e: number, n: number): [number, number] => [LON + e / KX, LAT + n / KY]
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

describe('closing in or dropping back', () => {
  // Wind from the north, beating: the leader 100 m upwind of one rider and 60 m of the other.
  const now = [rider(0, 100, 0, 40), rider(30, 0, 0, 40), rider(-40, 40, 0, 40)]
  const order = raceOrder(now, 0)!

  it('grows the gap of whoever made less ground than the leader, shrinks the one who made more', () => {
    // Ten seconds earlier: the leader 30 m back, the first rider 20 m back, the second 45 m back.
    const change = gapChange(now, [at(0, 70), at(30, -20), at(-40, -5)], order, 0)
    expect(change[0]).toBeCloseTo(0, 6)
    expect(change[1]).toBeCloseTo(10, 1)
    expect(change[2]).toBeCloseTo(-15, 1)
  })

  it('reads running the other way round: ahead is further downwind', () => {
    const down = [rider(0, -100, 0, -40), rider(30, 0, 0, -40)]
    const o = raceOrder(down, 0)!
    expect(o.leader).toBe(0)
    // The leader ran 40 m, the other 25 m: 15 m lost.
    expect(gapChange(down, [at(0, -60), at(30, 25)], o, 0)[1]).toBeCloseTo(15, 1)
  })
})

describe('the leader line on the screen', () => {
  const close = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    expect(a.x).toBeCloseTo(b.x, 6)
    expect(a.y).toBeCloseTo(b.y, 6)
  }

  it('runs across the wind through the leader, and meets each line along the wind from the others', () => {
    // Wind from the top of the screen: the line is level through the leader's bow.
    const { along, feet } = leadOnScreen([{ x: 100, y: 50 }, { x: 40, y: 180 }, { x: 300, y: 90 }], 0, 0)
    close(along, { x: 1, y: 0 })
    close(feet[0], { x: 100, y: 50 })
    close(feet[1], { x: 40, y: 50 })
    close(feet[2], { x: 300, y: 50 })
  })

  it('turns with the wind', () => {
    // Wind from the right of the screen: the line is upright through the leader's bow.
    const { along, feet } = leadOnScreen([{ x: 200, y: 100 }, { x: 120, y: 30 }], 0, 90)
    expect(Math.abs(along.x)).toBeCloseTo(0, 6)
    expect(Math.abs(along.y)).toBeCloseTo(1, 6)
    close(feet[1], { x: 200, y: 30 })
  })
})
