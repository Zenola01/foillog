import type { Feature } from 'geojson'
import { EARTH_RADIUS, RAD } from './geo'

// Who is ahead among riders on the same water, as race broadcasts show it: a line square to the wind
// through the leader, and how far behind it the others are.

/** A rider on the water now, and where they were a little earlier: whether the group beats or runs. */
export interface RacePoint {
  lon: number
  lat: number
  lonBefore: number
  latBefore: number
}

export interface RaceOrder {
  /** Which rider leads. */
  leader: number
  /** Metres behind the leader's line, along the wind, for each rider (0 for the leader). */
  gaps: number[]
  /** Beating, the lead furthest upwind; or running, the lead furthest downwind. */
  upwind: boolean
}

/** Flat metres east and north around a point, and back. */
function flat(lon0: number, lat0: number) {
  const ky = EARTH_RADIUS * RAD
  const kx = ky * Math.cos(lat0 * RAD)
  return {
    to: (lon: number, lat: number): [number, number] => [(lon - lon0) * kx, (lat - lat0) * ky],
    from: (x: number, y: number): [number, number] => [lon0 + x / kx, lat0 + y / ky],
  }
}

/**
 * The leader is the rider furthest upwind while the group beats, furthest downwind while it runs: which
 * of the two, the way the riders made most ground since a little earlier. Every other rider is behind
 * by their distance from the leader's line, square to the wind.
 */
export function raceOrder(pts: RacePoint[], windDir: number): RaceOrder | null {
  if (pts.length < 2) return null
  const f = flat(pts[0].lon, pts[0].lat)
  const sw = Math.sin(windDir * RAD)
  const cw = Math.cos(windDir * RAD)
  /** Metres towards where the wind comes from. */
  const up = (lon: number, lat: number) => {
    const [x, y] = f.to(lon, lat)
    return x * sw + y * cw
  }
  const u = pts.map((p) => up(p.lon, p.lat))
  const made = pts.reduce((sum, p, k) => sum + u[k] - up(p.lonBefore, p.latBefore), 0)
  const upwind = made >= 0
  let leader = 0
  u.forEach((v, k) => {
    if (upwind ? v > u[leader] : v < u[leader]) leader = k
  })
  return { leader, gaps: u.map((v) => Math.abs(u[leader] - v)), upwind }
}

/**
 * On the map: the leader's line across the water, square to the wind, in the leader's colour, `half`
 * metres either side (across the whole lake, even zoomed out); and from every other rider a short line
 * to it along the wind, in their own colour, that is their gap.
 */
export function leaderLines(pts: RacePoint[], order: RaceOrder, windDir: number, colors: string[], half = 20_000): Feature[] {
  const lead = pts[order.leader]
  const f = flat(lead.lon, lead.lat)
  const sw = Math.sin(windDir * RAD)
  const cw = Math.cos(windDir * RAD)
  const across: Feature = {
    type: 'Feature',
    properties: { kind: 'lead', c: colors[order.leader] },
    geometry: { type: 'LineString', coordinates: [f.from(-half * cw, half * sw), f.from(half * cw, -half * sw)] },
  }
  const gaps = pts.flatMap((p, k): Feature[] => {
    if (k === order.leader) return []
    const [x, y] = f.to(p.lon, p.lat)
    // Down (or up) the wind until the line, where the leader's upwind distance is 0.
    const d = -(x * sw + y * cw)
    return [
      {
        type: 'Feature',
        properties: { kind: 'gap', c: colors[k] },
        geometry: { type: 'LineString', coordinates: [[p.lon, p.lat], f.from(x + d * sw, y + d * cw)] },
      },
    ]
  })
  return [across, ...gaps]
}
