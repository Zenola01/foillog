import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useConfirm } from '../components/Confirm'
import { Avatar, RequireAuth } from '../components/RequireAuth'
import { btnGhost, btnPrimary, btnSecondary, card } from '../components/ui'
import { useAuth } from '../lib/auth'
import { createCrew, crewNameByCode, inviteLink, joinCrew, leaveCrew, myCrews, removeMember, renewInvite, type Crew } from '../lib/cloud'

export default function CrewPage() {
  return (
    <RequireAuth why="Crea la tua crew o entra in quella degli amici">
      <Crews />
    </RequireAuth>
  )
}

function Crews() {
  const { user } = useAuth()
  const [crews, setCrews] = useState<Crew[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  // Already in a crew, making another or joining one is behind a button.
  const [open, setOpen] = useState<'join' | 'create' | null>(null)
  /** The crew its owner is changing: who is in it, and the invite code. */
  const [managing, setManaging] = useState<string | null>(null)
  const confirm = useConfirm()

  const load = useCallback(() => {
    myCrews()
      .then(setCrews)
      .catch((e: Error) => setError(e.message))
  }, [])
  useEffect(load, [load])

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      setOpen(null)
      load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <h1 className="page-title">Crew</h1>
      {error && <p className="rounded-lg bg-surface-2 px-4 py-3 text-sm text-critical">{error}</p>}
      {crews == null && !error && <p className="text-ink-2">Caricamento…</p>}

      {crews?.map((c) => {
        const link = inviteLink(c.invite_code)
        const mine = c.members.some((m) => m.user_id === user?.id && m.role === 'owner')
        const changing = mine && managing === c.id
        const after = c.members.length === 1 ? ' Resta vuota, quindi viene eliminata.' : mine ? ' La gestirà chi c’è da più tempo.' : ''
        return (
          <section key={c.id} className={`${card} max-w-2xl space-y-3 p-4`}>
            <div className="flex items-start gap-2">
              <h2 className="min-w-0 flex-1 font-display text-[24px] leading-tight font-bold">{c.name}</h2>
              {mine && (
                <button type="button" className={btnGhost} aria-pressed={changing} onClick={() => setManaging(changing ? null : c.id)}>
                  {changing ? 'Fatto' : 'Gestisci'}
                </button>
              )}
              <button
                type="button"
                className={`${btnGhost} text-critical`}
                onClick={async () => {
                  if (await confirm(`Uscire dalla crew «${c.name}»? Non vedrai più le loro uscite.${after}`, { confirmLabel: 'Esci', danger: true }))
                    void run(() => leaveCrew(c.id, user!.id))
                }}
              >
                Esci
              </button>
            </div>
            <ul className="flex flex-wrap gap-x-3 gap-y-4">
              {c.members.map((m) => (
                <li key={m.user_id}>
                  <Link to={`/rider/${m.user_id}`} className="press flex w-[4.5rem] flex-col items-center gap-1.5 rounded-xl">
                    <Avatar name={m.profile?.display_name ?? '?'} size={60} />
                    <span className="w-full truncate text-center font-display text-[16px] leading-tight font-semibold">
                      {m.user_id === user?.id ? 'Tu' : (m.profile?.display_name ?? 'Rider')}
                    </span>
                  </Link>
                  {changing && m.user_id !== user?.id && (
                    <button
                      type="button"
                      className={`${btnGhost} w-full text-critical`}
                      disabled={busy}
                      onClick={async () => {
                        const who = m.profile?.display_name ?? 'questa persona'
                        if (
                          await confirm(`Togliere ${who} dalla crew «${c.name}»? Cambia anche il codice d’invito, così non può rientrare con quello vecchio.`, {
                            confirmLabel: 'Togli',
                            danger: true,
                          })
                        )
                          void run(() => removeMember(c.id, m.user_id))
                      }}
                    >
                      Togli
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-end justify-between gap-3 border-t border-line pt-3">
              <p>
                <span className="block font-display text-[15px] leading-tight font-semibold text-ink-2">Codice d’invito</span>
                <span className="font-display text-[26px] leading-tight font-bold tracking-wide tabular select-all">{c.invite_code}</span>
              </p>
              <div className="flex flex-wrap gap-2">
                {changing && (
                  <button
                    type="button"
                    className={btnSecondary}
                    disabled={busy}
                    onClick={async () => {
                      if (await confirm('Cambiare il codice d’invito? Quello di adesso e i link già mandati smettono di funzionare.', { confirmLabel: 'Cambia' }))
                        void run(() => renewInvite(c.id))
                    }}
                  >
                    Cambia codice
                  </button>
                )}
                {typeof navigator.share === 'function' && (
                  <button
                    type="button"
                    className={btnPrimary}
                    onClick={() => navigator.share({ title: 'FoilLog', text: `Entra nella crew «${c.name}» su FoilLog`, url: link }).catch(() => {})}
                  >
                    Invita
                  </button>
                )}
                <button
                  type="button"
                  className={btnSecondary}
                  onClick={() =>
                    navigator.clipboard
                      .writeText(link)
                      .then(() => setCopied(c.id))
                      .catch(() => setError('Non riesco a copiare: tieni premuto sul codice per copiarlo.'))
                  }
                >
                  {copied === c.id ? 'Link copiato' : 'Copia il link'}
                </button>
              </div>
            </div>
          </section>
        )
      })}

      {!!crews?.length && open == null && (
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <button type="button" className={btnSecondary} onClick={() => setOpen('join')}>
            Ho un codice
          </button>
          <button type="button" className={btnSecondary} onClick={() => setOpen('create')}>
            Nuova crew
          </button>
        </div>
      )}

      {(crews?.length === 0 || open === 'create') && (
        <form
          className={`${card} max-w-2xl space-y-2 p-4`}
          onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim()) return
            void run(async () => {
              await createCrew(name)
              setName('')
            })
          }}
        >
          <p className="font-display text-[19px] leading-tight font-semibold">{crews?.length ? 'Crea un’altra crew' : 'Crea la tua crew'}</p>
          <div className="flex gap-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              name="crewName"
              autoComplete="off"
              placeholder="Es. Barcola Wing…"
              className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-base"
            />
            <button type="submit" className={btnPrimary} disabled={busy || !name.trim()}>
              Crea
            </button>
          </div>
        </form>
      )}

      {(crews?.length === 0 || open === 'join') && (
        <form
          className={`${card} max-w-2xl space-y-2 p-4`}
          onSubmit={(e) => {
            e.preventDefault()
            if (!code.trim()) return
            void run(async () => {
              await joinCrew(code)
              setCode('')
            })
          }}
        >
          <p className="font-display text-[19px] leading-tight font-semibold">Hai un codice d'invito?</p>
          <div className="flex gap-2">
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              maxLength={20}
              name="inviteCode"
              autoComplete="off"
              spellCheck={false}
              placeholder="Es. 4F2A9C1B…"
              className="tabular min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-base"
            />
            <button type="submit" className={btnSecondary} disabled={busy || !code.trim()}>
              Entra
            </button>
          </div>
        </form>
      )}
    </div>
  )
}

/** Opened from an invite link: #/entra/CODE */
export function JoinPage() {
  const { code = '' } = useParams()
  const { ready, user } = useAuth()
  const next = encodeURIComponent(`/entra/${code}`)
  if (!ready) return <p className="py-16 text-center text-ink-2">Caricamento…</p>
  if (!user) {
    return (
      <div className={`${card} mx-auto max-w-md space-y-3 p-5`}>
        <p className="font-display text-[24px] leading-tight font-bold">Ti hanno invitato in una crew su FoilLog</p>
        <p className="text-sm text-ink-2">
          FoilLog analizza le uscite in wing foil e le condivide con gli amici. Crea un account (è gratis) per entrare nella crew.
        </p>
        <div className="flex flex-wrap gap-2">
          <Link to={`/accedi?mode=signup&next=${next}`} className={btnPrimary}>
            Crea un account
          </Link>
          <Link to={`/accedi?next=${next}`} className={btnSecondary}>
            Ho già un account
          </Link>
        </div>
      </div>
    )
  }
  return <JoinConfirm code={code} />
}

function JoinConfirm({ code }: { code: string }) {
  const navigate = useNavigate()
  const [name, setName] = useState<string | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    crewNameByCode(code)
      .then(setName)
      .catch((e: Error) => setError(e.message))
  }, [code])
  if (error) return <p className={`${card} p-4 text-sm text-critical`}>{error}</p>
  if (name === undefined) return <p className="py-16 text-center text-ink-2">Controllo l'invito…</p>
  if (name === null) {
    return (
      <div className={`${card} mx-auto max-w-md space-y-3 p-5`}>
        <p className="font-display text-[19px] leading-tight font-semibold">Invito non valido</p>
        <p className="text-sm text-ink-2">Il codice «{code}» non corrisponde a nessuna crew. Chiedi un nuovo link a chi ti ha invitato.</p>
        <Link to="/crew" className={btnSecondary}>
          Vai alle crew
        </Link>
      </div>
    )
  }
  return (
    <div className={`${card} mx-auto max-w-md space-y-3 p-5`}>
      <p className="font-display text-[24px] leading-tight font-bold">Entrare nella crew «{name}»?</p>
      <p className="text-sm text-ink-2">Vedrai le uscite dei membri e loro vedranno le tue (tranne quelle «solo per me»).</p>
      <button
        type="button"
        className={btnPrimary}
        onClick={() =>
          joinCrew(code)
            .then(() => navigate('/crew'))
            .catch((e: Error) => setError(e.message))
        }
      >
        Entra nella crew
      </button>
    </div>
  )
}
