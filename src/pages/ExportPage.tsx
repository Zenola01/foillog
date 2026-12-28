import { useEffect, useMemo, useState } from 'react'
import { btnPrimary, btnSecondary, card } from '../components/ui'
import { useAuth } from '../lib/auth'
import { sessionsOf, type CloudSession } from '../lib/cloud'
import { exportFileName, exportText, type ExportSession } from '../lib/exportText'
import { currentGear } from '../lib/gear'
import { useGear } from '../lib/gearList'
import { useLibrary } from '../lib/library'
import { useNotes } from '../lib/notes'
import { usePlaces } from '../lib/places'
import { isMyName, useSettings } from '../lib/settings'

const NOTEBOOKLM = 'https://notebooklm.google.com/'

/**
 * /appunti/esporta — the rider's sessions, gear and notes as a text file, for NotebookLM or another
 * assistant to answer questions from. Made on this device; it goes only where the rider sends it.
 */
export default function ExportPage() {
  const { user, profile } = useAuth()
  const { sessions } = useLibrary()
  const { settings } = useSettings()
  const { items, error: gearError } = useGear()
  const { notes, error: notesError } = useNotes()
  const [cloud, setCloud] = useState<{ userId: string; rows: CloudSession[] | null; error?: string } | null>(null)
  const [now] = useState(() => Date.now())
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (!user) return
    let alive = true
    sessionsOf(user.id)
      .then((rows) => alive && setCloud({ userId: user.id, rows }))
      .catch((e) => alive && setCloud({ userId: user.id, rows: null, error: e instanceof Error ? e.message : String(e) }))
    return () => {
      alive = false
    }
  }, [user])

  const rows = user ? (cloud?.userId === user.id ? cloud.rows : null) : []
  const local = useMemo(
    () => (sessions ?? []).filter((s) => !s.demo && !s.cloudId && isMyName(s.rider, settings, profile?.display_name)),
    [sessions, settings, profile],
  )
  // The place of each session without a spot, as the list of sessions names it.
  const places = usePlaces([...(rows ?? []).map((r) => (r.spot ? null : r.preview[0])), ...local.map((s) => s.preview[0])])
  const gear = items ?? (gearError ? [] : null)
  const failed = (user && cloud?.userId === user.id && cloud.error) || notesError

  const text = useMemo(() => {
    if (!rows || !sessions || !gear || !notes) return null
    const list: ExportSession[] = [
      ...rows.map((r, k) => ({
        title: r.title,
        place: r.spot?.name ?? places[k],
        notes: r.notes,
        windSpeed: r.wind_speed,
        gear: currentGear(r.gear ?? [], gear),
        water: r.water,
        summary: r.summary,
      })),
      ...local.map((s, k) => ({
        title: s.title,
        place: places[rows.length + k],
        notes: s.notes,
        windSpeed: s.windSpeed,
        gear: currentGear(s.gear ?? [], gear),
        water: s.water,
        summary: s.summary,
      })),
    ]
    const rider = profile?.display_name?.trim() || settings.riderName.trim()
    return { body: exportText({ rider, sessions: list, gear, notes, speedUnit: settings.speedUnit, distUnit: settings.distUnit, now }), sessions: list.length }
    // `places` is a new array on every render: what it holds is in its text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sessions, local, gear, notes, places.join('|'), profile, settings, now])

  const file = useMemo(() => (text ? new File([text.body], exportFileName(now), { type: 'text/plain' }) : null), [text, now])
  // On a phone the file goes to an app (NotebookLM, Files…); on a computer it is downloaded.
  const sharing = useMemo(() => !!file && matchMedia('(pointer: coarse)').matches && !!navigator.canShare?.({ files: [file] }), [file])

  const send = async () => {
    if (!file) return
    setSaid(null)
    if (sharing) {
      try {
        await navigator.share({ files: [file] })
        return
      } catch (e) {
        if (e instanceof Error && e.name === 'AbortError') return
      }
    }
    download(file)
  }

  const copy = async () => {
    if (!text) return
    try {
      await navigator.clipboard.writeText(text.body)
      setSaid({ ok: true, text: 'Testo copiato: incollalo come fonte in NotebookLM.' })
    } catch {
      setSaid({ ok: false, text: 'Non riesco a copiare il testo: usa il file.' })
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="page-title">Esporta per NotebookLM</h1>
        <p className="text-sm text-ink-2">
          Un file di testo con le tue uscite, la tua attrezzatura e i tuoi appunti. In{' '}
          <a href={NOTEBOOKLM} target="_blank" rel="noreferrer" className="font-medium text-accent">
            NotebookLM
          </a>{' '}
          aggiungilo come fonte e fagli le tue domande; va bene anche per Claude o ChatGPT. Dopo nuove uscite, esportalo di nuovo.
        </p>
      </div>
      {failed ? (
        <p className={`${card} p-4 text-sm text-critical`}>{failed}</p>
      ) : !text ? (
        <p className="py-16 text-center text-ink-2">Preparo il file…</p>
      ) : (
        <div className={`${card} space-y-3 p-4`}>
          <p className="font-display text-[19px] leading-tight font-semibold">
            {text.sessions === 1 ? '1 uscita' : `${text.sessions} uscite`} · {notes?.length === 1 ? '1 appunto' : `${notes?.length ?? 0} appunti`}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnPrimary} onClick={send}>
              {sharing ? 'Condividi il file' : 'Scarica il file'}
            </button>
            <button type="button" className={btnSecondary} onClick={copy}>
              Copia il testo
            </button>
          </div>
          {said && <p className={`text-xs ${said.ok ? 'text-ink-2' : 'text-critical'}`}>{said.text}</p>}
        </div>
      )}
    </div>
  )
}

function download(file: File) {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
