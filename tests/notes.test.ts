import { describe, expect, it } from 'vitest'
import { byKind, noteKind } from '../src/lib/noteKinds'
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
