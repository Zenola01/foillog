import { useEffect } from 'react'
import { lacksPolar } from './analysis/pointsOfSail'
import { lacksPerf } from './analysis/scores'
import { lacksRecords } from './analysis/speed'
import { loadTrack, updateSession, type CloudSession } from './cloud'
import { crewWindsOf } from './crewWind'
import { analyzeInWorker } from './engine'
import { useLibrary } from './library'
import { useSettings } from './settings'
import { getSessionData, type SessionRecord } from './store'
import type { SessionSummary } from './types'

/** Each session gets one try per start of the app: one that fails waits for the next start. */
const tried = new Set<string>()

/**
 * Sessions analysed before scores were kept, or before the polar left the manoeuvres out, are
 * analysed again now, one at a time and out of sight, so that nobody has to open each one: your own
 * in the crew (`rows`) and those kept on this device (`local`).
 */
export function useMissingScores(rows: CloudSession[] | null, local: SessionRecord[], onCrewSummary: (id: string, summary: SessionSummary) => void) {
  const { foilOnKn } = useSettings().settings
  const { updateSession: updateLocal, mirror } = useLibrary()
  useEffect(() => {
    // Older polars and records are brought up to date the same way: the best polars and the records
    // come from the summaries.
    const old = (s: SessionSummary) => lacksPerf(s) || lacksPolar(s) || lacksRecords(s)
    const crew = (rows ?? []).filter((r) => old(r.summary) && !tried.has(r.id))
    const device = local.filter((s) => old(s.summary) && !tried.has(s.id))
    if (!crew.length && !device.length) return
    for (const s of [...crew, ...device]) tried.add(s.id)
    void (async () => {
      for (const r of crew) {
        try {
          const d = await loadTrack(r)
          // In the crew's wind, as on its own page.
          const crewWind = await crewWindsOf(r, foilOnKn).catch(() => [])
          const { summary } = await analyzeInWorker(d.track, d.wind, { foilOnKn, windOverride: r.wind_override, modelWind: r.model_wind, crewWind })
          await updateSession(r.id, { summary })
          await mirror(r.id, { summary, foilOnKn })
          onCrewSummary(r.id, summary)
        } catch {
          // No score on the list for now; opening the session still shows it.
        }
      }
      for (const s of device) {
        try {
          const d = await getSessionData(s.id)
          if (!d) continue
          const { summary } = await analyzeInWorker(d.track, d.wind, { foilOnKn, windOverride: s.windOverride, modelWind: s.modelWind })
          await updateLocal(s.id, { summary, foilOnKn })
        } catch {
          // As above.
        }
      }
    })()
  }, [rows, local, foilOnKn, updateLocal, mirror, onCrewSummary])
}
