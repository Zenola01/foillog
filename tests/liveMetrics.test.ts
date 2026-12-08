import { describe, expect, it } from 'vitest'
import { compareBoards, inOrder, moveItem, type LiveRider } from '../src/lib/liveMetrics'
import type { LiveMetric, Settings } from '../src/lib/settings'
import type { Track } from '../src/lib/types'

const ms = (kn: number) => (kn * 1852) / 3600

/** A rider held at one point: speed (kn) and angle to the wind (deg, on starboard), wind from the north. */
function rider(id: string, kn: number, angle: number, extra: Partial<Track> = {}): LiveRider {
  const one = (v: number) => Float64Array.of(v)
  const track = {
    t: one(0),
    lat: one(45.7),
    lon: one(10.7),
    spd: Float32Array.of(ms(kn)),
    crs: Float32Array.of((360 - angle) % 360),
    dist: one(1000),
    gap: Uint8Array.of(0),
    hr: null,
    hdg: null,
    roll: null,
    pitch: null,
    ...extra,
  } as Track
  return { id, name: id, color: '#000', track, offset: 0, windDir: 0 }
}

const settings = (liveMetrics: LiveMetric[]) => ({ speedUnit: 'kn', distUnit: 'km', liveMetrics }) as Settings

/** The rows of each board, as label: value (+ best, − worst). */
function boards(riders: LiveRider[], metrics: LiveMetric[]) {
  const rows = compareBoards(riders, settings(metrics))(riders.map((r) => ({ id: r.id, i: 0 })))
  return rows.map((rs) => rs.map((r) => `${r.label}: ${r.value}${r.tone === 'best' ? ' +' : r.tone === 'worst' ? ' −' : ''}`))
}

describe('numbers of the boards tapped on the map', () => {
  it('marks the better of two riders downwind: more speed, a deeper angle, more VMG', () => {
    // 15 kn at 142° against 20 kn at 110°: slower but deeper, and more VMG away from the wind.
    const [me, adri] = boards([rider('Io', 15, 142), rider('Adri', 20, 110)], ['spd', 'twa', 'vmg'])
    expect(me).toEqual(['Vel. kn: 15,0 −', 'VMG kn: 11,8 ↓ +', 'Angolo: 142° dx +'])
    expect(adri).toEqual(['Vel. kn: 20,0 +', 'VMG kn: 6,8 ↓ −', 'Angolo: 110° dx −'])
  })

  it('puts the closer angle ahead upwind', () => {
    const [me, adri] = boards([rider('Io', 17, 40), rider('Adri', 19, 50)], ['twa', 'vmg'])
    expect(me).toEqual(['VMG kn: 13,0 ↑ +', 'Angolo: 40° dx +'])
    expect(adri).toEqual(['VMG kn: 12,2 ↑ −', 'Angolo: 50° dx −'])
  })

  it('compares angle and VMG only on the same side of the wind, the speed always', () => {
    const [up, down] = boards([rider('Io', 17, 45), rider('Adri', 22, 140)], ['spd', 'twa', 'vmg'])
    expect(up).toEqual(['Vel. kn: 17,0 −', 'VMG kn: 12,0 ↑', 'Angolo: 45° dx'])
    expect(down).toEqual(['Vel. kn: 22,0 +', 'VMG kn: 16,9 ↓', 'Angolo: 140° dx'])
  })

  it('marks nothing when the numbers read the same', () => {
    const [a, b] = boards([rider('Io', 15.01, 60), rider('Adri', 15.02, 60)], ['spd', 'twa'])
    expect(a).toEqual(['Vel. kn: 15,0', 'Angolo: 60° dx'])
    expect(b).toEqual(['Vel. kn: 15,0', 'Angolo: 60° dx'])
  })

  it('ranks angle and VMG among the riders on the same side of the wind', () => {
    const rows = boards([rider('A', 17, 40), rider('B', 19, 50), rider('C', 22, 140)], ['twa', 'vmg'])
    expect(rows).toEqual([
      ['VMG kn: 13,0 ↑ +', 'Angolo: 40° dx +'],
      ['VMG kn: 12,2 ↑ −', 'Angolo: 50° dx −'],
      ['VMG kn: 16,9 ↓', 'Angolo: 140° dx'],
    ])
  })

  it('marks the best and the worst of three, the one between plain', () => {
    const rows = boards([rider('A', 12, 130), rider('B', 18, 130), rider('C', 15, 130)], ['spd'])
    expect(rows).toEqual([['Vel. kn: 12,0 −'], ['Vel. kn: 18,0 +'], ['Vel. kn: 15,0']])
  })

  it('marks nothing on one board, nor on numbers with no better or worse', () => {
    expect(boards([rider('Io', 15, 142)], ['spd', 'vmg'])).toEqual([['Vel. kn: 15,0', 'VMG kn: 11,8 ↓']])
    const [a, b] = boards([rider('Io', 15, 142, { dist: Float64Array.of(1200) }), rider('Adri', 20, 110)], ['crs', 'dist', 'foil'])
    expect(a).toEqual(['Rotta: 218° SO', 'Distanza: 1,20 km'])
    expect(b).toEqual(['Rotta: 250° OSO', 'Distanza: 1,00 km'])
  })
})

describe('riders moved by hand in the live numbers', () => {
  const r = (id: string) => ({ id })

  it('keeps the order set, with the riders not placed yet after', () => {
    expect(inOrder([r('a'), r('b'), r('c')], ['c', 'a']).map((x) => x.id)).toEqual(['c', 'a', 'b'])
    expect(inOrder([r('a'), r('b')], ['gone', 'b']).map((x) => x.id)).toEqual(['b', 'a'])
  })

  it('moves one rider up or down', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c'])
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
  })
})
