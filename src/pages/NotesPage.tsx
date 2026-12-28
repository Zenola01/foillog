import { useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useConfirm } from '../components/Confirm'
import { IconPlus } from '../components/icons'
import { btnGhost, btnPrimary, btnSecondary, card } from '../components/ui'
import { useNotes } from '../lib/notes'
import type { Note } from '../lib/types'
import { fmtDayYear } from '../lib/units'

type NoteFields = Pick<Note, 'title' | 'body'>

/** /appunti — what the rider wants to remember on the water: mistakes in the manoeuvres, settings… */
export default function NotesPage() {
  const { notes, error, inAccount, save, remove } = useNotes()
  const confirm = useConfirm()
  // «Nuovo appunto» in the settings opens the form straight away.
  const [params] = useSearchParams()
  const [adding, setAdding] = useState(params.has('nuovo'))
  const [failed, setFailed] = useState<string | null>(null)

  const store = async (n: Note) => {
    setFailed(null)
    try {
      await save(n)
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e))
      throw e
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="page-title">Appunti</h1>
        <p className="text-sm text-ink-2">
          Le cose da ricordare in acqua: errori nelle manovre, regolazioni, sensazioni.{' '}
          {inAccount ? 'Li vedi solo tu, su tutti i tuoi dispositivi.' : 'Restano su questo dispositivo finché non entri nella crew.'}
        </p>
      </div>

      {error ? (
        <p className={`${card} p-4 text-sm text-critical`}>{error}</p>
      ) : notes == null ? (
        <p className="py-16 text-center text-ink-2">Carico gli appunti…</p>
      ) : (
        <>
          {adding || notes.length === 0 ? (
            <div className={card}>
              <NoteForm
                autoFocus={adding}
                onSubmit={async (v) => {
                  const now = Date.now()
                  await store({ id: crypto.randomUUID(), ...v, createdAt: now, updatedAt: now })
                  setAdding(false)
                }}
                onCancel={notes.length ? () => setAdding(false) : undefined}
              />
            </div>
          ) : (
            <button type="button" className={btnPrimary} onClick={() => setAdding(true)}>
              <IconPlus width={18} height={18} />
              Nuovo appunto
            </button>
          )}
          {failed && <p className="text-sm text-critical">{failed}</p>}
          {notes.length > 0 && (
            <ul className={`${card} divide-y divide-[var(--border)]`}>
              {notes.map((n) => (
                <NoteRow
                  key={n.id}
                  n={n}
                  onSave={(v) => store({ ...n, ...v, updatedAt: Date.now() })}
                  onDelete={async () => {
                    const ok = await confirm(`Eliminare ${n.title ? `«${n.title}»` : 'questo appunto'}?`, { confirmLabel: 'Elimina', danger: true })
                    if (!ok) return
                    try {
                      await remove(n.id)
                    } catch (e) {
                      setFailed(e instanceof Error ? e.message : String(e))
                    }
                  }}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

function NoteRow({ n, onSave, onDelete }: { n: Note; onSave: (v: NoteFields) => Promise<void>; onDelete: () => Promise<void> }) {
  const [edit, setEdit] = useState(false)
  if (edit) {
    return (
      <li>
        <NoteForm
          initial={n}
          autoFocus
          onSubmit={async (v) => {
            await onSave(v)
            setEdit(false)
          }}
          onCancel={() => setEdit(false)}
          extra={
            <button type="button" className={`${btnGhost} text-critical`} onClick={onDelete}>
              Elimina
            </button>
          }
        />
      </li>
    )
  }
  return (
    <li className="px-3.5 pt-3 pb-1">
      {n.title && <p className="font-display text-[19px] leading-tight font-semibold break-words">{n.title}</p>}
      {n.body && <p className={`${n.title ? 'mt-1' : ''} text-[15px] leading-snug break-words whitespace-pre-line`}>{n.body}</p>}
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted">{fmtDayYear(n.updatedAt)}</p>
        <button type="button" className={`${btnGhost} -mr-2`} onClick={() => setEdit(true)} aria-label={`Modifica ${n.title || 'l’appunto'}`}>
          Modifica
        </button>
      </div>
    </li>
  )
}

function NoteForm({
  initial,
  autoFocus,
  onSubmit,
  onCancel,
  extra,
}: {
  initial?: NoteFields
  autoFocus?: boolean
  onSubmit: (v: NoteFields) => Promise<void>
  onCancel?: () => void
  extra?: ReactNode
}) {
  const [title, setTitle] = useState(initial?.title ?? '')
  const [body, setBody] = useState(initial?.body ?? '')
  const [busy, setBusy] = useState(false)
  const filled = !!(title.trim() || body.trim())
  const input = 'mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-base'
  return (
    <form
      className="space-y-3 p-3.5"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!filled) return
        setBusy(true)
        try {
          await onSubmit({ title: title.trim().slice(0, 120), body: body.trim().slice(0, 20000) })
        } catch {
          // Shown by the page.
        } finally {
          setBusy(false)
        }
      }}
    >
      <label className="block text-sm">
        <span className="text-ink-2">Titolo</span>
        <input name="noteTitle" autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="Strambate" className={input} />
      </label>
      <label className="block text-sm">
        <span className="text-ink-2">Appunto</span>
        <textarea
          name="noteBody"
          autoFocus={autoFocus}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={20000}
          rows={6}
          placeholder="Guardo l’uscita prima di cambiare mani."
          className={`${input} resize-y`}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={btnPrimary} disabled={!filled || busy}>
          Salva
        </button>
        {onCancel && (
          <button type="button" className={btnSecondary} onClick={onCancel}>
            Annulla
          </button>
        )}
        {extra}
      </div>
    </form>
  )
}
