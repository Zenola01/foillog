import { Link } from 'react-router-dom'
import { btnPrimary, card, instrumentLabel, LedBar } from '../components/ui'
import { gearLabel, GEAR_KINDS, type GearUse } from '../lib/gear'
import { useGear } from '../lib/gearList'
import { useGearUse } from '../lib/gearUse'
import { useSettings, type Settings } from '../lib/settings'
import type { GearItem } from '../lib/types'
import { fmtDayYear, fmtDist, fmtDuration } from '../lib/units'

/** /attrezzatura/usura — how much each piece of gear has been used, time on the water first. */
export default function GearWearPage() {
  const { items, error } = useGear()
  const use = useGearUse()
  const { settings } = useSettings()

  if (!items || !use) {
    return error ? (
      <p className={`${card} p-4 text-sm text-critical`}>{error}</p>
    ) : (
      <p className="py-16 text-center text-ink-2">Carico l’attrezzatura…</p>
    )
  }
  // The most used first, what was never picked last.
  const hours = (g: GearItem) => use.get(g.id)?.duration ?? -1
  const most = Math.max(0, ...items.map(hours))
  const byUse = (a: GearItem, b: GearItem) => hours(b) - hours(a) || gearLabel(a).localeCompare(gearLabel(b), 'it')
  const groups = [
    ...GEAR_KINDS.map((k) => ({ key: k.id, title: k.plural, of: items.filter((g) => !g.retired && g.kind === k.id) })),
    { key: 'retired', title: 'Non più in uso', of: items.filter((g) => g.retired) },
  ].filter((g) => g.of.length > 0)

  return (
    <div className="space-y-5">
      <h1 className="page-title">Usura dell’attrezzatura</h1>
      {groups.length === 0 ? (
        <div className={`${card} max-w-2xl space-y-3 p-4`}>
          <p className="text-sm text-ink-2">La tua lista è vuota: aggiungi ali, tavole e foil.</p>
          <Link to="/attrezzatura?aggiungi=1" className={btnPrimary}>
            Aggiungi attrezzatura
          </Link>
        </div>
      ) : (
        <div className="space-y-5 lg:grid lg:grid-cols-3 lg:items-start lg:gap-5 lg:space-y-0">
          {groups.map((g) => (
            <section key={g.key} className={card} aria-label={g.title}>
              <h2 className={`px-3.5 pt-3 ${instrumentLabel}`}>{g.title}</h2>
              <ul className="divide-y divide-[var(--border)]">
                {[...g.of].sort(byUse).map((x) => (
                  <WearRow key={x.id} g={x} use={use.get(x.id)} most={most} settings={settings} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

/** Its hours on the water, against those of the piece used the most. */
function WearRow({ g, use, most, settings }: { g: GearItem; use: GearUse | undefined; most: number; settings: Settings }) {
  return (
    <li className="space-y-1.5 px-3.5 py-3">
      <div className="flex items-baseline gap-3">
        <p className="min-w-0 flex-1 truncate font-display text-[19px] leading-tight font-semibold">{gearLabel(g)}</p>
        <p className="shrink-0 font-display text-[24px] leading-none font-bold tabular">{use ? fmtDuration(use.duration) : '–'}</p>
      </div>
      <LedBar quiet value={use && most > 0 ? (use.duration / most) * 100 : 0} />
      <p className="text-sm text-ink-2">
        {use
          ? [
              use.sessions === 1 ? '1 uscita' : `${use.sessions} uscite`,
              fmtDist(use.distance, settings.distUnit),
              `${fmtDuration(use.foilTime)} in foil`,
              use.sessions > 1 ? `dal ${fmtDayYear(use.first)}` : `il ${fmtDayYear(use.last)}`,
            ].join(', ')
          : 'Mai usata'}
      </p>
    </li>
  )
}
