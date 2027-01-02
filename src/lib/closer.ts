import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'

const MAX = 8

interface View {
  scale: number
  x: number
  y: number
}
const WHOLE: View = { scale: 1, x: 0, y: 0 }

/** The view kept over its box of w×h: no edge of the picture comes inside. */
export function clampView({ scale, x, y }: View, w: number, h: number): View {
  const s = Math.min(MAX, Math.max(1, scale))
  return { scale: s, x: Math.min(0, Math.max(w * (1 - s), x)), y: Math.min(0, Math.max(h * (1 - s), y)) }
}

/** The view after zooming by `by` round a point of the box, which stays where it is. */
export function zoomAt(v: View, by: number, px: number, py: number, w: number, h: number): View {
  const scale = Math.min(MAX, Math.max(1, v.scale * by))
  const k = scale / v.scale
  return clampView({ scale, x: px - (px - v.x) * k, y: py - (py - v.y) * k }, w, h)
}

/** A closer look at a picture: two fingers or the wheel to zoom, one to move round it. */
export function useCloser(box: RefObject<HTMLElement | null>) {
  const [view, setView] = useState(WHOLE)
  const fingers = useRef(new Map<number, { x: number; y: number }>())

  // By hand, since React's own wheel listener cannot hold the page still.
  useEffect(() => {
    const el = box.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      setView((v) => zoomAt(v, Math.exp(-e.deltaY / 300), e.clientX - r.left, e.clientY - r.top, r.width, r.height))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [box])

  const spot = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height }
  }
  const up = (e: PointerEvent) => void fingers.current.delete(e.pointerId)
  return {
    view,
    whole: () => setView(WHOLE),
    /** For the picture. */
    style: { transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`, transformOrigin: '0 0' },
    /** For its box: whole, one finger still scrolls the page. */
    hands: {
      style: { touchAction: view.scale > 1 ? 'none' : 'pan-y' },
      onPointerDown: (e: PointerEvent) => {
        const { x, y } = spot(e)
        fingers.current.set(e.pointerId, { x, y })
      },
      onPointerMove: (e: PointerEvent) => {
        const was = fingers.current.get(e.pointerId)
        if (!was) return
        const { x, y, w, h } = spot(e)
        const other = [...fingers.current].find(([id]) => id !== e.pointerId)?.[1]
        fingers.current.set(e.pointerId, { x, y })
        if (!other) {
          setView((v) => clampView({ ...v, x: v.x + x - was.x, y: v.y + y - was.y }, w, h))
          return
        }
        const by = Math.hypot(x - other.x, y - other.y) / Math.max(1, Math.hypot(was.x - other.x, was.y - other.y))
        setView((v) => zoomAt(clampView({ ...v, x: v.x + (x - was.x) / 2, y: v.y + (y - was.y) / 2 }, w, h), by, (x + other.x) / 2, (y + other.y) / 2, w, h))
      },
      onPointerUp: up,
      onPointerCancel: up,
      onPointerLeave: up,
    },
  }
}
