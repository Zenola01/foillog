import { useCallback, useEffect, useState } from 'react'
import { useAuth } from './auth'
import { deleteNote, loadNotes, saveNote } from './cloud'
import { noteKind } from './noteKinds'
import type { Note } from './types'

// The rider's notes («Appunti»): signed in they live in the account, where only their writer can read
// them; otherwise on this device, until the first sign-in takes them to the account.

const KEY = 'foillog.notes'

function readLocal(): Note[] {
  try {
    const raw = localStorage.getItem(KEY)
    const list = raw ? (JSON.parse(raw) as Note[]) : []
    return Array.isArray(list) ? list.map((n) => ({ ...n, kind: noteKind(n.kind) })) : []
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

type Loaded = { userId: string; notes: Note[]; error?: undefined } | { userId: string; notes?: undefined; error: string }

export function useNotes() {
  const { user } = useAuth()
  const userId = user?.id ?? null
  const [local, setLocal] = useState<Note[]>(() => sortNotes(readLocal()))
  const [loaded, setLoaded] = useState<Loaded | null>(null)

  useEffect(() => {
    if (!userId) return
    let alive = true
    loadNotes(userId)
      .then(async (list) => {
        // Notes written on this device before signing in go to the account.
        const moving = readLocal().filter((n) => !list.some((x) => x.id === n.id))
        for (const n of moving) await saveNote(userId, n)
        if (moving.length) {
          writeLocal([])
          setLocal([])
        }
        if (alive) setLoaded({ userId, notes: sortNotes([...list, ...moving]) })
      })
      .catch((e: Error) => alive && setLoaded({ userId, error: e.message }))
    return () => {
      alive = false
    }
  }, [userId])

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
      if (userId) await saveNote(userId, n)
      keep(sortNotes([n, ...(notes ?? []).filter((x) => x.id !== n.id)]))
    },
    [userId, notes, keep],
  )

  const remove = useCallback(
    async (id: string) => {
      if (userId) await deleteNote(id)
      keep((notes ?? []).filter((x) => x.id !== id))
    },
    [userId, notes, keep],
  )

  return { notes, error: mine?.error ?? null, inAccount: !!userId, save, remove }
}
