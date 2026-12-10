import { createStore, get, set, type UseStore } from 'idb-keyval'
import { useEffect, useState } from 'react'
import { lacksPolar } from './analysis/pointsOfSail'
import { lacksPerf, perfKey } from './analysis/scores'
import { loadTrack, updateSession, type CloudSession } from './cloud'
import { analyzeInWorker } from './engine'
import { useLibrary } from './library'
import { useSettings } from './settings'
import { getSessionData, type SessionRecord } from './store'
import type { OwnWind, SessionPerf, SessionSummary } from './types'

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
    // Older polars are brought up to date the same way: the best polars come from the summaries.
    const old = (s: SessionSummary) => lacksPerf(s) || lacksPolar(s)
    const crew = (rows ?? []).filter((r) => old(r.summary) && !tried.has(r.id))
    const device = local.filter((s) => old(s.summary) && !tried.has(s.id))
    if (!crew.length && !device.length) return
    for (const s of [...crew, ...device]) tried.add(s.id)
    void (async () => {
      for (const r of crew) {
        try {
          const d = await loadTrack(r)
          const { summary } = await analyzeInWorker(d.track, d.wind, { foilOnKn, windOverride: r.wind_override, modelWind: r.model_wind })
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

let othersDb: UseStore | null = null
const othersStore = () => (othersDb ??= createStore('foillog-others-perf', 'perf'))

/** What an older app left out of a session's summary. */
interface OthersNumbers {
  perf: SessionPerf | null
  windOwn: OwnWind | null
}

/** Since the app started, so that coming back to the list asks for nothing twice. */
const asked = new Map<string, Promise<OthersNumbers>>()

/** Worked out from the track the first time, then kept on this device. */
function othersNumbers(r: CloudSession, foilOnKn: number): Promise<OthersNumbers> {
  // Correcting the wind changes them, so what they came from is part of the key.
  const key = perfKey(r.id, r.wind_override, r.model_wind?.dir, 'own')
  const known = asked.get(key)
  if (known) return known
  const work = (async () => {
    try {
      const saved = await get<OthersNumbers>(key, othersStore())
      if (saved) return saved
    } catch {
      // Nothing kept on this device: work it out each time.
    }
    const d = await loadTrack(r)
    const { summary } = await analyzeInWorker(d.track, d.wind, { foilOnKn, windOverride: r.wind_override, modelWind: r.model_wind })
    const numbers: OthersNumbers = { perf: summary.perf ?? null, windOwn: summary.windOwn ?? null }
    try {
      await set(key, numbers, othersStore())
    } catch {
      // Not kept; fine.
    }
    return numbers
  })()
  asked.set(key, work)
  work.catch(() => asked.delete(key))
  return work
}

/**
 * Only its owner can store what a session is scored on, and until they do it is missing for
 * everybody else: those among `rows` get it here, newest first, by session id.
 */
export function useOthersPerf(rows: CloudSession[] | null, me: string | undefined): Map<string, SessionPerf | null> {
  const { foilOnKn } = useSettings().settings
  const [perfs, setPerfs] = useState(() => new Map<string, SessionPerf | null>())
  useEffect(() => {
    let alive = true
    void (async () => {
      for (const r of rows ?? []) {
        if (r.user_id === me || !lacksPerf(r.summary)) continue
        try {
          const { perf } = await othersNumbers(r, foilOnKn)
          if (!alive) return
          setPerfs((m) => new Map(m).set(r.id, perf))
        } catch {
          // No score on the list for now; opening the session still shows it.
        }
      }
    })()
    return () => {
      alive = false
    }
  }, [rows, me, foilOnKn])
  return perfs
}

/**
 * A crew session with its own wind (see ownWind), which another session's crew wind is made from: from
 * its track when its owner's app has not kept it yet. As it came when the track cannot be read now.
 */
export async function withOwnWind(r: CloudSession, foilOnKn: number): Promise<CloudSession> {
  if (r.summary.windOwn !== undefined) return r
  try {
    const { windOwn } = await othersNumbers(r, foilOnKn)
    return { ...r, summary: { ...r.summary, windOwn } }
  } catch {
    return r
  }
}
