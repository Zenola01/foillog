import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { card } from '../components/ui'
import { gearAdvice, type GearCombo } from '../lib/advice'
import { gearLabel } from '../lib/gear'
import { useGear } from '../lib/gearList'
import { useOwnSessions } from '../lib/gearUse'
import { useNotes } from '../lib/notes'
import { parseWind, windValue } from '../lib/polars'
import { useSettings } from '../lib/settings'
import { fmtDayYear, fmtPct, fmtSpeed, SPEED_SHORT, type SpeedUnit } from '../lib/units'

/** /appunti/consiglio — the gear that went best in a wind like the forecast, from the rider's own sessions. */
export default function GearAdvicePage() {
  const { settings } = useSettings()
  const unit = settings.speedUnit
  const u = SPEED_SHORT[unit]
  const [params, setParams] = useSearchParams()
  const text = params.get('vento') ?? ''
  const ms = parseWind(text, unit)
  const own = useOwnSessions()
  const { items, error } = useGear()
  const { notes } = useNotes()
  const advice = useMemo(() => (ms != null && own && items ? gearAdvice(own, ms, items) : null), [ms, own, items])
  const setting = useMemo(() => (notes ?? []).filter((n) => n.kind === 'setting').sort((a, b) => b.updatedAt - a.updatedAt), [notes])
  const range = advice && `${windValue(advice.from, unit)}–${windValue(advice.to, unit)} ${u}`
  const [top, ...rest] = advice?.combos ?? []
  const counted = (advice?.combos ?? []).reduce((a, c) => a + c.sessions, 0)

  return (
    <div className="space-y-5">
      <div>
        <h1 className="page-title">Che attrezzatura metto?</h1>
        <p className="text-sm text-ink-2">Dalle tue uscite con un vento simile, la combinazione che ti è andata meglio.</p>
      </div>

      <label className="block">
        <span className="text-sm font-semibold">Vento previsto</span>
        <span className="mt-1 flex items-center gap-2">
          <input
            autoFocus={!text}
            value={text}
            onChange={(e) => setParams(e.target.value ? { vento: e.target.value } : {}, { replace: true })}
            name="windForecast"
            autoComplete="off"
            inputMode="decimal"
            placeholder="es. 15"
            className="w-24 rounded-lg border border-line bg-surface px-3 py-2 text-base"
          />
          <span className="text-ink-2">{u}</span>
        </span>
      </label>
      {text.trim() !== '' && ms == null && <p className="text-xs text-critical">Scrivi un numero, per esempio 15.</p>}

      {ms != null &&
        (error && !items ? (
          <p className={`${card} p-4 text-sm text-critical`}>{error}</p>
        ) : !advice ? (
          <p className="py-8 text-center text-ink-2">Carico le uscite…</p>
        ) : !top ? (
          <p className={`${card} p-4 text-sm text-ink-2`}>
            Nessuna tua uscita con {range} e l’attrezzatura scelta.
            {advice.noGear > 0 && ` ${advice.noGear === 1 ? 'Una non ha' : `${advice.noGear} non hanno`} l’attrezzatura: sceglila nella pagina dell’uscita.`}
          </p>
        ) : (
          <>
            <p className="text-sm text-ink-2">
              {counted === 1 ? '1 uscita' : `${counted} uscite`} con {range}
              {advice.noGear > 0 && `, più ${advice.noGear} senza attrezzatura`}.
            </p>
            <section className={card} aria-label={top.score != null ? 'Ti è andata meglio' : 'La più usata'}>
              <p className="px-3.5 pt-3 font-display text-[15px] font-semibold text-accent">{top.score != null ? 'Ti è andata meglio' : 'La più usata'}</p>
              <Combo c={top} unit={unit} />
            </section>
            {rest.length > 0 && (
              <section className={card} aria-label="Le altre">
                <h2 className="px-3.5 pt-3 card-title">Le altre</h2>
                <ul className="divide-y divide-[var(--border)]">
                  {rest.map((c) => (
                    <li key={c.key}>
                      <Combo c={c} unit={unit} />
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        ))}

      {setting.length > 0 && (
        <section className={card} aria-label="I tuoi appunti Setting">
          <h2 className="px-3.5 pt-3 card-title">I tuoi appunti Setting</h2>
          <ul className="divide-y divide-[var(--border)]">
            {setting.map((n) => (
              <li key={n.id} className="px-3.5 py-3">
                {n.title && <p className="font-medium break-words">{n.title}</p>}
                {n.body && <p className="text-[15px] leading-snug break-words whitespace-pre-line text-ink-2">{n.body}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/** A gear set: its pieces, the average score and how those sessions went. */
function Combo({ c, unit }: { c: GearCombo; unit: SpeedUnit }) {
  const sp = (ms: number) => `${fmtSpeed(ms, unit)} ${SPEED_SHORT[unit]}`
  return (
    <div className="space-y-1 px-3.5 py-3">
      <div className="flex items-start gap-3">
        <ul className="min-w-0 flex-1">
          {c.gear.map((g) => (
            <li key={g.id} className="truncate font-medium">
              {gearLabel(g)}
            </li>
          ))}
        </ul>
        {c.score != null && (
          <p className="shrink-0 text-right">
            <span className="block font-display text-[28px] leading-none font-bold tabular">{c.score}</span>
            <span className="text-xs text-muted">punteggio</span>
          </p>
        )}
      </div>
      <p className="text-sm text-ink-2">
        {[
          c.sessions === 1 ? `1 uscita, il ${fmtDayYear(c.last)}` : `${c.sessions} uscite, l’ultima il ${fmtDayYear(c.last)}`,
          c.vmgUp != null && `VMG bolina ${sp(c.vmgUp)}`,
          c.vmgDown != null && `poppa ${sp(c.vmgDown)}`,
          c.best10s != null && `max 10 s ${sp(c.best10s)}`,
          c.foilShare != null && `in foil ${fmtPct(c.foilShare)}`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
    </div>
  )
}
