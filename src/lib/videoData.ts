import { indexAtTime, MIN_HR } from './analysis/series'
import { windOf, type WindField } from './analysis/windShift'
import { angDiff, norm180, norm360, RAD } from './geo'
import type { Track } from './types'

// What a video overlay shows at each moment, worked out from the session's track, and when the
// video starts on the track's clock. Pure helpers, used by the live preview and by the export.

/** Below this speed (m/s) the rider is standing still: the course, and so the wind angle, mean nothing. */
const MIN_SAILING_SPEED = 1

/** The numbers change five times a second: often enough to follow, slow enough to read. */
export const OVERLAY_STEP_MS = 200

/**
 * A phone stores the start of a video in whole seconds, cut short: half a second is the middle of
 * what it can be off by. On test videos of a wing foil session, jibes then fall within a second.
 */
export const WHOLE_SECOND_SHIFT_MS = 500

/** Half a second each way: the heel shakes by several degrees from one point to the next. */
const HEEL_HALF_MS = 500

/** What the numbers are read from. */
export interface OverlaySource {
  track: Track
  /** Direction the wind blows from (deg): one, or one per point of the track when it turned; null when unknown. */
  wind: WindField | null
}

export interface OverlayValues {
  /** Speed over ground (m/s). */
  sog: number
  /** Signed true wind angle (deg), positive = starboard tack; null when standing still or without a wind. */
  twa: number | null
  /** Velocity made good (m/s), positive = upwind. */
  vmg: number | null
  /** Course over ground (deg). */
  crs: number
  /** Distance sailed so far (m). */
  dist: number
  /** Heart rate (bpm), when there is a reading. */
  hr: number | null
  /** Heel to either side (deg), when the device measures it. */
  heel: number | null
}

/** A heart rate between two points: a missing or zero reading is not a reading. */
function heartRateAt(hr: Float32Array | null, i: number, j: number, f: number): number | null {
  if (!hr) return null
  const a = hr[i] > MIN_HR ? hr[i] : null
  const b = hr[j] > MIN_HR ? hr[j] : null
  if (a != null && b != null) return a + f * (b - a)
  return a ?? b
}

function heelAround(tr: Track, i: number, ms: number): number | null {
  const roll = tr.roll
  if (!roll) return null
  let s = 0
  let c = 0
  for (let k = i; k >= 0 && tr.t[k] >= ms - HEEL_HALF_MS; k--) {
    if (Number.isFinite(roll[k])) {
      s += roll[k]
      c++
    }
  }
  for (let k = i + 1; k < roll.length && tr.t[k] <= ms + HEEL_HALF_MS; k++) {
    if (Number.isFinite(roll[k])) {
      s += roll[k]
      c++
    }
  }
  if (!c && Number.isFinite(roll[i])) return Math.abs(roll[i])
  return c ? Math.abs(s / c) : null
}

/** The numbers at a moment of the track, between its points; null where the track has no data. */
export function valuesAt({ track: tr, wind }: OverlaySource, ms: number): OverlayValues | null {
  const { t, spd, crs, gap, dist } = tr
  const n = t.length
  if (!(ms >= t[0] && ms <= t[n - 1])) return null
  const i = indexAtTime(t, ms)
  const j = Math.min(i + 1, n - 1)
  if (j > i && gap[j]) return null
  const f = j > i ? (ms - t[i]) / (t[j] - t[i]) : 0
  const sog = spd[i] + f * (spd[j] - spd[i])
  const course = crs[i] + f * angDiff(crs[i], crs[j])
  const twa = wind == null || sog < MIN_SAILING_SPEED ? null : norm180(windOf(wind, i) - course)
  return {
    sog,
    twa,
    vmg: twa == null ? null : sog * Math.cos(twa * RAD),
    crs: norm360(course),
    dist: dist[i] + f * (dist[j] - dist[i]),
    hr: heartRateAt(tr.hr, i, j, f),
    heel: heelAround(tr, i, ms),
  }
}

/** The moment on the overlay's own beat, so preview and export show the same thing at the same frame. */
export const overlayBeat = (ms: number) => Math.floor(ms / OVERLAY_STEP_MS) * OVERLAY_STEP_MS

export const overlayValuesAt = (source: OverlaySource, ms: number) => valuesAt(source, overlayBeat(ms))

/** «2026-11-05T14:42:13+0100», as iPhones write it (Safari only reads the offset with a colon). */
export function parseCreationDate(text: string | null | undefined): number | null {
  if (!text) return null
  const ms = Date.parse(text.trim().replace(/([+-]\d{2})(\d{2})$/, '$1:$2'))
  return Number.isFinite(ms) ? ms : null
}

/** The other way round: a moment (UTC ms) as iPhones write it, to the second. */
export function localIso(ms: number): string {
  const ahead = -new Date(ms).getTimezoneOffset()
  const two = (n: number) => String(Math.trunc(n)).padStart(2, '0')
  const offset = Math.abs(ahead)
  return `${new Date(ms + ahead * 60_000).toISOString().slice(0, 19)}${ahead < 0 ? '-' : '+'}${two(offset / 60)}${two(offset % 60)}`
}

/** Nothing is drawn for this long (ms) once a recording starts, to tell what the browser put first: see `writtenTimes`. */
export const HOLD_MS = 200

/** Over this many frames, a few seconds, the hundredths each can be off by even out. */
const SOME = 100

const middle = (v: Float64Array) => v.sort()[v.length >> 1]

/**
 * The time written on each frame of a video filmed with the app (ms). `at`: where the frames are in the file (s),
 * which browsers get right to a few hundredths; `times`: what was written on the frame there as the recording
 * started, then on each one drawn since.
 */
export function writtenTimes(at: Float64Array, times: Float64Array): Float64Array {
  // Some browsers put in the file first the frame that was there already: the wait after it gives it away.
  const gap = (at[1] - at[0]) * 1000
  const skip = Math.abs(times[1] - times[0] - gap) < Math.abs(times[2] - times[1] - gap) ? 0 : 1
  const ahead = (from: number, to: number) => middle(at.slice(from, to).map((s, i) => times[from + i + skip] - s * 1000))
  const n = Math.min(at.length, times.length - skip)
  if (n < 1) return at.map((s) => times[0] + (s - at[0]) * 1000)
  const start = ahead(0, Math.min(n, SOME))
  const half = (times[times.length - 1] - times[0]) / times.length / 2
  // One to one when they are all there. Of a video cut short the last ones are not: then the file must be as far
  // ahead at the end as at the beginning.
  const even = Math.abs(times.length - skip - at.length) <= 2 || Math.abs(ahead(Math.max(0, n - SOME), n) - start) < half
  // A busy phone leaves some out: the file's own clock is then the nearest thing.
  return at.map((s, i) => (!even ? start + s * 1000 : i < n ? times[i + skip] : times[n - 1 + skip] + (s - at[n - 1]) * 1000))
}

/** The exact time at the file's own zero (ms): what most of its frames agree on. */
export const startOf = (at: Float64Array, time: Float64Array) => middle(time.map((t, i) => t - at[i] * 1000))

/** The whole minutes that fall within a video starting at `start` (ms), where starts are given: the first frame of each. */
export function wholeMinutes(start: number, at: Float64Array): { ms: number; frame: number }[] {
  const out: { ms: number; frame: number }[] = []
  if (!at.length) return out
  const last = start + at[at.length - 1] * 1000
  for (let ms = Math.ceil((start + at[0] * 1000) / 60_000) * 60_000; ms <= last; ms += 60_000) out.push({ ms, frame: at.findIndex((s) => start + s * 1000 >= ms) })
  return out
}

/**
 * When a video starts on the track's clock (ms). From its own date when it has one; otherwise from
 * the file's date, but only if that falls within the session, since copying a file changes it.
 */
export function videoStart(
  meta: { creationDate?: string | null; date?: Date | null },
  fileModified: number,
  duration: number,
  session: [number, number],
): number | null {
  const stored = parseCreationDate(meta.creationDate) ?? meta.date?.getTime()
  if (stored != null && Number.isFinite(stored)) return stored + WHOLE_SECOND_SHIFT_MS
  const fromFile = fileModified - duration * 1000
  return fromFile < session[1] && fileModified > session[0] ? fromFile : null
}

/** Whether a video starting at `start` overlaps the session. */
export const videoInSession = (start: number, duration: number, session: [number, number]) => start < session[1] && start + duration * 1000 > session[0]
