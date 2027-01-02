import { createStore, delMany, getMany, keys, set, values } from 'idb-keyval'
import { useCallback, useEffect, useState } from 'react'
import { fmtTimeSec, isoDay } from './units'

// The videos filmed with the app. They stay on this device, in IndexedDB: what is known of each and, apart, its
// file in pieces, written down while it is being filmed. So a long one never has to fit in memory whole, and one
// cut short by closing the app is not lost.

export interface Recording {
  id: string
  /** The exact time at the file's own zero (UTC ms). */
  start: number
  /** How long it lasts (s). */
  duration: number
  width: number
  height: number
  /** How far off the time can be (ms); null when it was the phone's own, not checked. */
  within: number | null
  /** Where it was filmed from, [lat, lon]; null when the phone did not say. */
  pos: [number, number] | null
  type: string
  size: number
  /** Which file it has: as it came while filming, or put in order afterwards. */
  file: 'raw' | 'tidy'
  poster: Blob | null
  /** Still being filmed or put in order, or cut short by closing the app. */
  unfinished?: boolean
  /** What to add to the times written down while filming, which are the page's own, to have the exact ones. */
  shift?: number
}

/** What is kept in pieces of each: its file, and until that is in order the time written on each frame. */
export type Part = Recording['file'] | 'times'

/** Some named things kept together. */
interface Shelf {
  get: <T>(keys: string[]) => Promise<(T | undefined)[]>
  set: (key: string, value: unknown) => Promise<void>
  drop: (keys: string[]) => Promise<void>
  keys: () => Promise<string[]>
  all: <T>() => Promise<T[]>
}

function onDevice(name: string): Shelf {
  const store = createStore(name, 'kept')
  return {
    get: (ks) => getMany(ks, store),
    set: (k, v) => set(k, v, store),
    drop: (ks) => delMany(ks, store),
    keys: () => keys<string>(store),
    all: () => values(store),
  }
}

function inMemory(): Shelf {
  const kept = new Map<string, unknown>()
  return {
    get: async <T>(ks: string[]) => ks.map((k) => kept.get(k) as T | undefined),
    set: async (k, v) => void kept.set(k, v),
    drop: async (ks) => ks.forEach((k) => kept.delete(k)),
    keys: async () => [...kept.keys()],
    all: async <T>() => [...kept.values()] as T[],
  }
}

interface Shelves {
  list: Shelf
  pieces: Shelf
  lasting: boolean
}

let opened: Promise<Shelves> | null = null
/** In IndexedDB; where the browser refuses it (a private window) in memory, for as long as the page is open. */
const shelves = () =>
  (opened ??= (async () => {
    try {
      const pieces = onDevice('foillog-video-pieces')
      await pieces.set('try', new Blob(['x']))
      await pieces.drop(['try'])
      return { list: onDevice('foillog-videos'), pieces, lasting: true }
    } catch {
      return { list: inMemory(), pieces: inMemory(), lasting: false }
    }
  })())

/** False where what is filmed goes with the page. */
export const lasting = async () => (await shelves()).lasting

const listeners = new Set<() => void>()
const changed = () => listeners.forEach((l) => l())

export async function listRecordings(): Promise<Recording[]> {
  const all = await (await shelves()).list.all<Recording>()
  return all.sort((a, b) => b.start - a.start)
}

export async function saveRecording(r: Recording): Promise<void> {
  await (await shelves()).list.set(r.id, r)
  changed()
}

const pieceKey = (id: string, part: Part, k: number) => `${id}/${part}/${k}`

export async function putPiece(id: string, part: Part, k: number, piece: Blob): Promise<void> {
  await (await shelves()).pieces.set(pieceKey(id, part, k), piece)
}

/** All the pieces of a part as one, left where they are. */
export async function joined(id: string, part: Part): Promise<Blob> {
  const { pieces } = await shelves()
  const all = new Set(await pieces.keys())
  const mine: string[] = []
  while (all.has(pieceKey(id, part, mine.length))) mine.push(pieceKey(id, part, mine.length))
  return new Blob((await pieces.get<Blob>(mine)) as Blob[])
}

export async function dropPieces(id: string, ...parts: Part[]): Promise<void> {
  const { pieces } = await shelves()
  await pieces.drop((await pieces.keys()).filter((k) => parts.some((part) => k.startsWith(`${id}/${part}/`))))
}

export async function deleteRecording(r: Recording): Promise<void> {
  await (await shelves()).list.drop([r.id])
  changed()
  await dropPieces(r.id, 'raw', 'times', 'tidy')
}

/** «FoilLog 2027-01-02 14.05.12.mp4» */
export const fileName = (r: Pick<Recording, 'start' | 'type'>) =>
  `FoilLog ${isoDay(r.start)} ${fmtTimeSec(r.start).replaceAll(':', '.')}.${r.type.includes('webm') ? 'webm' : 'mp4'}`

/** The video as a file. */
export const fileOf = async (r: Recording) =>
  new File([await joined(r.id, r.file)], fileName(r), { type: r.type, lastModified: Math.round(r.start + r.duration * 1000) })

/** Writes a file in pieces as it comes: one after the other, but for late corrections to what is already there. */
export function pieceWriter(id: string, part: Part) {
  const starts: number[] = []
  let size = 0
  return {
    write: async (data: Uint8Array<ArrayBuffer>, position: number) => {
      if (position === size) {
        starts.push(size)
        size += data.length
        await putPiece(id, part, starts.length - 1, new Blob([data]))
        return
      }
      const k = starts.findLastIndex((s) => s <= position)
      const [piece] = await (await shelves()).pieces.get<Blob>([pieceKey(id, part, k)])
      if (!piece || position + data.length > starts[k] + piece.size) throw new Error('Il video non si riesce a scrivere.')
      const bytes = new Uint8Array(await piece.arrayBuffer())
      bytes.set(data, position - starts[k])
      await putPiece(id, part, k, new Blob([bytes]))
    },
    size: () => size,
  }
}

/** The videos filmed on this device, the newest first; null while they are being read. */
export function useRecordings(): { list: Recording[] | null; remove: (r: Recording) => Promise<void> } {
  const [list, setList] = useState<Recording[] | null>(null)
  useEffect(() => {
    let alive = true
    const read = () => void listRecordings().then((l) => alive && setList(l))
    read()
    listeners.add(read)
    return () => {
      alive = false
      listeners.delete(read)
    }
  }, [])
  const remove = useCallback((r: Recording) => deleteRecording(r), [])
  return { list, remove }
}
