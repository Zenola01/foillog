// Labels beside the boards on the map (names, or the numbers of the boards tapped): each goes round its
// board to where it covers neither the other labels nor the other boards, inside the free part of the map.

/** A rectangle on the screen (px). */
export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** A label of w × h to put beside the point (x, y), now at `spot`. */
export interface Label {
  x: number
  y: number
  w: number
  h: number
  spot: number
}

/** Spots round a point, in order of preference: right, left, above, below, then the four corners. */
export const SPOTS = 8

/** The label at `spot` round the point, `gap` px from it. */
export function spotBox(l: Omit<Label, 'spot'>, spot: number, gap: number): Box {
  const { x, y, w, h } = l
  const d = gap * 0.75
  const at: [number, number][] = [
    [x + gap, y - h / 2],
    [x - gap - w, y - h / 2],
    [x - w / 2, y - gap - h],
    [x - w / 2, y + gap],
    [x + d, y - d - h],
    [x - d - w, y - d - h],
    [x + d, y + d],
    [x - d - w, y + d],
  ]
  const [bx, by] = at[spot]
  return { x: bx, y: by, w, h }
}

const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))

/** Room kept round each board (half its side, px). */
const BOARD = 15

/**
 * The spot of each label. Covering another label costs the most (those that move, and `fixed` ones that
 * stay where they are), then covering a board, leaving the map or going under a panel over it
 * (`keepOut`); among spots that are all clear the order of preference decides. A label keeps its spot
 * unless another is clearly better, so that labels do not jump about while the replay runs.
 */
export function placeLabels(labels: Label[], frame: Box, keepOut: Box[] = [], gap = 16, fixed: Box[] = []): number[] {
  const spots = labels.map((l) => l.spot)
  const boards = labels.map((l) => ({ x: l.x - BOARD, y: l.y - BOARD, w: 2 * BOARD, h: 2 * BOARD }))
  const cost = (k: number, s: number) => {
    const l = labels[k]
    const b = spotBox(l, s, gap)
    let c = 40 * s - (s === l.spot ? 150 : 0) + 3 * (b.w * b.h - overlap(b, frame))
    for (const o of keepOut) c += 3 * overlap(b, o)
    for (const o of fixed) c += 6 * overlap(b, o)
    labels.forEach((m, j) => {
      if (j !== k) c += 4 * overlap(b, boards[j]) + 6 * overlap(b, spotBox(m, spots[j], gap))
    })
    return c
  }
  for (let pass = 0; pass < 3; pass++) {
    let moved = false
    labels.forEach((_, k) => {
      let best = spots[k]
      let low = cost(k, best)
      for (let s = 0; s < SPOTS; s++) {
        const c = cost(k, s)
        if (c < low) {
          best = s
          low = c
        }
      }
      if (best !== spots[k]) {
        spots[k] = best
        moved = true
      }
    })
    if (!moved) break
  }
  return spots
}
