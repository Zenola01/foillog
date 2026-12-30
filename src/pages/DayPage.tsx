import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { EChart } from '../components/EChart'
import { IconBack, IconChevron } from '../components/icons'
import { Leaderboard } from '../components/Leaderboard'
import { LiveInfo } from '../components/LiveInfo'
import { MapStage } from '../components/MapStage'
import { MapView, TrailToggle, type MapTrack } from '../components/MapView'
import { ReplayBar, useReplay } from '../components/ReplayBar'
import { RequireAuth } from '../components/RequireAuth'
import { card, LineKey, Segmented } from '../components/ui'
import { ModelCredit } from '../components/Wind'
import { detectFoil } from '../lib/analysis/foil'
import { surestWind } from '../lib/analysis/wind'
import { groupWind, keptWind, windGuess, windPerPoint } from '../lib/analysis/windShift'
import { compareSpeedOption } from '../lib/charts'
import { loadTrack, sessionsBetween, type CloudSession } from '../lib/cloud'
import { dayKey, dayRange, groupByPlace, shiftDay } from '../lib/crewStats'
import { useFullscreen } from '../lib/fullscreen'
import { compareBoards, type LiveRider } from '../lib/liveMetrics'
import { withOwnWind } from '../lib/othersNumbers'
import { usePlaces } from '../lib/places'
import { useSettings, type Settings } from '../lib/settings'
import type { SessionData } from '../lib/store'
import { isCoarsePointer, useTheme } from '../lib/theme'
import type { RecordKey, SessionSummary } from '../lib/types'
import { compass, fmtDate, fmtDist, fmtPct, fmtSpeed, fmtTime, SPEED_SHORT } from '../lib/units'

/** Riders shown on one map: the eight categorical colours, each with its name label. */
const MAX_RIDERS = 8

export default function DayPage() {
  return (
    <RequireAuth why="Entra per rivedere le giornate della crew">
      <Day />
    </RequireAuth>
  )
}

function Day() {
  const { day = dayKey(Date.now()) } = useParams()
  const navigate = useNavigate()
  const { settings } = useSettings()
  const [rows, setRows] = useState<CloudSession[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [place, setPlace] = useState(0)

  useEffect(() => {
    let alive = true
    setRows(null)
    setPlace(0)
    const [from, to] = dayRange(day)
    sessionsBetween(from, to)
      .then((r) => alive && setRows(r))
      .catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [day])

  const groups = useMemo(() => (rows ? groupByPlace(rows) : []), [rows])
  // Groups with no crew spot are named after the place the first session started from.
  const places = usePlaces(groups.map((g) => (g[0].spot ? null : g[0].preview[0])))
  const chosen = useMemo(() => (groups[place] ?? []).slice(0, MAX_RIDERS), [groups, place])
  const [from] = dayRange(day)
  const today = dayKey(Date.now())
  const round = 'press flex size-11 shrink-0 items-center justify-center rounded-full text-ink hover:bg-surface-2 disabled:opacity-30'

  return (
    <div className="space-y-4">
      <h1 className="page-title">La giornata</h1>
      <div className="flex items-center rounded-full bg-surface p-1 sm:max-w-sm">
        <button type="button" className={round} onClick={() => navigate(`/giornata/${shiftDay(day, -1)}`)} aria-label="Giorno prima">
          <IconBack />
        </button>
        {/* The day is the calendar's button: the field lies over it, unseen. */}
        <span className="relative min-w-0 flex-1 rounded-full py-2 text-center has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--accent-text)]">
          <span className="block truncate font-display text-[19px] leading-tight font-semibold first-letter:uppercase">{fmtDate(from.getTime())}</span>
          <input
            type="date"
            value={day}
            max={today}
            onChange={(e) => e.target.value && navigate(`/giornata/${e.target.value}`)}
            onClick={(e) => {
              try {
                e.currentTarget.showPicker()
              } catch {
                // An old browser opens it by itself, or takes the day from the keyboard.
              }
            }}
            aria-label="Scegli il giorno"
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
        </span>
        <button type="button" className={round} disabled={day >= today} onClick={() => navigate(`/giornata/${shiftDay(day, 1)}`)} aria-label="Giorno dopo">
          <IconChevron />
        </button>
      </div>

      {error && <p className={`${card} p-4 text-sm text-critical`}>{error}</p>}
      {rows == null && !error && <p className="py-12 text-center text-ink-2">Carico le uscite…</p>}
      {rows?.length === 0 && (
        <p className={`${card} p-4 text-sm text-ink-2`}>Nessuna uscita della crew in questo giorno.</p>
      )}
      {groups.length > 1 && (
        <Segmented
          label="Luogo"
          value={place}
          onChange={setPlace}
          options={groups.map((g, k) => ({ value: k, label: `${g[0].spot?.name ?? places[k] ?? `Zona ${k + 1}`} (${g.length})` }))}
        />
      )}
      {chosen.length > 0 && <DayView key={chosen.map((r) => r.id).join()} rows={chosen} settings={settings} />}
    </div>
  )
}

type BoardKey = RecordKey | 'distance' | 'foil' | 'jibes'

/** What the riders of the day can be ranked by. */
const BOARDS: { value: BoardKey; label: string }[] = [
  { value: 's2', label: '2 s' },
  { value: 's10', label: '10 s' },
  { value: 'm500', label: '500 m' },
  { value: 'distance', label: 'Distanza' },
  { value: 'foil', label: 'In foil' },
  { value: 'jibes', label: 'Strambate' },
]

function valueOf(s: SessionSummary, key: BoardKey): number | null {
  if (key === 'distance') return s.distance
  if (key === 'foil') return s.foilShare
  if (key === 'jibes') return s.jibes ? s.jibesFoiled / s.jibes : null
  return s.records[key]
}

function DayView({ rows, settings }: { rows: CloudSession[]; settings: Settings }) {
  const { colors } = useTheme()
  const { update } = useSettings()
  const coarse = useMemo(isCoarsePointer, [])
  const [tracks, setTracks] = useState<(SessionData | null)[] | null>(null)
  const [board, setBoard] = useState<BoardKey>('s10')
  const unit = settings.speedUnit
  const u = SPEED_SHORT[unit]

  useEffect(() => {
    let alive = true
    Promise.all(rows.map((r) => loadTrack(r).catch(() => null))).then((t) => alive && setTracks(t))
    return () => {
      alive = false
    }
  }, [rows])

  // Same rider twice in a day: tell the sessions apart by their start time.
  const names = rows.map((r) => {
    const n = r.profile?.display_name ?? 'Rider'
    return rows.filter((x) => x.user_id === r.user_id).length > 1 ? `${n} ${fmtTime(Date.parse(r.started_at))}` : n
  })
  const riders = rows.map((r, k) => ({ row: r, name: names[k], color: colors.series[k % colors.series.length], data: tracks?.[k] ?? null }))
  const loaded = riders.filter((r) => r.data)

  const t0 = Math.min(...rows.map((r) => Date.parse(r.started_at)))
  const t1 = Math.max(...rows.map((r) => Date.parse(r.ended_at)))
  const replay = useReplay(t0, t1)
  const stage = useFullscreen()
  // Foil state is not stored in the cloud: recomputed here (one pass per track) for the map and the live numbers.
  const foils = useMemo(
    () => loaded.map((r) => detectFoil(r.data!.track, settings.foilOnKn).foil),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tracks, settings.foilOnKn],
  )
  const mapTracks = useMemo<MapTrack[]>(
    () => loaded.map((r, k) => ({ id: r.row.id, track: r.data!.track, foil: foils[k], color: r.color, label: r.name })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [foils, colors],
  )
  const wind = rows.find((r) => r.model_wind && r.model_wind.label !== 'esempio')?.model_wind
  // Everyone sailed the same water: one wind from all of theirs (the weather model if none has one).
  const [withWinds, setWithWinds] = useState(rows)
  useEffect(() => {
    let alive = true
    void Promise.all(rows.map((r) => withOwnWind(r, settings.foilOnKn))).then((all) => alive && setWithWinds(all))
    return () => {
      alive = false
    }
  }, [rows, settings.foilOnKn])
  const winds = useMemo(() => {
    const own = withWinds.map((r) => windGuess(r.wind_override, r.summary))
    return wind && own.every((w) => w.dir == null) ? [{ dir: wind.dir, weight: 1 }] : own
  }, [withWinds, wind])
  const dayWind = useMemo(() => groupWind(winds, [], t0, t1), [winds, t0, t1])
  const live = useMemo<LiveRider[]>(
    () =>
      loaded.map((r, k) => ({
        id: r.row.id,
        name: r.name,
        color: r.color,
        track: r.data!.track,
        offset: 0,
        wind: dayWind
          ? windPerPoint(r.data!.track.t, dayWind.dir, dayWind.curve)
          : keptWind(r.data!.track.t, r.row.wind_override ?? r.row.summary.windDir, withWinds.find((x) => x.id === r.row.id)?.summary.windOwn),
        foil: foils[k],
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [foils, colors, dayWind, withWinds],
  )
  const cursor = replay.touched || replay.playing ? replay.t : null
  // Boards tapped on the map: their numbers side by side, the better ones in green.
  const compareInfo = useMemo(() => compareBoards(live, settings), [live, settings])
  const speedOpt = useMemo(
    () => compareSpeedOption(loaded.map((r) => ({ name: r.name, color: r.color, tr: r.data!.track, offset: 0 })), unit, colors, false, coarse),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tracks, colors, unit, coarse],
  )
  const sorted = [...riders].sort((a, b) => (valueOf(b.row.summary, board) ?? -1) - (valueOf(a.row.summary, board) ?? -1))
  const written = (s: SessionSummary) => {
    const v = valueOf(s, board)
    if (board === 'distance') return fmtDist(v, settings.distUnit)
    if (board === 'foil') return fmtPct(v)
    if (board === 'jibes') return s.jibes ? `${s.jibesFoiled} su ${s.jibes}` : '–'
    return fmtSpeed(v, unit)
  }

  return (
    <div className="space-y-4">
      <ul className="flex flex-wrap gap-x-5 gap-y-1.5" aria-label="Legenda">
        {riders.map((r) => (
          <li key={r.row.id} className="flex items-center gap-2 text-sm">
            <LineKey color={r.color} />
            <Link to={`/c/${r.row.id}`} className="font-medium underline-offset-2 hover:underline">
              {r.name}
            </Link>
            <span className="text-ink-2">
              {fmtTime(Date.parse(r.row.started_at))}–{fmtTime(Date.parse(r.row.ended_at))}
            </span>
          </li>
        ))}
      </ul>

      <div className="lg:grid lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-5">
        <MapStage
          stage={stage}
          frame="map-edge"
          map={(full, inset) =>
            tracks ? (
              <MapView
                tracks={mapTracks}
                cursor={cursor}
                trail={settings.trailMode}
                windDir={dayWind?.dir ?? null}
                windCurve={dayWind?.curve}
                upDir={surestWind(winds)}
                compareInfo={compareInfo}
                overlay={loaded.length > 1 && cursor != null ? <LiveInfo riders={live} cursor={cursor} /> : undefined}
                fullscreen={full}
                onFullscreen={stage.toggle}
                bottomInset={inset}
                className="size-full"
              />
            ) : (
              <div className="flex size-full items-center justify-center text-ink-2">Carico le tracce…</div>
            )
          }
          controls={
            <>
              <ReplayBar replay={replay} t0={t0} t1={t1} />
              {loaded.length > 1 && <TrailToggle value={settings.trailMode} onChange={(trailMode) => update({ trailMode })} />}
            </>
          }
          after={
            wind && (
              <p className="px-1 text-sm text-ink-2">
                Modello meteo (<ModelCredit />): {fmtSpeed(wind.speed, unit)} {u}, raffiche {fmtSpeed(wind.gust, unit)}, da {compass(wind.dir)}
              </p>
            )
          }
        />

        <div className="mt-4 space-y-4 lg:mt-0">
          <div className={`${card} space-y-4 p-3.5`}>
            <p className="card-title">Classifica del giorno</p>
            <Segmented compact label="Classifica per" value={board} onChange={setBoard} options={BOARDS} />
            <Leaderboard rows={sorted.map((r) => ({ key: r.row.id, name: r.name, to: `/c/${r.row.id}`, value: valueOf(r.row.summary, board), text: written(r.row.summary), color: r.color }))} />
          </div>
          {tracks && loaded.length > 0 && (
            <div className={`${card} space-y-2 p-3.5`}>
              <p className="card-title">Velocità ({u})</p>
              <EChart option={speedOpt} height={280} label="Velocità dei rider durante la giornata" />
            </div>
          )}
          {tracks && loaded.length < riders.length && (
            <p className="px-1 text-xs text-ink-2">Alcune tracce non si sono caricate: controlla la connessione.</p>
          )}
        </div>
      </div>
    </div>
  )
}
