import type { WaterState } from '../lib/types'
import { WAVE_STEPS, waterState, waveLabel } from '../lib/water'
import { Chip, Segmented } from './ui'

const WAVES = WAVE_STEPS.map((m) => ({ value: m, label: waveLabel(m) }))

/** Waves, current and seaweed: picked at import, changed later on the session page. */
export function WaterFields({ value, onChange }: { value: WaterState; onChange: (w: WaterState) => void }) {
  const set = (patch: Partial<WaterState>) => onChange(waterState({ ...value, ...patch }))
  const chip = (key: 'crossWaves' | 'strongCurrent' | 'seaweed', label: string, off = false) => (
    <Chip on={!!value[key]} disabled={off} onClick={() => set({ [key]: !value[key] })}>
      {label}
    </Chip>
  )
  return (
    <div className="space-y-3">
      <div>
        <p className="mb-1.5 text-xs text-ink-2">Onde (m)</p>
        <Segmented
          compact
          label="Altezza delle onde in metri"
          value={value.waves ?? null}
          options={WAVES}
          // Picked again, it goes back to not said.
          onChange={(m) => set({ waves: m === value.waves ? undefined : m })}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {/* Flat water has no waves to come from anywhere. */}
        {chip('crossWaves', 'Onda da una direzione diversa dal vento', value.waves === 0)}
        {chip('strongCurrent', 'Corrente forte')}
        {chip('seaweed', 'Tante alghe')}
      </div>
    </div>
  )
}
