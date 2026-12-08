import { EARTH_RADIUS, RAD } from './geo'

// Who is ahead among riders on the same water, as race broadcasts show it: a line square to the wind
// through the leader's bow, how far behind it the others are, and whether they are closing in.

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

/** Flat metres east and north around a point. */
function flat(lon0: number, lat0: number) {
  const ky = EARTH_RADIUS * RAD
  const kx = ky * Math.cos(lat0 * RAD)
  return (lon: number, lat: number): [number, number] => [(lon - lon0) * kx, (lat - lat0) * ky]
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
    const [x, y] = f(lon, lat)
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
 * How much each rider's gap to the leader has grown since a little earlier, where they were `before`
 * (m): more is ground lost, less is ground made. Both gaps go to the same leader, along the wind.
 */
export function gapChange(pts: RacePoint[], before: [number, number][], order: RaceOrder, windDir: number): number[] {
  const f = flat(pts[0].lon, pts[0].lat)
  const sw = Math.sin(windDir * RAD)
  const cw = Math.cos(windDir * RAD)
  const up = ([lon, lat]: [number, number]) => {
    const [x, y] = f(lon, lat)
    return x * sw + y * cw
  }
  // Ahead is further upwind while the group beats, further downwind while it runs.
  const ahead = order.upwind ? 1 : -1
  const gaps = (at: [number, number][]) => at.map((p) => ahead * (up(at[order.leader]) - up(p)))
  const then = gaps(before)
  return gaps(pts.map((p) => [p.lon, p.lat])).map((g, k) => g - then[k])
}

/** A point on the screen (px, down from the top left). */
export interface Pt {
  x: number
  y: number
}

/**
 * On the screen, the riders' bows and the leader among them, with the wind coming from `wind` degrees
 * clockwise from the top: which way the leader's line runs through the leader's bow, square to the
 * wind, and where each rider's line to it, along the wind from their own bow, meets it.
 */
export function leadOnScreen(bows: Pt[], leader: number, wind: number): { along: Pt; feet: Pt[] } {
  // Towards where the wind comes from.
  const ux = Math.sin(wind * RAD)
  const uy = -Math.cos(wind * RAD)
  const lead = bows[leader]
  const feet = bows.map((p) => {
    const d = (p.x - lead.x) * ux + (p.y - lead.y) * uy
    return { x: p.x - d * ux, y: p.y - d * uy }
  })
  return { along: { x: -uy, y: ux }, feet }
}
