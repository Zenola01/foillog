import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { AngleMark } from '../components/AngleMark'
import { Conditions, ConditionsForm } from '../components/Conditions'
import { useConfirm } from '../components/Confirm'
import { IconBack, IconEdit, IconTrash } from '../components/icons'
import { MetricChecks } from '../components/LiveInfo'
import { ManeuversTab } from '../components/Maneuvers'
import { MapStage } from '../components/MapStage'
import { MapView, TrailToggle, type MapTrack } from '../components/MapView'
import { useVsBest, whose } from '../components/Polars'
import { ReplayBar, useReplay } from '../components/ReplayBar'
import { SailTab } from '../components/SailTab'
import { ScoreCard } from '../components/Scores'
import { SessionGear } from '../components/SessionGear'
import { SpeedLadder } from '../components/SpeedLadder'
import { TogetherBanner } from '../components/TogetherBanner'
import { btnGhost, btnPrimary, btnSecondary, card, SlidingTabs, StatTile, zones } from '../components/ui'
import { VideoTab } from '../components/VideoTab'
import { rangeStats } from '../lib/analysis/analyze'
import { bestLegs } from '../lib/analysis/bestLegs'
import { averageScores, lacksOwnWind, scoresInBand, sessionScores } from '../lib/analysis/scores'
import { lacksPolar } from '../lib/analysis/pointsOfSail'
import { indexAtTime } from '../lib/analysis/series'
import { useAuth } from '../lib/auth'
import { crewFor, crewKey, localRider, useWindCandidates, type CrewMe } from '../lib/crewWind'
import { analyzeInWorker } from '../lib/engine'
import { useFullscreen } from '../lib/fullscreen'
import { norm360 } from '../lib/geo'
import { pastOfRecord, pastOfRow, useHistory, type PastSession } from '../lib/history'
import { useLibrary } from '../lib/library'
import { boardRows, type LiveRider } from '../lib/liveMetrics'
import { prefersReducedMotion } from '../lib/motion'
import { bandOfSpeed } from '../lib/polars'
import { isMyName, useSettings, type Settings } from '../lib/settings'
import { getSessionData, type SessionData, type SessionRecord } from '../lib/store'
import { useTheme, type ThemeColors } from '../lib/theme'
import type { RecordKey, SessionAnalysis, SideStats, SpeedRecord } from '../lib/types'
import {
  compass,
  fmtDate,
  fmtDist,
  fmtDuration,
  fmtNum,
  fmtPct,
  fmtSpeed,
  fmtTime,
  fmtTimeSec,
  SPEED_SHORT,
} from '../lib/units'

type Tab = 'andature' | 'virate' | 'strambate' | 'video'
const TABS: { id: Tab; label: string }[] = [
  { id: 'andature', label: 'Andature' },
  { id: 'virate', label: 'Virate' },
  { id: 'strambate', label: 'Strambate' },
  { id: 'video', label: 'Video' },
]

/** The best speeds under the top one (2 s): over a time, then over a distance; the longer ones zoom out more. */
const SPEEDS: { key: RecordKey; label: string; pad?: number }[] = [
  { key: 's5', label: '5 s' },
  { key: 's10', label: '10 s' },
  { key: 's5x10', label: '5×10 s' },
  { key: 'm100', label: '100 m' },
  { key: 'm200', label: '200 m' },
  { key: 'm500', label: '500 m', pad: 3000 },
  { key: 'nm', label: '1 miglio', pad: 3000 },
]

export default function SessionPage() {
  const { id = '' } = useParams()
  // A fresh page for each session: an analysis still running for the previous one must never be
  // saved as this one's summary.
  return <LocalSession key={id} id={id} />
}

function LocalSession({ id }: { id: string }) {
  const navigate = useNavigate()
  const { sessions, updateSession, removeSession } = useLibrary()
  const { settings } = useSettings()
  const { user, profile } = useAuth()
  const { colors } = useTheme()
  const confirm = useConfirm()
  const rec = sessions?.find((s) => s.id === id) ?? null
  // Your sessions are compared with your others, here and in the crew; a friend's with theirs here.
  const mine = !!rec && !rec.demo && isMyName(rec.rider, settings, profile?.display_name)
  const withCloud = mine && !!user
  // The other riders on the same water then: their winds go into this session's.
  const me = useMemo<CrewMe | null>(
    () => (rec ? { ids: [rec.id], rider: localRider(rec, mine), demo: rec.demo, summary: rec.summary } : null),
    [rec, mine],
  )
  const candidates = useWindCandidates(me && [me])
  const crew = useMemo(() => (me && candidates ? crewFor(me, candidates) : null), [me, candidates])
  const crewK = crewKey(crew)
  // Read by the analysis below, which runs again only when the crew's winds change (crewK).
  const crewRef = useRef(crew)
  useEffect(() => {
    crewRef.current = crew
  })
  const cloudRows = useHistory(withCloud ? user!.id : null)
  const others = useMemo<PastSession[] | null>(() => {
    if (!rec || !sessions || !cloudRows) return null
    const local = sessions.filter((s) => s.id !== rec.id && !s.demo && s.rider === rec.rider && !(withCloud && s.cloudId))
    return [...local.map(pastOfRecord), ...cloudRows.map(pastOfRow)]
  }, [rec, sessions, cloudRows, withCloud])
  const [data, setData] = useState<SessionData | null>(null)
  const [analysis, setAnalysis] = useState<SessionAnalysis | null>(null)
  // Whose tracks went into the wind of the analysis shown.
  const [crewNames, setCrewNames] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setData(null)
    setAnalysis(null)
    setError(null)
    getSessionData(id).then((d) => {
      if (!alive) return
      if (d) setData(d)
      else setError('Non trovo i dati di questa uscita su questo dispositivo.')
    })
    return () => {
      alive = false
    }
  }, [id])

  // Re-run the analysis when the wind, the crew's or the foil threshold changes; keep the stored summary in step.
  const recRef = useRef(rec)
  recRef.current = rec
  const haveRec = rec != null
  const windOverride = rec?.windOverride ?? null
  const modelDir = rec?.modelWind?.dir ?? null
  useEffect(() => {
    const r = recRef.current
    const c = crewRef.current
    // The crew's sessions are waited for: the numbers then come once, with their wind.
    if (!data || !r || !c || crewK == null) return
    let alive = true
    analyzeInWorker(data.track, data.wind, { foilOnKn: settings.foilOnKn, windOverride: r.windOverride, modelWind: r.modelWind, crewWind: c.winds })
      .then((a) => {
        if (!alive) return
        setAnalysis(a)
        setCrewNames((a.wind.crew ?? []).map((k) => c.names[k]))
        const s = r.summary
        const changed =
          r.foilOnKn !== settings.foilOnKn ||
          s.windDir !== a.summary.windDir ||
          lacksOwnWind(s) ||
          s.jibes !== a.summary.jibes ||
          s.tacks !== a.summary.tacks ||
          s.foilTime !== a.summary.foilTime ||
          s.polar === undefined ||
          lacksPolar(s)
        if (changed) void updateSession(r.id, { summary: a.summary, foilOnKn: settings.foilOnKn })
      })
      .catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [data, haveRec, windOverride, modelDir, settings.foilOnKn, updateSession, crewK])

  if (error) {
    return (
      <div className={`${card} space-y-3 p-5`}>
        <p className="font-display text-[19px] leading-tight font-semibold">Qualcosa non va</p>
        <p className="text-sm text-ink-2">{error}</p>
        <Link to="/" className={btnSecondary}>
          Torna alle uscite
        </Link>
      </div>
    )
  }
  if (sessions && !rec) {
    return (
      <div className={`${card} space-y-3 p-5`}>
        <p className="font-display text-[19px] leading-tight font-semibold">Uscita non trovata</p>
        <Link to="/" className={btnSecondary}>
          Torna alle uscite
        </Link>
      </div>
    )
  }
  if (rec?.cloudId) return <Navigate to={`/c/${rec.cloudId}`} replace />
  if (!rec || !data || !analysis) return <p className="py-16 text-center text-ink-2">Analisi in corso…</p>

  return (
    <SessionView
      key={rec.id}
      rec={rec}
      data={data}
      a={analysis}
      settings={settings}
      colors={colors}
      others={others}
      riderIsMe={mine}
      crewNames={crewNames}
      onUpdate={(patch) => updateSession(rec.id, patch)}
      onDelete={async () => {
        if (!(await confirm('Eliminare questa uscita da questo dispositivo?', { confirmLabel: 'Elimina', danger: true }))) return
        await removeSession(rec.id)
        navigate('/')
      }}
    />
  )
}

export function SessionView({
  rec,
  data,
  a,
  settings,
  colors,
  onUpdate,
  onDelete,
  readOnly = false,
  riderEditable = true,
  compareId,
  meta,
  below,
  others,
  riderIsMe = true,
  crewNames = [],
}: {
  rec: SessionRecord
  data: SessionData
  a: SessionAnalysis
  settings: Settings
  colors: ThemeColors
  /** The rider's other sessions (polar comparison, gear picker); null while loading. */
  others: PastSession[] | null
  /** Your own session: compared with your best, and sailed with your gear. */
  riderIsMe?: boolean
  /** The other riders whose tracks went into the wind. */
  crewNames?: string[]
  onUpdate: (patch: Partial<SessionRecord>) => Promise<void>
  onDelete: () => void
  /** A crewmate's session: nothing to edit. */
  readOnly?: boolean
  /** Crew sessions take the rider name from the account. */
  riderEditable?: boolean
  /** Id used by the compare page (crew sessions are prefixed «c:»), for the «sailed together» link. */
  compareId?: string
  /** Extra line under the title (spot, visibility…). */
  meta?: ReactNode
  /** Shown after the details (kudos, comments…). */
  below?: ReactNode
}) {
  const tr = data.track
  const n = tr.t.length
  const t0 = tr.t[0]
  const t1 = tr.t[n - 1]
  const sum = a.summary
  const unit = settings.speedUnit
  const { update: updateSettings } = useSettings()
  const u = SPEED_SHORT[unit]
  const sp = (ms: number | null | undefined) => fmtSpeed(ms, unit)
  const navigate = useNavigate()
  // The speed through the session, in averaged steps, for the replay's slider.
  const speedLine = useMemo(() => {
    const steps = 72
    const size = tr.spd.length / steps
    return Array.from({ length: steps }, (_, k) => {
      const from = Math.floor(k * size)
      const to = Math.max(from + 1, Math.floor((k + 1) * size))
      let sum = 0
      for (let i = from; i < to; i++) sum += tr.spd[i] ?? 0
      return sum / (to - from)
    })
  }, [tr])

  const replay = useReplay(t0, t1)
  const [range, setRange] = useState<[number, number] | null>(null)
  const [selMnv, setSelMnv] = useState<number | null>(null)
  const [tab, setTab] = useState<Tab>('andature')
  // Once opened, the video tab stays mounted: leaving it must not lose the chosen video.
  const videoOpened = useRef(false)
  if (tab === 'video') videoOpened.current = true
  // The wind and the water open for changes, on the speed when that is what was asked for.
  const [conditions, setConditions] = useState<'closed' | 'open' | 'speed'>('closed')
  const windCard = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState(false)

  const cursor = replay.playing || replay.touched ? replay.t : null

  // The numbers picked under the replay, written beside the board.
  const [dataOpen, setDataOpen] = useState(false)
  const dataId = useId()
  const rider = useMemo<LiveRider>(
    () => ({ id: rec.id, name: rec.rider, color: colors.ink, track: tr, offset: 0, wind: a.windAt, foil: a.foil }),
    [rec.id, rec.rider, colors.ink, tr, a.windAt, a.foil],
  )
  const boardInfo = useMemo(() => boardRows(rider, settings), [rider, settings])

  const stage = useFullscreen()

  const selectRange = setRange
  const focus = (i0: number, i1: number, pad = 8000) => {
    selectRange([Math.max(t0, tr.t[i0] - pad), Math.min(t1, tr.t[i1] + pad)])
    replay.setT(tr.t[i0])
  }
  // On a phone the map is far above the numbers: up to it, to see what was picked out on it.
  const showMap = () => {
    const map = stage.column.current
    if (map && map.getBoundingClientRect().top < 0) map.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' })
  }
  // A record picked out on the map: no manoeuvre any more.
  const focusRecord = (r: SpeedRecord | null, pad?: number) => {
    if (!r) return undefined
    return () => {
      setSelMnv(null)
      focus(r.i0, r.i1, pad)
      showMap()
    }
  }
  // A manoeuvre chosen anywhere (its tab, the map, a line) shows on the map at once; none takes it off.
  const showManeuver = (k: number | null) => {
    const m = k == null ? null : a.maneuvers[k]
    setSelMnv(m ? k : null)
    if (m) focus(m.i0, m.i1, 6000)
    else selectRange(null)
  }
  // A manoeuvre opens in the tab of its kind.
  const tabOf = (k: number): Tab => (a.maneuvers[k]?.kind === 'tack' ? 'virate' : 'strambate')
  // Another tab: a manoeuvre chosen in the one left goes off the map.
  const changeTab = (next: Tab) => {
    if (selMnv != null && tabOf(selMnv) !== next) showManeuver(null)
    setTab(next)
  }

  const rangeIdx = range ? ([indexAtTime(tr.t, range[0]), indexAtTime(tr.t, range[1])] as const) : null
  const rangeInfo = rangeIdx && rangeIdx[1] > rangeIdx[0] ? rangeStats(tr, a, rangeIdx[0], rangeIdx[1]) : null

  const mapTracks = useMemo<MapTrack[]>(() => [{ id: rec.id, track: tr, foil: a.foil }], [rec.id, tr, a.foil])
  // The best moments (Andature tab): picked out on the map only when asked for, so that the track keeps
  // its speed colours and «Solo scia» only the trail.
  const share = settings.topShare
  const top = useMemo(
    () =>
      share < 1
        ? (['up', 'down', 'reach'] as const).flatMap((c) => bestLegs(a.stretches, c, share)?.chosen ?? []).map((l): [number, number] => [l.i0, l.i1])
        : null,
    [a.stretches, share],
  )
  const [legsShown, setLegsShown] = useState(false)
  const toggleLegs = () => {
    setLegsShown(!legsShown)
    if (!legsShown) showMap()
  }
  const stopPoints = useMemo(() => a.stops.map((s) => s.i0), [a.stops])
  const domain = useMemo<[number, number]>(() => {
    const s = Array.from(tr.spd)
      .filter((v) => v > 1)
      .sort((x, y) => x - y)
    return s.length ? [s[Math.floor(s.length * 0.05)], s[Math.floor(s.length * 0.98)]] : [0, 10]
  }, [tr])
  const pin = useMemo(
    () => (a.records.s2 ? { i: a.records.s2.i0, text: `Max ${sp(a.records.s2.v)} ${u}` } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [a.records.s2, unit],
  )

  // Time on a reach (across the wind), kept out of the upwind and downwind numbers.
  const reach = (() => {
    const sides = [a.sail?.reach.S, a.sail?.reach.P].filter((x): x is SideStats => x != null)
    const seconds = sides.reduce((s, x) => s + x.seconds, 0)
    return seconds > 0 ? { seconds, speed: sides.reduce((s, x) => s + x.speed * x.seconds, 0) / seconds } : null
  })()

  const wind = a.wind
  const lowConfidence = !readOnly && rec.windOverride == null && wind.dir != null && wind.confidence < 0.6

  // The polar against the best of the rider's other sessions in the same wind (as typed in).
  const band = bandOfSpeed(rec.windSpeed)
  const vs = useVsBest(band, others)
  // The rider's average scores, over this session and the others (never the examples).
  const average = useMemo(
    () =>
      others
        ? averageScores([rec.demo ? null : sessionScores(sum.perf, rec.windSpeed), ...others.map((o) => scoresInBand(o.perf, o.band))])
        : null,
    [others, sum.perf, rec.windSpeed, rec.demo],
  )
  const who = whose(riderIsMe, rec.rider)
  const editConditions = (at: 'open' | 'speed') => {
    setConditions(at)
    windCard.current?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' })
  }

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-5">
        {/* Map and replay, in the page or over the whole screen. */}
        <MapStage
          stage={stage}
          frame="map-hero"
          map={(full, inset) => (
            <MapView
              tracks={mapTracks}
              cursor={cursor}
              range={range}
              segments={tab === 'andature' && legsShown ? top : null}
              maneuvers={a.maneuvers}
              stops={stopPoints}
              selectedManeuver={selMnv}
              onManeuverClick={(k) => {
                // The one already shown, tapped again: off the map.
                showManeuver(k === selMnv ? null : k)
                setTab(tabOf(k))
              }}
              pin={pin}
              windDir={wind.dir}
              windCurve={wind.curve}
              speedDomain={domain}
              trail={settings.trailMode}
              legend={{ min: sp(domain[0]), max: sp(domain[1]), unit: u }}
              boardInfo={boardInfo}
              fullscreen={full}
              onFullscreen={stage.toggle}
              bottomInset={inset}
              className="size-full"
            />
          )}
          corner={
            <button
              type="button"
              // Back where it came from; a session opened from a link has nowhere to go back to but the list.
              onClick={() => ((window.history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate('/'))}
              aria-label="Indietro"
              className="press absolute top-[calc(env(safe-area-inset-top)+0.5rem)] left-2 flex size-10 items-center justify-center rounded-full bg-surface/90 text-ink"
            >
              <IconBack width={22} height={22} />
            </button>
          }
          controls={
            <>
              <ReplayBar
                replay={replay}
                t0={t0}
                t1={t1}
                profile={speedLine}
                actions={
                  <button
                    type="button"
                    aria-expanded={dataOpen}
                    aria-controls={dataId}
                    onClick={() => setDataOpen((o) => !o)}
                    className="rounded-md px-1.5 py-1 text-accent hover:bg-surface-2"
                  >
                    Dati {dataOpen ? '▴' : '▾'}
                  </button>
                }
              >
                {dataOpen && <MetricChecks id={dataId} riders={[rider]} omit={['foil']} className="mt-2 border-t border-line px-1 pt-2 font-sans text-sm" />}
              </ReplayBar>
              <TrailToggle value={settings.trailMode} onChange={(trailMode) => updateSettings({ trailMode })} />
            </>
          }
          after={
            (a.maneuvers.length > 0 || a.stops.length > 0) && (
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-ink-2">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: 'var(--good)' }} /> manovra in foil
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: 'var(--critical)' }} /> manovra toccata o caduta
                </span>
                {a.stops.length > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 rounded-md border-2" style={{ borderColor: 'var(--critical)' }} /> caduta o sosta
                  </span>
                )}
              </p>
            )
          }
        />

        <div className="mt-4 space-y-4 lg:mt-0">
          {/* Beside the map, where it was just picked out; a manoeuvre's stretch has its own numbers in its tab. */}
          {rangeInfo && range && selMnv == null && (
            <div className={`${card} p-3.5`}>
              <div className="mb-2 flex items-center gap-2">
                <p className="min-w-0 flex-1 text-sm">
                  <span className="font-semibold">Tratto selezionato</span>{' '}
                  <span className="text-ink-2 tabular">
                    {fmtTimeSec(range[0])}–{fmtTimeSec(range[1])}
                  </span>
                </p>
                <button type="button" className={btnGhost} onClick={() => selectRange(null)}>
                  Tutta l'uscita
                </button>
              </div>
              <div className={`${zones} [--cols:3] [--zone:var(--surface-2)]`}>
                <StatTile label="Durata" value={fmtDuration(rangeInfo.duration)} />
                <StatTile label="Distanza" value={fmtDist(rangeInfo.distance, settings.distUnit)} />
                <StatTile label="Media" value={sp(rangeInfo.avgSpeed)} unit={u} />
                <StatTile label="Max 2 s" value={sp(rangeInfo.best2s)} unit={u} />
                <StatTile label="In foil" value={fmtPct(rangeInfo.foilShare)} />
                <StatTile label="Manovre" value={String(rangeInfo.maneuvers.length)} />
              </div>
            </div>
          )}

          {/* Header */}
          {editing ? (
            <EditDetails rec={rec} riderEditable={riderEditable} onCancel={() => setEditing(false)} onSave={async (p) => {
              await onUpdate(p)
              setEditing(false)
            }} />
          ) : (
            <div className="flex items-start gap-1">
              <div className="min-w-0 flex-1">
                <h1 className="font-display text-[32px] leading-[1.05] font-bold">{rec.title.replace(/^Uscita del /, '')}</h1>
                <p className="mt-0.5 text-sm text-ink-2 first-letter:uppercase">
                  {fmtDate(sum.start)}, {fmtTime(sum.start)}–{fmtTime(sum.end)}, {rec.rider}
                  {rec.device ? `, ${rec.device.replace(' \u00b7 ', ' ')}` : ''}
                </p>
                {meta}
              </div>
              {!readOnly && (
                <button type="button" className={`${btnGhost} text-ink-2`} onClick={() => setEditing(true)} aria-label="Modifica titolo e rider">
                  <IconEdit width={18} height={18} />
                </button>
              )}
              {!readOnly && (
                <button type="button" className={`${btnGhost} text-critical`} onClick={onDelete} aria-label="Elimina uscita">
                  <IconTrash width={18} height={18} />
                </button>
              )}
            </div>
          )}

          <TogetherBanner id={compareId ?? rec.id} start={sum.start} end={sum.end} />

          <ScoreCard perf={sum.perf} windSpeed={rec.windSpeed} average={average} />

          <div ref={windCard} className="scroll-mt-4 space-y-2">
            {conditions !== 'closed' ? (
              <ConditionsForm rec={rec} dir={wind.dir} unit={unit} atSpeed={conditions === 'speed'} onSave={onUpdate} onCancel={() => setConditions('closed')} />
            ) : (
              <Conditions
                rec={rec}
                wind={wind}
                t0={t0}
                t1={t1}
                unit={unit}
                crewNames={crewNames}
                riderIsMe={riderIsMe}
                onEdit={readOnly ? undefined : () => editConditions('open')}
              />
            )}
            {lowConfidence && conditions === 'closed' && (
              <div className={`${card} space-y-2 p-3.5 text-sm`}>
                <p>
                  Non sono sicuro della direzione del vento. Arrivava davvero da <b>{compass(wind.dir!)}</b> ({Math.round(wind.dir!)}°)?
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={btnPrimary} onClick={() => onUpdate({ windOverride: Math.round(wind.dir!) })}>
                    Sì, è giusto
                  </button>
                  <button type="button" className={btnSecondary} onClick={() => onUpdate({ windOverride: Math.round(norm360(wind.dir! + 180)) })}>
                    No, da {compass(norm360(wind.dir! + 180))}
                  </button>
                </div>
              </div>
            )}
          </div>

          <SessionGear gear={rec.gear ?? []} editable={!readOnly && riderIsMe} start={sum.start} past={others} onSave={(gear) => onUpdate({ gear })} />

          <SpeedLadder
            unit={unit}
            top={{ key: 's2', label: '2 s', v: sum.records.s2, onClick: focusRecord(a.records.s2) }}
            rows={SPEEDS.map(({ key, label, pad }) => ({ key, label, v: sum.records[key], onClick: key === 's5x10' ? undefined : focusRecord(a.records[key], pad) }))}
          />

          {/* Key numbers */}
          <div className={`${zones} [--cols:2] sm:[--cols:3]`}>
            <StatTile label="Distanza" value={fmtDist(sum.distance, settings.distUnit)} sub={`in foil ${fmtDist(sum.foilDistance, settings.distUnit)}`} />
            <StatTile label="Durata" value={fmtDuration(sum.duration)} sub={`in movimento ${fmtDuration(sum.movingTime)}`} />
            <StatTile label="In foil" share={sum.foilShare} value={fmtPct(sum.foilShare)} sub={`${fmtDuration(sum.foilTime)}, ${sum.takeoffs} decolli`} />
            <StatTile label="Media in foil" value={sp(sum.avgFoilSpeed)} unit={u} />
            <StatTile
              label="Strambate in foil"
              share={sum.jibes ? sum.jibesFoiled / sum.jibes : undefined}
              value={sum.jibes ? `${sum.jibesFoiled}/${sum.jibes}` : '–'}
              sub={sum.jibes ? fmtPct(sum.jibesFoiled / sum.jibes) : wind.dir == null ? 'serve il vento' : 'nessuna'}
              onClick={sum.jibes ? () => changeTab('strambate') : undefined}
            />
            <StatTile
              label="Virate in foil"
              share={sum.tacks ? sum.tacksFoiled / sum.tacks : undefined}
              value={sum.tacks ? `${sum.tacksFoiled}/${sum.tacks}` : '–'}
              sub={sum.tacks ? fmtPct(sum.tacksFoiled / sum.tacks) : wind.dir == null ? 'serve il vento' : 'nessuna'}
              onClick={sum.tacks ? () => changeTab('virate') : undefined}
            />
            {sum.upwindAngle != null && (
              <StatTile
                label="Bolina"
                value={`${Math.round(sum.upwindAngle)}°`}
                sub={`VMG max su 10 s ${sp(sum.bestVmgUp)} ${u}`}
                aside={<AngleMark angle={sum.upwindAngle} />}
                onClick={() => changeTab('andature')}
              />
            )}
            {sum.downwindAngle != null && (
              <StatTile
                label="Poppa"
                value={`${Math.round(sum.downwindAngle)}°`}
                sub={`VMG max su 10 s ${sp(sum.bestVmgDown)} ${u}`}
                aside={<AngleMark angle={sum.downwindAngle} />}
                onClick={() => changeTab('andature')}
              />
            )}
            {reach && (
              <StatTile label="Traverso" value={fmtDuration(reach.seconds)} sub={`media ${sp(reach.speed)} ${u}`} onClick={() => changeTab('andature')} />
            )}
            {sum.longestFlight && (
              <StatTile
                label="Volo più lungo"
                value={fmtDuration(sum.longestFlight.duration)}
                sub={fmtDist(sum.longestFlight.distance, settings.distUnit)}
              />
            )}
            {sum.avgHr != null && <StatTile label="Battito medio" value={fmtNum(sum.avgHr, 0)} unit="bpm" sub={`max ${fmtNum(sum.maxHr ?? NaN, 0)} bpm`} />}
          </div>

          {/* Tabs */}
          <SlidingTabs tabs={TABS} value={tab} onChange={changeTab} label="Dettagli" />

          {(tab === 'virate' || tab === 'strambate') && (
            <ManeuversTab
              key={tab}
              kind={tab === 'virate' ? 'tack' : 'jibe'}
              a={a}
              tr={tr}
              unit={unit}
              colors={colors}
              selected={selMnv}
              onSelect={showManeuver}
            />
          )}
          {tab === 'andature' && (
            <SailTab
              a={a}
              tr={tr}
              unit={unit}
              colors={colors}
              onSetWind={() => editConditions('open')}
              vs={vs}
              band={band}
              who={who}
              onEditWind={readOnly ? undefined : () => editConditions('speed')}
              readOnly={readOnly}
              legsOnMap={top ? { shown: legsShown, toggle: toggleLegs } : undefined}
            />
          )}
          {videoOpened.current && (
            <div className={tab === 'video' ? '' : 'hidden'}>
              <VideoTab tr={tr} wind={a.windAt} visible={tab === 'video'} onTime={replay.setT} />
            </div>
          )}

          {below}
          {readOnly ? (
            rec.notes && (
              <div className={`${card} p-3.5`}>
                <p className="card-title">Note</p>
                <p className="mt-1 text-sm whitespace-pre-wrap">{rec.notes}</p>
              </div>
            )
          ) : (
            <Notes rec={rec} onSave={(notes) => onUpdate({ notes })} />
          )}
          {rec.warnings.length > 0 && <p className="px-1 text-xs text-ink-2">Note sul file: {rec.warnings.join(', ')}.</p>}
        </div>
      </div>
  )
}

function EditDetails({
  rec,
  riderEditable,
  onSave,
  onCancel,
}: {
  rec: SessionRecord
  riderEditable: boolean
  onSave: (p: Partial<SessionRecord>) => void
  onCancel: () => void
}) {
  const [title, setTitle] = useState(rec.title)
  const [rider, setRider] = useState(rec.rider)
  return (
    <form
      className={`${card} space-y-3 p-3.5`}
      onSubmit={(e) => {
        e.preventDefault()
        onSave(riderEditable ? { title: title.trim() || rec.title, rider: rider.trim() || rec.rider } : { title: title.trim() || rec.title })
      }}
    >
      <label className="block text-sm">
        <span className="text-ink-2">Titolo</span>
        <input name="title" autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-base" />
      </label>
      {riderEditable && (
        <label className="block text-sm">
          <span className="text-ink-2">Rider (di chi è questa uscita)</span>
          <input name="rider" autoComplete="off" value={rider} onChange={(e) => setRider(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-base" />
        </label>
      )}
      <div className="flex gap-2">
        <button type="submit" className={btnPrimary}>
          Salva
        </button>
        <button type="button" className={btnSecondary} onClick={onCancel}>
          Annulla
        </button>
      </div>
    </form>
  )
}

function Notes({ rec, onSave }: { rec: SessionRecord; onSave: (notes: string) => void }) {
  const [v, setV] = useState(rec.notes)
  return (
    <label className={`${card} block p-3.5`}>
      <span className="text-sm font-semibold">Note</span>
      <textarea
        name="notes"
        autoComplete="off"
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => v !== rec.notes && onSave(v)}
        rows={2}
        placeholder="Attrezzatura, condizioni, sensazioni…"
        className="mt-1.5 w-full resize-y rounded-lg border border-line bg-surface px-3 py-2 text-base"
      />
    </label>
  )
}
