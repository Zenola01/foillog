import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { AngleMark } from '../components/AngleMark'
import { useConfirm } from '../components/Confirm'
import { IconBack, IconEdit, IconTrash } from '../components/icons'
import { MetricChecks } from '../components/LiveInfo'
import { ManeuversTab } from '../components/Maneuvers'
import { MapStage } from '../components/MapStage'
import { MapView, TrailToggle, type MapTrack } from '../components/MapView'
import { useVsBest, whose, WindSpeedField } from '../components/Polars'
import { ReplayBar, useReplay } from '../components/ReplayBar'
import { SailTab } from '../components/SailTab'
import { ScoreCard } from '../components/Scores'
import { SessionGear } from '../components/SessionGear'
import { WaterField } from '../components/WaterFields'
import { TogetherBanner } from '../components/TogetherBanner'
import { btnGhost, btnPrimary, btnSecondary, card, instrumentLabel, SlidingTabs, StatTile, zones } from '../components/ui'
import { VideoTab } from '../components/VideoTab'
import { WindDial } from '../components/WindDial'
import { rangeStats } from '../lib/analysis/analyze'
import { bestLegs } from '../lib/analysis/bestLegs'
import { averageScores, lacksOwnWind, scoresInBand, sessionScores } from '../lib/analysis/scores'
import { lacksPolar } from '../lib/analysis/pointsOfSail'
import { indexAtTime } from '../lib/analysis/series'
import { curveSpan, TURN_MIN } from '../lib/analysis/windShift'
import { useAuth } from '../lib/auth'
import { crewFor, crewKey, localRider, useWindCandidates, type CrewMe } from '../lib/crewWind'
import { analyzeInWorker } from '../lib/engine'
import { useFullscreen } from '../lib/fullscreen'
import { angDiff, norm360 } from '../lib/geo'
import { pastOfRecord, pastOfRow, useHistory, type PastSession } from '../lib/history'
import { useLibrary } from '../lib/library'
import { boardRows, type LiveRider } from '../lib/liveMetrics'
import { prefersReducedMotion } from '../lib/motion'
import { bandOfSpeed } from '../lib/polars'
import { isMyName, useSettings, type Settings } from '../lib/settings'
import { getSessionData, type SessionData, type SessionRecord } from '../lib/store'
import { useTheme, type ThemeColors } from '../lib/theme'
import type { RecordKey, SessionAnalysis, SideStats, WindEstimate, WindSource } from '../lib/types'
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
import { hasWater } from '../lib/water'

type Tab = 'andature' | 'virate' | 'strambate' | 'video'
const TABS: { id: Tab; label: string }[] = [
  { id: 'andature', label: 'Andature' },
  { id: 'virate', label: 'Virate' },
  { id: 'strambate', label: 'Strambate' },
  { id: 'video', label: 'Video' },
]

const WIND_SOURCE: Record<WindSource, string> = {
  manual: 'impostato da te',
  instrument: 'dallo strumento del vento',
  track: 'stimato dalla traccia',
  model: 'dal modello meteo',
  mixed: 'stimato da traccia e meteo',
}

/** A tack sailed higher than the other by this much (deg) or more, beside the crew's wind, is told. */
const HABIT_SHOWN = 2

/** The best speeds under the top one (2 s): over a time, then over a distance; the longer ones zoom out more. */
const RECORD_TILES: { key: RecordKey; label: string; pad?: number }[] = [
  { key: 's5', label: 'Max su 5 s' },
  { key: 's10', label: 'Max su 10 s' },
  { key: 'm100', label: 'Max su 100 m' },
  { key: 'm200', label: 'Max su 200 m' },
  { key: 'm500', label: 'Max su 500 m', pad: 3000 },
  { key: 'nm', label: 'Max su 1 miglio', pad: 3000 },
]

const deg = (x: number) => `${Math.round(norm360(x)) % 360}°`
/** «Anna», «Anna e Bruno», «Anna, Bruno e Carla». */
const listNames = (names: string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`)

/**
 * Under the wind: how it turned during the session, whose tracks it was read from too, and the rider's
 * habit beside the crew's wind (a tack sailed higher than the other is the rider's, not the wind's).
 */
function WindNotes({ wind, t0, t1, crewNames, rider }: { wind: WindEstimate; t0: number; t1: number; crewNames: string[]; rider: string | null }) {
  if (wind.dir == null) return null
  const lines: string[] = []
  if (wind.curve) {
    const s = curveSpan(wind.curve, t0, t1)
    const range = Math.abs(angDiff(s.lo, s.hi))
    // Most of the range between the start and the end: it turned; otherwise it went back and forth.
    if (range >= TURN_MIN) {
      lines.push(
        Math.abs(angDiff(s.first, s.last)) >= 0.7 * range
          ? `Girato da ${deg(s.first)} a ${deg(s.last)} durante l'uscita.`
          : `Oscillato tra ${deg(s.lo)} e ${deg(s.hi)} durante l'uscita.`,
      )
    }
  }
  // Set by hand, the wind is the rider's: the crew's tracks only say how it turned.
  if (wind.source !== 'manual' && crewNames.length) {
    lines.push(`Anche ${crewNames.length > 1 ? 'dalle tracce' : 'dalla traccia'} di ${listNames(crewNames)}, in acqua nello stesso momento.`)
    const h = wind.habit
    if (h != null && Math.abs(h) >= HABIT_SHOWN) {
      const [side, other] = h > 0 ? ['dritta', 'sinistra'] : ['sinistra', 'dritta']
      const by = `${Math.round(Math.abs(h))}°`
      lines.push(
        rider == null
          ? `Rispetto alla crew, con mure a ${side} orzi ${by} di più che a ${other}, in bolina e in poppa.`
          : `Rispetto alla crew, con mure a ${side} ${rider} orza ${by} di più che a ${other}, in bolina e in poppa.`,
      )
    }
  }
  return lines.map((l) => (
    <p key={l} className="text-sm text-ink-2">
      {l}
    </p>
  ))
}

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
  const [windEdit, setWindEdit] = useState(false)
  const [speedEdit, setSpeedEdit] = useState(false)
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
  // A record picked out on the map: no manoeuvre any more.
  const focusRecord = (i0: number, i1: number, pad?: number) => {
    setSelMnv(null)
    focus(i0, i1, pad)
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
    // On a phone the map is far above the numbers: up to it, to see them.
    const map = stage.column.current
    if (!legsShown && map && map.getBoundingClientRect().top < 0) map.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' })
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
  const editWindSpeed = () => {
    setWindEdit(false)
    setSpeedEdit(true)
    windCard.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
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
                <span>Tocca un pallino per i dettagli.</span>
              </p>
            )
          }
        />

        <div className="mt-4 space-y-4 lg:mt-0">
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
                <TogetherBanner id={compareId ?? rec.id} start={sum.start} end={sum.end} />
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

          <ScoreCard perf={sum.perf} windSpeed={rec.windSpeed} average={average} />

          {/* Wind */}
          {windEdit ? (
            <WindEditor
              initial={Math.round(wind.dir ?? rec.modelWind?.dir ?? 0)}
              canReset={rec.windOverride != null}
              onCancel={() => setWindEdit(false)}
              onSave={async (dir) => {
                await onUpdate({ windOverride: dir })
                setWindEdit(false)
              }}
            />
          ) : (
            <div ref={windCard} className={`${card} space-y-2 p-3.5`}>
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className={instrumentLabel}>Vento</p>
                  {wind.dir != null ? (
                    <p className="font-display text-[19px] leading-tight font-semibold">
                      da {compass(wind.dir)}, {Math.round(wind.dir)}°{' '}
                      <span className="font-normal text-ink-2">{wind.source ? WIND_SOURCE[wind.source] : ''}</span>
                    </p>
                  ) : (
                    <p className="font-display text-[19px] leading-tight font-semibold">sconosciuto</p>
                  )}
                  <WindNotes wind={wind} t0={t0} t1={t1} crewNames={crewNames} rider={riderIsMe ? null : rec.rider} />
                  {rec.modelWind && rec.modelWind.label !== 'esempio' && (
                    <p className="text-sm text-ink-2">
                      Modello meteo: {sp(rec.modelWind.speed)} {u}, raffiche {sp(rec.modelWind.gust)} {u}, da {compass(rec.modelWind.dir)}
                    </p>
                  )}
                </div>
                {!readOnly && (
                  <button type="button" className={btnGhost} onClick={() => setWindEdit(true)}>
                    {wind.dir == null ? 'Imposta' : 'Correggi'}
                  </button>
                )}
              </div>
              {(!readOnly || rec.windSpeed != null) && (
                <WindSpeedField
                  speed={rec.windSpeed}
                  unit={unit}
                  editing={speedEdit}
                  onEdit={readOnly ? undefined : () => setSpeedEdit(true)}
                  onClose={() => setSpeedEdit(false)}
                  onSave={(ms) => onUpdate({ windSpeed: ms })}
                />
              )}
              {(!readOnly || hasWater(rec.water)) && <WaterField water={rec.water} onSave={readOnly ? undefined : (water) => onUpdate({ water })} />}
              {lowConfidence && (
                <div className="rounded-lg bg-surface-2 p-3 text-sm">
                  <p>
                    Non sono sicuro della direzione del vento. Il vento arrivava davvero da <b>{compass(wind.dir!)}</b> ({Math.round(wind.dir!)}°)?
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" className={btnPrimary} onClick={() => onUpdate({ windOverride: Math.round(wind.dir!) })}>
                      Sì, è giusto
                    </button>
                    <button type="button" className={btnSecondary} onClick={() => onUpdate({ windOverride: Math.round(norm360(wind.dir! + 180)) })}>
                      No, era l'opposto ({compass(norm360(wind.dir! + 180))})
                    </button>
                    <button type="button" className={btnSecondary} onClick={() => setWindEdit(true)}>
                      Correggi a mano
                    </button>
                  </div>
                </div>
              )}
              {wind.dir == null && !readOnly && (
                <p className="text-sm text-ink-2">Imposta la direzione del vento per vedere manovre, andature e polare.</p>
              )}
            </div>
          )}

          <SessionGear gear={rec.gear ?? []} editable={!readOnly && riderIsMe} start={sum.start} past={others} onSave={(gear) => onUpdate({ gear })} />

          {/* Key numbers */}
          <div className={`${zones} [--cols:2] sm:[--cols:3]`}>
            <StatTile
              big
              label="Velocità max (2 s)"
              value={sp(sum.records.s2)}
              unit={u}
              onClick={a.records.s2 ? () => focusRecord(a.records.s2!.i0, a.records.s2!.i1) : undefined}
            />
            {/* Two by two on a phone: 5 s and 10 s, 100 m and 200 m, 500 m and the mile. */}
            {RECORD_TILES.map(({ key, label, pad }) => {
              const r = a.records[key]
              return (
                <StatTile
                  key={key}
                  label={label}
                  value={sp(sum.records[key])}
                  unit={u}
                  sub={key === 's10' ? `5×10 s: ${sp(sum.records.s5x10)} ${u}` : undefined}
                  onClick={r ? () => focusRecord(r.i0, r.i1, pad) : undefined}
                />
              )
            })}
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

          {/* A manoeuvre's stretch has its own numbers in its tab. */}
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
              onSetWind={() => setWindEdit(true)}
              vs={vs}
              band={band}
              windSpeed={rec.windSpeed ?? null}
              who={who}
              onEditWind={readOnly ? undefined : editWindSpeed}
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

function WindEditor({ initial, canReset, onSave, onCancel }: { initial: number; canReset: boolean; onSave: (dir: number | null) => void; onCancel: () => void }) {
  const [dir, setDir] = useState(initial)
  return (
    <div className={`${card} space-y-3 p-3.5`}>
      <p className="font-display text-[19px] leading-tight font-semibold">Da dove arrivava il vento?</p>
      <p className="text-sm text-ink-2">Tocca o trascina sul bordo della bussola il punto da cui soffiava il vento.</p>
      <div className="flex justify-center">
        <WindDial value={dir} onChange={setDir} />
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" className={btnSecondary} onClick={() => setDir((d) => norm360(d - 5))} aria-label="5 gradi in senso antiorario">
          −5°
        </button>
        <button type="button" className={btnSecondary} onClick={() => setDir((d) => norm360(d + 180))}>
          Opposto
        </button>
        <button type="button" className={btnSecondary} onClick={() => setDir((d) => norm360(d + 5))} aria-label="5 gradi in senso orario">
          +5°
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnPrimary} onClick={() => onSave(dir)}>
          Salva
        </button>
        <button type="button" className={btnSecondary} onClick={onCancel}>
          Annulla
        </button>
        {canReset && (
          <button type="button" className={btnGhost} onClick={() => onSave(null)}>
            Torna alla stima automatica
          </button>
        )}
      </div>
    </div>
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
