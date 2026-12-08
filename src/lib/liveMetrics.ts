import { hasHeartRate, MIN_HR } from './analysis/series'
import { norm180, RAD } from './geo'
import type { LiveMetric, Settings } from './settings'
import type { Track } from './types'
import { compass, fmtDist, fmtSpeed, SPEED_SHORT, toUnit } from './units'

/** A number written beside a board; riders compared, the best of the row and the worst are marked. */
export interface BoardRow {
  label: string
  value: string
  tone?: 'best' | 'worst'
}

/** A rider replayed on the shared clock. */
export interface LiveRider {
  id: string
  name: string
  color: string
  track: Track
  /** Added to the track's own time to put it on the shared clock. */
  offset: number
  /** Direction the wind blows from (deg), when known. */
  windDir: number | null
  foil?: Uint8Array | null
}

interface MetricDef {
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

const twaAt = (r: LiveRider, i: number) => norm180(r.windDir! - r.track.crs[i])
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
    available: (r) => r.windDir != null,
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
    available: (r) => r.windDir != null,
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
    const at = picked.map(({ id, i }) => ({ r: riders.find((x) => x.id === id), i }))
    const rows = at.map(({ r, i }) => new Map(r ? chosen.filter((m) => m.available(r)).map((m) => [m.key, { label: m.head(s), value: m.value(r, i, s) } as BoardRow]) : []))
    for (const m of chosen) {
      if (!m.rank) continue
      const ranked = at.flatMap(({ r, i }, k) => (r && m.available(r) ? [{ k, ...m.rank!(r, i, s) }] : [])).filter((x) => Number.isFinite(x.v))
      if (ranked.length < 2 || ranked.some((x) => x.side !== ranked[0].side)) continue
      const hi = Math.max(...ranked.map((x) => x.v))
      const lo = Math.min(...ranked.map((x) => x.v))
      if (hi === lo) continue
      for (const x of ranked) {
        const row = rows[x.k].get(m.key)!
        if (x.v === hi) row.tone = 'best'
        else if (x.v === lo) row.tone = 'worst'
      }
    }
    return rows.map((r) => [...r.values()])
  }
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
