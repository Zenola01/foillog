import { useState } from 'react'
import type { WaterState } from '../lib/types'
import { hasWater, WAVE_STEPS, waterState, waterText, waveLabel } from '../lib/water'
import { btnGhost, btnPrimary, btnSecondary, Segmented } from './ui'

const WAVES = WAVE_STEPS.map((m) => ({ value: m, label: waveLabel(m) }))

/** Waves, current and seaweed: picked at import, changed later on the session page. */
export function WaterFields({ value, onChange, inset = false }: { value: WaterState; onChange: (w: WaterState) => void; inset?: boolean }) {
  const set = (patch: Partial<WaterState>) => onChange(waterState({ ...value, ...patch }))
  const check = (key: 'crossWaves' | 'strongCurrent' | 'seaweed', label: string, off = false) => (
    <label className={`flex items-center gap-2.5 py-1 text-sm ${off ? 'text-muted' : ''}`}>
      <input
        type="checkbox"
        checked={!!value[key]}
        disabled={off}
        onChange={(e) => set({ [key]: e.target.checked })}
        className="h-4 w-4 accent-[var(--accent-btn)]"
      />
      {label}
    </label>
  )
  return (
    <div className="space-y-2">
      <div>
        <p className="mb-1.5 text-xs text-ink-2">Onde (m)</p>
        <Segmented
          compact
          track={inset ? 'bg-surface' : undefined}
          label="Altezza delle onde in metri"
          value={value.waves ?? null}
          options={WAVES}
          // Picked again, it goes back to not said.
          onChange={(m) => set({ waves: m === value.waves ? undefined : m })}
        />
      </div>
      <div>
        {/* Flat water has no waves to come from anywhere. */}
        {check('crossWaves', 'Onda da una direzione diversa dal vento', value.waves === 0)}
        {check('strongCurrent', 'Corrente forte')}
        {check('seaweed', 'Tante alghe')}
      </div>
    </div>
  )
}

/** On the session page, beside the wind on the water: what the rider said of the water, and a way to change it. */
export function WaterField({
  water,
  onSave,
}: {
  water: WaterState | undefined
  /** Absent on a crewmate's session. */
  onSave?: (w: WaterState) => Promise<void>
}) {
  const [editing, setEditing] = useState<WaterState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (editing && onSave) {
    return (
      <form
        className="space-y-3 rounded-lg bg-surface-2 p-3"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError(null)
          try {
            await onSave(editing)
            setEditing(null)
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
          } finally {
            setBusy(false)
          }
        }}
      >
        <p className="text-sm font-semibold">Acqua</p>
        <WaterFields value={editing} onChange={setEditing} inset />
        {error && <p className="text-xs text-critical">{error}</p>}
        <div className="flex gap-2">
          <button type="submit" className={btnPrimary} disabled={busy}>
            Salva
          </button>
          <button type="button" className={btnSecondary} onClick={() => setEditing(null)}>
            Annulla
          </button>
        </div>
      </form>
    )
  }
  const text = waterText(water)
  return (
    <div className="flex items-center gap-3">
      <p className="min-w-0 flex-1 text-sm">
        <span className="text-ink-2">Acqua: </span>
        {text ? <b className="font-semibold">{text}</b> : <span className="text-ink-2">non inserita</span>}
      </p>
      {onSave && (
        <button type="button" className={btnGhost} onClick={() => setEditing(waterState(water))}>
          {hasWater(water) ? 'Cambia' : 'Inserisci'}
        </button>
      )}
    </div>
  )
}
