import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ScoreDial } from '../components/Scores'
import { card, instrumentLabel, StatTile, zones } from '../components/ui'
import { WindInput } from '../components/WindInput'
import { gearAdvice, type GearCombo } from '../lib/advice'
import { gearLabel } from '../lib/gear'
import { useGear } from '../lib/gearList'
import { useOwnSessions } from '../lib/gearUse'
import { useSeen } from '../lib/motion'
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
      <h1 className="page-title">Che attrezzatura metto?</h1>

      <div className="space-y-5 lg:grid lg:grid-cols-2 lg:items-start lg:gap-5 lg:space-y-0">
        <div className="space-y-5">
          <div className={`${card} p-3.5`}>
            <WindInput
              label="Vento previsto"
              name="windForecast"
              text={text}
              onText={(t) => setParams(t ? { vento: t } : {}, { replace: true })}
              unit={unit}
              autoFocus={!text}
            />
          </div>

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
                <Best key={top.key} c={top} unit={unit} />
              </>
            ))}
        </div>

        <div className="space-y-5">
          {rest.length > 0 && (
            <section className={card} aria-label="Le altre">
              <h2 className={`px-3.5 pt-3 ${instrumentLabel}`}>Le altre</h2>
              <ul className="divide-y divide-[var(--border)]">
                {rest.map((c) => (
                  <li key={c.key}>
                    <Combo c={c} unit={unit} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {setting.length > 0 && (
            <section className={card} aria-label="I tuoi appunti Setting">
              <h2 className={`px-3.5 pt-3 ${instrumentLabel}`}>I tuoi appunti Setting</h2>
              <ul className="divide-y divide-[var(--border)]">
                {setting.map((n) => (
                  <li key={n.id} className="px-3.5 py-3">
                    {n.title && <p className="font-display text-[19px] leading-tight font-semibold break-words">{n.title}</p>}
                    {n.body && <p className="text-[15px] leading-snug break-words whitespace-pre-line text-ink-2">{n.body}</p>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}

const count = (n: number) => (n === 1 ? '1 uscita' : `${n} uscite`)

/** The gear set that went best: its pieces, the average score and how those sessions went. */
function Best({ c, unit }: { c: GearCombo; unit: SpeedUnit }) {
  const [ref, seen] = useSeen<HTMLElement>()
  const u = SPEED_SHORT[unit]
  const title = c.score != null ? 'Ti è andata meglio' : 'La più usata'
  return (
    <section ref={ref} className={`${card} space-y-3 p-3.5`} aria-label={title}>
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <h2 className={instrumentLabel}>{title}</h2>
          <ul className="mt-1 font-display text-[23px] leading-[1.15] font-bold">
            {c.gear.map((g) => (
              <li key={g.id} className="text-balance">
                {gearLabel(g)}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-sm text-ink-2">
            {count(c.sessions)}, l’ultima il {fmtDayYear(c.last)}
          </p>
        </div>
        {c.score != null && <ScoreDial value={c.score} size={112} run={seen} />}
      </div>
      <div className={`${zones} [--cols:2] [--zone:var(--surface-2)]`}>
        {c.vmgUp != null && <StatTile label="VMG in bolina" value={fmtSpeed(c.vmgUp, unit)} unit={u} />}
        {c.vmgDown != null && <StatTile label="VMG in poppa" value={fmtSpeed(c.vmgDown, unit)} unit={u} />}
        {c.best10s != null && <StatTile label="Max su 10 s" value={fmtSpeed(c.best10s, unit)} unit={u} />}
        {c.foilShare != null && <StatTile label="In foil" value={fmtPct(c.foilShare)} />}
      </div>
    </section>
  )
}

/** Another gear set sailed in that wind, on a row. */
function Combo({ c, unit }: { c: GearCombo; unit: SpeedUnit }) {
  const vmg = [c.vmgUp != null && `${fmtSpeed(c.vmgUp, unit)} in bolina`, c.vmgDown != null && `${fmtSpeed(c.vmgDown, unit)} in poppa`].filter(Boolean).join(', ')
  return (
    <div className="flex items-center gap-3 px-3.5 py-3">
      <div className="min-w-0 flex-1">
        <p className="font-display text-[18px] leading-tight font-semibold">{c.gear.map(gearLabel).join(', ')}</p>
        <p className="mt-0.5 text-sm text-ink-2">
          {count(c.sessions)}
          {vmg && `, VMG ${vmg}`}
        </p>
      </div>
      {c.score != null && (
        <p className="big-number shrink-0 text-[36px]">
          <span className="sr-only">Punteggio </span>
          {c.score}
        </p>
      )}
    </div>
  )
}
