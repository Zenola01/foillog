import { describe, expect, it } from 'vitest'
import { gearAdvice, type AdviceSession } from '../src/lib/advice'
import { PERF_VERSION } from '../src/lib/analysis/scores'
import { gearLabel } from '../src/lib/gear'
import type { GearItem, SessionPerf } from '../src/lib/types'
import { MS_TO_KN } from '../src/lib/units'

const kn = (v: number) => v / MS_TO_KN

const wing5: GearItem = { id: 'w5', kind: 'wing', name: 'Unit', size: '5' }
const wing4: GearItem = { id: 'w4', kind: 'wing', name: 'Unit', size: '4' }
const board: GearItem = { id: 'b', kind: 'board', name: 'Sky', size: '85' }
const foil: GearItem = { id: 'f', kind: 'foil', name: 'HA', size: '1100' }
const list = [wing5, wing4, board, foil]

/** Upwind and downwind VMG, speed and angle in knots and degrees, over `seconds` each way. */
function perfOf(up: [number, number, number], down: [number, number, number], seconds = 600): SessionPerf {
  const course = ([vmg, sog, twa]: [number, number, number]) => ({ vmg: kn(vmg), sog: kn(sog), twa, seconds })
  return { v: PERF_VERSION, up: course(up), down: course(down), tack: null, jibe: null }
}

let n = 0
function session(windKn: number | null, gear: GearItem[], perf: SessionPerf | null, more: Partial<AdviceSession> = {}): AdviceSession {
  n += 1
  return { id: `s${n}`, start: n * 1000, windSpeed: windKn == null ? null : kn(windKn), gear, perf, s10: kn(20 + n), foilTime: 3000, movingTime: 3600, ...more }
}

const good = perfOf([11, 17, 50], [18, 24, 140])
const weak = perfOf([8, 15, 58], [13, 21, 130])

describe('which gear to take', () => {
  it('puts first the gear that scored best in a wind like the forecast, with its numbers', () => {
    const a = session(14, [wing5, board, foil], weak)
    const b = session(16, [board, wing4, foil], good, { foilTime: 3400 })
    const c = session(17, [wing4, board, foil], good, { perf: perfOf([10, 16, 50], [17, 23, 140], 1800) })
    const advice = gearAdvice([a, b, c, session(25, [wing4, board, foil], good)], kn(15), list)
    expect(advice.from * MS_TO_KN).toBeCloseTo(12)
    expect(advice.to * MS_TO_KN).toBeCloseTo(18)
    expect(advice.combos.map((x) => x.gear.map(gearLabel))).toEqual([
      ['Unit 4 m²', 'Sky 85 L', 'HA 1100 cm²'],
      ['Unit 5 m²', 'Sky 85 L', 'HA 1100 cm²'],
    ])
    const [top, other] = advice.combos
    expect(top.sessions).toBe(2)
    expect(top.score).toBeGreaterThan(other.score!)
    // Ten minutes at 11 kn and half an hour at 10 kn.
    expect(top.vmgUp! * MS_TO_KN).toBeCloseTo((11 * 600 + 10 * 1800) / 2400)
    expect(top.best10s).toBeCloseTo(c.s10!)
    expect(top.foilShare).toBeCloseTo((3400 + 3000) / 7200)
    expect(top.last).toBe(c.start)
  })

  it('looks further from the forecast when too few sessions are near it', () => {
    const a = session(11, [wing5, board], good)
    const b = session(20, [wing4, board], good)
    const advice = gearAdvice([a, b, session(15, [], good)], kn(15), list)
    expect(advice.from * MS_TO_KN).toBeCloseTo(10)
    expect(advice.to * MS_TO_KN).toBeCloseTo(20)
    expect(advice.combos).toHaveLength(2)
    expect(advice.noGear).toBe(1)
  })

  it('takes the wind as typed in, a session at the edge included, and none without it', () => {
    const edge = session(12, [wing5], good)
    const advice = gearAdvice([edge, session(15, [wing5], good), session(null, [wing4], good)], kn(15), list)
    expect(advice.combos).toHaveLength(1)
    expect(advice.combos[0].sessions).toBe(2)
  })

  it('puts gear with a score before gear without one, then the gear sailed more often', () => {
    const advice = gearAdvice(
      [session(15, [wing4], null), session(15, [wing4], null), session(15, [board], null), session(15, [wing5], weak)],
      kn(15),
      list,
    )
    expect(advice.combos.map((x) => [x.key, x.sessions, x.score == null])).toEqual([
      ['w5', 1, false],
      ['w4', 2, true],
      ['b', 1, true],
    ])
    expect(advice.combos[1].vmgUp).toBeNull()
  })

  it('finds nothing without sessions in that wind', () => {
    expect(gearAdvice([session(25, [wing4], good)], kn(10), list)).toMatchObject({ combos: [], noGear: 0 })
  })
})
