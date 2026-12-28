import { describe, expect, it } from 'vitest'
import { legHeel } from '../src/lib/analysis/heel'
import { legMade, legPool } from '../src/lib/analysis/bestLegs'
import { progressLinesOption } from '../src/lib/charts'
import { fileTitle, lineOf, ownTitle } from '../src/lib/sessionLine'
import { niceTicks, quantile, rankValues, spread } from '../src/lib/stats'
import type { ThemeColors } from '../src/lib/theme'
import type { Leg, Track } from '../src/lib/types'
import { fmtTime } from '../src/lib/units'

describe('spread of values', () => {
  it('gives quartiles, median, extremes and mean', () => {
    const s = spread([5, 1, 3, 2, 4])!
    expect(s).toMatchObject({ n: 5, min: 1, q1: 2, median: 3, q3: 4, max: 5, mean: 3 })
    expect(quantile([10, 20], 0.5)).toBe(15)
  })

  it('has nothing to say about no values', () => {
    expect(spread([])).toBeNull()
  })
})

describe('best and worst, as the map colours them', () => {
  it('marks the highest best and the lowest worst, or the other way round', () => {
    expect(rankValues([10, 12, 11], 'max')).toEqual(['worst', 'best', undefined])
    expect(rankValues([10, 12, 11], 'min')).toEqual(['best', 'worst', undefined])
  })

  it('lets ties share the mark and skips missing values', () => {
    expect(rankValues([12, null, 12, 9], 'max')).toEqual(['best', undefined, 'best', 'worst'])
  })

  it('marks nothing with fewer than two values, or when they are all the same', () => {
    expect(rankValues([12, null], 'max')).toEqual([undefined, undefined])
    expect(rankValues([7, 7], 'max')).toEqual([undefined, undefined])
  })
})

describe('axis ticks', () => {
  it('picks the round step closest to the count asked for', () => {
    expect(niceTicks(9.3, 10.7)).toEqual([9.5, 10, 10.5])
    expect(niceTicks(0, 100)).toEqual([0, 20, 40, 60, 80, 100])
  })

  it('never goes finer than the numbers written', () => {
    expect(niceTicks(21.8, 24.4, 4, 1)).toEqual([22, 23, 24])
  })
})

/** A leg of points i0..i1, sailed on `tack` at `twa` off the wind. */
function leg(i0: number, i1: number, tack: 'S' | 'P', twa = tack === 'S' ? 50 : -50, foilShare = 1): Leg {
  return { i0, i1, course: 0, duration: i1 - i0, distance: 10 * (i1 - i0), avgSpeed: 10, maxSpeed: 11, foilShare, tack, twa, vmg: 10 * Math.cos((twa * Math.PI) / 180) }
}

describe('heel of a leg', () => {
  // 1 Hz, no gaps; rolled 20° to starboard on the first half, 10° to port on the second.
  const n = 60
  const tr = {
    t: Float64Array.from({ length: n }, (_, i) => i * 1000),
    gap: new Uint8Array(n),
    roll: Float32Array.from({ length: n }, (_, i) => (i < 30 ? 20 : -10)),
  } as unknown as Track

  it('counts heel towards the wind as positive on either tack', () => {
    // On starboard the wind is on the right: rolled to starboard is towards it.
    expect(legHeel(tr, leg(0, 29, 'S'))).toBe(20)
    // On port, rolled to port (negative roll) is towards the wind.
    expect(legHeel(tr, leg(30, 59, 'P'))).toBe(10)
    // Rolled to starboard while on port: away from the wind.
    expect(legHeel(tr, leg(0, 29, 'P'))).toBe(-20)
  })

  it('has none without a roll sensor', () => {
    expect(legHeel({ ...tr, roll: null } as Track, leg(0, 29, 'S'))).toBeNull()
  })

  it('pools only foiling legs long enough on the course', () => {
    const legs = [leg(0, 29, 'S'), leg(0, 5, 'S'), leg(0, 29, 'P', -50, 0.2), leg(0, 29, 'S', 150)]
    expect(legPool(legs, 'up')).toEqual([legs[0]])
    expect(legPool(legs, 'down')).toEqual([legs[3]])
    expect(legMade(legs[3], 'down')).toBeCloseTo(10 * Math.cos((30 * Math.PI) / 180))
  })
})

describe('a session in a list', () => {
  const start = Date.UTC(2026, 8, 7, 7, 41)
  const time = fmtTime(start)

  it('takes the name in the file only when somebody chose it', () => {
    expect(fileTitle('  Bora a Torbole ', start)).toBe('Bora a Torbole')
    // What an app made up leaves the spot at the top.
    for (const name of [undefined, '', 'Uscita', 'Activity', 'Morning Kitesurf', 'Kitesurf serale', 'Lunch Windsurf', '6f1c2b3a-1d2e-4f5a-9b8c-7d6e5f4a3b2c'])
      expect(ownTitle(fileTitle(name, start))).toBe('')
  })

  it('is headed by the name it was given, then the spot, then the time', () => {
    // A name of its own goes on top, the spot under it.
    expect(lineOf({ title: 'Prima con la 5', summary: { start } }, 'Torbole')).toEqual({ heading: 'Prima con la 5', about: ['Torbole', time] })
    expect(lineOf({ title: 'Uscita del 7 set, 09:41', summary: { start } }, 'Torbole')).toEqual({ heading: 'Torbole', about: ['', time] })
    expect(lineOf({ title: 'Prima con la 5', summary: { start } }, null).heading).toBe('Prima con la 5')
    const made = lineOf({ title: 'Uscita del 7 set, 09:41', summary: { start } }, null, 'esempio')
    expect(made.heading).toBe(time)
    expect(made.about.filter(Boolean)).toEqual(['esempio'])
    expect(ownTitle('Uscita del 7 set, 09:41')).toBe('')
  })
})

describe('progress lines', () => {
  const c = { surface: '#000', ink: '#fff', ink2: '#ccc', muted: '#999', axis: '#555', grid: '#333' } as unknown as ThemeColors

  it('draws one line per number, in the unit shown', () => {
    const opt = progressLinesOption(
      [
        { name: 'Bolina', color: '#36f', points: [{ t: 1, v: 5, wind: 7 }, { t: 2, v: 6, wind: null }] },
        { name: 'Poppa', color: '#f63', points: [{ t: 1, v: 8, wind: 7 }] },
      ],
      'kn',
      c,
    ) as { series: { name: string; data: [number, number, number | null][] }[] }
    expect(opt.series.map((s) => s.name)).toEqual(['Bolina', 'Poppa'])
    // 5 m/s is 9,7 kn; the wind rides along for the tooltip.
    expect(opt.series[0].data[0]).toEqual([1, 9.7, 7])
  })
})
