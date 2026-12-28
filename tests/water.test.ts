import { describe, expect, it } from 'vitest'
import { hasWater, waterState, waterText, waveLabel } from '../src/lib/water'

describe('the water of a session', () => {
  it('reads back only what the rider can say: half metres up to 3, and ticks', () => {
    expect(waterState(undefined)).toEqual({})
    expect(waterState([1])).toEqual({})
    expect(waterState({ waves: 1.3, strongCurrent: true, seaweed: 'yes', extra: 1 })).toEqual({ waves: 1.5, strongCurrent: true })
    expect(waterState({ waves: 7 })).toEqual({ waves: 3 })
    expect(waterState({ waves: -1, crossWaves: true })).toEqual({ crossWaves: true })
    // Flat water has no waves from another direction.
    expect(waterState({ waves: 0, crossWaves: true })).toEqual({ waves: 0 })
  })

  it('writes it out as the rider said it, nothing when nothing was said', () => {
    expect(waterText({ waves: 1, crossWaves: true, strongCurrent: true, seaweed: true })).toBe(
      'onde 1 m, da una direzione diversa dal vento; corrente forte; tante alghe',
    )
    expect(waterText({ waves: 0, seaweed: true })).toBe('piatta; tante alghe')
    expect(waterText({ waves: 3 })).toBe('onde 3 m o più')
    expect(waterText({ crossWaves: true })).toBe('onda da una direzione diversa dal vento')
    expect(waterText({})).toBeNull()
    expect(waterText(null)).toBeNull()
    expect(hasWater({ waves: 0 })).toBe(true)
    expect(hasWater({ strongCurrent: false })).toBe(false)
  })

  it('labels the heights as the buttons read them', () => {
    expect([0, 0.5, 1, 2.5, 3].map(waveLabel)).toEqual(['0', '0,5', '1', '2,5', '3+'])
  })
})
