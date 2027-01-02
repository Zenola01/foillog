import { hasHeartRate } from './analysis/series'
import type { VideoMetric, VideoStyle } from './settings'
import { compass, fmtDist, fmtNum, fmtSpeed, SPEED_SHORT, type DistUnit, type SpeedUnit } from './units'
import type { OverlaySource, OverlayValues } from './videoData'

export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export const FONT = '"Barlow Condensed", "Helvetica Neue", Helvetica, Arial, sans-serif'
/** Colours the numbers can wear, bright enough over water and sky; the first is the app's own. */
export const VALUE_COLORS: { value: string; label: string }[] = [
  { value: '#ff7a1a', label: 'Arancione' },
  { value: '#ffffff', label: 'Bianco' },
  { value: '#ffd60a', label: 'Giallo' },
  { value: '#b5f23d', label: 'Verde' },
  { value: '#3fc8ff', label: 'Azzurro' },
  { value: '#ff4f7b', label: 'Rosa' },
]
export const LABEL_COLOR = 'rgba(255, 255, 255, 0.78)'

/** The numbers a video can show, in the order they are drawn. */
export const VIDEO_METRICS: { key: VideoMetric; label: string; available: (s: OverlaySource) => boolean }[] = [
  { key: 'spd', label: 'Velocità', available: () => true },
  { key: 'vmg', label: 'VMG', available: (s) => s.wind != null },
  { key: 'twa', label: 'Angolo al vento', available: (s) => s.wind != null },
  { key: 'hr', label: 'Battito', available: (s) => hasHeartRate(s.track) },
  { key: 'crs', label: 'Rotta', available: () => true },
  { key: 'dist', label: 'Distanza', available: () => true },
  { key: 'heel', label: 'Sbandamento', available: (s) => s.track.roll != null },
]

/** What a cell of the band says. */
export interface OverlayCell {
  label: string
  value: string
  note: string
}

/** The chosen numbers as text, in the fixed order of VIDEO_METRICS. */
export function overlayCells(v: OverlayValues | null, metrics: VideoMetric[], unit: SpeedUnit, distUnit: DistUnit): OverlayCell[] {
  const u = SPEED_SHORT[unit]
  const cell = (key: VideoMetric): OverlayCell => {
    switch (key) {
      case 'spd':
        return { label: 'SOG', value: v ? fmtSpeed(v.sog, unit) : '–', note: v ? u : '' }
      case 'vmg':
        return v?.vmg == null
          ? { label: 'VMG', value: '–', note: '' }
          : { label: v.vmg >= 0 ? 'VMG ↑' : 'VMG ↓', value: fmtSpeed(Math.abs(v.vmg), unit), note: u }
      case 'twa':
        return v?.twa == null ? { label: 'TWA', value: '–', note: '' } : { label: 'TWA', value: `${fmtNum(Math.abs(v.twa), 0)}°`, note: v.twa >= 0 ? 'dx' : 'sx' }
      case 'hr':
        return v?.hr == null ? { label: 'Battito', value: '–', note: '' } : { label: 'Battito', value: fmtNum(v.hr, 0), note: 'bpm' }
      case 'crs':
        return v ? { label: 'Rotta', value: `${fmtNum(v.crs, 0)}°`, note: compass(v.crs) } : { label: 'Rotta', value: '–', note: '' }
      case 'dist': {
        if (!v) return { label: 'Distanza', value: '–', note: '' }
        const [value, note = ''] = fmtDist(v.dist, distUnit).split(' ')
        return { label: 'Distanza', value, note }
      }
      case 'heel':
        return { label: 'Sbandamento', value: v?.heel == null ? '–' : `${fmtNum(v.heel, 0)}°`, note: '' }
    }
  }
  return VIDEO_METRICS.filter((m) => metrics.includes(m.key)).map((m) => cell(m.key))
}

/** How many cells go in a row: up to four on one row, then two rows. */
export function overlayColumns(n: number): number {
  if (n <= 4) return n
  return n <= 6 ? 3 : 4
}

/**
 * A value with each digit in a cell of the same width, as this face's digits differ and the numbers
 * would otherwise shake as they change. Returns how wide it came out.
 */
export function drawValue(ctx: Ctx, text: string, x: number, y: number, put: (s: string, x: number, y: number) => void): number {
  const cell = Math.max(...[...'0123456789'].map((d) => ctx.measureText(d).width))
  let at = x
  for (const ch of text) {
    const width = ctx.measureText(ch).width
    const digit = ch >= '0' && ch <= '9'
    put(ch, digit ? at + (cell - width) / 2 : at, y)
    at += digit ? cell : width
  }
  return at - x
}

/** Where the numbers go in a frame of w×h pixels, and how big: worked out apart from the drawing, to be tested. */
export function overlayBox(w: number, h: number, n: number, style: Pick<VideoStyle, 'place' | 'size'>) {
  const short = Math.min(w, h)
  const corner = style.place !== 'top' && style.place !== 'bottom'
  // Across a band at the top or bottom; one under the other in a corner (two columns when many).
  const cols = corner ? (n <= 4 ? 1 : 2) : overlayColumns(n)
  const rows = Math.ceil(n / cols)
  const margin = short * 0.055
  let base = short * style.size
  const fullCell = base * 0.31
  // A band never runs off the sides, a corner keeps to under half the frame.
  let cellW = Math.min(fullCell, ((corner ? w * 0.48 : w) - 2 * margin) / cols)
  let rowH = base * 0.165 * (rows > 1 ? 0.88 : 1)
  // Never taller than the frame either: a column of six in a corner of a wide video shrinks to fit.
  const fit = Math.min(1, (h - 2 * margin) / (rowH * rows))
  base *= fit
  cellW *= fit
  rowH *= fit
  // Narrower cells take slightly smaller numbers, so that value and unit still fit.
  const k = Math.min(1, (cellW / (fullCell * fit)) * 1.15) * (base / short)
  const panelW = cellW * cols
  const panelH = rowH * rows
  const x0 = style.place.endsWith('left') ? margin : style.place.endsWith('right') ? w - panelW - margin : (w - panelW) / 2
  const y0 = style.place.startsWith('top') ? margin : h - panelH - margin
  return { cols, rows, cellW, rowH, panelW, panelH, x0, y0, k, short }
}

/** The chosen numbers over a frame of w×h pixels, the way the style says, sized on the frame's short side. */
export function drawOverlay(ctx: Ctx, w: number, h: number, cells: OverlayCell[], style: VideoStyle) {
  if (!cells.length) return
  const { cols, rows, cellW, rowH, panelW, panelH, x0, y0, k, short } = overlayBox(w, h, cells.length, style)
  const unit = short * k
  const back = `rgba(10, 13, 15, ${(1 - style.clear).toFixed(2)})`

  ctx.save()
  if (style.look === 'panel') {
    ctx.fillStyle = back
    ctx.beginPath()
    ctx.roundRect(x0, y0, panelW, panelH, unit * 0.014)
    ctx.fill()
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)'
    ctx.lineWidth = Math.max(1, unit * 0.002)
    ctx.beginPath()
    for (let c = 1; c < cols; c++) {
      ctx.moveTo(x0 + cellW * c, y0 + rowH * 0.18)
      ctx.lineTo(x0 + cellW * c, y0 + panelH - rowH * 0.18)
    }
    for (let r = 1; r < rows; r++) {
      ctx.moveTo(x0 + unit * 0.025, y0 + rowH * r)
      ctx.lineTo(x0 + panelW - unit * 0.025, y0 + rowH * r)
    }
    ctx.stroke()
  } else if (style.look === 'boxes') {
    const gap = unit * 0.012
    ctx.fillStyle = back
    cells.forEach((_, n) => {
      ctx.beginPath()
      ctx.roundRect(x0 + cellW * (n % cols) + gap / 2, y0 + rowH * Math.floor(n / cols) + gap / 2, cellW - gap, rowH - gap, unit * 0.014)
      ctx.fill()
    })
  } else {
    // No background: a thin dark edge with a soft shadow keeps the numbers readable over sky, foam and water.
    ctx.shadowBlur = unit * 0.014
    ctx.shadowOffsetY = unit * 0.003
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)'
    ctx.lineWidth = unit * 0.007
    ctx.lineJoin = 'round'
  }
  const outline = style.look === 'text'
  /** Writes `s`; without a background, over its dark edge, which alone casts the shadow. */
  const put = (s: string, x: number, y: number) => {
    if (outline) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.7)'
      ctx.strokeText(s, x, y)
      ctx.shadowColor = 'transparent'
    }
    ctx.fillText(s, x, y)
  }

  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  const value = style.color ?? VALUE_COLORS[0].value
  cells.forEach((c, n) => {
    const x = x0 + cellW * (n % cols) + short * 0.03 * k
    const y = y0 + rowH * Math.floor(n / cols)
    ctx.fillStyle = LABEL_COLOR
    ctx.font = `600 ${unit * 0.034}px ${FONT}`
    put(c.label, x, y + rowH * 0.3)
    ctx.fillStyle = value
    ctx.font = `700 ${unit * 0.09}px ${FONT}`
    const valueW = drawValue(ctx, c.value, x, y + rowH * 0.84, put)
    ctx.fillStyle = LABEL_COLOR
    ctx.font = `500 ${unit * 0.032}px ${FONT}`
    put(c.note, x + valueW + unit * 0.008, y + rowH * 0.84)
  })
  ctx.restore()
}
