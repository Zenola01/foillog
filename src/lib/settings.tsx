import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { DEFAULT_FOIL_KN } from './analysis/analyze'
import type { GearItem } from './types'
import type { DistUnit, SpeedUnit } from './units'

/** Numbers that can be shown live over the map while replaying several riders. */
export type LiveMetric = 'spd' | 'vmg' | 'twa' | 'crs' | 'dist' | 'foil' | 'hr' | 'heel'

/** Numbers that can be written over a video. */
export type VideoMetric = Exclude<LiveMetric, 'foil'>

/** How the numbers look over a video. */
export interface VideoStyle {
  /** One panel, a box for each number, or the numbers alone with a shadow. */
  look: 'panel' | 'boxes' | 'text'
  /** Where they go: centred at the top or the bottom, or in a corner (one under the other). */
  place: 'top' | 'bottom' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
  /** Size against the usual one (1). */
  size: number
  /** How much of the video shows through the background (0 = none). */
  clear: number
  /** The numbers' colour; the app's orange when not chosen. */
  color?: string
}

/** How the time looks on the videos filmed with the app. */
export type StampStyle = Required<Pick<VideoStyle, 'size' | 'clear' | 'color'>>

export interface Settings {
  speedUnit: SpeedUnit
  distUnit: DistUnit
  foilOnKn: number
  riderName: string
  liveMetrics: LiveMetric[]
  /** The numbers written over a video. */
  videoMetrics: VideoMetric[]
  videoStyle: VideoStyle
  stampStyle: StampStyle
  /** Several riders on one map: whole tracks, or only the trail each one leaves. */
  trailMode: 'full' | 'tail'
  /** Share of the upwind and downwind legs, best first, behind the "best legs" averages (1 = all). */
  topShare: number
  /** Gear list while signed out; signed in, it lives in the profile. */
  gear: GearItem[]
  /** Under the tracks: the map, or the satellite pictures. */
  basemap: 'map' | 'satellite'
  /** Map over the whole screen: north at the top, or the wind coming from the top. */
  mapUp: 'north' | 'wind'
  /** Several riders over the map: their numbers open, or folded to the title. */
  liveShown: boolean
}

const KEY = 'foillog.settings'
const DEFAULTS: Settings = {
  speedUnit: 'kn',
  distUnit: 'km',
  foilOnKn: DEFAULT_FOIL_KN,
  riderName: '',
  liveMetrics: ['spd', 'vmg'],
  videoMetrics: ['spd', 'vmg', 'twa'],
  videoStyle: { look: 'panel', place: 'bottom', size: 1, clear: 0.26 },
  stampStyle: { size: 1, clear: 0.3, color: '#ffffff' },
  trailMode: 'full',
  topShare: 0.2,
  gear: [],
  basemap: 'map',
  mapUp: 'north',
  liveShown: true,
}

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) }
  } catch {
    // Private browsing or blocked storage: fall back to the defaults.
  }
  return DEFAULTS
}

interface SettingsValue {
  settings: Settings
  update: (patch: Partial<Settings>) => void
}

const Ctx = createContext<SettingsValue | null>(null)

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState(load)
  const update = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch }
      try {
        localStorage.setItem(KEY, JSON.stringify(next))
      } catch {
        // Not persisted; the change still applies for this visit.
      }
      return next
    })
  }, [])
  const value = useMemo(() => ({ settings, update }), [settings, update])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useSettings(): SettingsValue {
  const v = useContext(Ctx)
  if (!v) throw new Error('useSettings outside SettingsProvider')
  return v
}

/** The rider name used for your own sessions. */
export const myName = (s: Settings) => s.riderName.trim() || 'Io'

/** Whether a session kept on this device is yours: its rider's name is all it says about that. */
export const isMyName = (rider: string, s: Settings, accountName?: string) => rider === myName(s) || rider === accountName
