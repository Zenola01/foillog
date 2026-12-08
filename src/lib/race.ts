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

/** Web Mercator on a unit sphere, as the map draws it: what is straight here is straight on the screen. */
const merc = (lon: number, lat: number): [number, number] => [lon * RAD, Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2))]
const unmerc = (x: number, y: number): [number, number] => [x / RAD, (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / RAD]

/**
 * Where each rider's way to the leader's line, along the wind, meets it (the leader's own point for the
 * leader). Worked out as the map draws, so that it falls right on the line drawn, not a little short.
 */
export function feetOnLine(pts: RacePoint[], order: RaceOrder, windDir: number): [number, number][] {
  const lead = pts[order.leader]
  const [x0, y0] = merc(lead.lon, lead.lat)
  const sw = Math.sin(windDir * RAD)
  const cw = Math.cos(windDir * RAD)
  return pts.map((p) => {
    const [x, y] = merc(p.lon, p.lat)
    const d = -((x - x0) * sw + (y - y0) * cw)
    return unmerc(x + d * sw, y + d * cw)
  })
}

/**
 * On the map: the leader's line across the water, square to the wind, in the leader's colour, `half`
 * metres either side (across the whole lake, even zoomed out); and to it from every other rider a line
 * along the wind, in their own colour, that is their gap. That line starts on the leader's line, so that
 * its dashes touch it.
 */
export function leaderLines(pts: RacePoint[], order: RaceOrder, windDir: number, colors: string[], half = 20_000): Feature[] {
  const lead = pts[order.leader]
  const [x0, y0] = merc(lead.lon, lead.lat)
  const sw = Math.sin(windDir * RAD)
  const cw = Math.cos(windDir * RAD)
  // Metres in the map's units, where the leader is.
  const h = half / (EARTH_RADIUS * Math.cos(lead.lat * RAD))
  const across: Feature = {
    type: 'Feature',
    properties: { kind: 'lead', c: colors[order.leader] },
    geometry: { type: 'LineString', coordinates: [unmerc(x0 - h * cw, y0 + h * sw), unmerc(x0 + h * cw, y0 - h * sw)] },
  }
  const feet = feetOnLine(pts, order, windDir)
  const gaps = pts.flatMap((p, k): Feature[] =>
    k === order.leader
      ? []
      : [{ type: 'Feature', properties: { kind: 'gap', c: colors[k] }, geometry: { type: 'LineString', coordinates: [feet[k], [p.lon, p.lat]] } }],
  )
  return [across, ...gaps]
}
