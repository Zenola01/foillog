import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAuth } from './auth'
import { shareSession } from './cloud'
import { demoFiles, demoModelWind, demoStartTime } from './demo'
import { analyzeInWorker, importInWorker, type ImportResult } from './engine'
import { fetchModelWind } from './openMeteo'
import { myName, useSettings } from './settings'
import { simplifyTrack } from './simplify'
import {
  deleteAll,
  deleteSession,
  getSessionData,
  isPersistent,
  listSessions,
  saveSession,
  type SessionRecord,
} from './store'
import type { ModelWind } from './types'
import { fmtShortDate, fmtTime } from './units'

export interface ImportJob {
  key: string
  name: string
  status: 'reading' | 'analyzing' | 'wind' | 'sharing' | 'done' | 'duplicate' | 'cancelled' | 'error'
  error?: string
  sessionId?: string
  /** Set when the session also went to the crew. */
  cloudId?: string
  /** Why it stayed on this device only. */
  shareError?: string
}

/** A session just analysed, waiting for the rider to say what wind there was before it is kept. */
export interface WindQuestion {
  key: string
  /** The file it came from, and which of the files being imported it is. */
  name: string
  of: [number, number]
  start: number
  preview: [number, number][]
  windDir: number | null
}

interface LibraryValue {
  sessions: SessionRecord[] | null
  jobs: ImportJob[]
  /** The wind asked for the session being imported; answered with `answerWind`. */
  windQuestion: WindQuestion | null
  /** The mean wind on the water (m/s), or null not to import the session. */
  answerWind: (ms: number | null) => void
  persistent: boolean
  importFiles: (files: File[]) => Promise<SessionRecord[]>
  importDemo: () => Promise<SessionRecord[]>
  updateSession: (id: string, patch: Partial<SessionRecord>) => Promise<void>
  removeSession: (id: string) => Promise<void>
  removeAll: () => Promise<void>
  dismissJobs: () => void
  /** Recomputes every stored summary, e.g. after the foil threshold changes. */
  reanalyzeAll: (foilOnKn: number) => Promise<void>
  /** Shares a session kept on this device with the crew; returns its crew id. */
  share: (id: string) => Promise<string>
  /** Changes on the crew copy also applied to the copy on this device. */
  mirror: (cloudId: string, patch: Partial<SessionRecord>) => Promise<void>
  removeByCloudId: (cloudId: string) => Promise<void>
  /** The crew copy was removed: keep the session on this device only. */
  forgetCloud: (cloudId: string) => Promise<string | null>
  /** Increases whenever something was shared, so crew lists reload. */
  cloudVersion: number
}

const Ctx = createContext<LibraryValue | null>(null)

const GENERIC_NAMES = /^(uscita|activity|track|traccia|workout|allenamento|untitled|senza titolo|esempio.*)$/i

function defaultTitle(imp: ImportResult): string {
  const name = imp.name?.trim()
  const machineMade = !!name && (/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i.test(name) || /\b(activity|workout|attività)\b/i.test(name))
  if (name && !GENERIC_NAMES.test(name) && !machineMade) return name
  const t = imp.track.t[0]
  return `Uscita del ${fmtShortDate(t)}, ${fmtTime(t)}`
}

export function LibraryProvider({ children }: { children: ReactNode }) {
  const { settings } = useSettings()
  const { user, profile } = useAuth()
  const [sessions, setSessions] = useState<SessionRecord[] | null>(null)
  const [jobs, setJobs] = useState<ImportJob[]>([])
  const [windQuestion, setWindQuestion] = useState<WindQuestion | null>(null)
  const windAnswer = useRef<((ms: number | null) => void) | null>(null)
  const [cloudVersion, setCloudVersion] = useState(0)
  // Signed in, your own sessions carry your crew name.
  const riderName = profile?.display_name ?? myName(settings)
  const userId = user?.id ?? null

  const refresh = useCallback(async () => setSessions(await listSessions()), [])
  useEffect(() => {
    void refresh()
  }, [refresh])

  const setJob = (key: string, patch: Partial<ImportJob>) =>
    setJobs((js) => js.map((j) => (j.key === key ? { ...j, ...patch } : j)))

  /**
   * Analyses an imported track and stores it as a new session (or returns the existing copy). With
   * `askWind`, the rider says what wind there was before it is kept; no answer, and it is not kept.
   */
  const createSession = useCallback(
    async (
      imp: ImportResult,
      o: {
        fileName: string
        rider: string
        modelWind?: ModelWind | null
        demo?: boolean
        title?: string
        windSpeed?: number
        askWind?: (q: Pick<WindQuestion, 'start' | 'preview' | 'windDir'>) => Promise<number | null>
      },
    ): Promise<{ rec: SessionRecord; duplicate: boolean } | { rec: null; duplicate: false }> => {
      const existing = (await listSessions()).find(
        (s) => s.summary.start === imp.track.t[0] && s.summary.points === imp.track.t.length && s.rider === o.rider,
      )
      if (existing) return { rec: existing, duplicate: true }
      const n = imp.track.t.length
      let lat = 0
      let lon = 0
      for (let i = 0; i < n; i++) {
        lat += imp.track.lat[i]
        lon += imp.track.lon[i]
      }
      const modelWind =
        o.modelWind !== undefined ? o.modelWind : await fetchModelWind(lat / n, lon / n, imp.track.t[0], imp.track.t[n - 1])
      const analysis = await analyzeInWorker(imp.track, imp.wind, { foilOnKn: settings.foilOnKn, modelWind })
      const preview = simplifyTrack(imp.track.lat, imp.track.lon)
      let windSpeed = o.windSpeed
      if (o.askWind) {
        const answer = await o.askWind({ start: imp.track.t[0], preview, windDir: analysis.summary.windDir ?? null })
        if (answer == null) return { rec: null, duplicate: false }
        windSpeed = answer
      }
      const rec: SessionRecord = {
        id: crypto.randomUUID(),
        createdAt: Date.now(),
        fileName: o.fileName,
        format: imp.format,
        device: imp.device,
        title: o.title ?? defaultTitle(imp),
        rider: o.rider,
        notes: '',
        foilOnKn: settings.foilOnKn,
        windOverride: null,
        modelWind,
        windSpeed,
        summary: analysis.summary,
        preview,
        warnings: imp.warnings,
        demo: o.demo,
      }
      await saveSession(rec, { track: imp.track, wind: imp.wind })
      return { rec, duplicate: false }
    },
    [settings.foilOnKn],
  )

  const importFiles = useCallback(
    async (files: File[]) => {
      const queued = files.map((f) => ({ key: crypto.randomUUID(), name: f.name, status: 'reading' as const, file: f }))
      setJobs((js) => [...js.filter((j) => j.status !== 'done' && j.status !== 'duplicate'), ...queued.map(({ file: _f, ...j }) => j)])
      const created: SessionRecord[] = []
      for (const [k, q] of queued.entries()) {
        try {
          const buf = await q.file.arrayBuffer()
          setJob(q.key, { status: 'analyzing' })
          const imp = await importInWorker(q.file.name, buf, q.file.lastModified)
          const askWind = (about: Pick<WindQuestion, 'start' | 'preview' | 'windDir'>) =>
            new Promise<number | null>((resolve) => {
              setJob(q.key, { status: 'wind' })
              windAnswer.current = resolve
              setWindQuestion({ key: q.key, name: q.file.name, of: [k + 1, queued.length], ...about })
            })
          const { rec, duplicate } = await createSession(imp, { fileName: q.file.name, rider: riderName, askWind })
          if (!rec) {
            setJob(q.key, { status: 'cancelled' })
            continue
          }
          if (duplicate) {
            setJob(q.key, { status: 'duplicate', sessionId: rec.id, cloudId: rec.cloudId })
            continue
          }
          created.push(rec)
          if (userId) {
            setJob(q.key, { status: 'sharing', sessionId: rec.id })
            try {
              const d = await getSessionData(rec.id)
              const cloudId = await shareSession(rec, d!, userId)
              await saveSession({ ...rec, cloudId })
              rec.cloudId = cloudId
              setJob(q.key, { status: 'done', sessionId: rec.id, cloudId })
            } catch (e) {
              setJob(q.key, { status: 'done', sessionId: rec.id, shareError: e instanceof Error ? e.message : String(e) })
            }
          } else setJob(q.key, { status: 'done', sessionId: rec.id })
        } catch (e) {
          setJob(q.key, { status: 'error', error: e instanceof Error ? e.message : String(e) })
        }
      }
      await refresh()
      if (created.some((r) => r.cloudId)) setCloudVersion((v) => v + 1)
      return created
    },
    [createSession, refresh, riderName, userId],
  )

  const importDemo = useCallback(async () => {
    const created: SessionRecord[] = []
    for (const f of demoFiles(demoStartTime())) {
      const buf = new TextEncoder().encode(f.gpx).buffer as ArrayBuffer
      const imp = await importInWorker(f.name, buf)
      const { rec } = await createSession(imp, {
        fileName: f.name,
        rider: f.friend ? 'Amico (esempio)' : riderName,
        modelWind: demoModelWind,
        // The examples' riders "typed in" the wind they were made with.
        windSpeed: demoModelWind.speed,
        demo: true,
        title: 'Esempio, Lago di Garda',
      })
      if (rec) created.push(rec)
    }
    await refresh()
    return created
  }, [createSession, refresh, riderName])

  const answerWind = useCallback((ms: number | null) => {
    const answer = windAnswer.current
    windAnswer.current = null
    setWindQuestion(null)
    answer?.(ms)
  }, [])

  const updateSession = useCallback(
    async (id: string, patch: Partial<SessionRecord>) => {
      const cur = (await listSessions()).find((s) => s.id === id)
      if (!cur) return
      await saveSession({ ...cur, ...patch })
      await refresh()
    },
    [refresh],
  )

  const removeSession = useCallback(
    async (id: string) => {
      await deleteSession(id)
      await refresh()
    },
    [refresh],
  )

  const removeAll = useCallback(async () => {
    await deleteAll()
    setJobs([])
    await refresh()
  }, [refresh])

  const reanalyzeAll = useCallback(
    async (foilOnKn: number) => {
      for (const s of await listSessions()) {
        if (s.foilOnKn === foilOnKn) continue
        const d = await getSessionData(s.id)
        if (!d) continue
        const a = await analyzeInWorker(d.track, d.wind, { foilOnKn, windOverride: s.windOverride, modelWind: s.modelWind })
        await saveSession({ ...s, foilOnKn, summary: a.summary })
      }
      await refresh()
    },
    [refresh],
  )

  const share = useCallback(
    async (id: string) => {
      if (!userId) throw new Error('Per condividere con la crew devi prima entrare.')
      const rec = (await listSessions()).find((s) => s.id === id)
      const d = rec ? await getSessionData(id) : null
      if (!rec || !d) throw new Error('Uscita non trovata su questo dispositivo.')
      const cloudId = await shareSession({ ...rec, rider: riderName }, d, userId)
      await saveSession({ ...rec, rider: riderName, cloudId })
      await refresh()
      setCloudVersion((v) => v + 1)
      return cloudId
    },
    [userId, riderName, refresh],
  )

  const mirror = useCallback(
    async (cloudId: string, patch: Partial<SessionRecord>) => {
      const cur = (await listSessions()).find((s) => s.cloudId === cloudId)
      if (!cur) return
      await saveSession({ ...cur, ...patch, id: cur.id, cloudId })
      await refresh()
    },
    [refresh],
  )

  const removeByCloudId = useCallback(
    async (cloudId: string) => {
      const cur = (await listSessions()).find((s) => s.cloudId === cloudId)
      if (cur) await deleteSession(cur.id)
      await refresh()
    },
    [refresh],
  )

  const forgetCloud = useCallback(
    async (cloudId: string) => {
      const cur = (await listSessions()).find((s) => s.cloudId === cloudId)
      if (!cur) return null
      const { cloudId: _gone, ...rest } = cur
      await saveSession(rest)
      await refresh()
      return cur.id
    },
    [refresh],
  )

  const value = useMemo<LibraryValue>(
    () => ({
      sessions,
      jobs,
      windQuestion,
      answerWind,
      persistent: isPersistent(),
      importFiles,
      importDemo,
      updateSession,
      removeSession,
      removeAll,
      dismissJobs: () => setJobs([]),
      reanalyzeAll,
      share,
      mirror,
      removeByCloudId,
      forgetCloud,
      cloudVersion,
    }),
    [
      sessions,
      jobs,
      windQuestion,
      answerWind,
      importFiles,
      importDemo,
      updateSession,
      removeSession,
      removeAll,
      reanalyzeAll,
      share,
      mirror,
      removeByCloudId,
      forgetCloud,
      cloudVersion,
    ],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useLibrary(): LibraryValue {
  const v = useContext(Ctx)
  if (!v) throw new Error('useLibrary outside LibraryProvider')
  return v
}
