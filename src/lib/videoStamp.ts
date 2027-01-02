import type { StampStyle } from './settings'
import { fmtDayYear, fmtTimeSec } from './units'
import { drawValue, FONT, type Ctx } from './videoOverlay'

/** What is written in the corner of a video as it is filmed. */
export interface Stamp {
  /** When the frame was taken (UTC ms). */
  at: number
  /** Not when it is the phone's own time, which nobody has checked. */
  sure: boolean
  /** The name of the place it is filmed from. */
  place: string | null
}

/** «14:05:00,3»: the tenths cut short like the seconds, as on a watch. */
export const fmtExact = (ms: number) => `${fmtTimeSec(ms)},${Math.floor(ms / 100) % 10}`

/** The small lines under the time. */
export function stampLines({ at, sure, place }: Stamp): string[] {
  const day = place ? `${place}, ${fmtDayYear(at)}` : fmtDayYear(at)
  return sure ? [day] : [day, 'Ora del telefono']
}

/** The time and the place under it, top left in a frame of w×h pixels: over the sky, and clear of the session's numbers, which start at the bottom. */
export function drawStamp(ctx: Ctx, w: number, h: number, stamp: Stamp, { size, clear, color }: StampStyle) {
  const short = Math.min(w, h)
  const margin = short * 0.035
  const big = short * 0.065 * size
  const small = big * 0.46
  const pad = big * 0.26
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

  if (clear < 1) {
    ctx.fillStyle = `rgba(10, 13, 15, ${(1 - clear).toFixed(2)})`
    ctx.beginPath()
    ctx.roundRect(margin, margin, width, height, big * 0.14)
    ctx.fill()
  }

  // As the background goes, a dark edge takes its place: without one, sky and foam swallow the writing.
  const edge = Math.max(0, clear - 0.3)
  ctx.strokeStyle = `rgba(0, 0, 0, ${edge.toFixed(2)})`
  ctx.lineJoin = 'round'
  const put = (s: string, x: number, y: number) => {
    if (edge) ctx.strokeText(s, x, y)
    ctx.fillText(s, x, y)
  }
  const x = margin + pad
  let y = margin + pad + big * 0.7
  ctx.fillStyle = color
  ctx.font = timeFont
  ctx.lineWidth = big * 0.09
  drawValue(ctx, time, x, y, put)
  ctx.font = lineFont
  ctx.lineWidth = small * 0.13
  for (const line of lines) {
    y += small * 1.3
    put(line, x, y)
  }
  ctx.restore()
}
