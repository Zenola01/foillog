import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CoastThumb, LIST_CREDIT, PICTURE_CREDIT } from '../components/CoastThumb'
import { DayStamp } from '../components/DayStamp'
import { FeedCard } from '../components/FeedCard'
import { FileDrop } from '../components/FileDrop'
import { IconPlay, IconShare, IconX, Logo } from '../components/icons'
import { LastSession, SessionLine } from '../components/Scores'
import { btnGhost, btnPrimary, btnSecondary, card, Segmented, Skeleton } from '../components/ui'
import { averageScores, lacksPerf, sessionScores } from '../lib/analysis/scores'
import { useAuth } from '../lib/auth'
import { feed, myCrews, type CloudSession } from '../lib/cloud'
import { byDay } from '../lib/crewStats'
import { demoPreview } from '../lib/demo'
import { useHistory } from '../lib/history'
import { useLibrary, type ImportJob } from '../lib/library'
import { lineOf } from '../lib/sessionLine'
import { useMissingScores } from '../lib/missingScores'
import { useOthersPerf } from '../lib/othersNumbers'
import { isMyName, useSettings, type Settings } from '../lib/settings'
import type { SessionRecord } from '../lib/store'
import type { SessionSummary } from '../lib/types'

const STATUS: Record<ImportJob['status'], string> = {
  reading: 'Lettura…',
  analyzing: 'Analisi…',
  wind: 'Che vento c’era?',
  sharing: 'Invio alla crew…',
  done: 'Importata',
  duplicate: 'Già presente',
  cancelled: 'Non importata',
  error: 'Errore',
}

const PAGE = 30

/** The day down the left of its sessions, staying in sight while they scroll past. */
function DayMark({ at, as: Tag }: { at: number; as: 'h2' | 'h3' }) {
  return (
    <Tag className="sticky top-[calc(env(safe-area-inset-top)+0.75rem)] z-10 self-start md:top-3">
      <DayStamp at={at} />
    </Tag>
  )
}

/** A session in the list: from the crew's project, or kept on this device only. */
type Entry = { at: number; row: CloudSession; rec?: undefined } | { at: number; rec: SessionRecord; row?: undefined }

type View = 'mine' | 'feed'

/** Kept while going into a session and back; the app always starts on your own sessions. */
let lastView: View = 'mine'

export default function HomePage() {
  const { ready, user, profile } = useAuth()
  const { sessions, jobs, importFiles, importDemo, dismissJobs, persistent, share, cloudVersion } = useLibrary()
  const { settings } = useSettings()
  const navigate = useNavigate()
  const [view, setView] = useState(lastView)
  const [demoBusy, setDemoBusy] = useState(false)
  const [loaded, setLoaded] = useState<Record<View, CloudSession[] | null>>({ mine: null, feed: null })
  const [more, setMore] = useState(false)
  const [crewCount, setCrewCount] = useState<number | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [sharing, setSharing] = useState<Record<string, 'busy' | string>>({})

  const userId = user?.id
  const owner = view === 'mine' ? userId : undefined
  useEffect(() => {
    if (!userId) {
      setLoaded({ mine: null, feed: null })
      return
    }
    let alive = true
    setListError(null)
    setMore(false)
    feed(PAGE, undefined, owner)
      .then((r) => {
        if (!alive) return
        setLoaded((l) => ({ ...l, [view]: r }))
        setMore(r.length === PAGE)
      })
      .catch((e: Error) => alive && setListError(e.message))
    return () => {
      alive = false
    }
  }, [userId, owner, view, cloudVersion])

  useEffect(() => {
    if (!userId || view !== 'feed') return
    let alive = true
    myCrews()
      .then((c) => alive && setCrewCount(c.length))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [userId, view])

  // Shared sessions come from the crew's project and the device keeps the rest: one list, day by day.
  const rows = loaded[view]
  const local = useMemo(() => (sessions ?? []).filter((s) => !s.cloudId), [sessions])
  const accountName = profile?.display_name
  const isMine = useCallback((s: SessionRecord) => isMyName(s.rider, settings, accountName), [settings, accountName])
  const myLocal = useMemo(() => local.filter(isMine), [local, isMine])
  const scored = useCallback((id: string, summary: SessionSummary) => {
    const patch = (list: CloudSession[] | null) => list && list.map((r) => (r.id === id ? { ...r, summary } : r))
    setLoaded((l) => ({ mine: patch(l.mine), feed: patch(l.feed) }))
  }, [])
  useMissingScores(loaded.mine, local, scored)
  const othersPerf = useOthersPerf(loaded.feed, userId)
  const days = useMemo(() => {
    const entries: Entry[] = [
      ...(rows ?? []).map((r) => ({
        at: Date.parse(r.started_at),
        row: lacksPerf(r.summary) && othersPerf.has(r.id) ? { ...r, summary: { ...r.summary, perf: othersPerf.get(r.id) } } : r,
      })),
      ...(view === 'mine' ? myLocal : local).map((rec) => ({ at: rec.summary.start, rec })),
    ]
    return byDay(entries, (e) => e.at)
  }, [rows, othersPerf, view, myLocal, local])
  // The crew's project answers after this device: the head waits for it, or it would change under your eyes.
  const waiting = !!user && loaded.mine == null && !listError
  // Your last session heads your own list.
  const latest = view === 'mine' && !waiting ? days[0]?.items[0] : undefined
  // Your average scores over all your sessions, in the crew and on this device (not the examples);
  // those in the list are the freshest (brought up to date as they are worked out again).
  const history = useHistory(view === 'mine' ? userId : null)
  const average = useMemo(() => {
    if (view !== 'mine' || !history) return null
    const fresh = new Map((loaded.mine ?? []).map((r) => [r.id, r]))
    return averageScores([
      ...history.map((h) => {
        const r = fresh.get(h.id)
        return r ? sessionScores(r.summary.perf, r.wind_speed) : sessionScores(h.perf, h.wind_speed)
      }),
      ...myLocal.flatMap((s) => (s.demo ? [] : [sessionScores(s.summary.perf, s.windSpeed)])),
    ])
  }, [view, history, loaded.mine, myLocal])
  const canShareRec = (s: SessionRecord) => !!user && !s.demo && isMine(s)
  // The one at the head is not repeated in the list.
  const listed = days.map((g) => ({ ...g, items: g.items.filter((e) => e !== latest) })).filter((g) => g.items.length > 0)

  const onFiles = async (files: File[]) => {
    const created = await importFiles(files)
    if (files.length === 1 && created.length === 1) navigate(created[0].cloudId ? `/c/${created[0].cloudId}` : `/s/${created[0].id}`)
  }
  const shareOne = async (id: string) => {
    setSharing((m) => ({ ...m, [id]: 'busy' }))
    try {
      await share(id)
      setSharing((m) => {
        const { [id]: _done, ...rest } = m
        return rest
      })
    } catch (e) {
      setSharing((m) => ({ ...m, [id]: e instanceof Error ? e.message : String(e) }))
    }
  }

  // No session of your own yet: a picture and how to bring the first take the place of your list.
  const empty = sessions != null && myLocal.length === 0 && (!user || loaded.mine?.length === 0)
  const welcome = view === 'mine' && empty
  // What the page shows first is what it is called; nothing until that is known.
  const known = ready && sessions != null
  const title = view === 'feed' || (known && !waiting && !latest) ? 'Uscite' : !known ? '' : latest?.rec?.demo ? 'Esempio' : 'Ultima uscita'

  return (
    <div className="space-y-5">
      {/* On a phone the picture at the head of your list starts behind this row, which lets taps through. */}
      <div className={`pointer-events-none relative z-10 flex h-11 items-center justify-between gap-3 [&>*]:pointer-events-auto ${latest || welcome ? 'max-md:text-white' : ''}`}>
        <h1 className="page-title text-[clamp(1.85rem,9.6vw,2.5rem)] whitespace-nowrap">
          {empty && (
            <span translate="no" className="flex items-center gap-2 md:hidden">
              <Logo className="h-8 w-8" />
              FoilLog
            </span>
          )}
          <span className={empty ? 'max-md:hidden' : ''}>{title}</span>
        </h1>
        <Segmented
          label="Quali uscite vedere"
          value={view}
          onChange={(v) => {
            lastView = v
            setView(v)
          }}
          options={[
            { value: 'mine', label: 'Le mie' },
            { value: 'feed', label: 'Feed' },
          ]}
        />
      </div>

      <div className={view === 'mine' && !empty ? 'space-y-5 lg:grid lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)] lg:items-start lg:gap-8 lg:space-y-0' : 'space-y-5'}>
      {view === 'mine' && (
        <div className={welcome ? '' : 'space-y-4 lg:sticky lg:top-4'}>
          {waiting && <div className="water-hero skeleton" />}
          {latest && (
            <div>
              <Link to={latest.row ? `/c/${latest.row.id}` : `/s/${latest.rec.id}`} className="press block md:rounded-3xl">
                <LastSession
                  s={latest.row ?? latest.rec}
                  at={latest.at}
                  windSpeed={latest.row ? latest.row.wind_speed : latest.rec.windSpeed}
                  spot={latest.row?.spot?.name}
                  line={(place) => lineOf(latest.row ?? latest.rec, place, latest.row?.visibility === 'private' && 'solo per te')}
                  average={average}
                  settings={settings}
                />
              </Link>
              {latest.rec && canShareRec(latest.rec) && <ShareButton state={sharing[latest.rec.id]} onShare={() => shareOne(latest.rec.id)} />}
            </div>
          )}
          {welcome ? (
            <Welcome
              onFiles={onFiles}
              note={user ? undefined : 'Le uscite restano su questo dispositivo.'}
              busy={demoBusy}
              onDemo={async () => {
                setDemoBusy(true)
                try {
                  const [mine] = await importDemo()
                  if (mine) navigate(`/s/${mine.id}`)
                } finally {
                  setDemoBusy(false)
                }
              }}
            />
          ) : (
            <FileDrop onFiles={onFiles} />
          )}
        </div>
      )}

      <div className={`min-w-0 space-y-5 ${view === 'mine' ? 'lg:max-w-2xl' : ''}`}>
      {!persistent && (
        <p className="rounded-lg bg-surface-2 px-4 py-3 text-sm">
          Questo browser non permette di salvare dati: le uscite resteranno solo finché la pagina è aperta.
        </p>
      )}
      {jobs.length > 0 && (
        <div className={`${card} p-3`} aria-live="polite">
          <div className="mb-1 flex items-center justify-between">
            <p className="card-title">Importazione</p>
            {jobs.every((j) => j.status === 'done' || j.status === 'duplicate' || j.status === 'cancelled' || j.status === 'error') && (
              <button type="button" onClick={dismissJobs} className="rounded-full p-2 text-ink-2 hover:bg-surface-2" aria-label="Chiudi">
                <IconX width={18} height={18} />
              </button>
            )}
          </div>
          <ul className="divide-y divide-[var(--border)] text-sm">
            {jobs.map((j) => (
              <li key={j.key} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1 truncate">{j.name}</span>
                {j.status === 'error' ? (
                  <span className="text-right text-critical">{j.error}</span>
                ) : j.sessionId && (j.status === 'done' || j.status === 'duplicate') ? (
                  <Link to={j.cloudId ? `/c/${j.cloudId}` : `/s/${j.sessionId}`} className="text-right font-medium text-accent">
                    {j.status === 'done' && j.cloudId ? 'Condivisa con la crew' : STATUS[j.status]}, apri
                    {j.shareError && <span className="block text-xs font-normal text-ink-2">Salvata solo qui: {j.shareError}</span>}
                  </Link>
                ) : (
                  <span className="text-ink-2">{STATUS[j.status]}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {view === 'feed' && ready && !user && (
        <div className={`${card} max-w-2xl space-y-2 p-4`}>
          <p className="font-display text-[19px] leading-tight font-semibold">Condividi le uscite con la tua crew</p>
          <p className="text-sm text-ink-2">
            Con un account gratuito vedi le uscite degli amici e il replay di chi era in acqua con te.
          </p>
          <Link to="/accedi?mode=signup" className={btnPrimary}>
            Crea un account
          </Link>
        </div>
      )}
      {view === 'feed' && user && crewCount === 0 && (
        <div className={`${card} max-w-2xl space-y-2 p-4`}>
          <p className="font-display text-[19px] leading-tight font-semibold">Non sei ancora in una crew</p>
          <p className="text-sm text-ink-2">Creane una e manda il link agli amici, o apri quello che hai ricevuto.</p>
          <Link to="/crew" className={btnPrimary}>
            Vai alle crew
          </Link>
        </div>
      )}

      {user && listError && <p className="rounded-lg bg-surface-2 px-4 py-3 text-sm text-critical">{listError}</p>}
      {user && rows == null && !listError && <Skeleton label={view === 'mine' ? 'Carico le tue uscite' : 'Carico il feed della crew'} />}
      {view === 'feed' && user && rows != null && days.length === 0 && !!crewCount && <p className="text-sm text-ink-2">Ancora nessuna uscita nella crew.</p>}

      {latest && listed.length > 0 && <h2 className="page-title pt-2 text-[28px] lg:pt-0">Uscite precedenti</h2>}
      {listed.map((g) => (
        <section key={g.key} className={`grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-2.5 ${view === 'feed' ? 'pb-3' : ''}`}>
          <DayMark at={g.items[0].at} as={latest ? 'h3' : 'h2'} />
          <div className="min-w-0 space-y-3">
            {view === 'feed' && new Set(g.items.flatMap((e) => e.row?.user_id ?? [])).size > 1 && (
              <Link to={`/giornata/${g.key}`} className={`${btnSecondary} w-full lg:w-auto`}>
                <IconPlay width={18} height={18} />
                Rivedi la giornata
              </Link>
            )}
            <ul className={view === 'feed' ? 'grid gap-x-5 gap-y-7 lg:grid-cols-2 lg:items-start' : 'space-y-3'}>
              {g.items.map((e) =>
                e.rec ? (
                  <LocalCard
                    key={e.rec.id}
                    s={e.rec}
                    settings={settings}
                    showRider={view === 'feed'}
                    canShare={canShareRec(e.rec)}
                    sharing={sharing[e.rec.id]}
                    onShare={() => shareOne(e.rec.id)}
                  />
                ) : view === 'feed' ? (
                  <FeedCard key={e.row.id} s={e.row} userId={user!.id} settings={settings} />
                ) : (
                  <OutingCard
                    key={e.row.id}
                    to={`/c/${e.row.id}`}
                    s={e.row}
                    windSpeed={e.row.wind_speed}
                    spot={e.row.spot?.name}
                    about={[e.row.visibility === 'private' && 'solo per te']}
                    settings={settings}
                  />
                ),
              )}
            </ul>
          </div>
        </section>
      ))}
      {(welcome || latest || listed.length > 0) && <p className="px-1 text-xs text-muted">{welcome ? PICTURE_CREDIT : LIST_CREDIT}.</p>}
      {user && more && rows && (
        <button
          type="button"
          className={btnSecondary}
          onClick={() =>
            feed(PAGE, rows[rows.length - 1].started_at, owner)
              .then((r) => {
                setLoaded((l) => ({ ...l, [view]: [...rows, ...r] }))
                setMore(r.length === PAGE)
              })
              .catch((e: Error) => setListError(e.message))
          }
        >
          Mostra altre uscite
        </button>
      )}
      </div>
      </div>

    </div>
  )
}

/** Before the first session: the example's track drawing itself on its lake, and how to bring your own. */
function Welcome({ onFiles, note, busy, onDemo }: { onFiles: (files: File[]) => void; note?: string; busy: boolean; onDemo: () => void }) {
  const track = useMemo(demoPreview, [])
  return (
    <FileDrop
      onFiles={onFiles}
      more={
        <>
          <button type="button" className={`${btnSecondary} max-md:w-full md:ml-auto`} disabled={busy} onClick={onDemo}>
            {busy ? 'Preparo l’esempio…' : 'Apri l’esempio sul Garda'}
          </button>
          <Link to="/impostazioni?guida=file" className={`${btnGhost} max-md:w-full`}>
            Come esporto i miei file?
          </Link>
          {note && <p className="w-full text-xs text-ink-2 max-md:text-center">{note}</p>}
        </>
      }
    >
      <div className="water-hero water-hero-first">
        <CoastThumb points={track} draw runner weight={2.2} className="water-hero-track size-full" />
        <span aria-hidden className="water-hero-shade absolute inset-0" />
        <div className="absolute inset-x-4 bottom-3 text-white md:inset-x-5 md:bottom-4">
          <p className="font-display text-[36px] leading-none font-bold text-balance md:text-[44px]">Carica la tua prima uscita</p>
          <p className="mt-2 text-[15px] leading-tight text-balance text-white/80">
            GPX da Apple Watch, iPhone o Strava, VKX o CSV da Vakaros<span className="max-md:hidden">, anche trascinati qui</span>
          </p>
        </div>
      </div>
    </FileDrop>
  )
}

/** A session in a list that needs no name, 🤙 or comments on it. */
function OutingCard({
  to,
  s,
  windSpeed,
  spot,
  about,
  settings,
  children,
}: {
  to: string
  s: Pick<SessionRecord, 'title' | 'preview' | 'summary'>
  windSpeed: number | null | undefined
  /** The crew's spot; without one, the place the session started from. */
  spot: string | null | undefined
  /** What else goes under the wind: whose it is… */
  about: (string | false | null | undefined)[]
  settings: Settings
  children?: ReactNode
}) {
  return (
    <li className="press rounded-2xl [contain-intrinsic-size:auto_84px] [content-visibility:auto]">
      <Link to={to} className="flex items-center gap-3 rounded-2xl">
        <SessionLine s={s} windSpeed={windSpeed} spot={spot} line={(place) => lineOf(s, place, ...about)} settings={settings} />
      </Link>
      {children}
    </li>
  )
}

/** A session kept on this device only. */
function LocalCard({
  s,
  showRider,
  canShare,
  sharing,
  onShare,
  ...rest
}: {
  s: SessionRecord
  showRider: boolean
  settings: Settings
  canShare: boolean
  sharing?: 'busy' | string
  onShare: () => void
}) {
  return (
    <OutingCard to={`/s/${s.id}`} s={s} windSpeed={s.windSpeed} spot={null} about={[showRider && s.rider, s.demo && 'esempio']} {...rest}>
      {canShare && <ShareButton state={sharing} onShare={onShare} className="pl-[6.5rem]" />}
    </OutingCard>
  )
}

/** Sends a session kept on this device to the crew. `state`: on its way, or why it did not go. */
function ShareButton({ state, onShare, className = '' }: { state?: 'busy' | string; onShare: () => void; className?: string }) {
  return (
    <div className={`mt-1 flex items-center gap-2 ${className}`}>
      <button type="button" className={`${btnGhost} -ml-3`} onClick={onShare} disabled={state === 'busy'}>
        <IconShare width={16} height={16} />
        {state === 'busy' ? 'Invio…' : 'Condividi con la crew'}
      </button>
      {state && state !== 'busy' && <span className="text-xs text-critical">{state}</span>}
    </div>
  )
}
