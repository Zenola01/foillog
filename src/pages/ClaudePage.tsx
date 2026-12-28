import { useEffect, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { RequireAuth } from '../components/RequireAuth'
import { btnGhost, btnPrimary, btnSecondary, card } from '../components/ui'
import { CLAUDE_URL } from '../config'
import { useAuth } from '../lib/auth'
import { answerClaude, claudeAsks, claudeSince, disconnectClaude } from '../lib/claudeLink'
import { fmtDayYear } from '../lib/units'

const CONNECTORS = 'https://claude.ai/customize/connectors'

const said = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** /appunti/claude — how the rider connects their own Claude, to ask it about their sessions. */
export default function ClaudePage() {
  return (
    <RequireAuth why="Entra per collegare Claude alle tue uscite">
      <div className="max-w-2xl space-y-5">
        <div>
          <h1 className="page-title">Chiedi a Claude</h1>
          <p className="mt-1.5 text-sm text-ink-2">Risponde guardando le uscite che hai caricato, l’attrezzatura e gli appunti: «Come vanno le mie strambate?», «Che ala metto con 18 nodi?».</p>
        </div>
        <Connection />
      </div>
    </RequireAuth>
  )
}

function Connection() {
  /** Undefined until known. */
  const [since, setSince] = useState<number | null>()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [left, setLeft] = useState(false)

  useEffect(() => {
    let alive = true
    const look = () =>
      claudeSince().then(
        (t) => {
          if (!alive) return
          setSince(t)
          setError(null)
        },
        (e) => alive && setError(said(e)),
      )
    look()
    // Back from Claude, where the rider has just connected it.
    const back = () => {
      if (!document.hidden) look()
    }
    document.addEventListener('visibilitychange', back)
    return () => {
      alive = false
      document.removeEventListener('visibilitychange', back)
    }
  }, [])

  if (since === undefined) return error ? <p className={`${card} p-4 text-sm text-critical`}>{error}</p> : <p className="py-16 text-center text-ink-2">Caricamento…</p>
  return (
    <>
      {since == null ? (
        <>
          {left && <p className="text-sm text-ink-2">Scollegato. Per un’ora al massimo Claude può ancora leggere.</p>}
          <Steps />
        </>
      ) : (
        <>
          <div className={`${card} flex items-center justify-between gap-3 py-2 pr-2 pl-3.5`}>
            <p>Collegato dal {fmtDayYear(since)}</p>
            <button
              type="button"
              className={`${btnGhost} text-critical`}
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                setError(null)
                try {
                  await disconnectClaude()
                  setSince(null)
                  setLeft(true)
                } catch (e) {
                  setError(said(e))
                } finally {
                  setBusy(false)
                }
              }}
            >
              Scollega
            </button>
          </div>
          <a href="https://claude.ai/new" target="_blank" rel="noreferrer" className={btnPrimary}>
            Apri Claude
          </a>
          <p className="text-sm text-ink-2">Se in una chat non trova FoilLog, accendilo dal «+», alla voce «Connettori».</p>
        </>
      )}
      {error && <p className="text-sm text-critical">{error}</p>}
    </>
  )
}

function Steps() {
  /** False when the browser does not let it be copied: then it is written out. */
  const [copied, setCopied] = useState<boolean | null>(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(CLAUDE_URL)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  return (
    <ol className={`${card} divide-y divide-[var(--border)]`}>
      <Step n={1} text="Copia l’indirizzo da dare a Claude">
        <button type="button" className={btnPrimary} onClick={copy}>
          {copied ? 'Copiato' : 'Copia'}
        </button>
        {copied === false && <p className="text-sm break-all text-ink-2 select-all">{CLAUDE_URL}</p>}
      </Step>
      <Step n={2} text="Tra i connettori di Claude premi «Aggiungi», poi «Aggiungi connettore personalizzato»: incollalo e chiamalo FoilLog">
        <a href={CONNECTORS} target="_blank" rel="noreferrer" className={btnSecondary}>
          Apri i connettori
        </a>
      </Step>
      <Step n={3} text="Premi «Connetti»: si riapre FoilLog, scegli «Consenti»" />
    </ol>
  )
}

function Step({ n, text, children }: { n: number; text: string; children?: ReactNode }) {
  return (
    <li className="flex gap-3.5 p-3.5">
      <span aria-hidden className="big-number w-5 shrink-0 text-[30px] text-ink-2">
        {n}
      </span>
      <div className="min-w-0 flex-1 space-y-3 pt-0.5">
        <p>{text}</p>
        {children}
      </div>
    </li>
  )
}

/** /appunti/claude/consenti?authorization_id=… — where Supabase sends the rider who presses «Connetti» in Claude. */
export function ClaudeConsentPage() {
  const [params] = useSearchParams()
  const id = params.get('authorization_id') ?? ''
  return (
    <RequireAuth why="Entra per collegare Claude alle tue uscite">
      <Consent key={id} id={id} />
    </RequireAuth>
  )
}

function Consent({ id }: { id: string }) {
  const { user, profile } = useAuth()
  const [state, setState] = useState<'reading' | 'asking' | 'leaving'>('reading')
  const [error, setError] = useState<string | null>(null)

  const leave = (to: string) => {
    setState('leaving')
    location.replace(to)
  }
  useEffect(() => {
    let alive = true
    claudeAsks(id).then(
      (back) => alive && (back ? leave(back) : setState('asking')),
      (e) => alive && setError(said(e)),
    )
    return () => {
      alive = false
    }
  }, [id])

  const answer = async (yes: boolean) => {
    setState('leaving')
    try {
      leave(await answerClaude(id, yes))
    } catch (e) {
      setError(said(e))
    }
  }

  return (
    <div className="mx-auto max-w-md space-y-4">
      <h1 className="page-title">Collegare Claude?</h1>
      {error ? (
        <p className={`${card} p-4 text-sm text-critical`}>{error}</p>
      ) : state === 'reading' ? (
        <p className="py-16 text-center text-ink-2">Caricamento…</p>
      ) : (
        <div className={`${card} space-y-4 p-4`}>
          <p>
            Da claude.ai potrà leggere le uscite, l’attrezzatura e gli appunti di <strong className="font-semibold">{profile?.display_name || user?.email}</strong>. Non può cambiare nulla e non vede la
            crew.
          </p>
          <p className="text-sm text-ink-2">Consenti solo se l’hai appena chiesto tu da Claude.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnPrimary} disabled={state === 'leaving'} onClick={() => answer(true)}>
              {state === 'leaving' ? 'Torno su Claude…' : 'Consenti'}
            </button>
            <button type="button" className={btnSecondary} disabled={state === 'leaving'} onClick={() => answer(false)}>
              Annulla
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
