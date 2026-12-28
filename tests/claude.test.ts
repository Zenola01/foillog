import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handler } from '../src/claude/handler'
import { CLAUDE_URL, SUPABASE_KEY, SUPABASE_URL } from '../src/config'
import { analyzeTrack } from '../src/lib/analysis/analyze'
import type { SimLeg } from '../src/lib/sim'
import type { SessionGear } from '../src/lib/types'
import { MS_TO_KN } from '../src/lib/units'
import { simTrack } from './helpers'

// The function «foillog» as Claude meets it: the protocol's own client on one side, and on the other an
// invented Supabase project that signs the riders in and answers the queries.

const RIDER = '00000000-0000-4000-8000-00000000000a'
const kn = (v: number) => v / MS_TO_KN

const project = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const jwk = { ...project.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'ES256', use: 'sig' }
const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
/** An access token like those Supabase gives to a connected app. */
function token(claims: object = {}, key: KeyObject = project.privateKey) {
  const now = Math.floor(Date.now() / 1000)
  const body = `${part({ alg: 'ES256', typ: 'JWT', kid: 'k1' })}.${part({ sub: RIDER, role: 'authenticated', aud: 'authenticated', client_id: 'claude', iat: now, exp: now + 3600, ...claims })}`
  return `${body}.${sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
}

const legs: SimLeg[] = [
  ...Array.from({ length: 6 }, (_, k) => ({ twa: k % 2 ? -45 : 45, seconds: 40, kn: 18 })),
  ...Array.from({ length: 6 }, (_, k) => ({ twa: k % 2 ? 140 : -140, seconds: 40, kn: 24 })),
]
const sailed = analyzeTrack(simTrack({ windFrom: 270, legs, noiseM: 0 }), null, { foilOnKn: 7, windOverride: 270 }).summary

const unit5: SessionGear = { id: 'w5', kind: 'wing', name: 'Unit', size: '5' }
const unit4: SessionGear = { id: 'w4', kind: 'wing', name: 'Unit', size: '4' }
const sky: SessionGear = { id: 'b', kind: 'board', name: 'Sky', size: '85' }

const session = (start: string, o: Record<string, unknown> = {}) => ({
  title: 'Uscita del 1 gen, 10:00',
  notes: '',
  wind_speed: null,
  gear: [],
  water: {},
  summary: { ...sailed, start: Date.parse(start) },
  center_lat: 45.8635,
  center_lon: 10.852,
  spot: { name: 'Torbole' },
  ...o,
})
const note = (id: string, kind: string, title: string, body: string, day: string, photos: object[] = []) => ({ id, kind, title, body, photos, created_at: day, updated_at: day })

const TABLES: Record<string, object[]> = {
  sessions: [
    session('2026-12-27T12:30:00Z', { title: 'Prima con l’ala nuova', notes: 'Raffiche forti.', wind_speed: kn(12), gear: [unit5, sky], water: { waves: 0.5, seaweed: true } }),
    // Half past midnight of the 20th in Italy, still the 19th on the server.
    session('2026-12-19T23:30:00Z', { wind_speed: kn(20), gear: [unit4, sky], spot: null }),
    session('2026-12-05T11:00:00Z', { summary: { ...sailed, start: Date.parse('2026-12-05T11:00:00Z'), modelWindSpeed: kn(9.5) } }),
  ],
  profiles: [{ gear: [{ ...unit5, name: 'Unit SLS' }, unit4, sky, { id: 'old', kind: 'wing', name: 'Vecchia', size: '6', retired: true }] }],
  notes: [
    note('n1', 'manovre', 'Strambate', 'Guardo l’uscita.', '2026-12-01T10:00:00Z'),
    note('n2', 'setting', 'Ala 5 con 12 nodi', 'Piedi più indietro.', '2026-12-02T10:00:00Z', [{ id: 'p', w: 4, h: 3 }]),
  ],
}

let asked: Request[]
let broken: boolean
beforeEach(() => {
  asked = []
  broken = false
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init)
    if (req.url === `${SUPABASE_URL}/auth/v1/.well-known/jwks.json`) return Response.json({ keys: [jwk] })
    const table = new URL(req.url).pathname.match(/^\/rest\/v1\/(\w+)$/)?.[1]
    if (!req.url.startsWith(SUPABASE_URL) || !table || !TABLES[table]) throw new Error(`Richiesta non prevista: ${req.url}`)
    asked.push(req)
    return broken ? Response.json({ message: 'relation "sessions" is locked' }, { status: 500 }) : Response.json(TABLES[table])
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

const call = (init: RequestInit = {}, url = CLAUDE_URL) => handler(new Request(url, init))

/** Claude, connected to the rider's account. */
async function claude(accessToken = token()) {
  const client = new Client({ name: 'prova', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(CLAUDE_URL), {
      fetch: async (url, init) => call(init, String(url)),
      requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
    }),
  )
  return client
}
async function ask(name: string, args: Record<string, unknown> = {}) {
  const r = await (await claude()).callTool({ name, arguments: args })
  return { text: (r.content as { type: string; text: string }[]).map((c) => c.text).join('\n'), isError: r.isError === true }
}
const textOf = async (name: string, args?: Record<string, unknown>) => {
  const r = await ask(name, args)
  expect(r.isError, r.text).toBe(false)
  return r.text
}

describe('FoilLog in Claude: who gets in', () => {
  const hello = { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' }

  it('sends who has no sign-in to where they get one', async () => {
    const r = await call(hello)
    expect(r.status).toBe(401)
    const where = `${CLAUDE_URL}/oauth-protected-resource`
    expect(r.headers.get('WWW-Authenticate')).toBe(`Bearer resource_metadata="${where}"`)
    const metadata = await call({}, where)
    expect(metadata.status).toBe(200)
    // `resource` must be the very address typed into Claude.
    expect(await metadata.json()).toMatchObject({ resource: CLAUDE_URL, authorization_servers: [`${SUPABASE_URL}/auth/v1`] })
    expect(asked).toEqual([])
  })

  it('refuses a token that is out of date, or signed by somebody else', async () => {
    const stranger = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey
    for (const bad of [token({ exp: 1 }), token({}, stranger), 'non-un-token', SUPABASE_KEY]) {
      const r = await call({ ...hello, headers: { ...hello.headers, Authorization: `Bearer ${bad}` } })
      expect(r.status).toBe(401)
      expect(r.headers.get('WWW-Authenticate')).toContain('resource_metadata=')
    }
    expect(asked).toEqual([])
  })

  it('offers only ways to read', async () => {
    const client = await claude()
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name)).toEqual(['uscite', 'dettagli_uscita', 'attrezzatura', 'appunti'])
    for (const t of tools) expect(t.annotations, t.name).toMatchObject({ readOnlyHint: true, openWorldHint: false })
    expect(client.getServerVersion()).toMatchObject({ name: 'foillog', title: 'FoilLog' })
    expect(client.getInstructions()).toContain('a parità di VMG è meglio un angolo più stretto')
  })

  it('asks the database only for what is the rider’s, as the rider', async () => {
    const mine = token()
    const client = await claude(mine)
    for (const name of ['uscite', 'attrezzatura', 'appunti']) await client.callTool({ name, arguments: {} })
    await client.callTool({ name: 'dettagli_uscita', arguments: { giorno: '2026-12-27' } })
    await client.callTool({ name: 'attrezzatura', arguments: { vento: 15 } })
    expect(new Set(asked.map((r) => new URL(r.url).pathname))).toEqual(new Set(['/rest/v1/sessions', '/rest/v1/profiles', '/rest/v1/notes']))
    for (const r of asked) {
      const q = new URL(r.url)
      expect(r.method).toBe('GET')
      expect(q.searchParams.get(q.pathname.endsWith('profiles') ? 'id' : 'user_id')).toBe(`eq.${RIDER}`)
      expect(r.headers.get('Authorization')).toBe(`Bearer ${mine}`)
      expect(r.headers.get('apikey')).toBe(SUPABASE_KEY)
    }
  })

  it('says so in plain words when the database does not answer', async () => {
    broken = true
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await ask('uscite')
    expect(r).toEqual({ isError: true, text: 'FoilLog non riesce a leggere i dati in questo momento: riprova tra poco.' })
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })
})

describe('FoilLog in Claude: the sessions', () => {
  const days = (text: string) => [...text.matchAll(/^- (\S+ \S+),/gm)].map((m) => m[1])

  it('lists them from the latest, by Italian days and times, with what counts of each', async () => {
    const text = await textOf('uscite')
    expect(text).toMatch(/^Oggi è il \d{4}-\d{2}-\d{2}\. 3 uscite: \d+ min in acqua, [\d,]+ km\.\n/)
    expect(days(text)).toEqual(['2026-12-27 13:30', '2026-12-20 00:30', '2026-12-05 12:00'])
    const first = text.split('\n').find((l) => l.startsWith('- 2026-12-27'))!
    expect(first).toContain('- 2026-12-27 13:30, Torbole, «Prima con l’ala nuova»: vento 12 kn in acqua, da O (270°); onde 0,5 m; tante alghe; ')
    expect(first).toMatch(/; \d+ min, [\d,]+ km, in foil \d+%; bolina VMG 12,\d kn a 45°; poppa VMG 18,\d kn a 140°; velocità massima [\d,]+ kn su 2 s, [\d,]+ kn su 10 s; virate \d+ \(\d+ in foil\), strambate \d+ \(\d+ in foil\), cadute e soste \d+; punteggi: complessivo \d+, /)
    // The gear reads as it is called now.
    expect(first).toMatch(/; attrezzatura: Unit SLS 5 m², Sky 85 L; ha delle note$/)
    // No wind typed in: what the weather model says.
    expect(text).toContain('- 2026-12-05 12:00, Torbole: vento da O (270°); modello meteo 9,5 kn; ')
    // No name for the place: where it is, for Claude to tell.
    expect(text).toContain('- 2026-12-20 00:30, 45.86° N 10.85° E: ')
  })

  it('finds them by day, by wind and by words', async () => {
    expect(days(await textOf('uscite', { dal: '2026-12-20', al: '2026-12-26' }))).toEqual(['2026-12-20 00:30'])
    // Typed in as 12, stored as 11.999…
    const windy = await textOf('uscite', { vento_min: 12, vento_max: 15 })
    expect(days(windy)).toEqual(['2026-12-27 13:30'])
    expect(windy).toContain('Senza contare 1 uscita in cui il rider non ha scritto il vento.')
    expect(days(await textOf('uscite', { cerca: 'unit sls' }))).toEqual(['2026-12-27 13:30'])
    const there = await textOf('uscite', { cerca: 'TORBOLE' })
    expect(days(there)).toEqual(['2026-12-27 13:30', '2026-12-05 12:00'])
    expect(there).toContain('Di 1 uscita si conosce solo la posizione')
    expect(await textOf('uscite', { dal: '2027-01-01' })).toContain('Nessuna uscita trovata.')
  })

  it('says how many are left out of a short list', async () => {
    const text = await textOf('uscite', { quante: 1 })
    expect(text).toContain('3 uscite: ')
    expect(days(text)).toEqual(['2026-12-27 13:30'])
    expect(text).toContain('Ce ne sono altre 2, più vecchie')
  })

  it('tells one in full, or the nearest when that day has none', async () => {
    const text = await textOf('dettagli_uscita', { giorno: '2026-12-27' })
    expect(text).toContain('### 27 dic 2026, 13:30 · Torbole\n- Titolo: Prima con l’ala nuova\n- Vento: 12 kn in acqua, da O (270°)\n- Acqua: onde 0,5 m; tante alghe\n- Attrezzatura: Unit SLS 5 m², Sky 85 L\n')
    expect(text).toMatch(/- Note: Raffiche forti\.$/)
    expect((await textOf('dettagli_uscita', { giorno: '2026-12-01', fino_a: '2026-12-31' })).match(/^### /gm)).toHaveLength(3)
    expect(await textOf('dettagli_uscita', { giorno: '2026-12-19' })).toBe('Nessuna uscita il 2026-12-19. Le più vicine: 2026-12-05 e 2026-12-20.')
  })

  it('refuses a day or a wind that make no sense', async () => {
    expect((await ask('dettagli_uscita', { giorno: 'ieri' })).isError).toBe(true)
    expect((await ask('attrezzatura', { vento: -3 })).isError).toBe(true)
  })
})

describe('FoilLog in Claude: gear and notes', () => {
  it('lists the gear with how much it was used', async () => {
    const text = await textOf('attrezzatura')
    expect(text).toMatch(/^- Ala: Unit 4 m²: 1 uscita, \d+ min in acqua di cui \d+ min in foil, [\d,]+ km, velocità massima [\d,]+ kn su 10 s, il 20 dic 2026\n/)
    expect(text).toMatch(/- Tavola: Sky 85 L: 2 uscite, .*, dal 20 dic 2026 al 27 dic 2026\n/)
    expect(text).toContain('\n\nNon più in uso:\n- Ala: Vecchia 6 m²: mai scelta in un’uscita')
  })

  it('answers «che attrezzatura metto?» as the app does, with the notes on settings', async () => {
    const text = await textOf('attrezzatura', { vento: 13 })
    expect(text).toMatch(/^Combinazioni usate dal rider con un vento tra 8 e 18 kn, da quella andata meglio \(punteggio medio delle uscite\):\n1\. Unit SLS 5 m², Sky 85 L: 1 uscita, punteggio \d+, VMG in bolina 12,\d kn, VMG in poppa 18,\d kn, /)
    expect(text).toContain('#### Ala 5 con 12 nodi (2 dic 2026)\nPiedi più indietro.\n(1 foto, da guardare in FoilLog)')
    expect(text).not.toContain('Strambate')
    expect(await textOf('attrezzatura', { vento: 45 })).toContain('Nessuna uscita con un vento tra 40 e 50 kn e l’attrezzatura scelta.')
  })

  it('finds the notes by kind and by words', async () => {
    expect(await textOf('appunti')).toMatch(/^2 appunti, .*\n\n### Manovre\n\n#### Strambate \(1 dic 2026\)\nGuardo l’uscita\.\n\n### Setting\n/)
    expect(await textOf('appunti', { tipo: 'setting' })).not.toContain('Strambate')
    expect(await textOf('appunti', { cerca: 'piu indietro' })).toContain('1 appunto')
    expect(await textOf('appunti', { tipo: 'meteo' })).toBe('Nessun appunto così. Il rider ne ha 2: Manovre 1, Setting 1.')
  })
})
