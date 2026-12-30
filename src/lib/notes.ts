import { useCallback, useEffect, useState } from 'react'
import { useAuth } from './auth'
import { deleteNote, downloadNotePhoto, loadNotes, removeNotePhotos, saveNote, uploadNotePhoto } from './cloud'
import { noteKind } from './noteKinds'
import { cleanPictures, dropPictures, keepPicture, notePhotos, photosSaved, pictureOf } from './notePhotos'
import type { Note, NotePhoto } from './types'

// The rider's notes («Appunti»): signed in they live in the account, where only their writer can read
// them; otherwise on this device, until the first sign-in takes them to the account. Their photos go
// the same way (see notePhotos.ts).

const KEY = 'foillog.notes'

function readLocal(): Note[] {
  try {
    const raw = localStorage.getItem(KEY)
    const list = raw ? (JSON.parse(raw) as Note[]) : []
    return Array.isArray(list) ? list.map((n) => ({ ...n, kind: noteKind(n.kind), photos: notePhotos(n.photos) })) : []
  } catch {
    return []
  }
}

function writeLocal(notes: Note[]) {
  try {
    if (notes.length) localStorage.setItem(KEY, JSON.stringify(notes))
    else localStorage.removeItem(KEY)
  } catch {
    // A browser that keeps nothing: they last as long as the page.
  }
}

/** The latest changed first. */
export const sortNotes = (notes: Note[]) => [...notes].sort((a, b) => b.updatedAt - a.updatedAt)

/**
 * Sends to the account the photos of the note it does not have yet (`had`: those it has). A photo whose
 * picture is no longer on this device is left out of the note.
 */
export async function sendPhotos(userId: string, n: Note, had: NotePhoto[]): Promise<Note> {
  const sent: NotePhoto[] = []
  for (const p of n.photos) {
    if (!had.some((x) => x.id === p.id)) {
      const picture = await pictureOf(p)
      if (!picture) continue
      await uploadNotePhoto(userId, p, picture)
    }
    sent.push(p)
  }
  return sent.length === n.photos.length ? n : { ...n, photos: sent }
}

/** Signed out, this device keeps the pictures of its own notes and nothing else. */
export const forgetPictures = () => cleanPictures(readLocal().map((n) => n.photos))

type Loaded = { userId: string; notes: Note[]; error?: undefined } | { userId: string; notes?: undefined; error: string }

export function useNotes() {
  const { user, ready } = useAuth()
  const userId = user?.id ?? null
  const [local, setLocal] = useState<Note[]>(() => sortNotes(readLocal()))
  const [loaded, setLoaded] = useState<Loaded | null>(null)

  useEffect(() => {
    if (!userId) return
    let alive = true
    loadNotes(userId)
      .then(async (list) => {
        // Notes written on this device before signing in go to the account, with their photos.
        const moved: Note[] = []
        for (const n of readLocal().filter((x) => !list.some((y) => y.id === x.id))) {
          const sent = await sendPhotos(userId, n, [])
          await saveNote(userId, sent)
          moved.push(sent)
        }
        if (moved.length) {
          writeLocal([])
          setLocal([])
        }
        const all = sortNotes([...list, ...moved])
        if (alive) setLoaded({ userId, notes: all })
        void cleanPictures(all.map((n) => n.photos))
      })
      .catch((e: Error) => alive && setLoaded({ userId, error: e.message }))
    return () => {
      alive = false
    }
  }, [userId])

  useEffect(() => {
    if (ready && !userId) void forgetPictures()
  }, [ready, userId])

  const mine = userId && loaded?.userId === userId ? loaded : null
  const notes = userId ? (mine?.notes ?? null) : local

  const keep = useCallback(
    (next: Note[]) => {
      if (userId) setLoaded({ userId, notes: next })
      else {
        writeLocal(next)
        setLocal(next)
      }
    },
    [userId],
  )

  const save = useCallback(
    async (n: Note) => {
      const had = (notes ?? []).find((x) => x.id === n.id)?.photos ?? []
      const gone = had.filter((p) => !n.photos.some((x) => x.id === p.id))
      let saved = n
      if (userId) {
        saved = await sendPhotos(userId, n, had)
        await saveNote(userId, saved)
        void removeNotePhotos(userId, gone)
      }
      photosSaved(saved.photos)
      void dropPictures(gone)
      keep(sortNotes([saved, ...(notes ?? []).filter((x) => x.id !== n.id)]))
    },
    [userId, notes, keep],
  )

  const remove = useCallback(
    async (id: string) => {
      const gone = (notes ?? []).find((x) => x.id === id)?.photos ?? []
      if (userId) {
        await deleteNote(id)
        void removeNotePhotos(userId, gone)
      }
      void dropPictures(gone)
      keep((notes ?? []).filter((x) => x.id !== id))
    },
    [userId, notes, keep],
  )

  return { notes, error: mine?.error ?? null, inAccount: !!userId, save, remove }
}

/**
 * The picture of a photo as an address for <img>: from this device, else from the account (and then
 * kept here). Undefined while it is looked for, null when it cannot be had.
 */
export function usePhotoUrl(p: Pick<NotePhoto, 'id'>): string | null | undefined {
  const { user } = useAuth()
  const userId = user?.id ?? null
  const id = p.id
  const [got, setGot] = useState<{ id: string; url: string | null } | null>(null)
  useEffect(() => {
    let alive = true
    let url: string | null = null
    void (async () => {
      let picture = await pictureOf({ id })
      if (!picture && userId) {
        picture = (await downloadNotePhoto(userId, { id }).catch(() => null)) ?? undefined
        if (picture) await keepPicture({ id }, picture)
      }
      if (!alive) return
      url = picture ? URL.createObjectURL(picture) : null
      setGot({ id, url })
    })()
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, userId])
  return got?.id === id ? got.url : undefined
}
