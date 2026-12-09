import { createStore, get, set, type UseStore } from 'idb-keyval'
import { useEffect, useState } from 'react'
import { haversine } from './geo'

// The name of the place a session started from (Barcola, Capodistria…), for the sessions with no crew
// spot near them. OpenStreetMap names it (Nominatim): asked once for each half kilometre, one question
// at a time as its rules want, and kept on this device. Only the rounded point leaves the device.

/** The grid the names are kept on (deg): about half a kilometre. */
const CELL = 0.005
/** Further than this (m) from the point, what OpenStreetMap found is not where the session was. */
const MAX_DISTANCE = 15_000
/** Between two questions (ms): the service asks for no more than one a second. */
const GAP_MS = 1100
/** After a failed question (offline), the same place is not asked again for this long (ms). */
const RETRY_MS = 5 * 60_000

/** The parts of an address that name a place, as OpenStreetMap gives them. */
export interface PlaceAddress {
  village?: string
  hamlet?: string
  suburb?: string
  quarter?: string
  town?: string
  city?: string
  municipality?: string
}

/**
 * The name to show: a village or hamlet as it is; a district only of a city (Barcola, in Trieste), since
 * that of a town is less known than the town itself (Olmo, in Capodistria); else the town or the city.
 */
export function placeName(a: PlaceAddress): string | null {
  const clean = (x: string | undefined) => {
    const v = x?.replace(/\s*\([^)]*\)/g, '').trim()
    // «Koper / Capodistria»: two languages and no Italian name of its own.
    return v && !v.includes(' / ') ? v : undefined
  }
  const district = a.suburb ?? a.quarter
  for (const x of [a.village, a.hamlet, a.city ? district : undefined, a.town, a.city, district, a.municipality]) {
    const v = clean(x)
    if (v) return v
  }
  return null
}

let db: UseStore | null = null
const store = () => (db ??= createStore('foillog-places', 'names'))

const known = new Map<string, string | null>()
const asking = new Map<string, Promise<void>>()
const failed = new Map<string, number>()
let queue: Promise<unknown> = Promise.resolve()
let lastAsked = 0

const cellOf = (lat: number, lon: number) => [Math.round(lat / CELL), Math.round(lon / CELL)] as const
const keyOf = (lat: number, lon: number) => cellOf(lat, lon).join(',')

/** One question at a time, a second apart. */
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const wait = lastAsked + GAP_MS - Date.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    try {
      return await job()
    } finally {
      lastAsked = Date.now()
    }
  })
  queue = run.catch(() => {})
  return run
}

/** The name OpenStreetMap gives the point, null if none; undefined when it could not be asked. */
async function ask(lat: number, lon: number): Promise<string | null | undefined> {
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&accept-language=it&lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}`
  const res = await fetch(url).catch(() => null)
  if (!res?.ok) return undefined
  const d = (await res.json().catch(() => null)) as { error?: string; lat?: string; lon?: string; address?: PlaceAddress } | null
  if (!d) return undefined
  if (d.error || d.lat == null || d.lon == null) return null
  return haversine(lat, lon, Number(d.lat), Number(d.lon)) > MAX_DISTANCE ? null : placeName(d.address ?? {})
}

/** Looks the place up: on this device first, else on the map, and keeps it. */
function lookUp(lat: number, lon: number): Promise<void> {
  const key = keyOf(lat, lon)
  let p = asking.get(key)
  if (p) return p
  p = (async () => {
    try {
      const kept = await get<string | null>(key, store())
      if (kept !== undefined) {
        known.set(key, kept)
        return
      }
    } catch {
      // No IndexedDB here: ask every time the app starts.
    }
    const [y, x] = cellOf(lat, lon)
    const name = await inTurn(() => ask(y * CELL, x * CELL))
    if (name === undefined) {
      failed.set(key, Date.now())
      return
    }
    known.set(key, name)
    await set(key, name, store()).catch(() => {})
  })().finally(() => asking.delete(key))
  asking.set(key, p)
  return p
}

type Point = readonly [number, number] | null | undefined

/**
 * The names of the places at these points (lat, lon), as they become known; null while unknown or for
 * a place with no name. Nothing is asked while `enabled` is false (a card not yet on the screen).
 */
export function usePlaces(points: Point[], enabled = true): (string | null)[] {
  const [, setFound] = useState(0)
  const wanted = points.map((p) => (p ? `${p[0]},${p[1]}` : '')).join('|')
  useEffect(() => {
    if (!enabled) return
    let alive = true
    for (const p of wanted.split('|')) {
      if (!p) continue
      const [lat, lon] = p.split(',').map(Number)
      const key = keyOf(lat, lon)
      if (known.has(key) || Date.now() - (failed.get(key) ?? 0) < RETRY_MS) continue
      void lookUp(lat, lon).then(() => alive && known.has(key) && setFound((n) => n + 1))
    }
    return () => {
      alive = false
    }
  }, [wanted, enabled])
  return points.map((p) => (p ? (known.get(keyOf(p[0], p[1])) ?? null) : null))
}

/** The name of the place at a point (lat, lon): see `usePlaces`. */
export const usePlace = (point: Point, enabled = true) => usePlaces([point], enabled)[0]
