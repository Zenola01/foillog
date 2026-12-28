import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Note } from '../src/lib/types'

// The account and the device are stood in for: what is checked is which pictures go up.
const uploaded: string[] = []
const onDevice = new Set<string>()
vi.mock('../src/lib/auth', () => ({ useAuth: () => ({ user: null, ready: true }) }))
vi.mock('../src/lib/cloud', () => ({
  uploadNotePhoto: async (_user: string, p: { id: string }) => void uploaded.push(p.id),
}))
vi.mock('../src/lib/notePhotos', async (load) => ({
  ...(await load<typeof import('../src/lib/notePhotos')>()),
  pictureOf: async (p: { id: string }) => (onDevice.has(p.id) ? new Blob(['x']) : undefined),
}))
const { sendPhotos } = await import('../src/lib/notes')

const photo = (id: string) => ({ id, w: 1600, h: 1200 })
const note = (...ids: string[]): Note => ({ id: 'n', kind: 'setting', title: 'Ala', body: '', photos: ids.map(photo), createdAt: 0, updatedAt: 0 })

describe('sending the photos of a note to the account', () => {
  beforeEach(() => {
    uploaded.length = 0
    onDevice.clear()
  })

  it('sends only the photos the account does not have yet', async () => {
    onDevice.add('a').add('b').add('c')
    const n = note('a', 'b', 'c')
    expect(await sendPhotos('u', n, [photo('a')])).toBe(n)
    expect(uploaded).toEqual(['b', 'c'])
  })

  it('leaves out of the note a photo whose picture is no longer on this device', async () => {
    onDevice.add('a')
    expect((await sendPhotos('u', note('a', 'gone'), [])).photos.map((p) => p.id)).toEqual(['a'])
    expect(uploaded).toEqual(['a'])
  })

  it('keeps a photo the account already has, even when this device no longer does', async () => {
    expect((await sendPhotos('u', note('a'), [photo('a')])).photos.map((p) => p.id)).toEqual(['a'])
    expect(uploaded).toEqual([])
  })
})
