import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useConfirm } from '../components/Confirm'
import { IconBack, IconChevron, IconComment, IconEdit, IconPlus, IconShare, IconWind, IconX } from '../components/icons'
import { btnGhost, btnIcon, btnPrimary, btnSecondary, card, instrumentLabel } from '../components/ui'
import { byKind, NOTE_KINDS } from '../lib/noteKinds'
import { addPhoto, dropUnsaved, MAX_PHOTOS } from '../lib/notePhotos'
import { useNotes, usePhotoUrl } from '../lib/notes'
import type { Note, NoteKind, NotePhoto } from '../lib/types'
import { fmtDayYear } from '../lib/units'

type NoteFields = Pick<Note, 'kind' | 'title' | 'body' | 'photos'>

/** /appunti — what the rider wants to remember on the water, kind by kind: manoeuvres, courses, settings… */
export default function NotesPage() {
  const { notes, error, inAccount, save, remove } = useNotes()
  const confirm = useConfirm()
  const [adding, setAdding] = useState(false)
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
        {!inAccount && <p className="mt-1.5 text-sm text-ink-2">Restano su questo dispositivo finché non entri nella crew.</p>}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Tool to="/appunti/consiglio" icon={<IconWind />} title="Che attrezzatura metto?" />
        <Tool to="/appunti/claude" icon={<IconComment />} title="Chiedi a Claude" />
        <Tool to="/appunti/esporta" icon={<IconShare />} title="Esporta per NotebookLM" last />
      </div>

      {error ? (
        <p className={`${card} p-4 text-sm text-critical`}>{error}</p>
      ) : notes == null ? (
        <p className="py-16 text-center text-ink-2">Carico gli appunti…</p>
      ) : (
        <>
          {adding || notes.length === 0 ? (
            <div className={`${card} max-w-2xl`}>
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
          <div className="space-y-5 lg:grid lg:grid-cols-2 lg:items-start lg:gap-5 lg:space-y-0">
            {byKind(notes).map((g) => (
              <section key={g.key} className={card} aria-label={g.label}>
                <h2 className={`px-3.5 pt-3 ${instrumentLabel}`}>{g.label}</h2>
                <ul className="divide-y divide-[var(--border)]">
                  {g.notes.map((n) => (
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
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

/** Something to do with what is kept here, on a page of its own. */
function Tool({ to, icon, title, last }: { to: string; icon: ReactNode; title: string; /** Alone on its row on a phone: across it, and lower. */ last?: boolean }) {
  return (
    <Link
      to={to}
      className={`${card} press flex p-3.5 hover:bg-surface-2 sm:min-h-28 sm:flex-col sm:items-start sm:justify-between sm:gap-3 ${last ? 'items-center gap-3 max-sm:col-span-2 max-sm:py-2.5' : 'min-h-28 flex-col justify-between gap-3'}`}
    >
      <span aria-hidden className="flex size-9 items-center justify-center rounded-full bg-surface-2">
        {icon}
      </span>
      <span className="font-display text-[20px] leading-[1.1] font-semibold text-balance">{title}</span>
    </Link>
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
    <li className="px-3.5 pt-3 pb-1.5">
      {n.title && <p className="font-display text-[19px] leading-tight font-semibold break-words">{n.title}</p>}
      {n.body && <p className={`${n.title ? 'mt-1' : ''} text-[15px] leading-snug break-words whitespace-pre-line`}>{n.body}</p>}
      {n.photos.length > 0 && <PhotoGrid photos={n.photos} />}
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted">{fmtDayYear(n.updatedAt)}</p>
        <button type="button" className={`${btnIcon} -mr-2`} onClick={() => setEdit(true)} aria-label={`Modifica ${n.title || 'l’appunto'}`}>
          <IconEdit width={18} height={18} />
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
  const [kind, setKind] = useState<NoteKind>(initial?.kind ?? NOTE_KINDS[0].key)
  const [title, setTitle] = useState(initial?.title ?? '')
  const [body, setBody] = useState(initial?.body ?? '')
  const [photos, setPhotos] = useState<NotePhoto[]>(initial?.photos ?? [])
  // Picked in this form: those never saved go with it, however it closes.
  const picked = useRef<NotePhoto[]>([])
  useEffect(() => {
    const mine = picked
    return () => void dropUnsaved(mine.current)
  }, [])
  const [preparing, setPreparing] = useState(0)
  const [photoError, setPhotoError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const filled = !!(title.trim() || body.trim() || photos.length)

  const pick = async (files: File[]) => {
    setPhotoError(null)
    const taken = files.slice(0, Math.max(0, MAX_PHOTOS - photos.length - preparing))
    let failure: string | null = null
    setPreparing((k) => k + taken.length)
    for (const f of taken) {
      try {
        const p = await addPhoto(f)
        picked.current.push(p)
        setPhotos((ps) => [...ps, p])
      } catch (e) {
        failure = e instanceof Error ? e.message : String(e)
      } finally {
        setPreparing((k) => k - 1)
      }
    }
    const over = files.length > taken.length ? `Al massimo ${MAX_PHOTOS} foto per appunto.` : null
    setPhotoError([failure, over].filter(Boolean).join(' ') || null)
  }

  // A photo picked here goes at once; one the note had, only when the note is saved without it.
  const unpick = (p: NotePhoto) => {
    setPhotos((ps) => ps.filter((x) => x.id !== p.id))
    void dropUnsaved([p])
  }
  const example = NOTE_KINDS.find((k) => k.key === kind) ?? NOTE_KINDS[0]
  const input = 'mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-base'
  return (
    <form
      className="space-y-3 p-3.5"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!filled || preparing) return
        setBusy(true)
        try {
          await onSubmit({ kind, title: title.trim().slice(0, 120), body: body.trim().slice(0, 20000), photos })
        } catch {
          // Shown by the page.
        } finally {
          setBusy(false)
        }
      }}
    >
      <KindPicker value={kind} onChange={setKind} />
      <label className="block text-sm">
        <span className="text-ink-2">Titolo</span>
        <input name="noteTitle" autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder={example.title} className={input} />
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
          placeholder={example.body}
          className={`${input} resize-y`}
        />
      </label>
      <div className="space-y-1">
        <p className="text-sm text-ink-2">Foto</p>
        <div className="grid max-w-md grid-cols-4 gap-1.5">
          {photos.map((p, k) => (
            <div key={p.id} className="relative aspect-square overflow-hidden rounded-lg bg-surface-2">
              <PhotoImg p={p} className="h-full w-full object-cover" />
              <button
                type="button"
                onClick={() => unpick(p)}
                aria-label={`Togli la foto ${k + 1}`}
                className="absolute top-1 right-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white"
              >
                <IconX width={14} height={14} />
              </button>
            </div>
          ))}
          {Array.from({ length: preparing }, (_, k) => (
            <div key={`preparing-${k}`} className="aspect-square animate-pulse rounded-lg bg-surface-2" aria-hidden />
          ))}
          {photos.length + preparing < MAX_PHOTOS && (
            <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-line text-ink-2 transition-colors hover:text-ink">
              <IconPlus width={20} height={20} />
              <span className="text-xs font-semibold">Aggiungi</span>
              <input
                type="file"
                accept="image/*"
                multiple
                aria-label="Aggiungi foto"
                className="sr-only"
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])]
                  e.target.value = ''
                  void pick(files)
                }}
              />
            </label>
          )}
        </div>
        {preparing > 0 && <p className="text-xs text-ink-2">Preparo {preparing === 1 ? 'la foto' : 'le foto'}…</p>}
        {photoError && <p className="text-xs text-critical">{photoError}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={btnPrimary} disabled={!filled || busy || preparing > 0}>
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

/** The kind of a note, as chips that wrap: six do not fit on one row of a phone. */
function KindPicker({ value, onChange }: { value: NoteKind; onChange: (k: NoteKind) => void }) {
  return (
    <div role="radiogroup" aria-label="Tipo di appunto" className="flex flex-wrap gap-1.5">
      {NOTE_KINDS.map((k) => (
        <button
          key={k.key}
          type="button"
          role="radio"
          aria-checked={k.key === value}
          onClick={() => onChange(k.key)}
          className={`rounded-full px-3 py-1.5 font-display text-[15px] font-semibold transition-colors ${
            k.key === value ? 'bg-ink text-page' : 'bg-surface-2 text-ink-2 hover:text-ink'
          }`}
        >
          {k.label}
        </button>
      ))}
    </div>
  )
}

/** The photos of a note; one opens whole when tapped. */
function PhotoGrid({ photos }: { photos: NotePhoto[] }) {
  const [open, setOpen] = useState<number | null>(null)
  // On closing, the keys go back to the photo that was opened.
  const opener = useRef<HTMLButtonElement | null>(null)
  const one = photos.length === 1
  // As wide as the note on a phone, no wider than a phone's on a big screen.
  const cols = one ? 'grid-cols-1 max-w-sm' : photos.length === 2 || photos.length === 4 ? 'grid-cols-2 max-w-md' : 'grid-cols-3 max-w-md'
  return (
    <>
      <div className={`mt-2 grid gap-1.5 ${cols}`}>
        {photos.map((p, k) => (
          <button
            key={p.id}
            type="button"
            onClick={(e) => {
              opener.current = e.currentTarget
              setOpen(k)
            }}
            aria-label={`Apri la foto ${k + 1} di ${photos.length}`}
            className="overflow-hidden rounded-xl bg-surface-2"
            // One photo as it was taken, no taller than 4 by 5; more as squares.
            style={{ aspectRatio: one ? String(Math.max(p.w / p.h, 0.8)) : '1' }}
          >
            <PhotoImg p={p} className="h-full w-full object-cover" />
          </button>
        ))}
      </div>
      {open != null && (
        <PhotoViewer
          photos={photos}
          at={open}
          onMove={setOpen}
          onClose={() => {
            setOpen(null)
            opener.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </>
  )
}

/** Nothing while the picture is looked for: the tile's grey shows instead. */
function PhotoImg({ p, className }: { p: NotePhoto; className: string }) {
  const url = usePhotoUrl(p)
  if (url === undefined) return null
  if (url === null) return <span className="flex h-full w-full items-center justify-center p-2 text-center text-xs text-muted">Foto non disponibile</span>
  return <img src={url} alt="" draggable={false} className={className} />
}

/**
 * A photo on the whole screen; with more, the arrows or a swipe go to the next one. Put straight in
 * the page body, so that nothing round the note can hold it in.
 */
function PhotoViewer({ photos, at, onMove, onClose }: { photos: NotePhoto[]; at: number; onMove: (k: number) => void; onClose: () => void }) {
  const startX = useRef<number | null>(null)
  const go = (k: number) => k >= 0 && k < photos.length && onMove(k)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft') go(at - 1)
      else if (e.key === 'ArrowRight') go(at + 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  useEffect(() => {
    // The page behind stays still while a photo is open.
    const was = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = was
    }
  }, [])
  const arrow = 'flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white disabled:opacity-30'
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Foto ${at + 1} di ${photos.length}`}
      className="safe-top safe-bottom fixed inset-0 z-50 flex flex-col overscroll-contain bg-black"
      // One finger only: two are a pinch, to look closer.
      onTouchStart={(e) => (startX.current = e.touches.length === 1 ? e.touches[0].clientX : null)}
      onTouchEnd={(e) => {
        if (startX.current == null || e.touches.length) return
        const dx = e.changedTouches[0].clientX - startX.current
        startX.current = null
        if (Math.abs(dx) > 50) go(dx < 0 ? at + 1 : at - 1)
      }}
    >
      <div className="flex items-center justify-between gap-3 px-3 pt-3 text-white">
        <p className="font-display text-[15px] font-semibold">{photos.length > 1 ? `${at + 1} di ${photos.length}` : ''}</p>
        <button type="button" onClick={onClose} aria-label="Chiudi" className={arrow} autoFocus>
          <IconX width={20} height={20} />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-3" onClick={onClose}>
        <PhotoImg p={photos[at]} className="max-h-full max-w-full rounded-lg object-contain" />
      </div>
      {photos.length > 1 && (
        <div className="flex justify-center gap-6 px-3 pb-4">
          <button type="button" onClick={() => go(at - 1)} disabled={at === 0} aria-label="Foto precedente" className={arrow}>
            <IconBack width={22} height={22} />
          </button>
          <button type="button" onClick={() => go(at + 1)} disabled={at === photos.length - 1} aria-label="Foto successiva" className={arrow}>
            <IconChevron width={22} height={22} />
          </button>
        </div>
      )}
    </div>,
    document.body,
  )
}
