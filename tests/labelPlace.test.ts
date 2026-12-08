import { describe, expect, it } from 'vitest'
import { placeLabels, spotBox, SPOTS, type Box, type Label } from '../src/lib/labelPlace'

const GAP = 16
const frame: Box = { x: 0, y: 0, w: 375, h: 600 }
const label = (x: number, y: number, spot = 0, w = 110, h = 80): Label => ({ x, y, w, h, spot })

const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
const inside = (a: Box, b: Box) => overlap(a, b) === a.w * a.h

/** Each label's box once placed. */
function place(labels: Label[], keepOut: Box[] = []) {
  const spots = placeLabels(labels, frame, keepOut, GAP)
  return labels.map((l, k) => spotBox(l, spots[k], GAP))
}

describe('labels round their boards', () => {
  it('puts the spots all round the point, clear of the board', () => {
    const l = label(200, 300)
    const board: Box = { x: 185, y: 285, w: 30, h: 30 }
    const boxes = Array.from({ length: SPOTS }, (_, s) => spotBox(l, s, GAP))
    for (const b of boxes) expect(overlap(b, board)).toBeLessThan(30)
    expect(boxes[0].x).toBeGreaterThan(200)
    expect(boxes[1].x + boxes[1].w).toBeLessThan(200)
    expect(boxes[2].y + boxes[2].h).toBeLessThan(300)
    expect(boxes[3].y).toBeGreaterThan(300)
  })

  it('keeps two boards side by side from covering each other', () => {
    const boxes = place([label(150, 300), label(185, 310)])
    expect(overlap(boxes[0], boxes[1])).toBe(0)
  })

  it('goes round when three boards are bunched together', () => {
    const boxes = place([label(180, 300), label(200, 300), label(190, 320)])
    for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) expect(overlap(boxes[a], boxes[b])).toBe(0)
  })

  it('stays on the map by the edge', () => {
    const [b] = place([label(340, 300)])
    expect(inside(b, frame)).toBe(true)
  })

  it('keeps out from under the panels over the map', () => {
    const panel: Box = { x: 0, y: 0, w: 375, h: 200 }
    const [b] = place([label(180, 190, 0)], [panel])
    expect(overlap(b, panel)).toBe(0)
  })

  it('keeps clear of a label that stays put, such as the metres beside a dashed line', () => {
    // Under a panel above, and the metres just right of the board: the label goes round to the left.
    const panel: Box = { x: 0, y: 0, w: 375, h: 240 }
    const metres: Box = { x: 196, y: 285, w: 60, h: 20 }
    const spots = placeLabels([label(180, 300, 0, 110, 60)], frame, [panel], GAP, [metres])
    const b = spotBox(label(180, 300, 0, 110, 60), spots[0], GAP)
    expect(overlap(b, metres)).toBe(0)
    expect(overlap(b, panel)).toBe(0)
  })

  it('keeps its spot while it is as good as any, so that it does not jump about', () => {
    expect(placeLabels([label(150, 300, 1)], frame, [], GAP)).toEqual([1])
    expect(placeLabels([label(150, 300, 3)], frame, [], GAP)).toEqual([3])
  })
})
