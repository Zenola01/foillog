import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { lastGear, sortGear, toSessionGear } from '../lib/gear'
import { useGear } from '../lib/gearList'
import { useHistory } from '../lib/history'
import { useLibrary, type WindAnswer, type WindQuestion as Question } from '../lib/library'
import { parseWind } from '../lib/polars'
import { useSettings } from '../lib/settings'
import type { WaterState } from '../lib/types'
import { fmtShortDate, fmtTime, type SpeedUnit } from '../lib/units'
import { CoastThumb } from './CoastThumb'
import { GearChips } from './SessionGear'
import { btnPrimary, btnSecondary, card } from './ui'
import { WaterFields } from './WaterFields'
import { WindInput } from './WindInput'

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
        className={`${card} safe-bottom flex max-h-full w-full max-w-sm flex-col overflow-hidden shadow-xl`}
        onSubmit={(e) => {
          e.preventDefault()
          if (ms != null) onAnswer({ windSpeed: ms, gear: choices.filter((g) => chosen.includes(g.id)), water })
        }}
      >
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 pb-4">
          <div className="relative -mx-4">
            <CoastThumb points={q.preview} windDir={q.windDir} weight={2} className="h-36 w-full px-8 pt-4 pb-14" />
            <span aria-hidden className="absolute inset-0 bg-linear-to-t from-black/80 via-black/25 to-transparent" />
            <span className="absolute top-2 left-4 text-[11px] leading-none text-white/75">Foto Esri</span>
            <div className="absolute inset-x-4 bottom-3 text-white">
              <p id="wind-question" className="font-display text-[26px] leading-tight font-bold">
                Che vento c’era?
              </p>
              <p className="truncate text-sm leading-tight text-white/85">
                {fmtShortDate(q.start)}, {fmtTime(q.start)}
                {q.of[1] > 1 && ` (${q.of[0]} di ${q.of[1]}, ${q.name})`}
              </p>
            </div>
          </div>
          <WindInput label="Vento medio in acqua" name="windSpeed" text={text} onText={setText} unit={unit} autoFocus />
          <div className="space-y-2">
            <p className="card-title">Attrezzatura</p>
            {items == null ? (
              <p className={`text-xs ${gearError ? 'text-critical' : 'text-ink-2'}`}>{gearError ?? 'Carico la tua attrezzatura…'}</p>
            ) : choices.length ? (
              <GearChips choices={choices} picked={chosen} onToggle={toggle} />
            ) : (
              <p className="text-sm text-ink-2">La tua lista è vuota: aggiungi ali, tavole e foil nella pagina Attrezzatura.</p>
            )}
          </div>
          <div className="space-y-2">
            <p className="card-title">Acqua</p>
            <WaterFields value={water} onChange={setWater} />
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-line p-3">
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
