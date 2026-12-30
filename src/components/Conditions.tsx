import { useState } from 'react'
import { curveSpan, TURN_MIN } from '../lib/analysis/windShift'
import { angDiff, norm360 } from '../lib/geo'
import { parseWind, windValue } from '../lib/polars'
import type { SessionRecord } from '../lib/store'
import type { WaterState, WindEstimate, WindSource } from '../lib/types'
import { compass, fmtSpeed, SPEED_SHORT, type SpeedUnit } from '../lib/units'
import { waterState, waveLabel } from '../lib/water'
import { btnGhost, btnPrimary, btnSecondary, card, StatTile, zones } from './ui'
import { WaterFields } from './WaterFields'
import { ModelCredit, WindRose } from './Wind'
import { WindDial } from './WindDial'
import { WindInput } from './WindInput'

const WIND_SOURCE: Record<WindSource, string> = {
  manual: 'impostato da te',
  instrument: 'dallo strumento del vento',
  track: 'stimato dalla traccia',
  model: 'dal modello meteo',
  mixed: 'stimato da traccia e meteo',
}

/** A tack sailed higher than the other by this much (deg) or more, beside the crew's wind, is told. */
const HABIT_SHOWN = 2

const deg = (x: number) => `${Math.round(norm360(x)) % 360}°`
/** «Anna», «Anna e Bruno», «Anna, Bruno e Carla». */
const listNames = (names: string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`)

/** The range of directions the wind went through, when it is worth telling, and whether it turned for good or went back and forth. */
function turnOf(wind: WindEstimate, t0: number, t1: number) {
  if (wind.dir == null || !wind.curve) return null
  const s = curveSpan(wind.curve, t0, t1)
  const range = Math.abs(angDiff(s.lo, s.hi))
  if (range < TURN_MIN) return null
  // Most of the range between the start and the end: it turned.
  const turned = Math.abs(angDiff(s.first, s.last)) >= 0.7 * range
  return { ...s, text: turned ? `Girato da ${deg(s.first)} a ${deg(s.last)}` : `Oscillato tra ${deg(s.lo)} e ${deg(s.hi)}` }
}

/** The rider's habit beside the crew's wind: a tack sailed higher than the other is the rider's, not the wind's. */
function habitOf(wind: WindEstimate, rider: string | null) {
  const h = wind.habit
  if (wind.source === 'manual' || h == null || Math.abs(h) < HABIT_SHOWN) return null
  const [side, other] = h > 0 ? ['dritta', 'sinistra'] : ['sinistra', 'dritta']
  return `Con mure a ${side} ${rider == null ? 'orzi' : `${rider} orza`} ${Math.round(Math.abs(h))}° più che a ${other}`
}

/** The wind of a session as on a wind instrument, and the water, as the rider said it was. */
export function Conditions({
  rec,
  wind,
  t0,
  t1,
  unit,
  crewNames,
  riderIsMe,
  onEdit,
}: {
  rec: SessionRecord
  wind: WindEstimate
  t0: number
  t1: number
  unit: SpeedUnit
  /** The other riders whose tracks went into the wind. */
  crewNames: string[]
  riderIsMe: boolean
  /** Absent on a crewmate's session. */
  onEdit?: () => void
}) {
  const u = SPEED_SHORT[unit]
  const turn = turnOf(wind, t0, t1)
  // Set by hand, the wind is the rider's: the crew's tracks only say how it turned.
  const crew = wind.source !== 'manual' && crewNames.length ? `, con ${listNames(crewNames)}` : ''
  const habit = crew ? habitOf(wind, riderIsMe ? null : rec.rider) : null
  const water = waterState(rec.water)
  const model = rec.modelWind && rec.modelWind.label !== 'esempio' ? rec.modelWind : null
  return (
    <div className={`${card} space-y-3 p-3.5`}>
      <div className="flex items-center gap-4">
        <WindRose dir={wind.dir} from={turn?.lo} to={turn?.hi} value={rec.windSpeed != null ? windValue(rec.windSpeed, unit) : '–'} unit={u} size={132} />
        <div className="min-w-0 flex-1 space-y-0.5 text-sm leading-snug text-ink-2">
          {wind.dir != null ? (
            <p className="font-display text-[26px] leading-tight font-bold text-ink">
              da {compass(wind.dir)}, {deg(wind.dir)}
            </p>
          ) : (
            <p className="font-display text-[22px] leading-tight font-bold text-ink">Da dove arrivava?</p>
          )}
          {wind.dir != null && wind.source && (
            <p>
              {WIND_SOURCE[wind.source]}
              {crew}
            </p>
          )}
          {turn && <p>{turn.text}</p>}
          {habit && <p>{habit}</p>}
          {rec.windSpeed == null && <p>Velocità non inserita</p>}
          {onEdit && (
            <button type="button" className={`${btnGhost} -ml-3`} onClick={onEdit}>
              {wind.dir == null || rec.windSpeed == null ? 'Inserisci' : 'Modifica'}
            </button>
          )}
        </div>
      </div>
      {Object.keys(water).length > 0 && (
        <div className={`${zones} [--cols:3] [--zone:var(--surface-2)]`}>
          {(water.waves != null || water.crossWaves) && (
            <StatTile
              label={water.waves === 0 ? 'Acqua' : 'Onde'}
              value={water.waves == null ? 'da un’altra direzione' : water.waves === 0 ? 'piatta' : waveLabel(water.waves)}
              unit={water.waves ? 'm' : undefined}
              sub={water.waves && water.crossWaves ? 'da un’altra direzione' : undefined}
              small
            />
          )}
          {water.strongCurrent && <StatTile label="Corrente" value="forte" small />}
          {water.seaweed && <StatTile label="Alghe" value="tante" small />}
        </div>
      )}
      {model && (
        <p className="text-xs text-ink-2">
          Modello meteo (<ModelCredit />): {fmtSpeed(model.speed, unit)} {u}, raffiche {fmtSpeed(model.gust, unit)}, da {compass(model.dir)}
        </p>
      )}
    </div>
  )
}

/** Where the wind came from, how strong it was, and the water: all that only the rider knows, changed in one go. */
export function ConditionsForm({
  rec,
  dir: estimate,
  unit,
  atSpeed = false,
  onSave,
  onCancel,
}: {
  rec: SessionRecord
  /** The direction in use, from the track or set by hand. */
  dir: number | null
  unit: SpeedUnit
  /** Opened to write the speed: the keyboard comes up at once. */
  atSpeed?: boolean
  onSave: (patch: Partial<SessionRecord>) => Promise<void>
  onCancel: () => void
}) {
  // Null until the rider moves the pointer: only then is the direction theirs.
  const [dir, setDir] = useState<number | null>(null)
  const shown = dir ?? Math.round(estimate ?? rec.modelWind?.dir ?? 0)
  const was = rec.windSpeed ?? null
  const [text, setText] = useState(was != null ? windValue(was, unit) : '')
  const [water, setWater] = useState<WaterState>(() => waterState(rec.water))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const typed = text.trim()
  const speed = parseWind(text, unit)
  const wrong = typed !== '' && speed == null
  const save = async (patch: Partial<SessionRecord>) => {
    setBusy(true)
    setError(null)
    try {
      if (Object.keys(patch).length) await onSave(patch)
      onCancel()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  return (
    <form
      className={`${card} space-y-4 p-3.5`}
      onSubmit={(e) => {
        e.preventDefault()
        if (wrong) return
        const patch: Partial<SessionRecord> = {}
        if (dir != null) patch.windOverride = dir
        if (typed !== (was != null ? windValue(was, unit) : '')) patch.windSpeed = speed
        if (JSON.stringify(waterState(water)) !== JSON.stringify(waterState(rec.water))) patch.water = water
        void save(patch)
      }}
    >
      <div className="space-y-2">
        <p className="card-title">Da dove arrivava il vento?</p>
        <div className="flex justify-center">
          <WindDial value={shown} onChange={setDir} />
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" className={btnSecondary} onClick={() => setDir(norm360(shown - 5))} aria-label="5 gradi in senso antiorario">
            −5°
          </button>
          <button type="button" className={btnSecondary} onClick={() => setDir(norm360(shown + 180))}>
            Opposto
          </button>
          <button type="button" className={btnSecondary} onClick={() => setDir(norm360(shown + 5))} aria-label="5 gradi in senso orario">
            +5°
          </button>
        </div>
      </div>
      <WindInput label="Vento medio in acqua" name="windSpeed" text={text} onText={setText} unit={unit} autoFocus={atSpeed} />
      <div className="space-y-1.5">
        <p className="card-title">Acqua</p>
        <WaterFields value={water} onChange={setWater} />
      </div>
      {error && <p className="text-sm text-critical">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={btnPrimary} disabled={busy || wrong}>
          Salva
        </button>
        <button type="button" className={btnSecondary} disabled={busy} onClick={onCancel}>
          Annulla
        </button>
        {rec.windOverride != null && (
          <button type="button" className={btnGhost} disabled={busy} onClick={() => void save({ windOverride: null })}>
            Torna alla direzione stimata
          </button>
        )}
      </div>
    </form>
  )
}
