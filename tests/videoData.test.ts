import { describe, expect, it } from 'vitest'
import type { VideoMetric } from '../src/lib/settings'
import type { Track } from '../src/lib/types'
import { exportSize } from '../src/lib/videoFile'
import { overlayValuesAt, parseCreationDate, valuesAt as readValues, videoInSession, videoStart, WHOLE_SECOND_SHIFT_MS } from '../src/lib/videoData'
import { overlayBox, overlayCells, overlayColumns, VIDEO_METRICS } from '../src/lib/videoOverlay'

const T0 = Date.UTC(2026, 10, 5, 13, 0, 0)

/** A track with one point per second by default: [seconds, speed m/s, course]. */
function track(points: [number, number, number][], gapAt: number[] = []): Track {
  const n = points.length
  const gap = new Uint8Array(n)
  for (const i of gapAt) gap[i] = 1
  return {
    t: Float64Array.from(points, (p) => T0 + p[0] * 1000),
    lat: new Float64Array(n),
    lon: new Float64Array(n),
    spd: Float32Array.from(points, (p) => p[1]),
    crs: Float32Array.from(points, (p) => p[2]),
    dist: new Float64Array(n),
    gap,
    hr: null,
    hdg: null,
    roll: null,
    pitch: null,
  }
}

const valuesAt = (track: Track, windDir: number | null, ms: number) => readValues({ track, windDir }, ms)

describe('numbers at a moment of the video', () => {
  it('reads between the points of the track', () => {
    const v = valuesAt(track([[0, 8, 0], [1, 10, 10]]), 90, T0 + 500)!
    expect(v.sog).toBeCloseTo(9)
    // Course 5°, wind from 90°: 85° on starboard tack.
    expect(v.twa).toBeCloseTo(85)
    expect(v.vmg).toBeCloseTo(9 * Math.cos((85 * Math.PI) / 180))
  })

  it('turns the short way across north', () => {
    const v = valuesAt(track([[0, 8, 350], [1, 8, 10]]), 90, T0 + 500)!
    // Course 0°, not 180°.
    expect(v.twa).toBeCloseTo(90)
  })

  it('goes downwind with a negative VMG and on port tack with a negative angle', () => {
    const v = valuesAt(track([[0, 10, 240], [1, 10, 240]]), 90, T0)!
    // Wind from 90°, course 240°: 150° on port tack.
    expect(v.twa).toBeCloseTo(-150)
    expect(v.vmg).toBeLessThan(-8)
  })

  it('has nothing outside the track or across a data gap', () => {
    const tr = track([[0, 8, 0], [1, 8, 0], [30, 8, 0], [31, 8, 0]], [2])
    expect(valuesAt(tr, 90, T0 - 1)).toBeNull()
    expect(valuesAt(tr, 90, T0 + 31_001)).toBeNull()
    expect(valuesAt(tr, 90, T0 + 10_000)).toBeNull()
    expect(valuesAt(tr, 90, T0 + 30_500)).not.toBeNull()
    expect(valuesAt(tr, 90, T0 + 31_000)).not.toBeNull()
  })

  it('gives no wind angle when standing still or without a wind', () => {
    const still = valuesAt(track([[0, 0.3, 123], [1, 0.3, 200]]), 90, T0)!
    expect(still.sog).toBeCloseTo(0.3)
    expect(still.twa).toBeNull()
    expect(still.vmg).toBeNull()
    const noWind = valuesAt(track([[0, 8, 0], [1, 8, 0]]), null, T0)!
    expect(noWind.sog).toBe(8)
    expect(noWind.twa).toBeNull()
  })

  it('changes five times a second', () => {
    const tr = track([[0, 8, 0], [1, 10, 0]])
    const source = { track: tr, windDir: 90 }
    expect(overlayValuesAt(source, T0 + 410)!.sog).toBeCloseTo(8.8)
    expect(overlayValuesAt(source, T0 + 590)!.sog).toBeCloseTo(8.8)
    expect(overlayValuesAt(source, T0 + 610)!.sog).toBeCloseTo(9.2)
  })
})

describe('other numbers a video can show', () => {
  const tr = track([[0, 8, 350], [1, 8, 10], [2, 8, 10], [3, 8, 10]])

  it('reads the heart rate between readings, ignoring missing and zero ones', () => {
    const withHr = { ...tr, hr: Float32Array.from([120, 130, 0, NaN]) }
    expect(valuesAt(withHr, 90, T0 + 500)!.hr).toBeCloseTo(125)
    expect(valuesAt(withHr, 90, T0 + 1500)!.hr).toBeCloseTo(130)
    expect(valuesAt(withHr, 90, T0 + 2500)!.hr).toBeNull()
    expect(valuesAt(tr, 90, T0)!.hr).toBeNull()
  })

  it('reads course and distance, with the course across north', () => {
    const withDist = { ...tr, dist: Float64Array.from([0, 8, 16, 24]) }
    const v = valuesAt(withDist, null, T0 + 500)!
    expect(v.crs).toBeCloseTo(0)
    expect(v.dist).toBeCloseTo(4)
  })

  it('steadies the heel over a second and reads it on either side', () => {
    const fast = track(Array.from({ length: 11 }, (_, k): [number, number, number] => [k / 5, 8, 0]))
    const shaking = { ...fast, roll: Float32Array.from({ length: 11 }, (_, k) => (k % 2 ? -14 : -26)) }
    expect(valuesAt(shaking, 90, T0 + 1000)!.heel).toBeGreaterThan(17)
    expect(valuesAt(shaking, 90, T0 + 1000)!.heel).toBeLessThan(23)
    expect(valuesAt(tr, 90, T0)!.heel).toBeNull()
  })
})

describe('the numbers on the video', () => {
  const v = { sog: 10, twa: -135, vmg: -7, crs: 45, dist: 12_345, hr: 148.4, heel: 21.6 }

  it('writes what was chosen, always in the same order', () => {
    const cells = overlayCells(v, ['hr', 'twa', 'spd'], 'kn', 'km')
    expect(cells.map((c) => c.label)).toEqual(['SOG', 'TWA', 'Battito'])
    expect(cells[0]).toEqual({ label: 'SOG', value: '19,4', note: 'kn' })
    expect(cells[1]).toEqual({ label: 'TWA', value: '135°', note: 'sx' })
    expect(cells[2]).toEqual({ label: 'Battito', value: '148', note: 'bpm' })
  })

  it('points the VMG up or down the wind, and writes the rest', () => {
    const all = overlayCells(v, VIDEO_METRICS.map((m) => m.key), 'kn', 'km')
    expect(all.find((c) => c.label.startsWith('VMG'))).toEqual({ label: 'VMG ↓', value: '13,6', note: 'kn' })
    expect(overlayCells({ ...v, vmg: 7 }, ['vmg'], 'kn', 'km')[0].label).toBe('VMG ↑')
    expect(all.find((c) => c.label === 'Rotta')).toEqual({ label: 'Rotta', value: '45°', note: 'NE' })
    expect(all.find((c) => c.label === 'Distanza')).toEqual({ label: 'Distanza', value: '12,3', note: 'km' })
    expect(all.find((c) => c.label === 'Sbandamento')?.value).toBe('22°')
  })

  it('shows a dash for what is missing, and nothing at all when nothing is chosen', () => {
    const none = overlayCells(null, VIDEO_METRICS.map((m) => m.key), 'kn', 'km')
    expect(none.every((c) => c.value === '–' && c.note === '')).toBe(true)
    expect(overlayCells({ ...v, hr: null, twa: null, vmg: null }, ['hr', 'twa', 'vmg'], 'kn', 'km').every((c) => c.value === '–')).toBe(true)
    expect(overlayCells(v, [], 'kn', 'km')).toEqual([])
  })

  it('keeps up to four on a row, then two rows', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(overlayColumns)).toEqual([1, 2, 3, 4, 3, 3, 4])
  })

  it('offers only what the session has', () => {
    const offered = (track: Track, windDir: number | null) => VIDEO_METRICS.filter((m) => m.available({ track, windDir })).map((m) => m.key)
    const tr = track([[0, 8, 0], [1, 8, 0]])
    expect(offered(tr, null)).toEqual(['spd', 'crs', 'dist'])
    expect(offered(tr, 90)).toEqual(['spd', 'vmg', 'twa', 'crs', 'dist'])
    expect(offered({ ...tr, hr: Float32Array.from([0, 0]) }, 90)).not.toContain('hr')
    expect(offered({ ...tr, hr: Float32Array.from([130, 131]), roll: Float32Array.from([1, 2]) }, 90)).toEqual(['spd', 'vmg', 'twa', 'hr', 'crs', 'dist', 'heel'])
  })

  it('leaves out «in foil» even if an earlier choice had it', () => {
    const saved = ['spd', 'foil'] as VideoMetric[]
    expect(overlayCells(v, saved, 'kn', 'km').map((c) => c.label)).toEqual(['SOG'])
  })
})

describe('when a video starts', () => {
  const session: [number, number] = [Date.parse('2026-11-05T12:55:44Z'), Date.parse('2026-11-05T13:44:43Z')]

  it('reads the date as iPhones write it', () => {
    expect(parseCreationDate('2026-11-05T14:42:13+0100')).toBe(Date.parse('2026-11-05T13:42:13Z'))
    expect(parseCreationDate('2026-11-05T14:42:13+01:00')).toBe(Date.parse('2026-11-05T13:42:13Z'))
    expect(parseCreationDate('non è una data')).toBeNull()
    expect(parseCreationDate(null)).toBeNull()
  })

  it('takes the video’s own date first, in the middle of its second', () => {
    const start = videoStart({ creationDate: '2026-11-05T14:42:13+0100', date: new Date('2020-01-01T00:00:00Z') }, 0, 75, session)
    expect(start).toBe(Date.parse('2026-11-05T13:42:13Z') + WHOLE_SECOND_SHIFT_MS)
    expect(videoStart({ date: new Date('2026-11-05T13:42:13Z') }, 0, 75, session)).toBe(Date.parse('2026-11-05T13:42:13Z') + WHOLE_SECOND_SHIFT_MS)
  })

  it('falls back on the file’s date only if it fits the session', () => {
    const modified = Date.parse('2026-11-05T13:43:28Z')
    expect(videoStart({}, modified, 75, session)).toBe(Date.parse('2026-11-05T13:42:13Z'))
    expect(videoStart({}, Date.parse('2026-12-25T10:00:00Z'), 75, session)).toBeNull()
  })

  it('tells whether a video falls in the session', () => {
    expect(videoInSession(Date.parse('2026-11-05T13:42:13Z'), 75, session)).toBe(true)
    expect(videoInSession(Date.parse('2026-11-05T12:55:00Z'), 75, session)).toBe(true)
    expect(videoInSession(Date.parse('2026-11-05T14:00:00Z'), 75, session)).toBe(false)
  })
})

describe('size of the exported video', () => {
  it('keeps the shape, at most 1920 on the long side, in even numbers', () => {
    expect(exportSize(2160, 3840)).toEqual([1080, 1920])
    expect(exportSize(3840, 2160)).toEqual([1920, 1080])
    expect(exportSize(1280, 720)).toEqual([1280, 720])
    expect(exportSize(1081, 1921).every((v) => v % 2 === 0)).toBe(true)
  })
})

describe('where the numbers go over a video', () => {
  const W = 1920
  const H = 1080

  it('puts a band at the bottom or the top, centred', () => {
    const b = overlayBox(W, H, 3, { place: 'bottom', size: 1 })
    expect(b.cols).toBe(3)
    expect(b.x0 + b.panelW / 2).toBeCloseTo(W / 2, 5)
    expect(b.y0 + b.panelH).toBeLessThan(H)
    expect(b.y0).toBeGreaterThan(H / 2)
    expect(overlayBox(W, H, 3, { place: 'top', size: 1 }).y0).toBeLessThan(H / 4)
  })

  it('puts them one under the other in a corner', () => {
    const left = overlayBox(W, H, 3, { place: 'top-left', size: 1 })
    expect(left.cols).toBe(1)
    expect(left.rows).toBe(3)
    expect(left.x0).toBeLessThan(W / 10)
    const right = overlayBox(W, H, 3, { place: 'bottom-right', size: 1 })
    expect(right.x0 + right.panelW).toBeGreaterThan(W * 0.9)
    expect(right.y0 + right.panelH).toBeGreaterThan(H * 0.9)
  })

  it('grows and shrinks with the size, and never leaves the frame', () => {
    const small = overlayBox(W, H, 2, { place: 'bottom', size: 0.6 })
    const big = overlayBox(W, H, 2, { place: 'bottom', size: 1.5 })
    expect(big.rowH).toBeGreaterThan(small.rowH * 2)
    for (const place of ['top-left', 'bottom-right', 'top', 'bottom'] as const) {
      const b = overlayBox(W, H, 7, { place, size: 1.6 })
      expect(b.x0).toBeGreaterThanOrEqual(0)
      expect(b.y0).toBeGreaterThanOrEqual(0)
      expect(b.x0 + b.panelW).toBeLessThanOrEqual(W)
      expect(b.y0 + b.panelH).toBeLessThanOrEqual(H)
    }
  })
})
