import { Link } from 'react-router-dom'
import { btnPrimary, card } from '../components/ui'
import { gearLabel, GEAR_KINDS, type GearUse } from '../lib/gear'
import { useGear } from '../lib/gearList'
import { useGearUse } from '../lib/gearUse'
import { useSettings, type Settings } from '../lib/settings'
import type { GearItem } from '../lib/types'
import { fmtDayYear, fmtDist, fmtDuration, fmtShortDate } from '../lib/units'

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
  const byUse = (a: GearItem, b: GearItem) => hours(b) - hours(a) || gearLabel(a).localeCompare(gearLabel(b), 'it')
  const groups = [
    ...GEAR_KINDS.map((k) => ({ key: k.id, title: k.plural, of: items.filter((g) => !g.retired && g.kind === k.id) })),
    { key: 'retired', title: 'Non più in uso', of: items.filter((g) => g.retired) },
  ].filter((g) => g.of.length > 0)

  return (
    <div className="space-y-5">
      <div>
        <h1 className="page-title">Usura dell’attrezzatura</h1>
        <p className="text-sm text-ink-2">Le ore in acqua di ogni pezzo, dalle uscite dove l’hai scelto.</p>
      </div>
      {groups.length === 0 ? (
        <div className={`${card} space-y-3 p-4`}>
          <p className="text-sm text-ink-2">La tua lista è vuota: aggiungi ali, tavole e foil, poi scegli in ogni uscita cosa hai usato.</p>
          <Link to="/attrezzatura?aggiungi=1" className={btnPrimary}>
            Aggiungi attrezzatura
          </Link>
        </div>
      ) : (
        groups.map((g) => (
          <section key={g.key} className={card} aria-label={g.title}>
            <h2 className="px-3.5 pt-3 card-title">{g.title}</h2>
            <ul className="divide-y divide-[var(--border)]">
              {[...g.of].sort(byUse).map((x) => (
                <WearRow key={x.id} g={x} use={use.get(x.id)} settings={settings} />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  )
}

function WearRow({ g, use, settings }: { g: GearItem; use: GearUse | undefined; settings: Settings }) {
  return (
    <li className="space-y-1 px-3.5 py-3">
      <div className="flex items-baseline gap-3">
        <p className="min-w-0 flex-1 truncate font-medium">{gearLabel(g)}</p>
        <p className="shrink-0 font-display text-[20px] leading-none font-bold tabular">{use ? fmtDuration(use.duration) : '–'}</p>
      </div>
      <p className="text-sm text-ink-2">
        {use
          ? [
              use.sessions === 1 ? '1 uscita' : `${use.sessions} uscite`,
              `${fmtDuration(use.foilTime)} in foil`,
              fmtDist(use.distance, settings.distUnit),
              use.sessions > 1 ? `dal ${fmtDayYear(use.first)}, ultima il ${fmtShortDate(use.last)}` : `il ${fmtDayYear(use.last)}`,
            ].join(' · ')
          : 'Non ancora scelta in un’uscita'}
      </p>
    </li>
  )
}
