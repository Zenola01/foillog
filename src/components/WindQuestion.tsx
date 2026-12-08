import { useEffect, useState } from 'react'
import { useLibrary, type WindQuestion as Question } from '../lib/library'
import { parseWind } from '../lib/polars'
import { useSettings } from '../lib/settings'
import { fmtShortDate, fmtTime, SPEED_SHORT, type SpeedUnit } from '../lib/units'
import { CoastThumb } from './CoastThumb'
import { btnPrimary, btnSecondary, card } from './ui'

/** While a file is imported: the wind on the water, asked before the session is kept, so that none is left without. */
export function WindQuestionDialog() {
  const { windQuestion, answerWind } = useLibrary()
  const { settings } = useSettings()
  if (!windQuestion) return null
  return <WindForm key={windQuestion.key} q={windQuestion} unit={settings.speedUnit} onAnswer={answerWind} />
}

function WindForm({ q, unit, onAnswer }: { q: Question; unit: SpeedUnit; onAnswer: (ms: number | null) => void }) {
  const [text, setText] = useState('')
  const ms = parseWind(text, unit)
  const u = SPEED_SHORT[unit]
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
        className={`${card} safe-bottom w-full max-w-sm space-y-4 p-5 shadow-xl`}
        onSubmit={(e) => {
          e.preventDefault()
          if (ms != null) onAnswer(ms)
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
