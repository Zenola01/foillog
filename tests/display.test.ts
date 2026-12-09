import { describe, expect, it } from 'vitest'
import { hasHeartRate } from '../src/lib/analysis/series'
import { fmtDate, fmtNum, fmtShortDate, fmtTime, fmtTimeSec } from '../src/lib/units'

// A missing time or an empty chart must never take the whole page down (Safari: "date value is
// not finite in DateTimeFormat format()").
describe('display of missing values', () => {
  it('shows a dash for a missing time', () => {
    for (const f of [fmtDate, fmtShortDate, fmtTime, fmtTimeSec]) expect(f(NaN)).toBe('–')
    expect(fmtTime(Date.UTC(2026, 8, 21, 14, 3))).toMatch(/\d\d:03/)
  })

  it('has no heart rate for a column of zeros', () => {
    const t = Float64Array.from({ length: 10 }, (_, i) => Date.UTC(2026, 8, 21, 14) + i * 1000)
    expect(hasHeartRate({ t, hr: new Float32Array(10) })).toBe(false)
    expect(hasHeartRate({ hr: Float32Array.from([0, 0, 131]) })).toBe(true)
  })
})

describe('numbers', () => {
  it('shows a value a little below zero as 0, never -0', () => {
    expect(fmtNum(-0.3, 0)).toBe('0')
    expect(fmtNum(-0.04, 1)).toBe('0,0')
    expect(fmtNum(-0.6, 0)).toBe('-1')
    expect(fmtNum(-2.5, 1)).toBe('-2,5')
    expect(fmtNum(0, 0)).toBe('0')
  })
})
