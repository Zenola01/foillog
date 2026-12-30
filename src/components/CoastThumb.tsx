import { useEffect, useMemo, useState } from 'react'
import { prefersReducedMotion, useInView } from '../lib/motion'
import { SATELLITE_TILES } from '../lib/satellite'

/** The same satellite pictures as the map's; their credit goes under the list. */
const tileUrl = (z: number, x: number, y: number) => SATELLITE_TILES.replace('{z}', `${z}`).replace('{y}', `${y}`).replace('{x}', `${x}`)

/** Whose the satellite pictures are. */
export const PICTURE_CREDIT = 'Foto satellitari Esri, Vantor, Earthstar Geographics e la comunità GIS (Powered by Esri)'
/** Under a list of sessions: the pictures, and the names of the places they started from. */
export const LIST_CREDIT = `${PICTURE_CREDIT}; località © OpenStreetMap`

/** The track's colour on the picture: the same in both themes, since the picture does not change. */
const LINE = '#ff8f40'
const EARTH_M = 40075016.686
/** Never closer than this many metres across, so that a short session still shows its coast. */
const MIN_VIEW_M = 3000
/** Room round the track, as a share of the box on each side: the coast around tells the place. */
const PAD = 0.2

/** The box, and the room kept free on each side of it (px). */
interface Frame {
  w: number
  h: number
  top: number
  right: number
  bottom: number
  left: number
}

/** The box of an element; its own padding is the room round the track, for what is written over the picture. */
function frameOf(el: HTMLElement): Frame {
  const w = el.clientWidth
  const h = el.clientHeight
  const cs = getComputedStyle(el)
  const [top, right, bottom, left] = [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map((x) => Number.parseFloat(x) || 0)
  return top + right + bottom + left > 0 ? { w, h, top, right, bottom, left } : { w, h, top: h * PAD, right: w * PAD, bottom: h * PAD, left: w * PAD }
}

/** Web Mercator with the world 1 across: x grows to the east, y to the south. */
function merc(lat: number, lon: number): [number, number] {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180)
  return [(lon + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)]
}

/**
 * A track on the satellite picture of its spot, north up, to tell at a glance where it was sailed. The
 * pictures fill the box, whatever its size, and the track fills what its padding leaves; a small arrow in
 * the corner blows the way the wind did. `draw`: false keeps the track hidden, true draws it from start to
 * finish. `runner` sends a dot along it.
 */
export function CoastThumb({
  points,
  windDir,
  className,
  weight = 1.6,
  draw,
  runner,
}: {
  points: [number, number][]
  /** Where the wind blows from, in degrees. */
  windDir?: number | null
  className?: string
  weight?: number
  draw?: boolean
  runner?: boolean
}) {
  // One element to measure and to watch: the runner only moves while it can be seen.
  const [box, inView] = useInView<HTMLSpanElement>(!!runner)
  const [frame, setFrame] = useState<Frame | null>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => {
      const now = frameOf(el)
      setFrame((was) => (was && (Object.keys(now) as (keyof Frame)[]).every((k) => was[k] === now[k]) ? was : now))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [box])

  const plan = useMemo(() => {
    if (!frame || points.length < 2) return null
    const { w: W, h: H } = frame
    // What is left for the track.
    const w = W - frame.left - frame.right
    const h = H - frame.top - frame.bottom
    if (w < 4 || h < 4) return null
    const xy = points.map(([lat, lon]) => merc(lat, lon))
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const [x, y] of xy) {
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
    }
    const least = MIN_VIEW_M / (EARTH_M * Math.cos((points[0][0] * Math.PI) / 180))
    // Pixels on the screen for the whole world across.
    const s = Math.min(w / Math.max(maxX - minX, least), h / Math.max(maxY - minY, least))
    const left = (minX + maxX) / 2 - (frame.left + w / 2) / s
    const top = (minY + maxY) / 2 - (frame.top + h / 2) / s
    // The zoom whose 256-pixel tiles come closest to one pixel of the screen each (two at most per point).
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    const z = Math.max(1, Math.min(17, Math.round(Math.log2((s * ratio) / 256))))
    const n = 2 ** z
    const tiles: { key: string; src: string; x: number; y: number; w: number; h: number }[] = []
    for (let ty = Math.floor(top * n); ty <= Math.floor((top + H / s) * n); ty++) {
      if (ty < 0 || ty >= n) continue
      for (let tx = Math.floor(left * n); tx <= Math.floor((left + W / s) * n); tx++) {
        const wrapped = ((tx % n) + n) % n
        tiles.push({
          key: `${z}/${tx}/${ty}`,
          src: tileUrl(z, wrapped, ty),
          x: ((tx / n - left) * s * 100) / W,
          y: ((ty / n - top) * s * 100) / H,
          w: (s * 100) / n / W,
          h: (s * 100) / n / H,
        })
      }
    }
    const d = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${((x - left) * s).toFixed(1)} ${((y - top) * s).toFixed(1)}`).join('')
    return { W, H, tiles, d }
  }, [frame, points])

  const drawn = draw === undefined ? undefined : draw ? 'track-draw' : 'opacity-0'
  return (
    <span ref={box} aria-hidden="true" className={`relative block overflow-hidden bg-surface-2 ${className ?? ''}`}>
      {plan?.tiles.map((t) => (
        <img
          key={t.key}
          src={t.src}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          className="absolute max-w-none select-none"
          // A hair wider than the tile, so that no seam shows between two.
          style={{ left: `${t.x}%`, top: `${t.y}%`, width: `calc(${t.w}% + 0.6px)`, height: `calc(${t.h}% + 0.6px)` }}
        />
      ))}
      <span className="absolute inset-0 bg-black/15" />
      {plan && (
        <svg viewBox={`0 0 ${plan.W} ${plan.H}`} className="absolute inset-0 size-full">
          <path
            d={plan.d}
            pathLength={draw === undefined ? undefined : 1}
            fill="none"
            stroke="#000"
            strokeOpacity={0.55}
            strokeWidth={weight + 1.8}
            strokeLinejoin="round"
            strokeLinecap="round"
            className={drawn}
          />
          <path
            d={plan.d}
            pathLength={draw === undefined ? undefined : 1}
            fill="none"
            stroke={LINE}
            strokeWidth={weight}
            strokeLinejoin="round"
            strokeLinecap="round"
            className={drawn}
          />
          {runner && draw && inView && !prefersReducedMotion() && (
            <circle r={weight + 0.8} fill="#fff">
              <animateMotion dur="24s" repeatCount="indefinite" path={plan.d} />
            </circle>
          )}
          {windDir != null && (
            <g transform={`translate(${plan.W - 10} 10) rotate(${windDir.toFixed(0)})`}>
              <circle r="7.5" fill="#000" fillOpacity={0.55} />
              <path d="M0 -4.2V3.6M-2.5 1.2L0 3.9L2.5 1.2" fill="none" stroke="#fff" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
            </g>
          )}
        </svg>
      )}
    </span>
  )
}
