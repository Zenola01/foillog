import { fmtDayYear, fmtTimeSec } from './units'
import { drawValue, FONT, LABEL_COLOR, type Ctx } from './videoOverlay'

/** What is written in the corner of a video as it is filmed. */
export interface Stamp {
  /** When the frame was taken (UTC ms). */
  at: number
  /** Not when it is the phone's own time, which nobody has checked. */
  sure: boolean
  /** Where from, [lat, lon]. */
  pos: readonly [number, number] | null
  place: string | null
}

/** «14:05:00,3»: the tenths cut short like the seconds, as on a watch. */
export const fmtExact = (ms: number) => `${fmtTimeSec(ms)},${Math.floor(ms / 100) % 10}`

/** «45.6823° N  13.7521° E»: with a point, as maps take them. */
export const fmtPosition = ([lat, lon]: readonly [number, number]) =>
  `${Math.abs(lat).toFixed(4)}° ${lat < 0 ? 'S' : 'N'}  ${Math.abs(lon).toFixed(4)}° ${lon < 0 ? 'O' : 'E'}`

/** The small lines under the time. */
export function stampLines({ at, sure, pos, place }: Stamp): string[] {
  const lines = [place ? `${place}, ${fmtDayYear(at)}` : fmtDayYear(at)]
  if (pos) lines.push(fmtPosition(pos))
  if (!sure) lines.push('Ora del telefono')
  return lines
}

/** The time large and the place under it, top left in a frame of w×h pixels: over the sky, and clear of the session's numbers, which start at the bottom. */
export function drawStamp(ctx: Ctx, w: number, h: number, stamp: Stamp) {
  const short = Math.min(w, h)
  const margin = short * 0.035
  const pad = short * 0.024
  const big = short * 0.1
  const small = short * 0.036
  const time = fmtExact(stamp.at)
  const lines = stampLines(stamp)

  ctx.save()
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  const timeFont = `700 ${big}px ${FONT}`
  const lineFont = `600 ${small}px ${FONT}`
  ctx.font = timeFont
  const timeW = drawValue(ctx, time, 0, 0, () => {})
  ctx.font = lineFont
  const width = Math.max(timeW, ...lines.map((l) => ctx.measureText(l).width)) + 2 * pad
  const height = 2 * pad + big * 0.72 + lines.length * small * 1.3

  ctx.fillStyle = 'rgba(10, 13, 15, 0.72)'
  ctx.beginPath()
  ctx.roundRect(margin, margin, width, height, short * 0.014)
  ctx.fill()

  const x = margin + pad
  let y = margin + pad + big * 0.7
  ctx.fillStyle = '#ffffff'
  ctx.font = timeFont
  drawValue(ctx, time, x, y, (s, at, line) => ctx.fillText(s, at, line))
  ctx.fillStyle = LABEL_COLOR
  ctx.font = lineFont
  for (const line of lines) {
    y += small * 1.3
    ctx.fillText(line, x, y)
  }
  ctx.restore()
}
