import type { WaterState } from './types'

// The water of a session (waves, current, seaweed), as the rider says it was at import.

/** The heights of the waves the rider picks from (m): half metres, the last one «3 or more». */
export const WAVE_STEPS = [0, 0.5, 1, 1.5, 2, 2.5, 3]
const MAX_WAVES = WAVE_STEPS[WAVE_STEPS.length - 1]

const metres = (m: number) => String(m).replace('.', ',')

/** «0,5», «3+»: a wave height as its button reads. */
export const waveLabel = (m: number) => (m >= MAX_WAVES ? `${metres(MAX_WAVES)}+` : metres(m))

/** The water as read back from this device or the crew: anything else is left out. */
export function waterState(x: unknown): WaterState {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return {}
  const o = x as Record<string, unknown>
  const w: WaterState = {}
  if (typeof o.waves === 'number' && Number.isFinite(o.waves) && o.waves >= 0) w.waves = Math.min(MAX_WAVES, Math.round(o.waves * 2) / 2)
  if (o.crossWaves === true && w.waves !== 0) w.crossWaves = true
  if (o.strongCurrent === true) w.strongCurrent = true
  if (o.seaweed === true) w.seaweed = true
  return w
}

export const hasWater = (w: WaterState | null | undefined) => !!w && Object.keys(waterState(w)).length > 0

/**
 * «onde 1,5 m, da una direzione diversa dal vento; corrente forte; tante alghe», «piatta»: what the
 * rider said, null when nothing.
 */
export function waterText(x: WaterState | null | undefined): string | null {
  const w = waterState(x)
  const waves =
    w.waves === 0
      ? 'piatta'
      : w.waves != null
        ? `onde ${metres(w.waves)} m${w.waves >= MAX_WAVES ? ' o più' : ''}${w.crossWaves ? ', da una direzione diversa dal vento' : ''}`
        : w.crossWaves
          ? 'onda da una direzione diversa dal vento'
          : null
  const parts = [waves, w.strongCurrent && 'corrente forte', w.seaweed && 'tante alghe'].filter(Boolean)
  return parts.length ? parts.join('; ') : null
}
