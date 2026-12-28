import { createStore, del, get, keys, set, type UseStore } from 'idb-keyval'
import type { NotePhoto } from './types'

// The pictures of the notes' photos on this device, in IndexedDB by photo id: the only copy until the
// rider signs in, then a copy of what the account keeps. Each is made smaller first, a JPEG with no
// metadata (where it was taken included).

export const MAX_PHOTOS = 8
/** Longest side (px): enough to read a setting off a photo, a few hundred KB. */
const MAX_SIDE = 1600
const QUALITY = 0.82

let db: UseStore | null = null
const store = () => (db ??= createStore('foillog-note-photos', 'photos'))

/** Picked in this page and not saved yet: the clean-up leaves them alone. */
const unsaved = new Set<string>()

/** The photos of a note as read back: anything else is left out. */
export function notePhotos(x: unknown): NotePhoto[] {
  if (!Array.isArray(x)) return []
  return x
    .filter((p): p is NotePhoto => !!p && typeof p.id === 'string' && Number.isFinite(p.w) && Number.isFinite(p.h))
    .map(({ id, w, h }) => ({ id, w, h }))
    .slice(0, MAX_PHOTOS)
}

/** A picked picture as a note photo, kept on this device. */
export async function addPhoto(file: Blob): Promise<NotePhoto> {
  const { picture, w, h } = await shrink(file)
  const id = crypto.randomUUID()
  unsaved.add(id)
  try {
    await set(id, picture, store())
  } catch {
    unsaved.delete(id)
    throw new Error('Non riesco a tenere la foto su questo dispositivo.')
  }
  return { id, w, h }
}

async function shrink(file: Blob): Promise<{ picture: Blob; w: number; h: number }> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    try {
      // An <img> turns the picture the way the camera held it, which a bitmap does not everywhere.
      await img.decode()
    } catch {
      throw new Error('Non riesco a leggere questa foto.')
    }
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
    const w = Math.max(1, Math.round(img.naturalWidth * scale))
    const h = Math.max(1, Math.round(img.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Non riesco a preparare la foto.')
    ctx.drawImage(img, 0, 0, w, h)
    const picture = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', QUALITY))
    if (!picture) throw new Error('Non riesco a preparare la foto.')
    return { picture, w, h }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** The picture kept on this device; undefined when there is none. */
export async function pictureOf(p: Pick<NotePhoto, 'id'>): Promise<Blob | undefined> {
  try {
    return await get<Blob>(p.id, store())
  } catch {
    return undefined
  }
}

export async function keepPicture(p: Pick<NotePhoto, 'id'>, picture: Blob): Promise<void> {
  try {
    await set(p.id, picture, store())
  } catch {
    // Not kept: it is asked for again next time.
  }
}

/** Saved with a note: no longer the clean-up's to take. */
export function photosSaved(photos: NotePhoto[]) {
  for (const p of photos) unsaved.delete(p.id)
}

export async function dropPictures(photos: Pick<NotePhoto, 'id'>[]): Promise<void> {
  for (const p of photos) {
    unsaved.delete(p.id)
    await del(p.id, store()).catch(() => {})
  }
}

/** Takes away the pictures of the photos picked and never saved with a note. */
export const dropUnsaved = (photos: Pick<NotePhoto, 'id'>[]) => dropPictures(photos.filter((p) => unsaved.has(p.id)))

/** Takes away the pictures no note has: left by a page closed while a photo was being added, or by notes deleted elsewhere. */
export async function cleanPictures(kept: NotePhoto[][]): Promise<void> {
  const wanted = new Set(kept.flat().map((p) => p.id))
  try {
    for (const k of await keys<string>(store())) if (!wanted.has(k) && !unsaved.has(k)) await del(k, store())
  } catch {
    // No IndexedDB here: nothing was kept.
  }
}
