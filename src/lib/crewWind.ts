import { useEffect, useMemo, useState } from 'react'
import { useAuth } from './auth'
import { sessionsBetweenCached, type CloudSession } from './cloud'
import { dayKey, dayRange } from './crewStats'
import { RAD } from './geo'
import { useLibrary } from './library'
import { isMyName, useSettings } from './settings'
import type { SessionRecord } from './store'
import { MIN_TOGETHER_MS } from './together'
import type { OwnWind, SessionSummary } from './types'

// Riders on the same water at the same time sail in the same wind, each with their own habits: their
// winds together say more about it than any one track (see crewWind in analysis/windShift).

type Where = Pick<SessionSummary, 'start' | 'end' | 'bbox'>

/** A session whose wind could go into another's crew wind. */
export interface WindCandidate {
  id: string
  /** Who sailed it ('me', a name or an account): one rider's sessions (two devices, say) never make a crew. */
  rider: string
  name: string
  demo?: boolean
  summary: Where & Pick<SessionSummary, 'windOwn'>
}

/** The session the crew is looked for. */
export interface CrewMe {
  /** Its ids, on this device and in the crew. */
  ids: string[]
  rider: string
  demo?: boolean
  summary: Where
}

/** The other riders' own winds, with their names in the same order. */
export interface CrewWinds {
  names: string[]
  winds: OwnWind[]
}

/** Two sessions' waters this close (m) or closer are the same water. */
const SAME_WATER_M = 2000
/** How long the crew's sessions are waited for before going on without them, until they come (ms). */
const CREW_WAIT_MS = 4000
/** Signed out: no crew's sessions (one list, so that nothing downstream is worked out again). */
const NO_ROWS: CloudSession[] = []

/** How far apart two [minLat, minLon, maxLat, maxLon] boxes are (m; 0 when they overlap). */
function boxGap(a: SessionSummary['bbox'], b: SessionSummary['bbox']): number {
  const dLat = Math.max(0, a[0] - b[2], b[0] - a[2])
  const dLon = Math.max(0, a[1] - b[3], b[1] - a[3])
  return Math.hypot(dLat, dLon * Math.cos(((a[0] + a[2]) / 2) * RAD)) * 111_320
}

/** Whether all these sessions were on the same water. */
export const sameWater = (boxes: SessionSummary['bbox'][]) => boxes.every((b) => boxGap(boxes[0], b) <= SAME_WATER_M)

/** The other riders on the same water as `me` for MIN_TOGETHER_MS or more, with their own winds. */
export function crewFor(me: CrewMe, all: WindCandidate[]): CrewWinds {
  const out: CrewWinds = { names: [], winds: [] }
  const seen = new Set<string>()
  for (const c of all) {
    const w = c.summary.windOwn
    if (!w?.t.length || me.ids.includes(c.id) || c.rider === me.rider || !!c.demo !== !!me.demo) continue
    if (Math.min(me.summary.end, c.summary.end) - Math.max(me.summary.start, c.summary.start) < MIN_TOGETHER_MS) continue
    if (boxGap(me.summary.bbox, c.summary.bbox) > SAME_WATER_M) continue
    // The same track on this device and in the crew counts once.
    const key = `${w.t[0]}|${w.dir.join(',')}`
    if (seen.has(key)) continue
    seen.add(key)
    out.names.push(c.name)
    out.winds.push(w)
  }
  return out
}

/** A short key that changes only when the crew's winds do; null while they are on their way. */
export const crewKey = (c: CrewWinds | null) => (c ? c.winds.map((w, k) => `${c.names[k]}:${w.t[0]}:${w.dir.join(',')}`).join('|') : null)

/** Who sailed a session kept on this device, as crewFor tells riders apart. */
export const localRider = (s: Pick<SessionRecord, 'rider'>, mine: boolean) => (mine ? 'me' : `name:${s.rider}`)
/** Who sailed a crew session, as crewFor tells riders apart. */
export const cloudRider = (r: Pick<CloudSession, 'user_id'>, userId: string | undefined) => (r.user_id === userId ? 'me' : `user:${r.user_id}`)

/**
 * The sessions that could lend their wind on the days of `starts`: on this device and, signed in, in
 * the crew. Null while the crew's are on their way.
 */
export function useWindCandidates(starts: number[] | null): WindCandidate[] | null {
  const { sessions } = useLibrary()
  const { user, profile } = useAuth()
  const { settings } = useSettings()
  const userId = user?.id
  const days = starts ? [...new Set(starts.map(dayKey))].sort().join(',') : null
  const key = days && userId ? `${userId}|${days}` : null
  const [answer, setAnswer] = useState<{ key: string; rows: CloudSession[] } | null>(null)
  useEffect(() => {
    if (!key || !days || !userId) return
    let alive = true
    // Without an answer for a while (a slow connection), on without them; they count once they come.
    const timer = setTimeout(() => alive && setAnswer((a) => (a?.key === key ? a : { key, rows: [] })), CREW_WAIT_MS)
    Promise.all(
      days.split(',').map((d) => {
        const [from, to] = dayRange(d)
        return sessionsBetweenCached(from, to, userId)
      }),
    )
      .then((all) => alive && setAnswer({ key, rows: all.flat() }))
      .catch(() => alive && setAnswer((a) => (a?.key === key ? a : { key, rows: [] })))
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [key, days, userId])
  const rows = days == null ? null : !userId ? NO_ROWS : answer?.key === key ? answer.rows : null
  const accountName = profile?.display_name
  return useMemo(() => {
    if (!sessions || !rows) return null
    const local: WindCandidate[] = sessions
      // Shared ones come with the crew's.
      .filter((s) => !(userId && s.cloudId))
      .map((s) => ({ id: s.id, rider: localRider(s, !s.demo && isMyName(s.rider, settings, accountName)), name: s.rider, demo: s.demo, summary: s.summary }))
    const crew: WindCandidate[] = rows.map((r) => ({ id: r.id, rider: cloudRider(r, userId), name: r.profile?.display_name ?? 'Rider', summary: r.summary }))
    return [...local, ...crew]
  }, [sessions, rows, userId, settings, accountName])
}
