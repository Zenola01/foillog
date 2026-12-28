import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { lastGear, sortGear, toSessionGear } from '../lib/gear'
import { useGear } from '../lib/gearList'
import { useHistory } from '../lib/history'
import { useLibrary, type WindAnswer, type WindQuestion as Question } from '../lib/library'
import { parseWind } from '../lib/polars'
import { useSettings } from '../lib/settings'
import type { WaterState } from '../lib/types'
import { fmtShortDate, fmtTime, SPEED_SHORT, type SpeedUnit } from '../lib/units'
import { CoastThumb } from './CoastThumb'
import { GearChips } from './SessionGear'
import { btnPrimary, btnSecondary, card } from './ui'
import { WaterFields } from './WaterFields'

/**
 * While a file is imported: the wind on the water, the gear and the water (waves, current, seaweed),
 * asked before the session is kept, so that none is left without.
 */
export function WindQuestionDialog() {
  const { windQuestion, answerWind } = useLibrary()
  const { settings } = useSettings()
  if (!windQuestion) return null
  return <WindForm key={windQuestion.key} q={windQuestion} unit={settings.speedUnit} onAnswer={answerWind} />
}

function WindForm({ q, unit, onAnswer }: { q: Question; unit: SpeedUnit; onAnswer: (answer: WindAnswer | null) => void }) {
  const [text, setText] = useState('')
  const [water, setWater] = useState<WaterState>({})
  const ms = parseWind(text, unit)
  const u = SPEED_SHORT[unit]
  const { items, error: gearError } = useGear()
  const { sessions } = useLibrary()
  const { user } = useAuth()
  const history = useHistory(user?.id)
  const choices = useMemo(() => sortGear((items ?? []).filter((g) => !g.retired).map(toSessionGear)), [items])
  // Until the rider picks, the gear of the session before this one.
  const last = useMemo(
    () =>
      lastGear(
        [
          ...(sessions ?? []).map((s) => ({ start: s.summary.start, gear: s.gear })),
          ...(history ?? []).map((h) => ({ start: Date.parse(h.started_at), gear: h.gear })),
        ],
        q.start,
        items ?? [],
      ),
    [sessions, history, q.start, items],
  )
  const [picked, setPicked] = useState<string[] | null>(null)
  const chosen = picked ?? last.map((g) => g.id)
  const toggle = (id: string) => setPicked(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onAnswer(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onAnswer])
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain bg-black/60 p-4 sm:items-center">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="wind-question"
        className={`${card} safe-bottom max-h-full w-full max-w-sm space-y-4 overflow-y-auto overscroll-contain p-5 shadow-xl`}
        onSubmit={(e) => {
          e.preventDefault()
          if (ms != null) onAnswer({ windSpeed: ms, gear: choices.filter((g) => chosen.includes(g.id)), water })
        }}
      >
        <div className="flex items-center gap-3">
          <CoastThumb points={q.preview} windDir={q.windDir} className="h-[84px] w-[92px] shrink-0 rounded-2xl" />
          <div className="min-w-0">
            <p id="wind-question" className="font-display text-[22px] leading-tight font-semibold">
              Che vento c’era?
            </p>
            <p className="text-sm text-ink-2">
              {fmtShortDate(q.start)}, {fmtTime(q.start)}
            </p>
            {q.of[1] > 1 && (
              <p className="truncate text-xs text-muted">
                {q.of[0]} di {q.of[1]}, {q.name}
              </p>
            )}
          </div>
        </div>
        <label className="block">
          <span className="text-sm font-semibold">Vento medio in acqua</span>
          <span className="mt-1 flex items-center gap-2">
            <input
              autoFocus
              value={text}
              onChange={(e) => setText(e.target.value)}
              name="windSpeed"
              autoComplete="off"
              inputMode="decimal"
              placeholder="es. 15"
              className="w-24 rounded-lg border border-line bg-surface px-3 py-2 text-base"
            />
            <span className="text-ink-2">{u}</span>
          </span>
        </label>
        <p className="text-xs text-ink-2">Serve per i punteggi e per confrontarla con le uscite dallo stesso vento.</p>
        {text.trim() !== '' && ms == null && <p className="text-xs text-critical">Scrivi un numero, per esempio 15.</p>}
        <div className="space-y-2">
          <p className="text-sm font-semibold">Attrezzatura</p>
          {items == null ? (
            <p className={`text-xs ${gearError ? 'text-critical' : 'text-ink-2'}`}>{gearError ?? 'Carico la tua attrezzatura…'}</p>
          ) : choices.length ? (
            <GearChips choices={choices} picked={chosen} onToggle={toggle} />
          ) : (
            <p className="text-xs text-ink-2">La tua lista è vuota: aggiungi ali, tavole e foil nella pagina Attrezzatura, poi scegli qui cosa hai usato.</p>
          )}
        </div>
        <div className="space-y-2">
          <p className="text-sm font-semibold">Acqua</p>
          <WaterFields value={water} onChange={setWater} />
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className={btnSecondary} onClick={() => onAnswer(null)}>
            Non importare
          </button>
          <button type="submit" className={btnPrimary} disabled={ms == null}>
            Salva
          </button>
        </div>
      </form>
    </div>
  )
}
