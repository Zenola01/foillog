import { hasHeartRate, MIN_HR } from './analysis/series'
import { windOf, type WindField } from './analysis/windShift'
import { norm180, RAD } from './geo'
import type { LiveMetric, Settings } from './settings'
import type { Track } from './types'
import { compass, fmtDist, fmtSpeed, SPEED_SHORT, toUnit } from './units'

/** Riders compared: the best value of a number, in green, and the worst, in red. */
export type Tone = 'best' | 'worst'

/** A number written beside a board; riders compared, the best of the row and the worst are marked. */
export interface BoardRow {
  label: string
  value: string
  tone?: Tone
}

/** A rider replayed on the shared clock. */
export interface LiveRider {
  id: string
  name: string
  color: string
  track: Track
  /** Added to the track's own time to put it on the shared clock. */
  offset: number
  /** Direction the wind blows from (deg): one, or one per point of the track when it turned; null when unknown. */
  wind: WindField | null
  foil?: Uint8Array | null
}

export interface MetricDef {
  key: LiveMetric
  /** Name in the menu. */
  label: string
  /** Column heading. */
  head: (s: Settings) => string
  available: (r: LiveRider) => boolean
  value: (r: LiveRider, i: number, s: Settings) => string
  /**
   * How good the number is, to compare riders: the higher the better, rounded as it is shown. Angle and
   * VMG compare only riders on the same side of the wind: upwind the closer angle wins, downwind the
   * deeper one. Numbers with no better or worse (course, distance) have none.
   */
  rank?: (r: LiveRider, i: number, s: Settings) => { v: number; side?: 'up' | 'down' }
}

const twaAt = (r: LiveRider, i: number) => norm180(windOf(r.wind!, i) - r.track.crs[i])
/** Towards the wind (positive) or away from it (negative). */
const vmgAt = (r: LiveRider, i: number) => r.track.spd[i] * Math.cos(twaAt(r, i) * RAD)
const whole = (v: number, suffix = '') => (Number.isFinite(v) ? `${Math.round(v)}${suffix}` : '–')
/** A speed as it is shown, to one decimal of the unit. */
const shownSpeed = (ms: number, s: Settings) => Math.round(toUnit(ms, s.speedUnit) * 10) / 10

/** The numbers that can be shown while replaying, in the order they are listed. */
export const METRICS: MetricDef[] = [
  {
    key: 'spd',
    label: 'Velocità',
    head: (s) => `Vel. ${SPEED_SHORT[s.speedUnit]}`,
    available: () => true,
    value: (r, i, s) => fmtSpeed(r.track.spd[i], s.speedUnit),
    rank: (r, i, s) => ({ v: shownSpeed(r.track.spd[i], s) }),
  },
  {
    key: 'vmg',
    label: 'VMG',
    head: (s) => `VMG ${SPEED_SHORT[s.speedUnit]}`,
    available: (r) => r.wind != null,
    value: (r, i, s) => {
      const v = vmgAt(r, i)
      return `${fmtSpeed(Math.abs(v), s.speedUnit)} ${v >= 0 ? '↑' : '↓'}`
    },
    rank: (r, i, s) => {
      const v = vmgAt(r, i)
      return { v: shownSpeed(Math.abs(v), s), side: v >= 0 ? 'up' : 'down' }
    },
  },
  {
    key: 'twa',
    label: 'Angolo al vento',
    head: () => 'Angolo',
    available: (r) => r.wind != null,
    value: (r, i) => {
      const a = twaAt(r, i)
      return `${Math.round(Math.abs(a))}° ${a >= 0 ? 'dx' : 'sx'}`
    },
    rank: (r, i) => {
      const a = Math.abs(twaAt(r, i))
      return a <= 90 ? { v: -Math.round(a), side: 'up' } : { v: Math.round(a), side: 'down' }
    },
  },
  {
    key: 'crs',
    label: 'Rotta',
    head: () => 'Rotta',
    available: () => true,
    value: (r, i) => `${Math.round(r.track.crs[i])}° ${compass(r.track.crs[i])}`,
  },
  {
    key: 'dist',
    label: 'Distanza percorsa',
    head: () => 'Distanza',
    available: () => true,
    value: (r, i, s) => fmtDist(r.track.dist[i], s.distUnit),
  },
  {
    key: 'foil',
    label: 'In foil',
    head: () => 'Foil',
    available: (r) => r.foil != null,
    value: (r, i) => (r.foil![i] ? 'sì' : 'no'),
  },
  {
    key: 'hr',
    label: 'Battito',
    head: () => 'Battito',
    available: (r) => hasHeartRate(r.track),
    value: (r, i) => (r.track.hr![i] > MIN_HR ? whole(r.track.hr![i]) : '–'),
  },
  {
    key: 'heel',
    label: 'Sbandamento',
    head: () => 'Sband.',
    available: (r) => r.track.roll != null,
    value: (r, i) => whole(Math.abs(r.track.roll![i]), '°'),
  },
]

/**
 * One rider's chosen numbers, to write beside the board: picked once per choice, then read at each
 * point. Whether the board is foiling shows on the map already.
 */
export function boardRows(r: LiveRider, s: Settings): (i: number) => BoardRow[] {
  const chosen = METRICS.filter((m) => m.key !== 'foil' && s.liveMetrics.includes(m.key) && m.available(r))
  return (i) => chosen.map((m) => ({ label: m.head(s), value: m.value(r, i, s) }))
}

/**
 * The chosen numbers of the boards tapped on the map, one list per board, given the rider and the point
 * of the track: in each row the best value is marked and the worst, once two riders or more can be
 * compared (angle and VMG on the same side of the wind) and they differ as shown.
 */
export function compareBoards(riders: LiveRider[], s: Settings): (picked: { id: string; i: number }[]) => BoardRow[][] {
  const chosen = METRICS.filter((m) => m.key !== 'foil' && s.liveMetrics.includes(m.key))
  return (picked) => {
    const at = picked.map(({ id, i }) => {
      const r = riders.find((x) => x.id === id)
      return r ? { r, i } : null
    })
    const tones = rankRiders(chosen, at, s)
    return at.map((a, k) =>
      a ? chosen.filter((m) => m.available(a.r)).map((m) => ({ label: m.head(s), value: m.value(a.r, a.i, s), tone: tones.get(m.key)?.[k] })) : [],
    )
  }
}

/**
 * For each number, the best rider and the worst (an empty place for the others, and for riders not on
 * the water): only among two riders or more, angle and VMG among those on the same side of the wind
 * (upwind with upwind, downwind with downwind), and only when they differ as shown.
 */
export function rankRiders(metrics: MetricDef[], at: ({ r: LiveRider; i: number } | null)[], s: Settings): Map<LiveMetric, (Tone | undefined)[]> {
  const out = new Map<LiveMetric, (Tone | undefined)[]>()
  for (const m of metrics) {
    if (!m.rank) continue
    const ranked = at.flatMap((a, k) => (a && m.available(a.r) ? [{ k, ...m.rank!(a.r, a.i, s) }] : [])).filter((x) => Number.isFinite(x.v))
    const tones: (Tone | undefined)[] = at.map(() => undefined)
    for (const side of new Set(ranked.map((x) => x.side))) {
      const group = ranked.filter((x) => x.side === side)
      const hi = Math.max(...group.map((x) => x.v))
      const lo = Math.min(...group.map((x) => x.v))
      if (group.length < 2 || hi === lo) continue
      for (const x of group) tones[x.k] = x.v === hi ? 'best' : x.v === lo ? 'worst' : undefined
    }
    if (tones.some(Boolean)) out.set(m.key, tones)
  }
  return out
}

/** Riders in the order set by hand; those not placed yet follow, as they came. */
export function inOrder<T extends { id: string }>(items: T[], order: string[]): T[] {
  const place = (x: T, k: number) => (order.includes(x.id) ? order.indexOf(x.id) : order.length + k)
  return items.map((x, k) => ({ x, p: place(x, k) })).sort((a, b) => a.p - b.p).map((a) => a.x)
}

/** The list with the item at `from` moved to `to`. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  const out = [...list]
  const [x] = out.splice(from, 1)
  out.splice(to, 0, x)
  return out
}
