import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useConfirm } from '../components/Confirm'
import { IconChevron } from '../components/icons'
import { btnPrimary, btnSecondary, card, CardTitle, Segmented } from '../components/ui'
import { useAuth } from '../lib/auth'
import { deleteAccount } from '../lib/cloud'
import { forgetAccount } from '../lib/forget'
import { GEAR_KINDS } from '../lib/gear'
import { useGear } from '../lib/gearList'
import { useLibrary } from '../lib/library'
import { useSettings } from '../lib/settings'
import type { GearItem } from '../lib/types'
import { fmtNum, MS_TO_KN, SPEED_SHORT, toUnit } from '../lib/units'

/** The app's version: when the commit it was built from was made, «9 dic 2026, 15:42». */
const VERSION = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(
  new Date(__APP_VERSION__),
)

/** What the gear list holds, «2 ali, 1 tavola, 1 foil». */
function gearSummary(items: GearItem[]): string {
  const active = items.filter((g) => !g.retired)
  return GEAR_KINDS.flatMap((k) => {
    const n = active.filter((g) => g.kind === k.id).length
    const word = k.id === 'other' ? (n === 1 ? 'altro' : 'altri') : (n === 1 ? k.name : k.plural).toLowerCase()
    return n ? [`${n} ${word}`] : []
  }).join(', ')
}

export default function SettingsPage() {
  const { settings, update } = useSettings()
  const { sessions, removeAll, reanalyzeAll, forgetClouds } = useLibrary()
  const { user, profile, signOut, rename } = useAuth()
  const { items: gear } = useGear()
  const [accountError, setAccountError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  /** How the deletion of the account went. */
  const [deleted, setDeleted] = useState<{ ok: boolean; text: string } | null>(null)
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState(settings.riderName)
  // Opened from «Come esporto i miei file?» and the like: straight to the guides, after the shell has gone to the top.
  const guide = useSearchParams()[0].get('guida')
  const guides = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!guide) return
    const id = requestAnimationFrame(() => (document.getElementById(`guida-${guide}`) ?? guides.current)?.scrollIntoView({ block: 'start' }))
    return () => cancelAnimationFrame(id)
  }, [guide])

  // Recompute stored summaries a moment after the threshold stops changing.
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    const id = setTimeout(async () => {
      setBusy(true)
      try {
        await reanalyzeAll(settings.foilOnKn)
      } finally {
        setBusy(false)
      }
    }, 700)
    return () => clearTimeout(id)
  }, [settings.foilOnKn, reanalyzeAll])

  const thrInUnit = toUnit(settings.foilOnKn / MS_TO_KN, settings.speedUnit)
  const u = SPEED_SHORT[settings.speedUnit]
  const listed = !!gear?.some((g) => !g.retired)

  return (
    <div className="space-y-5">
      <h1 className="page-title">Impostazioni</h1>

      <div className="space-y-5 lg:grid lg:grid-cols-2 lg:items-start lg:gap-5 lg:space-y-0">
        <div className="space-y-5">
          <section className={`${card} space-y-3 p-4`}>
            <h2 className="card-title">Account e crew</h2>
            {user ? (
              <>
                <label className="block text-sm">
                  <span className="block text-ink-2">Il tuo nome nella crew</span>
                  <input
                    name="displayName"
                    autoComplete="nickname"
                    key={profile?.display_name}
                    defaultValue={profile?.display_name ?? ''}
                    maxLength={40}
                    onBlur={(e) => {
                      const v = e.target.value.trim()
                      if (v && v !== profile?.display_name) rename(v).catch((err: Error) => setAccountError(err.message))
                    }}
                    className="mt-2 w-full max-w-xs rounded-lg border border-line bg-surface px-3 py-2 text-base"
                  />
                </label>
                {accountError && <p className="text-sm text-critical">{accountError}</p>}
                <div className="flex flex-wrap gap-2">
                  <Link to="/crew" className={btnSecondary}>
                    Le tue crew
                  </Link>
                  <button type="button" className={btnSecondary} onClick={() => signOut().then(forgetAccount)}>
                    Esci
                  </button>
                </div>
                <p className="text-xs break-words text-muted">{user.email}</p>
              </>
            ) : (
              <>
                <p className="text-sm text-ink-2">Con un account gratuito condividi le uscite con la tua crew.</p>
                <Link to="/accedi" className={btnPrimary}>
                  Entra o crea un account
                </Link>
              </>
            )}
          </section>

          <section className={`${card} space-y-3 p-4`}>
            <div>
              <h2 className="card-title">Attrezzatura</h2>
              {gear && listed && <p className="text-sm text-ink-2">{gearSummary(gear)}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              {listed && (
                <>
                  <Link to="/attrezzatura" className={btnSecondary}>
                    La tua lista
                  </Link>
                  <Link to="/attrezzatura/usura" className={btnSecondary}>
                    Usura
                  </Link>
                </>
              )}
              <Link to="/attrezzatura?aggiungi=1" className={btnSecondary}>
                Aggiungi
              </Link>
            </div>
          </section>

          <section className={`${card} divide-y divide-[var(--border)]`}>
            {!user && (
              <label className="block p-4">
                <span className="card-title block">Il tuo nome</span>
                <input
                  name="riderName"
                  autoComplete="nickname"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={() => update({ riderName: name.trim() })}
                  placeholder="Io"
                  className="mt-2 w-full max-w-xs rounded-lg border border-line bg-surface px-3 py-2 text-base"
                />
              </label>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 p-4">
              <p className="card-title">Velocità</p>
              <Segmented
                compact
                label="Unità di velocità"
                value={settings.speedUnit}
                onChange={(v) => update({ speedUnit: v })}
                options={[
                  { value: 'kn', label: 'Nodi' },
                  { value: 'kmh', label: 'km/h' },
                  { value: 'ms', label: 'm/s' },
                ]}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 p-4">
              <p className="card-title">Distanze</p>
              <Segmented
                compact
                label="Unità di distanza"
                value={settings.distUnit}
                onChange={(v) => update({ distUnit: v })}
                options={[
                  { value: 'km', label: 'Chilometri' },
                  { value: 'nm', label: 'Miglia' },
                ]}
              />
            </div>
            <div className="space-y-2 p-4">
              <CardTitle
                help="Sopra questa velocità, tenuta per 3 secondi, sei in volo. Abbassala se usi attrezzatura grande e decolli piano."
                aside={
                  <p className="font-display text-[22px] leading-none font-bold tabular">
                    {fmtNum(thrInUnit, settings.speedUnit === 'ms' ? 1 : 0)} <span className="text-[16px] font-semibold text-ink-2">{u}</span>
                  </p>
                }
              >
                Soglia del foil
              </CardTitle>
              <input
                type="range"
                min={4}
                max={14}
                step={0.5}
                value={settings.foilOnKn}
                onChange={(e) => update({ foilOnKn: Number(e.target.value) })}
                aria-label="Soglia del foil"
                className="block h-8 w-full accent-[var(--accent-btn)]"
              />
              {busy && <p className="text-sm text-ink-2">Ricalcolo le uscite…</p>}
            </div>
          </section>
        </div>

        <div className="space-y-5">
          <section ref={guides} className={`${card} scroll-mt-4`} aria-label="Guide">
            <Guide title="Caricare dal Vakaros">
              <p>
                Nell'app Vakaros Connect apri la sezione delle sessioni, scarica l'uscita dallo strumento e scegli Esporta, formato VKX: contiene
                anche sbandamento e beccheggio. Poi:
              </p>
              <ul className="list-disc space-y-1 pl-5">
                <li>
                  sull'iPhone, senza salvare il file: Condividi, <b className="text-ink">FoilLog</b> (il comando rapido qui sotto), poi in FoilLog
                  tocca <b className="text-ink">Incolla</b>;
                </li>
                <li>oppure salva il file in File e caricalo con «Scegli i file»;</li>
                <li>sul Mac puoi anche copiare il file e incollarlo in FoilLog con ⌘V.</li>
              </ul>
            </Guide>
            <Guide id="guida-comando" title="Il comando rapido «FoilLog»" open={guide === 'comando'}>
              <p>
                L'iPhone non fa comparire le web app nel menu Condividi; un comando rapido sì, e copia la traccia come testo da incollare in
                FoilLog. Si prepara una volta sola, nell'app Comandi:
              </p>
              <ol className="list-decimal space-y-1 pl-5">
                <li>tocca + e chiama il nuovo comando «FoilLog»;</li>
                <li>
                  nei dettagli del comando (icona ⓘ) attiva <b className="text-ink">Mostra nel foglio di condivisione</b>;
                </li>
                <li>
                  aggiungi l'azione che codifica in <b className="text-ink">base64</b> (cercala scrivendo «base64») e fai codificare l'input del
                  comando rapido;
                </li>
                <li>
                  aggiungi l'azione <b className="text-ink">Copia negli appunti</b>;
                </li>
                <li>se vuoi, aggiungi «Mostra notifica» con il testo «Traccia copiata: apri FoilLog e tocca Incolla».</li>
              </ol>
              <p>
                Da Vakaros tocca Condividi e poi «FoilLog», in fondo al menu; apri FoilLog e tocca Incolla. Se non lo trovi, in fondo al menu
                Condividi tocca «Modifica azioni» e aggiungilo.
              </p>
            </Guide>
            <Guide title="Caricare dall'Apple Watch o dall'iPhone">
              <p>
                Usa un'app che esporta in GPX, per esempio WorkOutDoors o Waterspeed, oppure HealthFit per gli allenamenti già salvati in Salute.
                Esporta in GPX, salva in File e caricalo qui. Da Strava puoi scaricare il GPX delle tue attività dal sito.
              </p>
            </Guide>
            <Guide title="Installare FoilLog su iPhone e iPad">
              <p>
                Apri questa pagina in Safari, tocca Condividi e poi «Aggiungi alla schermata Home». FoilLog si aprirà a tutto schermo come un'app,
                anche senza connessione.
              </p>
            </Guide>
          </section>

          <section className={`${card} space-y-3 p-4 text-sm`}>
            <h2 className="card-title">I tuoi dati</h2>
            <div className="flex flex-wrap gap-2">
              <Link to="/privacy" className={btnSecondary}>
                Privacy e crediti
              </Link>
              <button
                type="button"
                className={`${btnSecondary} text-critical!`}
                disabled={!sessions?.length}
                onClick={async () => {
                  if (await confirm('Eliminare tutte le uscite da questo dispositivo? Quelle condivise restano nella crew.', { confirmLabel: 'Elimina', danger: true }))
                    await removeAll()
                }}
              >
                Elimina le uscite da questo dispositivo
              </button>
              {user && (
                <button
                  type="button"
                  className={`${btnSecondary} text-critical!`}
                  disabled={deleting}
                  onClick={async () => {
                    if (
                      !(await confirm(
                        'Eliminare per sempre il tuo account? Spariscono dal server le uscite, l’attrezzatura, i commenti, gli appunti e le foto. Restano solo le uscite importate su questo dispositivo.',
                        { confirmLabel: 'Elimina tutto', danger: true },
                      ))
                    )
                      return
                    setDeleting(true)
                    setDeleted(null)
                    try {
                      await deleteAccount(user.id)
                      await forgetClouds()
                      await signOut()
                      await forgetAccount()
                      setDeleted({ ok: true, text: 'Account eliminato.' })
                    } catch (e) {
                      setDeleted({ ok: false, text: e instanceof Error ? e.message : String(e) })
                    } finally {
                      setDeleting(false)
                    }
                  }}
                >
                  {deleting ? 'Elimino…' : 'Elimina il tuo account'}
                </button>
              )}
            </div>
            {deleted && (
              <p role="status" className={deleted.ok ? 'text-ink-2' : 'text-critical'}>
                {deleted.text}
              </p>
            )}
          </section>

          <p className="px-1 pb-4 text-xs text-ink-2">
            FoilLog, versione {VERSION}
            {__APP_COMMIT__ && ` (${__APP_COMMIT__})`}
          </p>
        </div>
      </div>
    </div>
  )
}

/** How something is done, folded away until it is needed. */
function Guide({ id, title, open, children }: { id?: string; title: string; open?: boolean; children: ReactNode }) {
  return (
    <details id={id} open={open} className="group scroll-mt-4 border-t border-line first:border-t-0">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl px-4 py-3.5 outline-offset-[-2px] [&::-webkit-details-marker]:hidden">
        <span className="card-title min-w-0 flex-1">{title}</span>
        <IconChevron width={18} height={18} className="shrink-0 rotate-90 text-ink-2 transition-transform group-open:-rotate-90" />
      </summary>
      <div className="space-y-2 px-4 pb-4 text-sm text-ink-2">{children}</div>
    </details>
  )
}
