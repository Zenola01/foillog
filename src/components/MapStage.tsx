import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Fullscreen } from '../lib/fullscreen'
import { IconX } from './icons'

/**
 * A map with its replay. In the page the replay sits under the map; over the whole screen the map
 * takes all of it, upright or turned sideways, and the replay floats over its bottom. The map keeps its
 * place in the tree either way, so that it is never made again.
 */
export function MapStage({
  stage,
  frame,
  map,
  corner,
  controls,
  after,
}: {
  stage: Fullscreen
  /** The map's box in the page: under the status bar, or edge to edge. */
  frame: 'map-hero' | 'map-edge'
  /** The map, given whether it fills the screen and the height of the panel over its bottom there. */
  map: (full: boolean, inset: number) => ReactNode
  /** Over the map's top left corner, in the page only (the way back). */
  corner?: ReactNode
  /** The replay and what goes with it. */
  controls: ReactNode
  /** Under the controls, in the page only. */
  after?: ReactNode
}) {
  const { full, column, held } = stage
  const panel = useRef<HTMLDivElement>(null)
  const [inset, setInset] = useState(0)
  useLayoutEffect(() => {
    const el = panel.current
    if (!full || !el) {
      setInset(0)
      return
    }
    const measure = () => setInset(el.offsetHeight)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [full])

  return (
    <div ref={column} className={full ? undefined : 'lg:sticky lg:top-4 lg:self-start'} style={full ? { height: held } : undefined}>
      <div className={full ? 'fixed inset-x-0 top-0 z-40 h-[var(--app-h)] bg-page' : 'space-y-2'}>
        <div className={full ? 'map-full absolute inset-0' : `${frame} relative`}>
          {map(full, inset)}
          {!full && corner}
        </div>
        <div
          ref={panel}
          className={
            full
              ? 'pb-safe pointer-events-none absolute inset-x-0 bottom-0 pr-[max(0.5rem,env(safe-area-inset-right))] pl-[max(0.5rem,env(safe-area-inset-left))]'
              : 'space-y-2'
          }
        >
          <div className={full ? 'stage-controls pointer-events-auto mx-auto max-w-[680px]' : 'space-y-2'}>
            {controls}
            {full && (
              <button
                type="button"
                onClick={stage.toggle}
                aria-label="Esci dallo schermo intero"
                className="stage-exit flex items-center gap-1.5 rounded-full bg-surface-2 py-2.5 pr-4 pl-3 font-display text-[16px] font-semibold"
              >
                <IconX width={18} height={18} strokeWidth={2.2} />
                Esci
              </button>
            )}
          </div>
          {!full && after}
        </div>
      </div>
    </div>
  )
}
