import { useMemo } from 'react'
import { useAuth } from './auth'
import { gearUse, type GearUse } from './gear'
import { useHistory } from './history'
import { useLibrary } from './library'
import { isMyName, useSettings } from './settings'

/**
 * How much each piece of gear was used, by id: your sessions in the crew and those kept only on this
 * device (not the examples). Null while the crew's are loading.
 */
export function useGearUse(): Map<string, GearUse> | null {
  const { user, profile } = useAuth()
  const { sessions } = useLibrary()
  const { settings } = useSettings()
  const history = useHistory(user?.id)
  return useMemo(() => {
    if (history == null) return null
    const local = (sessions ?? []).filter((s) => !s.demo && !s.cloudId && isMyName(s.rider, settings, profile?.display_name))
    return gearUse([
      ...history.map((h) => ({ gear: h.gear, start: Date.parse(h.started_at), duration: h.duration ?? 0, foilTime: h.foilTime ?? 0, distance: h.distance ?? 0, s10: h.s10 })),
      ...local.map((s) => ({
        gear: s.gear,
        start: s.summary.start,
        duration: s.summary.duration,
        foilTime: s.summary.foilTime,
        distance: s.summary.distance,
        s10: s.summary.records.s10,
      })),
    ])
  }, [history, sessions, settings, profile])
}
