import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { scroller } from './scroll'

export interface Fullscreen {
  full: boolean
  toggle: () => void
  /** The map's column in the page: it keeps its height while the map is over the whole screen. */
  column: RefObject<HTMLDivElement | null>
  held: number
}

/**
 * The map over the whole screen and back. Nothing scrolls behind it meanwhile, and Esc (or leaving the
 * browser's own full screen) brings it back into the page.
 */
export function useFullscreen(): Fullscreen {
  const [full, setFull] = useState(false)
  const column = useRef<HTMLDivElement>(null)
  const [held, setHeld] = useState(0)
  useEffect(() => {
    if (!full) return
    const page = scroller()
    page.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFull(false)
    const onScreen = () => !document.fullscreenElement && setFull(false)
    window.addEventListener('keydown', onKey)
    document.addEventListener('fullscreenchange', onScreen)
    return () => {
      page.style.overflow = ''
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('fullscreenchange', onScreen)
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    }
  }, [full])
  const isFull = useRef(full)
  useEffect(() => {
    isFull.current = full
  }, [full])
  const toggle = useCallback(() => {
    if (!isFull.current) {
      setHeld(column.current?.offsetHeight ?? 0)
      // Where the browser allows it (computers, iPad), its own bars go too; the iPhone has the app's screen.
      if (document.fullscreenEnabled) void document.documentElement.requestFullscreen().catch(() => {})
    }
    setFull(!isFull.current)
  }, [])
  return { full, toggle, column, held }
}
