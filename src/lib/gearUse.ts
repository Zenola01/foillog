import { useMemo } from 'react'
import type { AdviceSession } from './advice'
import { useAuth } from './auth'
import { gearUse, type GearSession, type GearUse } from './gear'
import { useHistory } from './history'
import { useLibrary } from './library'
import { isMyName, useSettings } from './settings'

/** One of the rider's own sessions, as the gear totals and the gear advice need it. */
export type OwnSession = AdviceSession & GearSession

/**
 * The rider's sessions: those in the crew and those kept only on this device (not the examples).
 * Null while the crew's are loading.
 */
export function useOwnSessions(): OwnSession[] | null {
  const { user, profile } = useAuth()
  const { sessions } = useLibrary()
  const { settings } = useSettings()
  const history = useHistory(user?.id)
  return useMemo(() => {
    if (history == null) return null
    const local = (sessions ?? []).filter((s) => !s.demo && !s.cloudId && isMyName(s.rider, settings, profile?.display_name))
    return [
      ...history.map((h) => ({
        id: h.id,
        start: Date.parse(h.started_at),
        windSpeed: h.wind_speed,
        gear: h.gear,
        perf: h.perf,
        s10: h.s10,
        duration: h.duration ?? 0,
        movingTime: h.movingTime ?? h.duration ?? 0,
        foilTime: h.foilTime ?? 0,
        distance: h.distance ?? 0,
      })),
      ...local.map((s) => ({
        id: s.id,
        start: s.summary.start,
        windSpeed: s.windSpeed,
        gear: s.gear,
        perf: s.summary.perf,
        s10: s.summary.records.s10,
        duration: s.summary.duration,
        movingTime: s.summary.movingTime,
        foilTime: s.summary.foilTime,
        distance: s.summary.distance,
      })),
    ]
  }, [history, sessions, settings, profile])
}

/** How much each piece of gear was used, by id. Null while the crew's sessions are loading. */
export function useGearUse(): Map<string, GearUse> | null {
  const own = useOwnSessions()
  return useMemo(() => (own ? gearUse(own) : null), [own])
}
