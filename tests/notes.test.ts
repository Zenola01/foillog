import { describe, expect, it } from 'vitest'
import { byKind, noteKind } from '../src/lib/noteKinds'
import { MAX_PHOTOS, notePhotos } from '../src/lib/notePhotos'
import type { Note } from '../src/lib/types'

const note = (id: string, kind: unknown, updatedAt: number) => ({ id, kind, title: id, body: '', createdAt: 0, updatedAt }) as Note

describe('notes by kind', () => {
  it('reads an unknown or missing kind as «Altro»', () => {
    expect(noteKind('meteo')).toBe('meteo')
    expect(noteKind(undefined)).toBe('altro')
    expect(noteKind('vela')).toBe('altro')
  })

  it('lists the kinds in the page order, the latest note first, leaving out the empty ones', () => {
    const groups = byKind([note('a', 'spot', 1), note('b', 'manovre', 1), note('c', undefined, 5), note('d', 'manovre', 3)])
    expect(groups.map((g) => [g.key, g.notes.map((n) => n.id)])).toEqual([
      ['manovre', ['d', 'b']],
      ['spot', ['a']],
      ['altro', ['c']],
    ])
  })
})

describe('the photos of a note', () => {
  it('reads back only real photos, as many as a note may have', () => {
    expect(notePhotos(undefined)).toEqual([])
    expect(notePhotos({ id: 'a' })).toEqual([])
    expect(notePhotos([{ id: 'a', w: 1600, h: 1200, extra: 1 }, { id: 2, w: 1, h: 1 }, { id: 'b', w: 'x', h: 1 }, null])).toEqual([{ id: 'a', w: 1600, h: 1200 }])
    const many = Array.from({ length: MAX_PHOTOS + 3 }, (_, k) => ({ id: `p${k}`, w: 10, h: 10 }))
    expect(notePhotos(many)).toHaveLength(MAX_PHOTOS)
  })
})
