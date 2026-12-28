import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { fileNameOnly, readClipboard, tracksFromPaste } from '../lib/clipboardTracks'
import { isCoarsePointer } from '../lib/theme'
import { IconPaste } from './icons'
import { btnPrimary, btnSecondary } from './ui'

/** Why a paste brought no track. */
type Miss = { kind: 'none' } | { kind: 'name'; name: string } | { kind: 'denied' }

/**
 * Drag-and-drop on the Mac, file picker on iPhone and iPad. The input has no `accept`
 * filter on purpose: iOS greys out extensions it does not know, such as .vkx.
 * A copied track can also be pasted: the Incolla button, or ⌘V anywhere on the page.
 */
export function FileDrop({
  onFiles,
  children,
  more,
}: {
  onFiles: (files: File[]) => void
  /** Before the first session: the picture over the buttons. Without it there are the buttons alone. */
  children?: ReactNode
  /** What goes after the buttons. */
  more?: ReactNode
}) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [miss, setMiss] = useState<Miss | null>(null)
  const [reading, setReading] = useState(false)
  const coarse = useMemo(isCoarsePointer, [])
  const onFilesRef = useRef(onFiles)
  onFilesRef.current = onFiles

  const take = (files: File[], name: string | null) => {
    if (files.length) {
      setMiss(null)
      onFilesRef.current(files)
    } else setMiss(name ? { kind: 'name', name } : { kind: 'none' })
  }

  // ⌘V anywhere on the page, unless it is meant for a text field; clipboards without a track are left alone.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented || !e.clipboardData) return
      if ((e.target as Element | null)?.closest?.('input, textarea, [contenteditable="true"]')) return
      const files = tracksFromPaste(e.clipboardData)
      const name = files.length ? null : fileNameOnly(e.clipboardData.getData('text/plain'))
      if (!files.length && !name) return
      e.preventDefault()
      take(files, name)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])

  const paste = async () => {
    setReading(true)
    try {
      const { files, name } = await readClipboard()
      take(files, name)
    } catch {
      setMiss({ kind: 'denied' })
    } finally {
      setReading(false)
    }
  }
  const first = children != null
  const pick = first ? 'Scegli i file' : 'Carica uscite'

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const files = [...e.dataTransfer.files]
        if (files.length) onFiles(files)
      }}
      className={`${first ? 'md:overflow-hidden md:rounded-3xl md:bg-surface' : 'rounded-md'} ${over ? 'ring-2 ring-[var(--accent-btn)]' : ''}`}
    >
      {children}
      <div className={`flex flex-wrap items-center gap-2 ${first ? 'pt-4 md:p-5' : ''}`}>
        <button type="button" className={`${btnPrimary} flex-1 ${first ? 'md:flex-none' : ''}`} onClick={() => input.current?.click()}>
          {pick}
        </button>
        <button type="button" className={btnSecondary} onClick={paste} disabled={reading}>
          <IconPaste width={18} height={18} />
          Incolla
        </button>
        {miss && (
          <p className="w-full max-w-md text-xs text-ink-2" role="status">
            {miss.kind === 'denied' ? (
              'FoilLog non ha potuto leggere gli appunti: tocca Incolla e poi conferma «Incolla» nel fumetto che compare.'
            ) : coarse ? (
              // Safari turns only images into files when pasting: a copied track can only come as text.
              <>
                L’iPhone non passa ai siti i file copiati. Da Vakaros scegli «Salva su File» e poi qui «{pick}», oppure usa il comando rapido
                «FoilLog», che copia la traccia come testo.{' '}
                <Link to="/impostazioni?guida=comando" className="font-medium text-accent">
                  Come prepararlo
                </Link>
              </>
            ) : miss.kind === 'name' ? (
              `Questo browser ha incollato solo il nome del file «${miss.name}», non il contenuto: trascina il file qui oppure usa «${pick}».`
            ) : (
              'Negli appunti non c’è una traccia: copia il file e riprova, oppure trascinalo qui.'
            )}
          </p>
        )}
        {more}
      </div>
      <input
        ref={input}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          if (files.length) onFiles(files)
        }}
      />
    </div>
  )
}
