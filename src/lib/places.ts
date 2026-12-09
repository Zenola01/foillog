import { createStore, get, set, type UseStore } from 'idb-keyval'
import { useEffect, useState } from 'react'
import { haversine } from './geo'

// The name of the place a session started from (Barcola, Capodistria…), for the sessions with no crew
// spot near them. OpenStreetMap (Nominatim) gives the places around the start and where each one is,
// Open-Meteo how high: the name is the nearest of them that is not up the hill (on the map Contovello,
// 250 m up, reaches down to the shore at Barcola). Asked once for each couple of hundred metres, one
// question a second to OpenStreetMap as its rules want, and kept on this device. Only the rounded
// point leaves the device.

/** The grid the names are kept on (deg): about 200 m, so that the street asked about is by the water. */
const CELL = 0.002
/** Further than this (m) from the point, what OpenStreetMap found is not where the session was. */
const MAX_DISTANCE = 15_000
/** How far round the start a place of that name is looked for (deg). */
const AROUND = 0.12
/** Between two questions to OpenStreetMap (ms): it asks for no more than one a second. */
const GAP_MS = 1100
/** After a failed question (offline), the same place is not asked again for this long (ms). */
const RETRY_MS = 5 * 60_000
/** Names kept by the earlier rule (the containing village, also up the hill) are asked again. */
const VERSION = 'v2'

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

export type PlaceKind = 'village' | 'hamlet' | 'district' | 'town' | 'city' | 'municipality'

/**
 * The places an address names, in the order to fall back on: a village or hamlet as it is; a district
 * only of a city (Barcola, in Trieste), since that of a town is less known than the town itself (Olmo,
 * in Capodistria); then the town or the city.
 */
export function placeNames(a: PlaceAddress): { name: string; kind: PlaceKind }[] {
  const clean = (x: string | undefined) => {
    const v = x?.replace(/\s*\([^)]*\)/g, '').trim()
    // «Koper / Capodistria»: two languages and no Italian name of its own.
    return v && !v.includes(' / ') ? v : undefined
  }
  const district = a.suburb ?? a.quarter
  const parts: [string | undefined, PlaceKind][] = [
    [a.village, 'village'],
    [a.hamlet, 'hamlet'],
    [a.city ? district : undefined, 'district'],
    [a.town, 'town'],
    [a.city, 'city'],
    [district, 'district'],
    [a.municipality, 'municipality'],
  ]
  const out: { name: string; kind: PlaceKind }[] = []
  for (const [x, kind] of parts) {
    const name = clean(x)
    if (name && !out.some((o) => o.name === name)) out.push({ name, kind })
  }
  return out
}

/** A place round the start: how far (m) and how much higher than the start (m). */
export interface NearPlace {
  name: string
  kind: PlaceKind
  distance: number
  rise: number
}

/** How much nearer (as a share of the distance) a place must be to be named instead of a better known one. */
const KIND_WEIGHT: Record<PlaceKind, number> = { city: 0.5, town: 0.5, municipality: 0.8, village: 0.8, district: 1, hamlet: 1 }
/** A rise this small (m) is still the shore. */
const SHORE_RISE = 20
/** Climbing this much (m) counts as a kilometre further away. */
const RISE_PER_KM = 100

/** The place to name: the nearest, a better known one a little further, never one up the hill if there is another. */
export function pickPlace(places: NearPlace[]): string | null {
  let best: string | null = null
  let lowest = Infinity
  for (const p of places) {
    const cost = (p.distance / 1000) * KIND_WEIGHT[p.kind] + Math.max(0, p.rise - SHORE_RISE) / RISE_PER_KM
    if (cost < lowest) {
      lowest = cost
      best = p.name
    }
  }
  return best
}

let db: UseStore | null = null
const store = () => (db ??= createStore('foillog-places', 'names'))

const known = new Map<string, string | null>()
const asking = new Map<string, Promise<void>>()
const failed = new Map<string, number>()
let queue: Promise<unknown> = Promise.resolve()
let lastAsked = 0

const cellOf = (lat: number, lon: number) => [Math.round(lat / CELL), Math.round(lon / CELL)] as const
const keyOf = (lat: number, lon: number) => `${VERSION}:${cellOf(lat, lon).join(',')}`

/** One question to OpenStreetMap at a time, a second apart. */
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

/** JSON from a service; undefined when it could not be asked. */
async function getJson<T>(url: string): Promise<T | undefined> {
  const res = await fetch(url).catch(() => null)
  if (!res?.ok) return undefined
  return ((await res.json().catch(() => undefined)) as T | undefined) ?? undefined
}

const OSM = 'https://nominatim.openstreetmap.org'

/** The address of the street nearest the point (null if none); undefined when it could not be asked. */
async function addressAt(lat: number, lon: number): Promise<PlaceAddress | null | undefined> {
  for (const zoom of [17, 14]) {
    const d = await inTurn(() =>
      getJson<{ error?: string; lat?: string; lon?: string; address?: PlaceAddress }>(
        `${OSM}/reverse?format=jsonv2&zoom=${zoom}&accept-language=it&lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`,
      ),
    )
    if (d === undefined) return undefined
    if (d.error || d.lat == null || d.lon == null) continue
    return haversine(lat, lon, Number(d.lat), Number(d.lon)) > MAX_DISTANCE ? null : (d.address ?? {})
  }
  return null
}

/** Which kinds of result in a search stand for a kind of place in an address. */
const SAME_KIND: Record<PlaceKind, string[]> = {
  village: ['village'],
  hamlet: ['hamlet'],
  district: ['suburb', 'quarter', 'neighbourhood'],
  town: ['town'],
  city: ['city'],
  municipality: ['municipality'],
}

/** Places already found, by name, kind and area: the next sessions from the same beach need not ask again. */
const located = new Map<string, [number, number] | null>()

/** Where the place of that name round the point is (null if not found); undefined when it could not be asked. */
async function locate(name: string, kind: PlaceKind, lat: number, lon: number): Promise<[number, number] | null | undefined> {
  const key = `${name}|${kind}|${Math.round(lat / AROUND)},${Math.round(lon / AROUND)}`
  if (located.has(key)) return located.get(key)
  const box = [lon - AROUND, lat + AROUND, lon + AROUND, lat - AROUND].map((v) => v.toFixed(4)).join(',')
  const q = new URLSearchParams({ format: 'jsonv2', q: name, featureType: 'settlement', viewbox: box, bounded: '1', limit: '5', 'accept-language': 'it' })
  const d = await inTurn(() => getJson<{ lat: string; lon: string; addresstype?: string }[]>(`${OSM}/search?${q}`))
  if (d === undefined) return undefined
  const pick = Array.isArray(d) ? (d.find((x) => SAME_KIND[kind].includes(x.addresstype ?? '')) ?? d[0]) : undefined
  const at: [number, number] | null = pick ? [Number(pick.lat), Number(pick.lon)] : null
  located.set(key, at)
  return at
}

/** The heights of the points (m), from Open-Meteo; undefined when they could not be asked. */
async function heights(points: [number, number][]): Promise<number[] | undefined> {
  const la = points.map((p) => p[0].toFixed(4)).join(',')
  const lo = points.map((p) => p[1].toFixed(4)).join(',')
  const d = await getJson<{ elevation?: number[] }>(`https://api.open-meteo.com/v1/elevation?latitude=${la}&longitude=${lo}`)
  const h = d?.elevation
  return Array.isArray(h) && h.length === points.length ? h.map((x) => (Number.isFinite(x) ? x : 0)) : undefined
}

/** The name for the point, null if none; undefined when it could not be asked. */
export async function placeAt(lat: number, lon: number): Promise<string | null | undefined> {
  const address = await addressAt(lat, lon)
  if (address == null) return address
  const names = placeNames(address)
  if (!names.length) return null
  const where: ([number, number] | null)[] = []
  for (const { name, kind } of names) {
    const w = await locate(name, kind, lat, lon)
    if (w === undefined) return undefined
    where.push(w)
  }
  const found = names.map((n, k) => ({ ...n, at: where[k] })).filter((n): n is typeof n & { at: [number, number] } => n.at != null)
  // None of them on the map: the first, as the address gives them.
  if (!found.length) return names[0].name
  const h = await heights([[lat, lon], ...found.map((n) => n.at)])
  if (!h) return undefined
  return pickPlace(found.map((n, k) => ({ name: n.name, kind: n.kind, distance: haversine(lat, lon, n.at[0], n.at[1]), rise: h[k + 1] - h[0] })))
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
    const name = await placeAt(y * CELL, x * CELL)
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
