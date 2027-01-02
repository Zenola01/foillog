import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { btnSecondary, card } from '../components/ui'
import { OWNER } from '../config'
import { SATELLITE_NAMES } from '../lib/satellite'

/** Who receives what, and why. */
const SERVICES = [
  ['Supabase', 'gli account e i loro dati, in un database in Irlanda'],
  ['GitHub', 'le pagine del sito e l’ora esatta; registra l’indirizzo IP di chi le apre'],
  ['Esri e OpenFreeMap', 'le mappe; ricevono l’indirizzo IP e la zona che guardi'],
  ['Open-Meteo', 'il vento; riceve l’indirizzo IP, il giorno dell’uscita e la zona arrotondata a circa 1 km'],
  ['OpenStreetMap', 'il nome del posto; riceve l’indirizzo IP e il punto di partenza, o quello da cui filmi, arrotondato a circa 200 m (come Open-Meteo, per l’altitudine)'],
  ['Claude', 'solo se lo colleghi tu: legge le tue uscite, l’attrezzatura e gli appunti'],
]

/** /privacy — what FoilLog keeps, who sees it, how to have it deleted, and whose the maps and the programs in it are. */
export default function PrivacyPage() {
  return (
    <div className="max-w-2xl space-y-5">
      <h1 className="page-title">Privacy e crediti</h1>
      <div className={`${card} divide-y divide-[var(--border)]`}>
        <Part title="Chi gestisce FoilLog">
          {OWNER.name && OWNER.email ? (
            <p>
              {OWNER.name}, <Out href={`mailto:${OWNER.email}`}>{OWNER.email}</Out>. Il sito è gratuito, senza pubblicità e senza statistiche su chi lo usa.
            </p>
          ) : (
            <p className="text-critical">Mancano il nome e il contatto: vanno scritti in src/config.ts prima di pubblicare.</p>
          )}
        </Part>
        <Part title="Senza account">
          <p>
            Uscite, appunti e foto restano su questo dispositivo. Ai servizi qui sotto arriva solo ciò che serve per le mappe, il vento e il nome del posto. I video, anche quelli filmati qui, non lo
            lasciano mai, neanche con un account.
          </p>
        </Part>
        <Part title="Con un account">
          <p>
            FoilLog conserva sul server nome, email e password (cifrata, non la legge nessuno), che servono per l’account, le uscite che importi (traccia GPS, vento e note), l’attrezzatura, i commenti,
            gli appunti e le foto. Li usa solo per funzionare come gli chiedi (art. 6.1.b del GDPR). Il battito cardiaco resta sul dispositivo. Per iscriversi servono almeno 14 anni.
          </p>
        </Part>
        <Part title="Chi li vede">
          <p>
            Uscite, commenti e attrezzatura: le tue crew, tranne le uscite «solo per te». Appunti e foto: solo tu. Chi gestisce il sito può accedere al server per farlo funzionare e non usa i dati per
            altro.
          </p>
        </Part>
        <Part title="I servizi che usa">
          <dl className="space-y-1.5">
            {SERVICES.map(([name, what]) => (
              <div key={name}>
                <dt className="inline font-semibold text-ink">{name}</dt>
                <dd className="inline">: {what}</dd>
              </div>
            ))}
          </dl>
          <p>
            Ricevono questi dati perché il sito possa funzionare (art. 6.1.f del GDPR). Supabase è un’azienda di Singapore, GitHub ed Esri sono statunitensi: se dei dati escono dall’Europa valgono le
            clausole tipo della Commissione europea e, per GitHub ed Esri, il Data Privacy Framework.
          </p>
        </Part>
        <Part title="Su questo dispositivo">
          <p>
            Nessun cookie. Il browser tiene l’accesso, le impostazioni, i video filmati e le uscite importate; quelle della crew che hai aperto spariscono quando esci dall’account. Fotocamera, microfono
            e posizione si usano solo mentre filmi: la posizione resta nel file del video.
          </p>
        </Part>
        <Part title="Per quanto tempo">
          <p>
            Finché non li elimini: ogni uscita, video, commento e appunto dalla sua pagina, tutto l’account dalle{' '}
            <Link to="/impostazioni" className="underline">
              Impostazioni
            </Link>
            .
          </p>
        </Part>
        <Part title="I tuoi diritti">
          <p>
            Scrivendo a chi gestisce il sito puoi avere una copia dei tuoi dati, correggerli, eliminarli, limitarne l’uso od opporti. Puoi anche rivolgerti al{' '}
            <Out href="https://www.garanteprivacy.it">Garante per la protezione dei dati personali</Out>.
          </p>
        </Part>
        <Part title="In acqua">
          <p>Vento, punteggi e consigli sono stime: non usarli per decidere se è sicuro uscire.</p>
        </Part>
        <Part title="Crediti">
          <p>
            Foto satellitari {SATELLITE_NAMES} (Powered by <Out href="https://www.esri.com">Esri</Out>): si guardano qui, non si estraggono né si ridistribuiscono, secondo le{' '}
            <Out href="https://www.esri.com/en-us/legal/requirements/arcgis-location-platform-agreement">condizioni di Esri</Out>. Mappe{' '}
            <Out href="https://openfreemap.org">OpenFreeMap</Out>, © <Out href="https://www.openmaptiles.org">OpenMapTiles</Out>. Dati delle mappe e nomi dei posti ©{' '}
            <Out href="https://www.openstreetmap.org/copyright">OpenStreetMap</Out>, cercati con <Out href="https://nominatim.org">Nominatim</Out>. Vento e altitudini{' '}
            <Out href="https://open-meteo.com/">Open-Meteo</Out> (<Out href="https://creativecommons.org/licenses/by/4.0/deed.it">CC BY 4.0</Out>).
          </p>
          <Licences />
        </Part>
      </div>
      <p className="px-1 pb-4 text-xs text-ink-2">Aggiornata il 2 gennaio 2027</p>
    </div>
  )
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5 p-4 text-sm text-ink-2">
      <h2 className="card-title text-ink">{title}</h2>
      {children}
    </section>
  )
}

/** A link that leaves the site. */
function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="break-words underline">
      {children}
    </a>
  )
}

/** The licences of the programs and fonts inside FoilLog: a long text the build writes, fetched when asked for. */
function Licences() {
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState(false)
  if (text) return <pre className="max-h-[60vh] overflow-auto overscroll-contain rounded-xl bg-surface-2 p-3 font-sans text-xs whitespace-pre-wrap">{text}</pre>
  return (
    <>
      <button
        type="button"
        className={`${btnSecondary} mt-1.5`}
        onClick={async () => {
          setError(false)
          const r = await fetch(`${import.meta.env.BASE_URL}licenze.txt`).catch(() => null)
          // In development there is no such file, and the page itself comes instead.
          if (r?.ok && r.headers.get('content-type')?.startsWith('text/plain')) setText(await r.text())
          else setError(true)
        }}
      >
        Licenze dei programmi usati
      </button>
      {error && <p className="text-critical">Non riesco a leggerle: controlla la connessione.</p>}
    </>
  )
}
