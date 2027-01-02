// Shared data types. Internal units: time in Unix ms, speed in m/s,
// distance in metres, angles in degrees (true north, clockwise).

import type { HeelAnalysis } from './analysis/heel'

export type SourceFormat = 'gpx' | 'vkx' | 'csv'

/** Columnar track exactly as read from a file. NaN marks a missing value. */
export interface RawTrack {
  t: Float64Array
  lat: Float64Array
  lon: Float64Array
  /** Speed over ground reported by the device (m/s). */
  sog: Float32Array | null
  /** Course over ground reported by the device (deg). */
  cog: Float32Array | null
  alt: Float32Array | null
  /** Heart rate (bpm). */
  hr: Float32Array | null
  /** Heading from the IMU (deg). */
  hdg: Float32Array | null
  /** Heel (deg), positive = starboard side down. */
  roll: Float32Array | null
  /** Pitch (deg), positive = bow up. */
  pitch: Float32Array | null
}

/** Apparent wind from an instrument (e.g. Vakaros + Calypso). */
export interface InstrumentWind {
  t: Float64Array
  /** Apparent wind angle relative to the bow (deg). */
  awa: Float32Array
  /** Apparent wind speed (m/s). */
  aws: Float32Array
}

export interface ParsedFile {
  format: SourceFormat
  device?: string
  name?: string
  track: RawTrack
  wind: InstrumentWind | null
  warnings: string[]
}

/** Cleaned track at ≤ 5 Hz with smoothed speed and course: the unit every analysis runs on. */
export interface Track {
  t: Float64Array
  lat: Float64Array
  lon: Float64Array
  /** Speed (m/s). */
  spd: Float32Array
  /** Course over ground (deg). */
  crs: Float32Array
  /** Cumulative distance (m). */
  dist: Float64Array
  /** 1 when there is a data gap (> 10 s) before this point. */
  gap: Uint8Array
  hr: Float32Array | null
  hdg: Float32Array | null
  roll: Float32Array | null
  pitch: Float32Array | null
}

export interface SpeedRecord {
  /** Average speed over the window (m/s). */
  v: number
  i0: number
  i1: number
}

export type RecordKey = 's2' | 's5' | 's10' | 's5x10' | 'm100' | 'm200' | 'm500' | 'nm'

export interface Flight {
  i0: number
  i1: number
  duration: number
  distance: number
}

export type Tack = 'S' | 'P'

export interface Leg {
  i0: number
  i1: number
  /** Mean course (deg). */
  course: number
  duration: number
  distance: number
  avgSpeed: number
  maxSpeed: number
  foilShare: number
  tack: Tack | null
  /** Signed true wind angle (deg), positive = starboard tack. */
  twa: number | null
  /** Mean velocity made good (m/s), positive = upwind. */
  vmg: number | null
}

export interface Maneuver {
  kind: 'tack' | 'jibe'
  from: Tack
  to: Tack
  i0: number
  i1: number
  /** Index used to place the marker on the map. */
  at: number
  duration: number
  entrySpeed: number
  minSpeed: number
  exitSpeed: number
  foiled: boolean
  /** Stopped (or lost GPS) during the turn: a fall and a water start. */
  fell: boolean
}

/** A fall while turning, but not in a tack or a jibe: from where the rider went in the water to the end of the stop. */
export interface Fall {
  i0: number
  i1: number
}

/** `mixed`: the track fixed the axis, the weather model its rotation (back-and-forth reaching). */
export type WindSource = 'manual' | 'instrument' | 'track' | 'model' | 'mixed'

export interface WindEstimate {
  /** Direction the true wind blows FROM (deg), or null when unknown: through a turning wind, its mean. */
  dir: number | null
  source: WindSource | null
  /** 0..1. Below 0.6 the app asks the rider to confirm. */
  confidence: number
  /** How the wind turned through the session, when it did (or when worked out with the crew). */
  curve?: WindCurve | null
  /** Which of the crew's winds (AnalysisOptions.crewWind, by position) went into `curve`. */
  crew?: number[]
  /**
   * With the crew's wind: how much higher the rider sails on starboard than on port (deg), upwind and
   * downwind alike; negative when port is the higher. A single track cannot tell this from the wind.
   */
  habit?: number | null
}

/** A wind direction through time: knots (ms, deg it blows FROM) joined by straight lines, held at the ends. */
export interface WindCurve {
  t: number[]
  dir: number[]
}

/** A rider's wind from their own track alone, with how uncertain each knot is (deg): what a crew's wind is made of. */
export interface OwnWind extends WindCurve {
  sd: number[]
}

/** One wind for riders seen side by side: its mean (deg it blows FROM) and how it turned, when it did. */
export interface GroupWind {
  dir: number
  curve: WindCurve | null
}

export interface ModelWind {
  /** Direction the wind blows FROM (deg), averaged over the session. */
  dir: number
  /** Mean wind speed (m/s). */
  speed: number
  /** Highest gust (m/s). */
  gust: number
  hourly: { t: number; dir: number; speed: number; gust: number }[]
  label: string
}

export interface SideStats {
  /** Median |TWA| (deg). */
  angle: number
  speed: number
  vmg: number
  seconds: number
}

export interface SailStats {
  upwind: { S: SideStats | null; P: SideStats | null }
  /** Across the wind, between upwind and downwind (VMG means little here). */
  reach: { S: SideStats | null; P: SideStats | null }
  downwind: { S: SideStats | null; P: SideStats | null }
  bestVmgUp: SpeedRecord | null
  /** v is positive (m/s made good downwind). */
  bestVmgDown: SpeedRecord | null
}

export interface PolarBin {
  /** Signed TWA at the bin centre (deg). */
  twa: number
  /** 90th percentile of speed (m/s). */
  speed: number
  seconds: number
}

/** A polar bin as kept in the stored summary, compact: [signed TWA (deg), speed (m/s), seconds]. */
export type PolarPoint = [twa: number, speed: number, seconds: number]

/** Wind strength the polars are kept apart by; `calm` (under 7 kn) stays out of them. */
export type WindBand = 'calm' | 'light' | 'medium' | 'strong'

export type GearKind = 'wing' | 'board' | 'foil' | 'other'

export interface GearItem {
  id: string
  kind: GearKind
  /** Brand and model, e.g. «Duotone Unit». */
  name: string
  /** As typed: «5», «85», «1100», or with its unit. */
  size: string
  /** No longer used: kept for old sessions, left out when picking. */
  retired?: boolean
}

/** What a note is about: the sections of «Appunti». */
export type NoteKind = 'manovre' | 'andature' | 'setting' | 'meteo' | 'spot' | 'altro'

/** The water of a session, as the rider says it was: it goes with the rest to NotebookLM. */
export interface WaterState {
  /** Height of the waves (m), in half metres; 3 means 3 or more. Missing when not said. */
  waves?: number
  /** The waves came from another direction than the wind. */
  crossWaves?: boolean
  strongCurrent?: boolean
  seaweed?: boolean
}

/** A photo in a note. The picture is kept apart: on this device, and in the account's «note-photos». */
export interface NotePhoto {
  id: string
  /** Size of the picture as kept (px). */
  w: number
  h: number
}

/** One of the rider's notes: things to remember on the water, seen by nobody else. */
export interface Note {
  id: string
  kind: NoteKind
  title: string
  body: string
  photos: NotePhoto[]
  createdAt: number
  updatedAt: number
}

/** What a session keeps of each piece of gear, so it still reads right after the list changes. */
export type SessionGear = Pick<GearItem, 'id' | 'kind' | 'name' | 'size'>

/** What a course is scored on: the averages of all the legs really sailed that way. */
export interface CoursePerf {
  /** Made good (m/s), positive both ways. */
  vmg: number
  /** Speed over ground (m/s). */
  sog: number
  /** |TWA| (deg). */
  twa: number
  /** Time spent on those legs. */
  seconds: number
}

/** What a kind of manoeuvre is scored on. */
export interface TurnPerf {
  n: number
  /**
   * VMG through the turn (m/s), from the way in to the way out: towards the wind in a tack, away from
   * it in a jibe. Averaged over every attempt, a fall counting as no ground made.
   */
  vmg: number
}

/** What a session's scores are worked out from; null where it was not sailed at all. */
export interface SessionPerf {
  /** How these numbers were worked out: sessions with an older way get analysed again. */
  v: number
  up: CoursePerf | null
  down: CoursePerf | null
  tack: TurnPerf | null
  jibe: TurnPerf | null
}

export interface SessionSummary {
  start: number
  end: number
  duration: number
  movingTime: number
  distance: number
  foilTime: number
  foilDistance: number
  /** Foiling time over moving time, 0..1. */
  foilShare: number
  avgFoilSpeed: number | null
  takeoffs: number
  longestFlight: { duration: number; distance: number } | null
  records: Record<RecordKey, number | null>
  jibes: number
  jibesFoiled: number
  tacks: number
  tacksFoiled: number
  /** Falls: in the tacks and jibes, and while turning outside them. Stopping on a straight course is not one. */
  falls: number
  windDir: number | null
  windSource: WindSource | null
  windConfidence: number
  /** The wind from this track alone, every five minutes: other riders on the same water use it for their crew's wind. */
  windOwn?: OwnWind | null
  modelWindSpeed: number | null
  modelGust: number | null
  upwindAngle: number | null
  downwindAngle: number | null
  bestVmgUp: number | null
  bestVmgDown: number | null
  /** Not on the crew's copy. */
  avgHr?: number | null
  maxHr?: number | null
  /**
   * The polar, so the best one over many sessions comes from the summaries alone. Missing on
   * sessions analysed before it was kept; null without a wind direction.
   */
  polar?: PolarPoint[] | null
  /** How the polar was worked out (POLAR_VERSION): older ones are worked out again by their owner. */
  polarV?: number
  /**
   * What the scores come from, kept instead of the scores so that their scale can change without
   * analysing anything again. Missing or older on sessions analysed before; null without a wind direction.
   */
  perf?: SessionPerf | null
  /** [lat, lon] */
  center: [number, number]
  /** [minLat, minLon, maxLat, maxLon] */
  bbox: [number, number, number, number]
  points: number
}

export interface SessionAnalysis {
  summary: SessionSummary
  foil: Uint8Array
  flights: Flight[]
  records: Record<RecordKey, SpeedRecord | null>
  /** The five windows behind the 5×10 s record. */
  s5x10Windows: SpeedRecord[]
  legs: Leg[]
  /** The steady sailing of the legs, 10-20 s at a time (see cutStretches): what the best upwind and downwind come from. Empty without the wind. */
  stretches: Leg[]
  maneuvers: Maneuver[]
  /** The falls outside tacks and jibes. */
  falls: Fall[]
  wind: WindEstimate
  /** The wind at each point (deg it blows FROM), when it is known: the same everywhere unless it turned. */
  windAt: Float32Array | null
  /** Signed TWA per point, when the wind is known. */
  twa: Float32Array | null
  /** VMG per point (m/s), when the wind is known. */
  vmg: Float32Array | null
  sail: SailStats | null
  polar: PolarBin[] | null
  /** Heel on the steady legs, when the device measures it and the wind is known. */
  heel: HeelAnalysis | null
}

export interface AnalysisOptions {
  /** Speed above which the rider counts as foiling (knots). */
  foilOnKn: number
  /** Wind direction set by hand; overrides any estimate (a turning wind keeps its shape around it). */
  windOverride?: number | null
  modelWind?: ModelWind | null
  /** Other riders on the same water at the same time: their own winds, for one wind for the whole crew. */
  crewWind?: OwnWind[] | null
  /** Riders seen side by side: the one wind worked out for all of them, used as it is. */
  groupWind?: GroupWind | null
}
