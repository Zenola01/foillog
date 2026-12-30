import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteAccount, takeOutHeartRates } from '../src/lib/cloud'
import { encodeTrackFile, withoutHeartRate } from '../src/lib/trackCodec'
import { simTrack } from './helpers'

/** The files on the server, by bucket and path, and the rows of the rider's sessions. */
const server = vi.hoisted(() => ({
  files: new Map<string, Blob>(),
  rows: [] as { track_path: string }[],
  online: true,
  deleteAccount: (): { data: unknown; error: unknown } => ({ data: true, error: null }),
}))

vi.mock('../src/lib/supabase', () => {
  const ok = (data: unknown) => ({ data, error: null })
  const query = { select: () => query, eq: () => query, neq: () => query, not: async () => ok(server.rows) }
  return {
    supabase: {
      from: () => query,
      rpc: async () => server.deleteAccount(),
      storage: {
        from: (bucket: string) => ({
          list: async (folder: string, { limit }: { limit: number }) => {
            const start = `${bucket}/${folder}/`
            return ok([...server.files.keys()].filter((k) => k.startsWith(start)).slice(0, limit).map((k) => ({ name: k.slice(start.length) })))
          },
          remove: async (paths: string[]) => ok(paths.filter((p) => server.files.delete(`${bucket}/${p}`))),
          download: async (path: string) => {
            const file = server.online ? server.files.get(`${bucket}/${path}`) : undefined
            return file ? ok(file) : { data: null, error: { message: 'no' } }
          },
          exists: async (path: string) => {
            if (!server.online) throw new TypeError('Failed to fetch')
            return ok(server.files.has(`${bucket}/${path}`))
          },
          upload: async (path: string, file: Blob) => ok(server.files.set(`${bucket}/${path}`, file)),
        }),
      },
    },
  }
})

const mine = () => [...server.files.keys()].filter((k) => k.includes('/me/'))

beforeEach(() => {
  server.files.clear()
  server.rows = []
  server.online = true
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) })
})

describe('deleting the account', () => {
  beforeEach(() => {
    for (let i = 0; i < 1200; i++) server.files.set(`tracks/me/${i}.json.gz`, new Blob())
    server.files.set('note-photos/me/a.jpg', new Blob())
    server.files.set('tracks/friend/1.json.gz', new Blob())
  })

  it('empties the rider’s folders first, and nobody else’s', async () => {
    server.deleteAccount = () => ({ data: mine().length === 0, error: null })
    await deleteAccount('me')
    expect([...server.files.keys()]).toEqual(['tracks/friend/1.json.gz'])
  })

  it('touches nothing when the database cannot do it', async () => {
    server.deleteAccount = () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.delete_account' } })
    await expect(deleteAccount('me')).rejects.toThrow('Il database della crew va aggiornato')
    expect(mine()).toHaveLength(1201)
  })

  it('says so when a file will not go', async () => {
    server.deleteAccount = () => ({ data: false, error: null })
    await expect(deleteAccount('me')).rejects.toThrow('Non riesco a eliminare')
  })
})

it('takes the heart rate out of the tracks uploaded with it, once', async () => {
  const file = await encodeTrackFile(simTrack({ windFrom: 270, legs: [{ twa: 55, seconds: 20, kn: 16 }], hz: 1 }, true), null)
  const json = async (b: Blob) => JSON.parse(await new Response(b.stream().pipeThrough(new DecompressionStream('gzip'))).text())
  const plain = await json(file)
  const watch = new Blob([JSON.stringify({ ...plain, hr: plain.t.map(() => 143) })])
  server.files.set('tracks/me/watch.json.gz', await new Response(watch.stream().pipeThrough(new CompressionStream('gzip'))).blob())
  server.files.set('tracks/me/plain.json.gz', file)
  server.rows = ['me/gone.json.gz', 'me/watch.json.gz', 'me/plain.json.gz'].map((track_path) => ({ track_path }))

  server.online = false
  await expect(takeOutHeartRates('me'), 'offline, it is for the next time').rejects.toThrow()

  server.online = true
  await takeOutHeartRates('me')
  expect(await json(server.files.get('tracks/me/watch.json.gz')!)).toEqual(plain)
  expect(server.files.get('tracks/me/plain.json.gz'), 'not uploaded again').toBe(file)
  expect(await withoutHeartRate(file)).toBeNull()

  server.online = false
  await expect(takeOutHeartRates('me'), 'done on this device: it asks for nothing').resolves.toBeUndefined()
})
