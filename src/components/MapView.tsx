import { GeoJSONSource, LngLatBounds, Map as MapLibreMap, Marker, MercatorCoordinate, setWorkerUrl, type IControl, type StyleSpecification } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import type { Feature, FeatureCollection } from 'geojson'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { indexAtTime } from '../lib/analysis/series'
import { windAtTime } from '../lib/analysis/windShift'
import { alpha, mix } from '../lib/charts'
import { EARTH_RADIUS, RAD } from '../lib/geo'
import { placeLabels, spotBox, type Box } from '../lib/labelPlace'
import type { BoardRow, Tone } from '../lib/liveMetrics'
import { gapChange, leadOnScreen, raceOrder, type Pt, type RacePoint } from '../lib/race'
import { useSettings, type Settings } from '../lib/settings'
import { isCoarsePointer, useTheme, type ThemeColors } from '../lib/theme'
import type { Maneuver, Track, WindCurve } from '../lib/types'
import { compass, fmtNum } from '../lib/units'
import { Segmented } from './ui'

// MapLibre 6 looks for its worker next to its own module, which no longer exists once bundled.
setWorkerUrl(workerUrl)

/**
 * Satellite pictures: Esri World Imagery, free with its credit for a project like this one (no fee, no
 * adverts, well under a million tiles a month).
 */
const SATELLITE: StyleSpecification = {
  version: 8,
  sources: {
    satellite: {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 19,
      attribution: 'Immagini © Esri, Maxar, Earthstar Geographics e la comunità GIS',
    },
  },
  layers: [{ id: 'satellite', type: 'raster', source: 'satellite' }],
}

const STYLES = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
  satellite: SATELLITE,
}
type StyleKey = keyof typeof STYLES
const styleKey = (dark: boolean, satellite: boolean): StyleKey => (satellite ? 'satellite' : dark ? 'dark' : 'light')

const ICON = (paths: string) =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`
const ICONS = {
  layers: ICON('<path d="M12 3 3 8l9 5 9-5-9-5Z"/><path d="m3 13 9 5 9-5"/>'),
  expand: ICON('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  shrink: ICON('<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>'),
  // Compass needle, its north half filled: turned with the map, it points where north is.
  north: ICON('<path d="M12 2.5 15.8 12H8.2Z" fill="currentColor"/><path d="M8.2 12h7.6L12 21.5Z"/>'),
}

/** Buttons of our own among the map's controls, under the zoom: they keep its look and place. */
class MapButtons implements IControl {
  private box = document.createElement('div')
  private buttons = new Map<string, HTMLButtonElement>()
  constructor() {
    this.box.className = 'maplibregl-ctrl maplibregl-ctrl-group'
  }
  add(id: string, onClick: () => void) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'fl-btn'
    b.addEventListener('click', onClick)
    this.box.appendChild(b)
    this.buttons.set(id, b)
  }
  set(id: string, label: string, icon: keyof typeof ICONS, pressed?: boolean) {
    const b = this.buttons.get(id)
    if (!b) return
    b.title = label
    b.setAttribute('aria-label', label)
    if (pressed != null) b.setAttribute('aria-pressed', String(pressed))
    b.innerHTML = ICONS[icon]
  }
  /** Turns a button's icon (degrees, clockwise). */
  turn(id: string, deg: number) {
    const svg = this.buttons.get(id)?.firstElementChild as SVGElement | null | undefined
    if (svg) svg.style.transform = deg ? `rotate(${deg}deg)` : ''
  }
  /** Shows or hides the whole group. */
  show(visible: boolean) {
    this.box.style.display = visible ? '' : 'none'
  }
  onAdd() {
    return this.box
  }
  onRemove() {
    this.box.remove()
  }
}

export interface MapTrack {
  id: string
  track: Track
  foil?: Uint8Array | null
  /** Solid colour (comparisons). Without it the line is coloured by speed. */
  color?: string
  label?: string
  /** Added to the track's own time to put it on the shared clock. */
  offset?: number
}

interface Props {
  tracks: MapTrack[]
  /** Shared-clock time of the replay or hover position. */
  cursor?: number | null
  /** Shared-clock time range to highlight. */
  range?: [number, number] | null
  /** Index ranges on the first track to pick out (the best legs), the rest dimmed; a range wins over them. */
  segments?: [number, number][] | null
  maneuvers?: Maneuver[]
  /** Falls or rests outside manoeuvres: index of the stop on the first track. */
  stops?: number[]
  selectedManeuver?: number | null
  onManeuverClick?: (k: number) => void
  /** Point labelled on the map (e.g. top speed): index into the first track. */
  pin?: { i: number; text: string } | null
  /** Direction the wind blows from: shown in a corner box and as faint arrows on the water. */
  windDir?: number | null
  /** How the wind turned (on the replay's clock): the box and the arrows follow it while replaying. */
  windCurve?: WindCurve | null
  /** Riders whose winds differ (sessions on different days): one arrow each in the box, none on the water. */
  windByRider?: { dir: number; color: string; label: string }[]
  /** Speed range (m/s) mapped onto the colour ramp. */
  speedDomain?: [number, number]
  legend?: { min: string; max: string; unit: string }
  /**
   * 'full' keeps every track (with several riders, thin and faint while replaying), 'tail' shows only
   * the trail each rider leaves behind, which fades out after `tailSeconds`.
   */
  trail?: 'full' | 'tail'
  tailSeconds?: number
  /** Panel drawn over the map (live numbers). */
  overlay?: ReactNode
  /** One rider: the numbers written beside the board at point i of the track. */
  boardInfo?: (i: number) => BoardRow[]
  /**
   * Several riders: a tap on a board writes its numbers beside it, a second tap takes them away. Given
   * the boards tapped (the track's id and its point), their numbers, the best of each row and the worst marked.
   */
  compareInfo?: (picked: { id: string; i: number }[]) => BoardRow[][]
  /** Over the whole screen: one finger moves the map, as there is no page to scroll past. */
  fullscreen?: boolean
  /** With it, a button on the map goes in and out of the whole screen. */
  onFullscreen?: () => void
  /** Height (px) covered at the bottom by a panel over the map: the tracks are fitted above it, the credits moved up. */
  bottomInset?: number
  className?: string
}

/** Paint objects with expressions built at runtime; MapLibre's static paint types cannot follow them. */
const paint = (p: Record<string, unknown>) => p as never
type FC = FeatureCollection

const empty: FC = { type: 'FeatureCollection', features: [] }

/**
 * Splits a track into line pieces of near-constant speed (for the colour ramp) and foil state.
 * Solid-colour tracks split only on foil state: every joint between pieces shows as a brighter bead
 * once the line is see-through.
 */
/** The whole track of one rider with nothing picked on it: a little see-through, so that it does not crowd the map. */
const WHOLE_OPACITY = 0.7

function lineFeatures(tr: Track, foil: Uint8Array | null | undefined, i0: number, i1: number, domain: [number, number], bySpeed = true): FC {
  const features: Feature[] = []
  const step = Math.max(1, Math.ceil((i1 - i0 + 1) / 9000))
  let coords: [number, number][] = []
  let sum = 0
  let cnt = 0
  let bucket = -1
  let f = -1
  const close = () => {
    if (coords.length >= 2) {
      features.push({ type: 'Feature', properties: { v: sum / cnt, f }, geometry: { type: 'LineString', coordinates: coords } })
    }
  }
  let prev = i0
  for (let i = i0; i <= i1; i = i === i1 ? i1 + 1 : Math.min(i + step, i1)) {
    let gap = false
    for (let k = prev + 1; k <= i; k++) if (tr.gap[k]) gap = true
    prev = i
    const v = tr.spd[i]
    const fl = foil ? foil[i] : 1
    const b = bySpeed ? Math.round(((v - domain[0]) / (domain[1] - domain[0] || 1)) * 14) : 0
    const p: [number, number] = [tr.lon[i], tr.lat[i]]
    if (gap) {
      close()
      coords = [p]
      sum = v
      cnt = 1
    } else if (coords.length > 0 && (b !== bucket || fl !== f)) {
      coords.push(p)
      close()
      coords = [p]
      sum = v
      cnt = 1
    } else {
      coords.push(p)
      sum += v
      cnt++
    }
    bucket = b
    f = fl
  }
  close()
  return { type: 'FeatureCollection', features }
}

function positionAt(tr: Track, t: number): [number, number] | null {
  const n = tr.t.length
  if (t < tr.t[0] || t > tr.t[n - 1]) return null
  const i = indexAtTime(tr.t, t)
  if (i >= n - 1) return [tr.lon[n - 1], tr.lat[n - 1]]
  if (tr.gap[i + 1]) return [tr.lon[i], tr.lat[i]]
  const f = (t - tr.t[i]) / (tr.t[i + 1] - tr.t[i])
  return [tr.lon[i] + (tr.lon[i + 1] - tr.lon[i]) * f, tr.lat[i] + (tr.lat[i + 1] - tr.lat[i]) * f]
}

/** How far back (ms) the riders' last stretch goes, to tell whether they beat or run. */
const RACE_LOOKBACK_MS = 30_000
/** How far back (ms) a gap is compared with, to tell whether it is closing or opening. */
const TREND_MS = 10_000
/** Smaller changes of a gap over that time (m) show no arrow: the riders hold their places. */
const TREND_M = 2

/** Data-driven colour expression; typed `never` because MapLibre's static types cannot describe it. */
function speedColor(c: ThemeColors, d: [number, number]): never {
  const stops = c.speed.flatMap((col, k) => [d[0] + ((d[1] - d[0]) * k) / (c.speed.length - 1), col])
  return ['interpolate', ['linear'], ['get', 'v'], ...stops] as never
}

/** Wind arrow drawn on the water: a streak fading in from upwind, head where the wind blows. */
function windArrowImage(color: string): ImageData {
  const r = 2
  const canvas = document.createElement('canvas')
  canvas.width = 16 * r
  canvas.height = 36 * r
  const ctx = canvas.getContext('2d')!
  ctx.scale(r, r)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 1.6
  const fade = ctx.createLinearGradient(0, 2, 0, 33)
  fade.addColorStop(0, alpha(color, 0))
  fade.addColorStop(1, alpha(color, 1))
  ctx.strokeStyle = fade
  ctx.beginPath()
  ctx.moveTo(8, 2)
  ctx.lineTo(8, 33)
  ctx.stroke()
  ctx.strokeStyle = color
  ctx.beginPath()
  ctx.moveTo(3.5, 27.5)
  ctx.lineTo(8, 33)
  ctx.lineTo(12.5, 27.5)
  ctx.stroke()
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

const WIND_LEVELS = 4
/** Screen gap (px) between wind arrows: finer grid levels appear as the map zooms in. */
const WIND_GAP_PX = 110

/**
 * Points for the wind arrows: a grid over the sailing area, about three arrows across at the coarsest
 * level. Each point carries `z`, the zoom from which its level is spaced at least WIND_GAP_PX apart.
 */
function windGrid(b: LngLatBounds): FC {
  if (b.isEmpty()) return empty
  const sw = b.getSouthWest()
  const ne = b.getNorthEast()
  const lat0 = (sw.lat + ne.lat) / 2
  const lon0 = (sw.lng + ne.lng) / 2
  const ky = EARTH_RADIUS * RAD
  const kx = Math.cos(lat0 * RAD) * ky
  const halfW = ((ne.lng - sw.lng) * kx) / 2
  const halfH = ((ne.lat - sw.lat) * ky) / 2
  const coarse = (Math.max(halfW, halfH, 150) * 2) / 3
  const top = 2 ** (WIND_LEVELS - 1)
  const fine = coarse / top
  // As far as the corners on every side, so that a map turned to the wind is covered too.
  const nx = Math.ceil((Math.hypot(halfW, halfH) + coarse / 2) / fine)
  const ny = nx
  // Metres per pixel at zoom 0 (MapLibre's world is 512 px wide) at this latitude.
  const mpp0 = (360 * kx) / 512
  const features: Feature[] = []
  for (let i = -nx; i <= nx; i++) {
    for (let j = -ny; j <= ny; j++) {
      let step = top
      while (step > 1 && (i % step !== 0 || j % step !== 0)) step /= 2
      const z = step === top ? 0 : Math.log2((mpp0 * WIND_GAP_PX) / (fine * step))
      features.push({ type: 'Feature', properties: { z }, geometry: { type: 'Point', coordinates: [lon0 + (i * fine) / kx, lat0 + (j * fine) / ky] } })
    }
  }
  return { type: 'FeatureCollection', features }
}

type Padding = { top: number; right: number; bottom: number; left: number }

/** Points along the tracks, every tenth, in MapLibre's world units (x east, y south). */
function outlineOf(tracks: MapTrack[]): [number, number][] {
  const pts: [number, number][] = []
  for (const { track } of tracks) {
    for (let i = 0; i < track.t.length; i += 10) {
      const m = MercatorCoordinate.fromLngLat([track.lon[i], track.lat[i]])
      pts.push([m.x, m.y])
    }
  }
  return pts
}

/**
 * Fits the tracks to the map turned to `bearing` (the compass direction at the top). fitBounds would fit
 * the north-up box around them, turned, and so stay too far out: here their own extent across and along
 * the turned screen is fitted.
 */
function fitTurned(map: MapLibreMap, pts: [number, number][], bearing: number, pad: Padding, animate: boolean) {
  if (!pts.length) return
  const cos = Math.cos(bearing * RAD)
  const sin = Math.sin(bearing * RAD)
  let x0 = Infinity
  let x1 = -Infinity
  let y0 = Infinity
  let y1 = -Infinity
  for (const [x, y] of pts) {
    const sx = x * cos + y * sin
    const sy = y * cos - x * sin
    x0 = Math.min(x0, sx)
    x1 = Math.max(x1, sx)
    y0 = Math.min(y0, sy)
    y1 = Math.max(y1, sy)
  }
  const box = map.getContainer()
  const w = Math.max(1, box.clientWidth - pad.left - pad.right)
  const h = Math.max(1, box.clientHeight - pad.top - pad.bottom)
  const fit = Math.min(w / Math.max(x1 - x0, 1e-9), h / Math.max(y1 - y0, 1e-9))
  // MapLibre's world is 512 px wide at zoom 0.
  const zoom = Math.min(map.getMaxZoom(), Math.log2(fit / 512))
  const px = 512 * 2 ** zoom
  // The middle of the tracks goes to the middle of the room left by the padding.
  const cx = (x0 + x1) / 2 - (pad.left - pad.right) / 2 / px
  const cy = (y0 + y1) / 2 - (pad.top - pad.bottom) / 2 / px
  const center = new MercatorCoordinate(cx * cos - cy * sin, cx * sin + cy * cos).toLngLat()
  if (animate) map.easeTo({ center, zoom, bearing, duration: 450 })
  else map.jumpTo({ center, zoom, bearing })
}

/** The basemap wears the app's colours: its water is the page, so that it melts into it, its land one step up. */
function paintBasemap(map: MapLibreMap, c: ThemeColors) {
  for (const { id, type } of map.getStyle()?.layers ?? []) {
    if (id.startsWith('fl-')) continue
    if (type === 'background') map.setPaintProperty(id, 'background-color', c.land)
    else if (type === 'fill' && id === 'water') map.setPaintProperty(id, 'fill-color', c.water)
    else if (type === 'line' && id === 'waterway') map.setPaintProperty(id, 'line-color', c.water)
    else if (type === 'fill' && /^(landcover|landuse|park)/.test(id)) map.setPaintProperty(id, 'fill-color', c.land)
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg'
/** Board seen from above, nose up: rotated to the course while replaying. */
const BOARD_PATH = 'M0 -14 C3.6 -9 5 -2 4.8 6 C4.7 10 4 13 3 14 L-3 14 C-4 13 -4.7 10 -4.8 6 C-5 -2 -3.6 -9 0 -14 Z'
/** From the middle of the board drawn to its bow (px). */
const NOSE = 14

interface Boat {
  marker: Marker
  hull: SVGSVGElement
  /** Beside the board: the rider's name (several riders) or the chosen numbers (one rider). */
  pill: HTMLElement | null
  /** Several riders compared: the board and its name can be tapped for the numbers. */
  hit: HTMLButtonElement | null
  /** Where the label sits round the board (see labelPlace). */
  spot: number
  /** Behind the leader: the metres, written beside the dashed line to the leader's line, and the arrow
   * that says whether they grow or shrink. */
  gap: HTMLElement | null
  /** That dashed line on the screen, from the leader's line to this board's bow; null when there is none. */
  line: { from: Pt; to: Pt } | null
  /** Last course (deg) the board was turned to: turned again when the map turns. */
  heading: number | null
}

/** Beside the board: a name, or a box of numbers, moved round it by `arrange`. */
const pillCss = (kind: 'name' | 'numbers', c: ThemeColors, tappable: boolean) =>
  `position:absolute;left:0;top:0;white-space:nowrap;color:${c.ink};font-family:"Barlow Condensed",system-ui,sans-serif;font-weight:600;` +
  (kind === 'name'
    ? `font-size:14px;background:${c.surface};border-radius:999px;padding:2px 8px;`
    : `display:grid;grid-template-columns:auto auto;column-gap:5px;font-size:14px;line-height:1.1;background:${alpha(c.surface, 0.92)};border-radius:7px;padding:2px 6px 3px;box-shadow:0 1px 3px rgba(0,0,0,.3);`) +
  (tappable ? 'pointer-events:auto;cursor:pointer;-webkit-tap-highlight-color:transparent;' : '')

/** The metres behind the leader, quiet beside the dashed line: plain ink, half see-through, a halo over the tracks. */
const gapCss = (c: ThemeColors) =>
  `position:absolute;left:0;top:0;white-space:nowrap;pointer-events:none;color:${c.ink};opacity:.7;font:600 14px "Barlow Condensed",system-ui,sans-serif;font-variant-numeric:tabular-nums;text-shadow:0 0 2px ${c.surface},0 0 4px ${c.surface};`

/** A best value in green, a worst in red, the rest in the usual ink. */
const toneColor = (tone: Tone | undefined, c: ThemeColors) => (tone === 'best' ? c.goodText : tone === 'worst' ? c.criticalText : '')

/** Calls `fn` on a tap or a click, but not when a drag of the map that started there ends. */
function onTap(node: HTMLElement, fn: () => void) {
  let at: [number, number] | null = null
  node.addEventListener('pointerdown', (e) => (at = [e.clientX, e.clientY]))
  node.addEventListener('click', (e) => {
    const moved = at != null && Math.hypot(e.clientX - at[0], e.clientY - at[1]) > 6
    at = null
    if (!moved) fn()
  })
}

function boatEl(
  color: string,
  label: string | undefined,
  c: ThemeColors,
  numbers = false,
  tap?: () => void,
): { el: HTMLElement; hull: SVGSVGElement; pill: HTMLElement | null; hit: HTMLButtonElement | null } {
  const el = document.createElement('div')
  el.style.cssText = 'position:relative;width:0;height:0;pointer-events:none;'
  const hull = document.createElementNS(SVG_NS, 'svg')
  hull.setAttribute('viewBox', '-8 -16 16 32')
  hull.setAttribute('width', '16')
  hull.setAttribute('height', '32')
  hull.style.cssText = 'position:absolute;left:-8px;top:-16px;overflow:visible;transform-origin:8px 16px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45));'
  const path = document.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', BOARD_PATH)
  path.setAttribute('fill', color)
  path.setAttribute('stroke', c.surface)
  path.setAttribute('stroke-width', '2')
  path.setAttribute('paint-order', 'stroke')
  hull.appendChild(path)
  el.appendChild(hull)
  let pill: HTMLElement | null = null
  let hit: HTMLButtonElement | null = null
  if (label) {
    pill = document.createElement('div')
    pill.textContent = label
    pill.dataset.kind = 'name'
    pill.style.cssText = pillCss('name', c, !!tap)
    el.appendChild(pill)
    if (tap) {
      // A finger's width around the board.
      hit = document.createElement('button')
      hit.type = 'button'
      hit.setAttribute('aria-label', `Numeri di ${label}`)
      hit.setAttribute('aria-pressed', 'false')
      hit.style.cssText = 'position:absolute;left:-20px;top:-20px;width:40px;height:40px;border:0;border-radius:50%;padding:0;background:transparent;pointer-events:auto;cursor:pointer;-webkit-tap-highlight-color:transparent;'
      onTap(hit, tap)
      onTap(pill, tap)
      el.appendChild(hit)
    }
  } else if (numbers) {
    pill = document.createElement('div')
    pill.style.cssText = pillCss('numbers', c, false)
    el.appendChild(pill)
  }
  return { el, hull, pill, hit }
}

/**
 * Writes the numbers beside the board, a label and a value a row, under the rider's name when several
 * are compared, the best values in green and the worst in red. The rows are rebuilt only when the
 * choice changes.
 */
function fillNumbers(pill: HTMLElement, rows: BoardRow[], c: ThemeColors, head?: { name: string; color: string }) {
  pill.style.display = rows.length || head ? 'grid' : 'none'
  const key = [head?.name ?? '', ...rows.map((r) => r.label)].join('|')
  if (pill.dataset.key !== key) {
    pill.dataset.key = key
    const top: HTMLElement[] = []
    if (head) {
      const line = document.createElement('span')
      line.style.cssText = 'grid-column:1/-1;display:flex;align-items:center;gap:4px;font-size:13px;'
      const mark = document.createElement('span')
      mark.style.cssText = `width:10px;height:3px;flex:none;border-radius:2px;background:${head.color};`
      line.append(mark, head.name)
      top.push(line)
    }
    pill.replaceChildren(
      ...top,
      ...rows.flatMap((r) => {
        const label = document.createElement('span')
        label.textContent = r.label
        label.style.cssText = `color:${c.ink2};font-size:11.5px;font-weight:500;align-self:center;`
        // Wide enough for most values, so that the box does not jump as the digits change.
        const value = document.createElement('span')
        value.style.cssText = 'min-width:2.6em;text-align:right;font-variant-numeric:tabular-nums;'
        return [label, value]
      }),
    )
  }
  const first = head ? 1 : 0
  rows.forEach((r, k) => {
    const value = pill.children[first + 2 * k + 1] as HTMLElement
    value.textContent = r.value
    value.style.color = toneColor(r.tone, c)
  })
}

/** Several riders: the name beside the board, or once tapped the name over the chosen numbers. */
function fillBoat(b: Boat, name: string, color: string, rows: BoardRow[] | null, c: ThemeColors) {
  const pill = b.pill!
  const kind = rows ? 'numbers' : 'name'
  if (pill.dataset.kind !== kind) {
    pill.dataset.kind = kind
    delete pill.dataset.key
    pill.style.cssText = pillCss(kind, c, !!b.hit)
    pill.textContent = rows ? '' : name
  }
  if (rows) fillNumbers(pill, rows, c, { name, color })
  b.hit?.setAttribute('aria-pressed', String(!!rows))
}

/** Boards tapped under one wind: the leader, and each of the others with its colour (track indexes). */
interface Race {
  wind: number
  leader: number
  others: { k: number; color: string }[]
}

/** The board's bow on the screen: ahead of its middle along its course, as drawn. */
function bowOf(map: MapLibreMap, b: Boat): Pt {
  const p = map.project(b.marker.getLngLat())
  if (b.heading == null) return { x: p.x, y: p.y }
  const h = (b.heading - map.getBearing()) * RAD
  return { x: p.x + NOSE * Math.sin(h), y: p.y - NOSE * Math.cos(h) }
}

/**
 * Over the map, as the boards are: the leader's line across the screen through the leader's bow, square
 * to the wind, faint and neutral; and from every other board's bow a dashed line to it along the wind, in
 * the rider's colour, starting on the line so that its dashes touch it.
 */
function drawRace(map: MapLibreMap, svg: SVGSVGElement, boats: (Boat | null)[], race: Race | null, c: ThemeColors) {
  for (const b of boats) if (b) b.line = null
  const ks = race ? [race.leader, ...race.others.map((o) => o.k)] : []
  if (!race || ks.some((k) => !boats[k])) {
    svg.style.display = 'none'
    return
  }
  const bows = ks.map((k) => bowOf(map, boats[k]!))
  const { along, feet } = leadOnScreen(bows, 0, race.wind - map.getBearing())
  while (svg.childElementCount < ks.length) svg.appendChild(document.createElementNS(SVG_NS, 'line'))
  while (svg.childElementCount > ks.length) svg.lastElementChild!.remove()
  const lines = [...svg.children] as SVGLineElement[]
  const set = (el: SVGLineElement, a: Pt, b: Pt, look: Record<string, string>) => {
    const at = { x1: a.x, y1: a.y, x2: b.x, y2: b.y }
    for (const [k, v] of Object.entries(at)) el.setAttribute(k, v.toFixed(1))
    for (const [k, v] of Object.entries(look)) el.setAttribute(k, v)
  }
  // Far enough to cross the whole screen.
  const far = 5000
  const lead = bows[0]
  set(lines[0], { x: lead.x - along.x * far, y: lead.y - along.y * far }, { x: lead.x + along.x * far, y: lead.y + along.y * far }, {
    stroke: c.ink,
    'stroke-opacity': '0.4',
    'stroke-width': '1.5',
    'stroke-dasharray': 'none',
  })
  race.others.forEach((o, j) => {
    const from = feet[j + 1]
    const to = bows[j + 1]
    set(lines[j + 1], from, to, { stroke: o.color, 'stroke-opacity': '0.8', 'stroke-width': '1.75', 'stroke-dasharray': '4 3' })
    boats[o.k]!.line = { from, to }
  })
  svg.style.display = ''
}

/** Where an element is inside the map's box. */
function boxIn(el: Element, origin: DOMRect): Box {
  const r = el.getBoundingClientRect()
  return { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height }
}

/**
 * The metres behind the leader beside the middle of the dashed line, on its right on the screen (above
 * it when it lies flat). Returns where they went, for the other labels to keep clear of.
 */
function placeGaps(map: MapLibreMap, boats: (Boat | null)[]): Box[] {
  return boats.flatMap((b) => {
    if (!b?.gap || !b.line) return []
    const at = map.project(b.marker.getLngLat())
    const { from: foot, to: bow } = b.line
    const dx = bow.x - foot.x
    const dy = bow.y - foot.y
    const len = Math.hypot(dx, dy) || 1
    let nx = -dy / len
    let ny = dx / len
    if (Math.abs(nx) < 0.3 ? ny > 0 : nx < 0) {
      nx = -nx
      ny = -ny
    }
    const w = b.gap.offsetWidth
    const h = b.gap.offsetHeight
    const r = 5 + (Math.abs(nx) * w) / 2 + (Math.abs(ny) * h) / 2
    const x = (foot.x + bow.x) / 2 + nx * r - w / 2
    const y = (foot.y + bow.y) / 2 + ny * r - h / 2
    // Written from the board's own point, which carries it.
    b.gap.style.left = `${Math.round(x - at.x)}px`
    b.gap.style.top = `${Math.round(y - at.y)}px`
    return [{ x, y, w, h }]
  })
}

/**
 * Each label round its board, so that labels cover neither each other nor the other boards, and stay
 * on the map, clear of the panels and buttons over it, of the panel over its bottom and of the metres
 * written beside the dashed lines.
 */
function arrange(map: MapLibreMap, boats: (Boat | null)[], bottom: number) {
  const box = map.getContainer()
  const origin = box.getBoundingClientRect()
  const frame: Box = { x: 0, y: 0, w: box.clientWidth, h: box.clientHeight - bottom }
  const panels = [...(box.parentElement?.querySelectorAll('.map-corner, .maplibregl-ctrl-top-right, .maplibregl-ctrl-bottom-right') ?? [])]
  const keepOut = panels.map((el) => boxIn(el, origin)).filter((b) => b.w > 0 && b.h > 0)
  const gaps = placeGaps(map, boats)
  const placed = boats.flatMap((b) => {
    if (!b?.pill || b.pill.style.display === 'none') return []
    const p = map.project(b.marker.getLngLat())
    return [{ b, label: { x: p.x, y: p.y, w: b.pill.offsetWidth, h: b.pill.offsetHeight, spot: b.spot } }]
  })
  const spots = placeLabels(
    placed.map((x) => x.label),
    frame,
    keepOut,
    16,
    gaps,
  )
  placed.forEach(({ b, label }, k) => {
    b.spot = spots[k]
    const at = spotBox(label, spots[k], 16)
    b.pill!.style.left = `${Math.round(at.x - label.x)}px`
    b.pill!.style.top = `${Math.round(at.y - label.y)}px`
  })
}

function MapViewImpl(props: Props) {
  const { tracks, cursor, range, segments, maneuvers, stops, selectedManeuver, onManeuverClick, pin, windDir, windCurve, windByRider, legend, boardInfo, compareInfo, fullscreen, className } =
    props
  // The wind at the moment replayed, to the degree: the map itself stays turned to the session's.
  const windNow = windDir != null && windCurve && cursor != null ? Math.round(windAtTime(windDir, windCurve, cursor)) : (windDir ?? null)
  const trail = props.trail ?? 'full'
  const tailMs = (props.tailSeconds ?? 60) * 1000
  const multi = tracks.length > 1
  const replaying = cursor != null
  const picked = !!range || !!segments?.length
  // Only the trail, while the replay runs: nothing else on the water.
  const tailAlone = trail === 'tail' && replaying && !picked
  // Only the trail or the stretch picked (a manoeuvre, the best legs): no whole track, no dots.
  const bare = trail === 'tail' && (replaying || picked)
  const { dark, colors } = useTheme()
  const { settings, update } = useSettings()
  const satellite = settings.basemap === 'satellite'
  // With one wind it can come from the top, in the page as over the whole screen: the map turned to where it blows from.
  const canTurn = windDir != null
  const windUp = settings.mapUp === 'wind'
  const bearing = canTurn && windUp ? Math.round(windDir!) % 360 : 0
  const bearingRef = useRef(bearing)
  bearingRef.current = bearing
  const toggleUp = useRef(() => {})
  toggleUp.current = () => update({ mapUp: windUp ? 'north' : 'wind' })
  const northCtl = useRef<MapButtons | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const [styleGen, setStyleGen] = useState(0)
  /** False while a style is loading: sources and layers cannot be touched then. */
  const styleReady = useRef(false)
  const shownStyle = useRef(styleKey(dark, satellite))
  const clickRef = useRef(onManeuverClick)
  clickRef.current = onManeuverClick
  const buttons = useRef<MapButtons | null>(null)
  // The map's buttons are made once: they call whatever is current.
  const toggleSatellite = useRef(() => {})
  toggleSatellite.current = () => update({ basemap: satellite ? 'map' : 'satellite' })
  const fullRef = useRef(props.onFullscreen)
  fullRef.current = props.onFullscreen
  const inset = useRef(0)
  inset.current = props.bottomInset ?? 0
  /** Room around the tracks when they are fitted to the map, above any panel over its bottom. */
  const fitPadding = () => ({ top: 36, right: 36, left: 36, bottom: 36 + inset.current })
  const cursorMarkers = useRef<(Boat | null)[]>([])
  const pinMarker = useRef<Marker | null>(null)
  // Several riders: the boards tapped, by track id, in the order they were tapped.
  const [tapped, setTapped] = useState<string[]>([])
  const pick = useRef((id: string) => setTapped((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])))
  /** Boards tapped under one wind: who leads, drawn over the map by `drawRace`. */
  const race = useRef<Race | null>(null)
  const raceSvg = useRef<SVGSVGElement | null>(null)
  /** The labels placed again round their boards: when the replay moves, and when the map does. */
  const arrangeNow = useRef(() => {})
  /** The leader's line and the dashed lines drawn again, in step with the boards as the map moves. */
  const drawNow = useRef(() => {})
  useEffect(() => {
    arrangeNow.current = () => {
      const map = mapRef.current
      if (map && (multi || boardInfo)) arrange(map, cursorMarkers.current, inset.current)
    }
    drawNow.current = () => {
      const map = mapRef.current
      if (map && raceSvg.current) drawRace(map, raceSvg.current, cursorMarkers.current, race.current, colors)
    }
  })
  /** The panel over the map grows or shrinks (the riders' numbers folded away): the labels move again. */
  const watchPanel = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const seen = new ResizeObserver(() => arrangeNow.current())
    seen.observe(el)
    return () => seen.disconnect()
  }, [])

  const domain = useMemo<[number, number]>(() => {
    if (props.speedDomain) return props.speedDomain
    const t = tracks[0]?.track
    if (!t) return [0, 10]
    const s = Array.from(t.spd).filter((v) => v > 1).sort((a, b) => a - b)
    return s.length ? [s[Math.floor(s.length * 0.05)], s[Math.floor(s.length * 0.98)]] : [0, 10]
  }, [props.speedDomain, tracks])

  const bounds = useMemo(() => {
    const b = new LngLatBounds()
    for (const { track } of tracks) for (let i = 0; i < track.t.length; i += 10) b.extend([track.lon[i], track.lat[i]])
    return b
  }, [tracks])
  const outline = useMemo(() => outlineOf(tracks), [tracks])
  /** The tracks fitted to the map, turned as it is meant to be. */
  const fit = (animate = false) => {
    const map = mapRef.current
    if (map) fitTurned(map, outline, bearingRef.current, fitPadding(), animate)
  }

  // Create the map once.
  useEffect(() => {
    const coarse = isCoarsePointer()
    const map = new MapLibreMap({
      container: box.current!,
      style: STYLES[shownStyle.current],
      bounds: bounds.isEmpty() ? undefined : bounds,
      fitBoundsOptions: { padding: 36 },
      attributionControl: { compact: true },
      cooperativeGestures: coarse,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      maxPitch: 0,
      locale: {
        'CooperativeGesturesHandler.WindowsHelpText': 'Usa Ctrl + scorrimento per lo zoom della mappa',
        'CooperativeGesturesHandler.MacHelpText': 'Usa ⌘ + scorrimento per lo zoom della mappa',
        'CooperativeGesturesHandler.MobileHelpText': 'Usa due dita per muovere la mappa',
      },
    })
    map.touchZoomRotate.disableRotation()
    // No + and − buttons: two fingers (or the wheel) zoom, as on any map.
    const own = new MapButtons()
    own.add('basemap', () => toggleSatellite.current())
    if (fullRef.current) own.add('full', () => fullRef.current?.())
    map.addControl(own, 'top-right')
    buttons.current = own
    const north = new MapButtons()
    north.add('north', () => toggleUp.current())
    north.show(false)
    map.addControl(north, 'top-right')
    northCtl.current = north
    // Turning the map turns the needle and the boards with it.
    // Over the map and under the boards: the leader's line and the dashed lines to it.
    const svg = document.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('width', '1')
    svg.setAttribute('height', '1')
    svg.setAttribute('aria-hidden', 'true')
    svg.style.cssText = 'position:absolute;left:0;top:0;overflow:visible;pointer-events:none;display:none;'
    map.getCanvas().after(svg)
    raceSvg.current = svg
    let moving = 0
    map.on('move', () => {
      drawNow.current()
      if (!moving) moving = requestAnimationFrame(() => {
        moving = 0
        arrangeNow.current()
      })
    })
    map.on('rotate', () => {
      const b = map.getBearing()
      north.turn('north', -b)
      for (const boat of cursorMarkers.current) if (boat?.heading != null) boat.hull.style.transform = `rotate(${Math.round(boat.heading - b)}deg)`
    })
    // Folded into its button from the start, as it is after the first drag: the numbers on the map stay readable.
    map.once('load', () => box.current?.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show'))
    map.on('style.load', () => {
      styleReady.current = true
      setStyleGen((g) => g + 1)
    })
    map.on('click', 'fl-mnv', (e) => {
      const k = e.features?.[0]?.properties?.k
      if (typeof k === 'number') clickRef.current?.(k)
    })
    map.on('mouseenter', 'fl-mnv', () => (map.getCanvas().style.cursor = 'pointer'))
    map.on('mouseleave', 'fl-mnv', () => (map.getCanvas().style.cursor = ''))
    mapRef.current = map
    return () => {
      map.remove()
      mapRef.current = null
      raceSvg.current = null
      cursorMarkers.current = []
      pinMarker.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Light, dark or satellite basemap. A full style swap drops our layers; style.load re-adds them.
  useEffect(() => {
    const key = styleKey(dark, satellite)
    if (key === shownStyle.current) return
    shownStyle.current = key
    styleReady.current = false
    mapRef.current?.setStyle(STYLES[key], { diff: false })
  }, [dark, satellite])

  useEffect(() => {
    buttons.current?.set('basemap', satellite ? 'Torna alla mappa' : 'Vista satellitare', 'layers', satellite)
    buttons.current?.set('full', fullscreen ? 'Esci dallo schermo intero' : 'Mappa a schermo intero', fullscreen ? 'shrink' : 'expand')
    const north = northCtl.current
    if (north) {
      north.show(canTurn)
      north.set('north', windUp ? 'Nord in alto' : "Vento dall'alto", 'north', windUp)
      north.turn('north', -(mapRef.current?.getBearing() ?? 0))
    }
  }, [satellite, fullscreen, canTurn, windUp])

  // Fit to the tracks when the set of tracks changes.
  const trackKey = tracks.map((t) => t.id).join(',')
  useEffect(() => {
    fit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackKey])

  // Into the whole screen and back, or turned to the wind and back: gestures as fits the size, and the
  // tracks fitted again once the panel over the bottom has been measured (next frame).
  const shown = useRef({ full: fullscreen, bearing: 0 })
  useEffect(() => {
    const map = mapRef.current
    const was = shown.current
    if (!map || (was.full === fullscreen && was.bearing === bearing)) return
    if (was.full !== fullscreen && isCoarsePointer()) {
      if (fullscreen) map.cooperativeGestures.disable()
      else map.cooperativeGestures.enable()
    }
    const id = requestAnimationFrame(() => {
      shown.current = { full: fullscreen, bearing }
      map.resize()
      // Only turned, the size unchanged: the map turns before the eyes.
      fit(was.full === fullscreen)
    })
    return () => cancelAnimationFrame(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullscreen, bearing, outline])

  // Over the whole screen, turned sideways or back (or the browser's own full screen): the tracks are
  // fitted again to the new shape once it has settled.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !fullscreen || !outline.length) return
    let timer = 0
    const refit = () => {
      clearTimeout(timer)
      timer = window.setTimeout(() => fit(), 250)
    }
    window.addEventListener('resize', refit)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('resize', refit)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullscreen, outline])

  useEffect(() => {
    const map = mapRef.current
    if (map && styleReady.current) paintBasemap(map, colors)
  }, [styleGen, colors])

  // Wind on the water: faint arrows under the tracks, rotated to where the wind blows.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady.current) return
    // White over the pictures of the sea, which are dark whatever the theme.
    const img = windArrowImage(satellite ? '#ffffff' : colors.ink2)
    if (map.hasImage('fl-wind-arrow')) map.updateImage('fl-wind-arrow', img)
    else map.addImage('fl-wind-arrow', img, { pixelRatio: 2 })
    const data = windNow != null ? windGrid(bounds) : empty
    const src = map.getSource('fl-wind') as GeoJSONSource | undefined
    if (src) src.setData(data)
    else {
      map.addSource('fl-wind', { type: 'geojson', data })
      const before = ['fl-trk-0-casing', 'fl-tail-0', 'fl-sel-casing'].find((id) => map.getLayer(id))
      map.addLayer(
        {
          id: 'fl-wind',
          type: 'symbol',
          source: 'fl-wind',
          filter: ['>=', ['zoom'], ['get', 'z']] as never,
          layout: {
            'icon-image': 'fl-wind-arrow',
            'icon-rotation-alignment': 'map',
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
          },
          paint: { 'icon-opacity': 0.45 },
        },
        before,
      )
    }
    if (windNow != null) map.setLayoutProperty('fl-wind', 'icon-rotate', windNow)
  }, [styleGen, windNow, bounds, colors, satellite])

  // Track lines.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady.current) return
    tracks.forEach((t, k) => {
      const src = `fl-trk-${k}`
      const data = lineFeatures(t.track, t.foil, 0, t.track.t.length - 1, domain, !t.color)
      const existing = map.getSource(src) as GeoJSONSource | undefined
      if (existing) existing.setData(data)
      else map.addSource(src, { type: 'geojson', data })
      const width: unknown = multi ? ['case', ['==', ['get', 'f'], 1], 2, 1.5] : ['case', ['==', ['get', 'f'], 1], 3.5, 2.2]
      if (!map.getLayer(`${src}-casing`)) {
        const before = map.getLayer('fl-tail-0') ? 'fl-tail-0' : map.getLayer('fl-sel-casing') ? 'fl-sel-casing' : undefined
        map.addLayer({
          id: `${src}-casing`,
          type: 'line',
          source: src,
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: paint({ 'line-color': colors.surface, 'line-width': ['+', width, multi ? 1.5 : 3] }),
        }, before)
        map.addLayer({
          id: `${src}-line`,
          type: 'line',
          source: src,
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: paint({ 'line-color': t.color ?? speedColor(colors, domain), 'line-width': width }),
        }, before)
      } else {
        map.setPaintProperty(`${src}-casing`, 'line-color', colors.surface)
        map.setPaintProperty(`${src}-casing`, 'line-width', ['+', width, multi ? 1.5 : 3] as never)
        map.setPaintProperty(`${src}-line`, 'line-color', t.color ?? speedColor(colors, domain))
        map.setPaintProperty(`${src}-line`, 'line-width', width as never)
      }
    })
    // One fading trail per rider (line-gradient needs its own source with line metrics).
    tracks.forEach((t, k) => {
      const id = `fl-tail-${k}`
      const color = t.color ?? colors.accent
      const gradient = ['interpolate', ['linear'], ['line-progress'], 0, alpha(color, 0), 0.5, alpha(color, 0.55), 1, alpha(color, 1)]
      if (!map.getSource(id)) {
        map.addSource(id, { type: 'geojson', data: empty, lineMetrics: true })
        const before = map.getLayer('fl-sel-casing') ? 'fl-sel-casing' : undefined
        map.addLayer(
          { id, type: 'line', source: id, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: paint({ 'line-width': 3.5, 'line-gradient': gradient }) },
          before,
        )
      } else map.setPaintProperty(id, 'line-gradient', gradient as never)
    })
    for (let k = tracks.length; map.getSource(`fl-tail-${k}`); k++) {
      if (map.getLayer(`fl-tail-${k}`)) map.removeLayer(`fl-tail-${k}`)
      map.removeSource(`fl-tail-${k}`)
    }
    // Remove pieces left from a longer previous list.
    for (let k = tracks.length; map.getSource(`fl-trk-${k}`); k++) {
      for (const l of ['line', 'casing']) if (map.getLayer(`fl-trk-${k}-${l}`)) map.removeLayer(`fl-trk-${k}-${l}`)
      map.removeSource(`fl-trk-${k}`)
    }
    // Selection and manoeuvre layers sit above the tracks.
    if (!map.getSource('fl-sel')) {
      map.addSource('fl-sel', { type: 'geojson', data: empty })
      map.addLayer({ id: 'fl-sel-casing', type: 'line', source: 'fl-sel', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': colors.surface, 'line-width': 8 } })
      map.addLayer({ id: 'fl-sel-line', type: 'line', source: 'fl-sel', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: paint({ 'line-color': ['get', 'c'], 'line-width': 4.5 }) })
    }
    if (!map.getSource('fl-stop')) {
      map.addSource('fl-stop', { type: 'geojson', data: empty })
      // Hollow ring: a stop, as opposed to the filled manoeuvre dots.
      map.addLayer({
        id: 'fl-stop',
        type: 'circle',
        source: 'fl-stop',
        paint: { 'circle-radius': 5, 'circle-color': colors.surface, 'circle-stroke-color': colors.critical, 'circle-stroke-width': 2.5 },
      })
    } else {
      map.setPaintProperty('fl-stop', 'circle-color', colors.surface)
      map.setPaintProperty('fl-stop', 'circle-stroke-color', colors.critical)
    }
    if (!map.getSource('fl-mnv')) {
      map.addSource('fl-mnv', { type: 'geojson', data: empty })
      map.addLayer({
        id: 'fl-mnv',
        type: 'circle',
        source: 'fl-mnv',
        paint: paint({
          'circle-radius': ['case', ['==', ['get', 'sel'], 1], 8, 6],
          'circle-color': ['get', 'c'],
          'circle-stroke-color': colors.surface,
          'circle-stroke-width': 2,
        }),
      })
    } else map.setPaintProperty('fl-mnv', 'circle-stroke-color', colors.surface)
    map.setPaintProperty('fl-sel-casing', 'line-color', colors.surface)
  }, [styleGen, tracks, colors, domain, multi])

  // How the whole tracks show: set back around a picked stretch (range or best legs); with several
  // riders, faint while the replay runs; in trail mode, hidden while the trails run or a stretch is
  // picked, so that only those stand out.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady.current) return
    tracks.forEach((t, k) => {
      const line = `fl-trk-${k}-line`
      if (!map.getLayer(line)) return
      // A speed-coloured track turns grey rather than see-through: its many short pieces would show
      // a bead at every joint.
      const tailOnly = trail === 'tail'
      const grey = (picked || (tailOnly && !replaying)) && !t.color
      const op = bare ? 0 : grey ? 1 : picked ? 0.35 : !multi ? WHOLE_OPACITY : replaying ? 0.28 : tailOnly ? 0.3 : 0.85
      map.setPaintProperty(line, 'line-color', grey ? mix(colors.muted, colors.surface, 0.45) : (t.color ?? speedColor(colors, domain)))
      map.setPaintProperty(line, 'line-opacity', op)
      map.setPaintProperty(`fl-trk-${k}-casing`, 'line-opacity', op * 0.6)
      // See-through pieces must not overlap where they meet: round ends would leave a darker bead at
      // every change of colour.
      const cap = op < 1 ? 'butt' : 'round'
      map.setLayoutProperty(line, 'line-cap', cap)
      map.setLayoutProperty(`fl-trk-${k}-casing`, 'line-cap', cap)
    })
  }, [styleGen, tracks, picked, bare, multi, replaying, trail, colors, domain])

  // Highlighted range: brighter copy on top, the rest dimmed.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady.current || !map.getSource('fl-sel')) return
    const feats: Feature[] = []
    tracks.forEach((t) => {
      if (range) {
        const off = t.offset ?? 0
        const i0 = indexAtTime(t.track.t, range[0] - off)
        const i1 = indexAtTime(t.track.t, range[1] - off)
        if (i1 > i0) {
          for (const f of lineFeatures(t.track, t.foil, i0, i1, domain, !t.color).features) {
            f.properties = { ...f.properties, c: t.color ?? null }
            feats.push(f)
          }
        }
      }
    })
    const first = tracks[0]
    if (!range && segments && first) {
      for (const [i0, i1] of segments) {
        for (const f of lineFeatures(first.track, first.foil, i0, i1, domain, !first.color).features) {
          f.properties = { ...f.properties, c: first.color ?? null }
          feats.push(f)
        }
      }
    }
    ;(map.getSource('fl-sel') as GeoJSONSource).setData({ type: 'FeatureCollection', features: feats })
    const solid = tracks[0]?.color
    map.setPaintProperty('fl-sel-line', 'line-color', solid ? (['coalesce', ['get', 'c'], solid] as never) : speedColor(colors, domain))
  }, [styleGen, tracks, range, segments, colors, domain])

  // Manoeuvre markers (single-session view): status colour plus a ring.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady.current || !map.getSource('fl-mnv')) return
    const t = tracks[0]?.track
    const feats: Feature[] =
      t && maneuvers
        ? maneuvers.map((m, k) => ({
            type: 'Feature',
            properties: { k, c: m.foiled ? colors.good : colors.critical, sel: k === selectedManeuver ? 1 : 0 },
            geometry: { type: 'Point', coordinates: [t.lon[m.at], t.lat[m.at]] },
          }))
        : []
    ;(map.getSource('fl-mnv') as GeoJSONSource).setData({ type: 'FeatureCollection', features: feats })
  }, [styleGen, tracks, maneuvers, selectedManeuver, colors])

  // New colours or tracks: rebuild the cursor markers with the new colours.
  useEffect(() => {
    for (const m of cursorMarkers.current) m?.marker.remove()
    cursorMarkers.current = []
  }, [colors, tracks])

  // Stops outside manoeuvres.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady.current || !map.getSource('fl-stop')) return
    const t = tracks[0]?.track
    const feats: Feature[] =
      t && stops ? stops.map((i) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [t.lon[i], t.lat[i]] } })) : []
    ;(map.getSource('fl-stop') as GeoJSONSource).setData({ type: 'FeatureCollection', features: feats })
  }, [styleGen, tracks, stops])

  // Replay / hover position: a board per rider, turned to its course, and (several riders) the
  // trail it leaves, fading out after tailSeconds.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const tappable = multi && !!compareInfo
    /** The boards tapped and on the water now: their place in the tracks and their point. */
    const shown: { k: number; i: number }[] = []
    tracks.forEach((t, k) => {
      const color = t.color ?? colors.ink
      const off = t.offset ?? 0
      const pos = cursor != null ? positionAt(t.track, cursor - off) : null
      let boat = cursorMarkers.current[k]
      const tail = styleReady.current ? (map.getSource(`fl-tail-${k}`) as GeoJSONSource | undefined) : undefined
      if (!pos) {
        boat?.marker.remove()
        cursorMarkers.current[k] = null
        tail?.setData(empty)
        return
      }
      if (!boat) {
        const { el, hull, pill, hit } = boatEl(color, multi ? t.label : undefined, colors, !multi && !!boardInfo, tappable ? () => pick.current(t.id) : undefined)
        boat = { marker: new Marker({ element: el, anchor: 'center' }).setLngLat(pos).addTo(map), hull, pill, hit, spot: 0, gap: null, line: null, heading: null }
        cursorMarkers.current[k] = boat
      } else boat.marker.setLngLat(pos)
      const i = indexAtTime(t.track.t, cursor! - off)
      if (tapped.includes(t.id)) shown.push({ k, i })
      // Standing still the GPS course is noise: the board keeps its last heading. On a turned map the
      // course is measured from its top.
      const crs = t.track.crs[i]
      if (t.track.spd[i] > 1 && Number.isFinite(crs)) {
        boat.heading = crs
        boat.hull.style.transform = `rotate(${Math.round(crs - map.getBearing())}deg)`
      }
      if (!multi && boardInfo && boat.pill) fillNumbers(boat.pill, boardInfo(i), colors)
      if ((multi || trail === 'tail') && tail) {
        const i0 = indexAtTime(t.track.t, cursor! - off - tailMs)
        const coords: [number, number][] = []
        for (let j = i0 + 1; j <= i; j++) coords.push([t.track.lon[j], t.track.lat[j]])
        coords.push(pos)
        tail.setData(coords.length >= 2 ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } } : empty)
      } else tail?.setData(empty)
    })
    for (let k = tracks.length; k < cursorMarkers.current.length; k++) cursorMarkers.current[k]?.marker.remove()
    cursorMarkers.current.length = tracks.length
    // Two boards tapped or more, under one wind: the leader's line square to it through the leader's bow,
    // and how far behind the others are, beside the dashed line from each of their bows to it, with an
    // arrow when the gap grows (ground lost) or shrinks (ground made).
    race.current = null
    if (tappable && windNow != null && shown.length >= 2) {
      const at = (k: number, back = 0) => positionAt(tracks[k].track, cursor! - (tracks[k].offset ?? 0) - back)
      const pts: RacePoint[] = shown.map(({ k }) => {
        const [lon, lat] = at(k)!
        const [lonBefore, latBefore] = at(k, RACE_LOOKBACK_MS) ?? [lon, lat]
        return { lon, lat, lonBefore, latBefore }
      })
      const order = raceOrder(pts, windNow)!
      const change = gapChange(
        pts,
        shown.map(({ k }, j) => at(k, TREND_MS) ?? [pts[j].lon, pts[j].lat]),
        order,
        windNow,
      )
      const others = shown.flatMap(({ k }, j) => (j === order.leader ? [] : [{ k, j }]))
      race.current = { wind: windNow, leader: shown[order.leader].k, others: others.map(({ k }) => ({ k, color: tracks[k].color ?? colors.ink })) }
      for (const { k, j } of others) {
        const boat = cursorMarkers.current[k]!
        if (!boat.gap) {
          boat.gap = document.createElement('div')
          boat.gap.append(document.createElement('span'), document.createElement('span'))
          boat.marker.getElement().appendChild(boat.gap)
        }
        boat.gap.style.cssText = gapCss(colors)
        const metres = boat.gap.children[0] as HTMLElement
        const arrow = boat.gap.children[1] as HTMLElement
        metres.textContent = `${fmtNum(order.gaps[j], 0)} m`
        const d = change[j]
        arrow.textContent = d > TREND_M ? '▲' : d < -TREND_M ? '▼' : ''
        arrow.style.cssText = `display:inline-block;width:1em;margin-left:2px;font-size:11px;text-align:center;color:${d > 0 ? colors.criticalText : colors.goodText};`
      }
    }
    if (raceSvg.current) drawRace(map, raceSvg.current, cursorMarkers.current, race.current, colors)
    for (const boat of cursorMarkers.current) if (boat?.gap && !boat.line) boat.gap.style.display = 'none'
    if (tappable) {
      const rows = shown.length ? compareInfo!(shown.map(({ k, i }) => ({ id: tracks[k].id, i }))) : []
      tracks.forEach((t, k) => {
        const boat = cursorMarkers.current[k]
        const j = shown.findIndex((s) => s.k === k)
        if (boat?.pill) fillBoat(boat, t.label ?? '', t.color ?? colors.ink, j >= 0 ? (rows[j] ?? []) : null, colors)
      })
    }
    if (multi || boardInfo) arrange(map, cursorMarkers.current, inset.current)
  }, [cursor, tracks, colors, styleGen, multi, trail, tailMs, boardInfo, compareInfo, tapped, windNow])

  // Labelled pin (top speed).
  useEffect(() => {
    const map = mapRef.current
    pinMarker.current?.remove()
    pinMarker.current = null
    const t = tracks[0]?.track
    if (!map || !pin || !t) return
    const el = document.createElement('div')
    el.style.cssText = 'display:flex;flex-direction:column;align-items:center;pointer-events:none;'
    const pill = document.createElement('div')
    pill.textContent = pin.text
    pill.style.cssText = `font:600 15px "Barlow Condensed",system-ui,sans-serif;color:${colors.ink};background:${colors.surface};border-radius:999px;padding:2px 9px;white-space:nowrap;`
    const stem = document.createElement('div')
    stem.style.cssText = `width:2px;height:10px;background:${colors.ink};`
    const dot = document.createElement('div')
    dot.style.cssText = `width:8px;height:8px;border-radius:50%;background:${colors.ink};box-shadow:0 0 0 2px ${colors.surface};`
    el.append(pill, stem, dot)
    pinMarker.current = new Marker({ element: el, anchor: 'bottom', offset: [0, 4] }).setLngLat([t.lon[pin.i], t.lat[pin.i]]).addTo(map)
  }, [pin, tracks, colors, styleGen])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady.current) return
    for (const id of ['fl-mnv', 'fl-stop']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', bare ? 'none' : 'visible')
    const pinEl = pinMarker.current?.getElement()
    if (pinEl) pinEl.style.display = bare ? 'none' : ''
  }, [bare, pin, tracks, colors, styleGen])

  return (
    <div className={`map-view relative overflow-hidden ${className ?? ''}`} style={{ '--map-inset': `${props.bottomInset ?? 0}px` } as CSSProperties}>
      {/* MapLibre's stylesheet sets position:relative on this node (and wins over Tailwind's layered
          utilities), so it is sized with height/width rather than absolute insets. */}
      <div ref={box} className="h-full w-full" />
      {props.overlay && <div ref={watchPanel} className="map-corner map-top pointer-events-none absolute top-2 left-2 flex max-w-[calc(100%-3.75rem)] flex-col items-start gap-1.5">{props.overlay}</div>}
      {/* What the colours and the arrows on the water mean, small along the bottom: the map is the picture. */}
      {(windDir != null || !!windByRider?.length || legend) && (
        <div className="map-corner pointer-events-none absolute bottom-[calc(0.5rem+var(--map-inset))] left-2 flex max-w-[calc(100%-2.75rem)] flex-wrap items-end gap-1.5 font-display text-[15px] leading-none font-semibold tabular">
          {windNow != null && (
            <div className="flex h-8 items-center gap-1.5 rounded-full bg-surface/90 pr-3 pl-1.5">
              <svg width="20" height="20" viewBox="-10 -10 20 20" aria-hidden="true">
                <g transform={`rotate(${windNow - bearing})`}>
                  <path d="M0 -8.5 L0 7" stroke="var(--ink)" strokeWidth="1.8" strokeLinecap="round" />
                  <path d="M-3.8 3 L0 7.5 L3.8 3" fill="none" stroke="var(--ink)" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
                </g>
              </svg>
              <span>
                <span className="sr-only">Vento da </span>
                {compass(windNow)} {Math.round(windNow)}°
              </span>
            </div>
          )}
          {windDir == null && !!windByRider?.length && (
            <div className="rounded-2xl bg-surface/90 px-2.5 py-2">
              <p className="mb-1.5 text-ink-2">Vento da</p>
              <ul className="space-y-1.5">
                {windByRider.map((w) => (
                  <li key={w.label} className="flex items-center gap-1.5">
                    <svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden="true" className="shrink-0">
                      <g transform={`rotate(${w.dir - bearing})`}>
                        <path d="M0 -7 L0 5" stroke={w.color} strokeWidth="1.8" strokeLinecap="round" />
                        <path d="M-3.2 1.8 L0 6 L3.2 1.8" fill="none" stroke={w.color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
                      </g>
                    </svg>
                    <span className="max-w-[6rem] truncate">{w.label}</span>
                    <span>
                      {compass(w.dir)} {Math.round(w.dir)}°
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {legend && !tailAlone && (
            <div className="flex h-8 items-center gap-1.5 rounded-full bg-surface/90 px-3">
              <span className="sr-only">Velocità in {legend.unit}: da </span>
              <span>{legend.min}</span>
              <span aria-hidden className="h-1.5 w-16 rounded-full" style={{ background: `linear-gradient(90deg, ${colors.speed.join(',')})` }} />
              <span>
                <span className="sr-only">a </span>
                {legend.max} {legend.unit}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export const MapView = memo(MapViewImpl)

/** Whole tracks or only the trail each rider leaves behind while replaying. */
export function TrailToggle({ value, onChange }: { value: Settings['trailMode']; onChange: (v: Settings['trailMode']) => void }) {
  return (
    <Segmented
      label="Tracce sulla mappa"
      value={value}
      onChange={onChange}
      options={[
        { value: 'full', label: 'Traccia intera' },
        { value: 'tail', label: 'Solo scia' },
      ]}
    />
  )
}
