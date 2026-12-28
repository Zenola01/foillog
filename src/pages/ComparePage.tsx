import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { BestLegsCompare } from '../components/BestLegs'
import { CoastThumb, LIST_CREDIT } from '../components/CoastThumb'
import { IconCheck, IconX } from '../components/icons'
import { LiveInfo } from '../components/LiveInfo'
import { ManeuversCompare, type ManeuverRider } from '../components/Maneuvers'
import { MapStage } from '../components/MapStage'
import { MapView, TrailToggle, type MapTrack } from '../components/MapView'
import { PolarChart, type PolarLine } from '../components/PolarChart'
import { ReplayBar, useReplay } from '../components/ReplayBar'
import { btnPrimary, btnSecondary, card, CardTitle, instrumentLabel, LineKey, Segmented } from '../components/ui'
import { WindMark } from '../components/Wind'
import { lacksOwnWind, sessionScores, sharedWindSpeed } from '../lib/analysis/scores'
import { surestWind } from '../lib/analysis/wind'
import { groupWind, windGuess } from '../lib/analysis/windShift'
import { useAuth } from '../lib/auth'
import { asRecord, feed, getSession, loadTrack, type CloudSession } from '../lib/cloud'
import { byDay, dayKey } from '../lib/crewStats'
import { cloudRider, crewFor, localRider, sameWater, useWindCandidates, type CrewMe } from '../lib/crewWind'
import { analyzeInWorker } from '../lib/engine'
import { useFullscreen } from '../lib/fullscreen'
import { useLibrary } from '../lib/library'
import { compareBoards, type LiveRider } from '../lib/liveMetrics'
import { usePlaces } from '../lib/places'
import { windText } from '../lib/polars'
import { ownTitle } from '../lib/sessionLine'
import { isMyName, useSettings, type Settings } from '../lib/settings'
import { rankValues, type Rank } from '../lib/stats'
import { getSessionData, type SessionData, type SessionRecord } from '../lib/store'
import { together, type Span } from '../lib/together'
import { useTheme } from '../lib/theme'
import type { AnalysisOptions, GroupWind, SessionAnalysis } from '../lib/types'
import { fmtDate, fmtDist, fmtDuration, fmtPct, fmtShortDate, fmtSpeed, fmtTime, SPEED_SHORT, type DistUnit, type SpeedUnit } from '../lib/units'

const MAX = 4

export default function ComparePage() {
  const [params, setParams] = useSearchParams()
  const ids = (params.get('ids') ?? '').split(',').filter(Boolean).slice(0, MAX)
  const [picking, setPicking] = useState(ids.length < 2)
  if (picking || ids.length < 2) {
    return (
      <Picker
        initial={ids}
        onConfirm={(sel) => {
          setParams({ ids: sel.join(',') })
          setPicking(false)
        }}
      />
    )
  }
  return <CompareView ids={ids} onChange={() => setPicking(true)} />
}

interface PickItem extends Span {
  id: string
  title: string
  rider: string
  mine: boolean
  spot: string | null
  windSpeed: number | null
  preview: [number, number][]
  windDir: number | null | undefined
}

/** Any 2 to 4 sessions, day by day: yours from different days, or the crew's sailed together. */
function Picker({ initial, onConfirm }: { initial: string[]; onConfirm: (ids: string[]) => void }) {
  const { sessions } = useLibrary()
  const { user, profile } = useAuth()
  const { settings } = useSettings()
  const { colors } = useTheme()
  const [crew, setCrew] = useState<PickItem[] | null>(null)
  const [sel, setSel] = useState<string[]>(initial)
  const [whose, setWhose] = useState<'all' | 'mine'>('all')
  const userId = user?.id
  useEffect(() => {
    if (!userId) {
      setCrew([])
      return
    }
    let alive = true
    feed(60)
      .then((rows) => {
        if (!alive) return
        setCrew(
          rows.map((r) => ({
            id: `c:${r.id}`,
            title: r.title,
            rider: r.profile?.display_name ?? 'Rider',
            mine: r.user_id === userId,
            spot: r.spot?.name ?? null,
            windSpeed: r.wind_speed,
            start: Date.parse(r.started_at),
            end: Date.parse(r.ended_at),
            preview: r.preview,
            windDir: r.summary.windDir,
          })),
        )
      })
      .catch(() => alive && setCrew([]))
    return () => {
      alive = false
    }
  }, [userId])
  const accountName = profile?.display_name
  const items = useMemo(() => {
    const local = (sessions ?? [])
      .filter((s) => !s.cloudId)
      .map<PickItem>((s) => ({
        id: s.id,
        title: s.title,
        rider: s.rider,
        mine: isMyName(s.rider, settings, accountName),
        spot: null,
        windSpeed: s.windSpeed ?? null,
        start: s.summary.start,
        end: s.summary.end,
        preview: s.preview,
        windDir: s.summary.windDir,
      }))
    return [...(crew ?? []), ...local]
  }, [sessions, crew, settings, accountName])
  // Without a crew spot, the place each started from.
  const places = usePlaces(items.map((it) => (it.spot ? null : it.preview[0])))
  const placeOf = new Map(items.map((it, k) => [it.id, it.spot ?? places[k]]))
  // The ones already chosen stay in sight whatever the filter.
  const days = useMemo(() => byDay(whose === 'mine' ? items.filter((it) => it.mine || sel.includes(it.id)) : items, (it) => it.start), [items, whose, sel])
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= MAX ? s : [...s, id]))
  const loading = sessions == null || crew == null
  const unit = settings.speedUnit

  return (
    <div className={`space-y-4 ${sel.length ? 'pb-20' : ''}`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="page-title">Confronta</h1>
          <p className="mt-1.5 text-sm text-ink-2">Scegli da 2 a {MAX} uscite.</p>
        </div>
        {items.some((it) => !it.mine) && items.some((it) => it.mine) && (
          <Segmented
            label="Quali uscite"
            value={whose}
            onChange={setWhose}
            options={[
              { value: 'all', label: 'Tutte' },
              { value: 'mine', label: 'Le mie' },
            ]}
          />
        )}
      </div>
      {loading && <p className="py-8 text-center text-ink-2">Carico le uscite…</p>}
      {!loading && items.length < 2 && (
        <div className={`${card} space-y-2 p-4 text-sm`}>
          <p className="font-medium">Servono almeno due uscite</p>
          <p className="text-ink-2">Caricale, o entra in una crew per confrontarti con gli amici.</p>
          <Link to="/" className={btnSecondary}>
            Vai alle uscite
          </Link>
        </div>
      )}
      {days.map((g) => (
        <section key={g.key} className="space-y-2">
          <h2 className={instrumentLabel}>{fmtDate(g.items[0].start)}</h2>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {g.items.map((it) => {
              const slot = sel.indexOf(it.id)
              const on = slot >= 0
              const blocked = !on && sel.length >= MAX
              return (
                <li key={it.id} className="min-w-0">
                  {/* Chosen, it wears the colour it will have in the comparison. */}
                  <label
                    className={`${card} press relative block p-1.5 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-[var(--accent-text)] ${blocked ? 'opacity-50' : 'cursor-pointer'}`}
                    style={on ? { boxShadow: `0 0 0 2.5px ${colors.series[slot]}` } : undefined}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={blocked}
                      onChange={() => toggle(it.id)}
                      aria-label={`${it.rider}, ${fmtDate(it.start)}, ${fmtTime(it.start)}`}
                      className="sr-only"
                    />
                    <span className="relative block">
                      <CoastThumb points={it.preview} className="h-28 w-full rounded-xl" />
                      <span
                        aria-hidden
                        className="absolute top-1.5 right-1.5 flex size-7 items-center justify-center rounded-full text-white"
                        style={on ? { background: colors.series[slot] } : { background: 'rgba(0,0,0,.4)', boxShadow: 'inset 0 0 0 1.5px rgba(255,255,255,.8)' }}
                      >
                        {on && <IconCheck width={18} height={18} strokeWidth={2.6} />}
                      </span>
                    </span>
                    <PickText title={it.rider} at={fmtTime(it.start)} about={ownTitle(it.title) || placeOf.get(it.id)} dir={it.windDir} speed={it.windSpeed} unit={unit} />
                  </label>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
      {days.length > 0 && <p className="px-1 text-xs text-muted">{LIST_CREDIT}.</p>}
      {sel.length > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-20 flex justify-center px-4 md:bottom-6">
          <div className="flex items-center gap-3 rounded-full border border-line bg-surface py-2 pr-2 pl-4 shadow-lg">
            <span className="text-sm">{sel.length === 1 ? 'Scegline un’altra' : sel.length >= MAX ? `${MAX} uscite, il massimo` : `${sel.length} uscite scelte`}</span>
            <button type="button" className={btnPrimary} disabled={sel.length < 2} onClick={() => onConfirm(sel)}>
              Confronta
            </button>
            <button type="button" onClick={() => setSel([])} className="rounded-full p-2 text-ink-2 hover:bg-surface-2" aria-label="Togli la scelta">
              <IconX width={18} height={18} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** Under the picture of a session: whose or when, where, and the wind it had. */
function PickText({
  title,
  color,
  at,
  about,
  dir,
  speed,
  unit,
}: {
  title: string
  color?: string
  at: string
  about: string | null | undefined
  dir: number | null | undefined
  speed: number | null | undefined
  unit: SpeedUnit
}) {
  return (
    <span className="block px-1 pt-2 pb-0.5">
      <span className="flex items-center gap-1.5 font-display text-[17px] leading-tight font-semibold">
        {color && <LineKey color={color} />}
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <WindMark dir={dir} speed={speed} unit={unit} className="text-[15px] text-ink-2" />
      </span>
      <span className="mt-0.5 block truncate text-xs text-ink-2">
        {at}
        {about && `, ${about}`}
      </span>
    </span>
  )
}

/** A session read for the compare, before its analysis. */
interface Read {
  rec: SessionRecord
  data: SessionData
  /** The crew's copy, for a crew session. */
  row: CloudSession | null
  /** Page of the session: on this device (/s/…) or in the crew (/c/…). */
  link: string
  /** The crew's spot, when it has one. */
  spot: string | null
}

interface Loaded extends Read {
  a: SessionAnalysis
}

type Shown = Loaded & { color: string; name: string }

/**
 * What each session is called on the page: its rider; when the same rider comes more than once, with
 * the day (and the time, for two the same day), and the day alone when every session is the same rider's.
 */
function namesOf(items: Loaded[]): string[] {
  const start = (x: Loaded) => x.a.summary.start
  const day = (x: Loaded) => dayKey(start(x))
  return items.map((x) => {
    const mates = items.filter((y) => y.rec.rider === x.rec.rider)
    if (mates.length === 1) return x.rec.rider
    // Two devices on one outing: the time tells them apart.
    if (mates.every((y) => day(y) === day(x))) return `${x.rec.rider}, ${fmtTime(start(x))}`
    const when = mates.filter((y) => day(y) === day(x)).length > 1 ? `${fmtShortDate(start(x))}, ${fmtTime(start(x))}` : fmtShortDate(start(x))
    return mates.length === items.length ? when : `${x.rec.rider}, ${when}`
  })
}

/** The wind a session is analysed in: the group's, or its own with the crew's. */
type InWind = Pick<AnalysisOptions, 'groupWind' | 'crewWind'>

const analyze = (x: Read, foilOnKn: number, wind?: InWind) =>
  analyzeInWorker(x.data.track, x.data.wind, { foilOnKn, windOverride: x.rec.windOverride, modelWind: x.rec.modelWind, ...wind })

function CompareView({ ids, onChange }: { ids: string[]; onChange: () => void }) {
  const { sessions } = useLibrary()
  const { settings } = useSettings()
  const { user, profile } = useAuth()
  const [read, setRead] = useState<Read[] | null>(null)
  const [loaded, setLoaded] = useState<{ items: Loaded[]; wind: GroupWind | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const key = ids.join(',')

  useEffect(() => {
    if (!sessions) return
    let alive = true
    setRead(null)
    setLoaded(null)
    ;(async () => {
      const out: Read[] = []
      for (const id of ids) {
        // «c:…» ids are crew sessions; the rest live on this device.
        if (id.startsWith('c:')) {
          const row = await getSession(id.slice(2))
          if (!row) continue
          const data = await loadTrack(row)
          out.push({ rec: asRecord(row), data, row, link: `/c/${row.id}`, spot: row.spot?.name ?? null })
          continue
        }
        const rec = sessions.find((s) => s.id === id)
        const data = rec ? await getSessionData(id) : null
        if (!rec || !data) continue
        out.push({ rec, data, row: null, link: rec.cloudId ? `/c/${rec.cloudId}` : `/s/${rec.id}`, spot: null })
      }
      // Sailed together, the wind is read from all their tracks: here from those last analysed by an older app.
      if (together(out.map((x) => x.rec.summary))) {
        for (const x of out) if (lacksOwnWind(x.rec.summary)) x.rec = { ...x.rec, summary: (await analyze(x, settings.foilOnKn)).summary }
      }
      if (!alive) return
      if (out.length < 2) setError('Non trovo abbastanza uscite da confrontare: alcune potrebbero essere state eliminate.')
      else setRead(out)
    })().catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
    }
    // Sessions are read once per selection; renaming one does not need a reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, sessions == null])

  const userId = user?.id
  const accountName = profile?.display_name
  const selves = useMemo(
    () =>
      read?.map(
        (x): CrewMe =>
          x.row
            ? { ids: [x.row.id], rider: cloudRider(x.row, userId), summary: x.row.summary }
            : {
                ids: [x.rec.id, ...(x.rec.cloudId ? [x.rec.cloudId] : [])],
                rider: localRider(x.rec, !x.rec.demo && isMyName(x.rec.rider, settings, accountName)),
                demo: x.rec.demo,
                summary: x.rec.summary,
              },
      ) ?? null,
    [read, userId, settings, accountName],
  )
  const candidates = useWindCandidates(selves)
  const winds = useMemo(() => {
    if (!read || !selves || !candidates) return null
    // On the water together: one wind for all of them, read from their tracks and those of whoever else was there.
    const spans = read.map((x) => x.rec.summary)
    const start = Math.max(...spans.map((s) => s.start))
    const end = Math.min(...spans.map((s) => s.end))
    const group =
      together(spans) && sameWater(spans.map((s) => s.bbox))
        ? groupWind(
            read.map((x) => windGuess(x.rec.windOverride, x.rec.summary)),
            crewFor({ ids: selves.flatMap((me) => me.ids), rider: '', demo: selves[0].demo, summary: { ...spans[0], start, end } }, candidates).winds,
            start,
            end,
          )
        : null
    // Otherwise each its own, with the crew's on the water then, as on its own page.
    return { group, each: selves.map((me): InWind => (group ? { groupWind: group } : { crewWind: crewFor(me, candidates).winds })) }
  }, [read, selves, candidates])
  const windsKey = winds ? JSON.stringify(winds.each) : null
  useEffect(() => {
    if (!read || !winds) return
    let alive = true
    ;(async () => {
      const items: Loaded[] = []
      for (const [k, x] of read.entries()) items.push({ ...x, a: await analyze(x, settings.foilOnKn, winds.each[k]) })
      if (alive) setLoaded({ items, wind: winds.group })
    })().catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
    }
    // The winds are read through their key: the same ones need no new analysis.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, windsKey, settings.foilOnKn])

  if (error) return <p className={`${card} p-4 text-sm`}>{error}</p>
  if (!loaded) return <p className="py-16 text-center text-ink-2">Preparo il confronto…</p>
  return <Comparison {...loaded} sameTime={together(loaded.items.map((x) => x.a.summary))} settings={settings} onChange={onChange} />
}

interface ComparisonProps {
  items: Loaded[]
  /** The one wind they were all analysed in, when on the water together; null when each has its own. */
  wind: GroupWind | null
  sameTime: boolean
  settings: Settings
  onChange: () => void
}

function Comparison({ items, wind, sameTime, settings, onChange }: ComparisonProps) {
  const { colors } = useTheme()
  const { update } = useSettings()
  const unit = settings.speedUnit
  const u = SPEED_SHORT[unit]

  // Colour follows the entity: the k-th chosen session keeps slot k whatever else happens.
  const names = namesOf(items)
  const series: Shown[] = items.map((x, k) => ({ ...x, color: colors.series[k], name: names[k] }))
  const clockStart = Math.min(...series.map((s) => s.a.summary.start))
  const clockEnd = Math.max(...series.map((s) => s.a.summary.end))
  const replay = useReplay(clockStart, clockEnd)
  const stage = useFullscreen()

  const mapTracks = useMemo<MapTrack[]>(
    () => series.map((s) => ({ id: s.rec.id, track: s.data.track, foil: s.a.foil, color: s.color, label: s.name })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, colors],
  )
  const legRiders = useMemo(
    () => series.map((s) => ({ id: s.rec.id, name: s.name, color: s.color, legs: s.a.stretches, track: s.data.track })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, colors],
  )
  const riders = useMemo<LiveRider[]>(
    () => series.map((s) => ({ id: s.rec.id, name: s.name, color: s.color, track: s.data.track, offset: 0, wind: s.a.windAt, foil: s.a.foil })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, colors],
  )
  const maneuverRiders = useMemo<ManeuverRider[]>(
    () => series.map((s) => ({ id: s.rec.id, name: s.name, color: s.color, a: s.a, track: s.data.track, wind: s.a.windAt })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, colors],
  )
  const polarLines = useMemo<PolarLine[]>(
    () => series.flatMap((s) => (s.a.polar?.length ? [{ name: s.name, color: s.color, bins: s.a.polar }] : [])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, colors],
  )
  const cursor = replay.touched || replay.playing ? replay.t : null
  // Boards tapped on the map: their numbers side by side, the better ones in green.
  const compareInfo = useMemo(() => compareBoards(riders, settings), [riders, settings])

  const polars = polarLines.length > 0 && (
    <div className={`${card} space-y-3 p-3.5`}>
      <CardTitle
        help={`Per ogni angolo dal vento, la velocità in foil (${u}) superata solo nel 10% del tempo. Tocca il grafico per i numeri${polarLines.length > 1 ? ', un nome per metterlo in evidenza' : ''}.`}
      >
        Polari a confronto
      </CardTitle>
      <PolarChart ranked lines={polarLines} unit={unit} label="Polari a confronto, velocità per angolo dal vento" />
    </div>
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="page-title">Confronto</h1>
          {sameTime && <p className="mt-1.5 text-sm text-ink-2 first-letter:uppercase">{fmtDate(clockStart)}</p>}
        </div>
        <button type="button" className={btnSecondary} onClick={onChange}>
          Cambia uscite
        </button>
      </div>

      {sameTime ? (
        <>
          <ul className="flex flex-wrap gap-x-5 gap-y-1.5" aria-label="Legenda">
            {series.map((s) => (
              <li key={s.rec.id} className="flex items-center gap-2 text-sm">
                <LineKey color={s.color} />
                <span className="font-medium">{s.name}</span>
                <Link to={s.link} className="text-ink-2 tabular underline-offset-2 hover:underline">
                  {fmtTime(s.a.summary.start)}–{fmtTime(s.a.summary.end)}
                </Link>
              </li>
            ))}
          </ul>

          <div className="lg:grid lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-5">
            <MapStage
              stage={stage}
              frame="map-edge"
              map={(full, inset) => (
                <MapView
                  tracks={mapTracks}
                  cursor={cursor}
                  trail={settings.trailMode}
                  windDir={wind?.dir ?? null}
                  windCurve={wind?.curve}
                  upDir={surestWind(items.map((x) => windGuess(x.rec.windOverride, x.a.summary)))}
                  compareInfo={compareInfo}
                  overlay={cursor != null ? <LiveInfo riders={riders} cursor={cursor} /> : undefined}
                  fullscreen={full}
                  onFullscreen={stage.toggle}
                  bottomInset={inset}
                  className="size-full"
                />
              )}
              controls={
                <>
                  <ReplayBar replay={replay} t0={clockStart} t1={clockEnd} />
                  <TrailToggle value={settings.trailMode} onChange={(trailMode) => update({ trailMode })} />
                </>
              }
            />

            <div className="mt-4 space-y-4 lg:mt-0">
              <CompareTable series={series} settings={settings} sameTime />
              <BestLegsCompare riders={legRiders} unit={unit} sharedWind={wind != null} />
              <ManeuversCompare riders={maneuverRiders} unit={unit} />
              {polars}
            </div>
          </div>
        </>
      ) : (
        <>
          <SessionCards series={series} unit={unit} />
          <div className="space-y-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-5 lg:space-y-0">
            <div className="space-y-4">
              <CompareTable series={series} settings={settings} sameTime={false} />
              {polars}
            </div>
            <div className="space-y-4">
              <BestLegsCompare riders={legRiders} unit={unit} sharedWind={false} />
              <ManeuversCompare riders={maneuverRiders} unit={unit} />
            </div>
          </div>
          <p className="px-1 text-xs text-muted">{LIST_CREDIT}.</p>
        </>
      )}
    </div>
  )
}

/** Sessions from different days: where, when and with what wind each was sailed, to read the numbers by. */
function SessionCards({ series, unit }: { series: Shown[]; unit: SpeedUnit }) {
  // Without a crew spot, the place each started from.
  const places = usePlaces(series.map((s) => (s.spot ? null : s.rec.preview[0])))
  return (
    <ul className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      {series.map((s, k) => (
        <li key={s.rec.id} className="min-w-0">
          <Link to={s.link} className={`${card} press block p-1.5`}>
            <CoastThumb points={s.rec.preview} className="h-28 w-full rounded-xl" />
            <PickText
              title={s.name}
              color={s.color}
              // The day, unless the name says it already.
              at={s.name.includes(fmtShortDate(s.a.summary.start)) ? fmtTime(s.a.summary.start) : fmtShortDate(s.a.summary.start)}
              about={s.spot ?? places[k]}
              dir={s.a.summary.windDir}
              speed={s.rec.windSpeed}
              unit={unit}
            />
          </Link>
        </li>
      ))}
    </ul>
  )
}

type Metric = {
  label: string
  get: (x: Loaded) => number | null
  fmt: (v: number | null) => string
  /** Which way is better: the best in green and the worst in red, as on the map; none for the rest. */
  better?: 'max' | 'min'
  /** The value as written, so that two numbers that read the same never get different colours. */
  shown?: (v: number) => number
}

/** A number as written in Italian («18,4 kn», «67%»), back to a number. */
const asWritten = (text: string) => Number(text.replace(/[^\d,]/g, '').replace(',', '.'))

/** A distance as `fmtDist` writes it, in metres: whole metres, then tens, then hundreds. */
function distWritten(m: number, unit: DistUnit): number {
  if (unit === 'nm') {
    const nm = m / 1852
    return m < 18520 ? Math.round(nm * 100) : Math.round(nm * 10) * 10
  }
  return m < 1000 ? Math.round(m) : m < 10000 ? Math.round(m / 10) * 10 : Math.round(m / 100) * 100
}

const tone = (r: Rank | undefined) => (r === 'best' ? 'font-semibold text-good-text' : r === 'worst' ? 'font-semibold text-critical-text' : '')

function CompareTable({ series, settings, sameTime }: { series: Shown[]; settings: Settings; sameTime: boolean }) {
  const unit = settings.speedUnit
  const u = SPEED_SHORT[unit]
  const sp = (v: number | null) => (v == null ? '–' : `${fmtSpeed(v, unit)} ${u}`)
  const ratio = (ok: number, n: number) => (n ? ok / n : null)
  // On the water together, everybody had the same wind: every score reads it the same way.
  const windTogether = sharedWindSpeed(series.map((x) => x.rec.windSpeed))
  const metrics: Metric[] = [
    {
      label: 'Punteggio',
      get: (x) => sessionScores(x.a.summary.perf, sameTime ? windTogether : x.rec.windSpeed)?.overall ?? null,
      fmt: (v) => (v == null ? '–' : String(v)),
      better: 'max',
    },
    // Together, the wind was the same for everybody; on different days it says how to read the rest.
    ...(sameTime ? [] : [{ label: 'Vento', get: (x: Loaded) => x.rec.windSpeed ?? null, fmt: (v: number | null) => (v == null ? '–' : windText(v, unit)) }]),
    { label: 'Durata', get: (x) => x.a.summary.duration, fmt: (v) => fmtDuration(v) },
    { label: 'Distanza', get: (x) => x.a.summary.distance, fmt: (v) => fmtDist(v, settings.distUnit), better: 'max', shown: (v) => distWritten(v, settings.distUnit) },
    { label: 'In foil', get: (x) => x.a.summary.foilShare, fmt: (v) => fmtPct(v), better: 'max' },
    { label: 'Velocità max (2 s)', get: (x) => x.a.summary.records.s2, fmt: sp, better: 'max' },
    { label: 'Max su 5 s', get: (x) => x.a.summary.records.s5, fmt: sp, better: 'max' },
    { label: 'Max su 10 s', get: (x) => x.a.summary.records.s10, fmt: sp, better: 'max' },
    { label: '5×10 s', get: (x) => x.a.summary.records.s5x10, fmt: sp, better: 'max' },
    { label: 'Max su 100 m', get: (x) => x.a.summary.records.m100, fmt: sp, better: 'max' },
    { label: 'Max su 200 m', get: (x) => x.a.summary.records.m200, fmt: sp, better: 'max' },
    { label: 'Max su 500 m', get: (x) => x.a.summary.records.m500, fmt: sp, better: 'max' },
    { label: 'Media in foil', get: (x) => x.a.summary.avgFoilSpeed, fmt: sp, better: 'max' },
    { label: 'Strambate in foil', get: (x) => ratio(x.a.summary.jibesFoiled, x.a.summary.jibes), fmt: (v) => fmtPct(v), better: 'max' },
    { label: 'Virate in foil', get: (x) => ratio(x.a.summary.tacksFoiled, x.a.summary.tacks), fmt: (v) => fmtPct(v), better: 'max' },
    { label: 'Angolo di bolina', get: (x) => x.a.summary.upwindAngle, fmt: (v) => (v == null ? '–' : `${Math.round(v)}°`), better: 'min' },
    { label: 'VMG max su 10 s, bolina', get: (x) => x.a.summary.bestVmgUp, fmt: sp, better: 'max' },
    { label: 'VMG max su 10 s, poppa', get: (x) => x.a.summary.bestVmgDown, fmt: sp, better: 'max' },
    // Every take-off but the first is one after touching down or falling: fewer is better.
    { label: 'Decolli', get: (x) => x.a.summary.takeoffs, fmt: (v) => (v == null ? '–' : String(v)), better: 'min' },
  ]
  return (
    <div className={`${card} overflow-x-auto`}>
      <table className="w-full text-sm">
        <caption className="card-title px-3.5 pt-3.5 text-left">Numeri a confronto</caption>
        <thead>
          <tr className="text-xs text-ink-2">
            <th className="px-3.5 py-2 text-left font-medium" />
            {series.map((s) => (
              <th key={s.rec.id} className="px-2 py-2 text-right font-medium last:pr-3.5">
                <span className="inline-flex items-center gap-1.5">
                  <LineKey color={s.color} />
                  <span className="max-w-[7rem] truncate text-ink">{s.name}</span>
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {metrics.map((m) => {
            const vals = series.map(m.get)
            const ranks = m.better ? rankValues(vals.map((v) => (v == null ? null : m.shown ? m.shown(v) : asWritten(m.fmt(v)))), m.better) : []
            return (
              <tr key={m.label} className="border-t border-line">
                <td className="px-3.5 py-2 text-ink-2">{m.label}</td>
                {vals.map((v, k) => (
                  <td key={k} className={`px-2 py-2 text-right tabular last:pr-3.5 ${tone(ranks[k])}`}>
                    {m.fmt(v)}
                    {ranks[k] && <span className="sr-only"> ({ranks[k] === 'best' ? 'migliore' : 'peggiore'})</span>}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
