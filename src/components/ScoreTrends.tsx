import { useMemo, useState } from 'react'
import { scoreTrend, STEADY_POINTS, type SessionScores } from '../lib/analysis/scores'
import { scoreTrendOption } from '../lib/charts'
import type { ThemeColors } from '../lib/theme'
import type { SpeedUnit } from '../lib/units'
import { EChart } from './EChart'
import { card, Segmented } from './ui'

const count = (n: number) => (n === 1 ? 'Un’uscita' : `${n} uscite`)

const ASPECTS: { key: keyof SessionScores; label: string }[] = [
  { key: 'overall', label: 'Overall' },
  { key: 'up', label: 'Bolina' },
  { key: 'down', label: 'Poppa' },
  { key: 'tack', label: 'Virate' },
  { key: 'jibe', label: 'Strambate' },
]

/** One score at a time, session by session, with the trend through them: getting better, worse, or no different. */
export function ScoreTrends({ rows, unit, colors }: { rows: { t: number; scores: SessionScores; wind: number | null }[]; unit: SpeedUnit; colors: ThemeColors }) {
  const [aspect, setAspect] = useState<keyof SessionScores>('overall')
  const points = useMemo(() => rows.flatMap((r) => (r.scores[aspect] == null ? [] : [{ t: r.t, v: r.scores[aspect]!, wind: r.wind }])), [rows, aspect])
  const trend = useMemo(() => scoreTrend(points), [points])
  // A single point is no line: then only the words.
  const option = useMemo(() => (points.length > 1 ? scoreTrendOption(points, trend, colors.accent, unit, colors) : null), [points, trend, colors, unit])
  const name = ASPECTS.find((a) => a.key === aspect)!.label.toLowerCase()
  const change = trend ? trend.to - trend.from : 0
  const round = Math.round
  return (
    <div className={`${card} space-y-2 p-3`}>
      <p className="card-title">Punteggi</p>
      <div className="-mx-1 overflow-x-auto px-1">
        <Segmented compact label="Quale punteggio" value={aspect} onChange={setAspect} options={ASPECTS.map((a) => ({ value: a.key, label: a.label }))} />
      </div>
      <p className="text-sm">
        {!trend ? (
          <span className="text-ink-2">
            {points.length
              ? `${count(points.length)} con questo punteggio: per la tendenza ne servono almeno tre.`
              : 'Nessuna uscita con questo punteggio.'}
          </span>
        ) : Math.abs(change) < STEADY_POINTS ? (
          <>
            <span className="font-semibold">Stabile</span>, intorno a {round((trend.from + trend.to) / 2)}.
          </>
        ) : change > 0 ? (
          <>
            <span className="font-semibold text-good-text">In miglioramento</span>: la tendenza sale da {round(trend.from)} a {round(trend.to)}.
          </>
        ) : (
          <>
            <span className="font-semibold text-critical">In calo</span>: la tendenza scende da {round(trend.from)} a {round(trend.to)}.
          </>
        )}
      </p>
      {option && <EChart option={option} height={210} label={`Punteggio ${name} nelle varie uscite, con la tendenza`} />}
      {option && <p className="text-xs text-ink-2">Un punto per uscita; la linea tratteggiata è la tendenza. Tocca un punto per il giorno e il vento.</p>}
    </div>
  )
}

/** Your sessions without the wind on the water, to type it in one after the other. */
