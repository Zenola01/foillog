import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { pipeline } from '@supabase/middleware'
import { fromSupabaseUrl, withOAuthProtectedResource, withSupabase } from '@supabase/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { CLAUDE_URL, SUPABASE_KEY, SUPABASE_URL } from '../config'
import { fromRow, type ExportRow } from '../lib/exportText'
import { NOTE_KINDS } from '../lib/noteKinds'
import type { GearItem, Note } from '../lib/types'
import { setTimeZone } from '../lib/units'
import { gearFor, gearList, MAX_DETAILS, noteList, sessionDetails, sessionList, type AskedSession } from './answers'

// «FoilLog in Claude»: a rider connects their own Claude to their account, and Claude asks here for
// their sessions, gear and notes. It can only read, and only what is the rider's: besides asking for
// nothing else, it comes in with a token that the rules for connected apps (supabase/schema.sql) hold to that.

// The server runs in UTC; the crew sails in Italy.
setTimeZone('Europe/Rome')

const SITE = 'https://zenola01.github.io/foillog/'

const INSTRUCTIONS = [
  'FoilLog è il diario di wing foil della persona che ti scrive: le sue uscite analizzate dalla traccia GPS, la sua attrezzatura e i suoi appunti. Qui si può solo leggere, e i dati della sua crew non ci sono.',
  'Quando ti chiede delle sue uscite, della sua tecnica o di che cosa usare, guarda prima i suoi dati e rispondi da lì, dicendo il giorno delle uscite su cui ti basi. Se i dati non bastano, dillo. Se aggiungi un consiglio generale, fai capire che non viene dai suoi dati.',
  'Un’uscita si giudica prima di tutto dal VMG, in bolina, in poppa e nelle manovre; a parità di VMG è meglio un angolo più stretto con meno velocità di uno più largo con più velocità. La velocità massima conta poco. Confronta tra loro uscite con un vento simile.',
  'Le velocità sono in nodi (kn), le distanze in chilometri, i giorni e gli orari quelli italiani.',
].join('\n')

const READS = { readOnlyHint: true, openWorldHint: false }

/** What Claude can ask for on behalf of the rider signed in. */
function foillog(supabase: SupabaseClient, userId: string): McpServer {
  const server = new McpServer(
    { name: 'foillog', title: 'FoilLog', version: '1.0.0', websiteUrl: SITE, icons: [{ src: `${SITE}pwa-192x192.png`, mimeType: 'image/png', sizes: ['192x192'] }] },
    { instructions: INSTRUCTIONS },
  )
  const say = (text: string) => ({ content: [{ type: 'text' as const, text }] })
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  const wind = z.number().positive().max(70)

  server.registerTool(
    'uscite',
    {
      title: 'Uscite',
      description:
        'Le uscite in wing foil del rider, una per riga dalla più recente: giorno, posto, vento, onde, durata, VMG e angolo in bolina e in poppa, velocità massima, manovre, cadute, punteggi e attrezzatura. Per cercarle, contarle, confrontarle o vedere come cambiano nel tempo.',
      inputSchema: z.object({
        dal: day.optional().describe('Primo giorno, AAAA-MM-GG'),
        al: day.optional().describe('Ultimo giorno, AAAA-MM-GG'),
        vento_min: wind.optional().describe('Vento medio minimo in acqua, in nodi'),
        vento_max: wind.optional().describe('Vento medio massimo in acqua, in nodi'),
        cerca: z.string().max(100).optional().describe('Parole da trovare nel posto, nel titolo, nelle note, nell’acqua o nell’attrezzatura'),
        quante: z.number().int().min(1).max(200).default(50).describe('Quante al massimo'),
      }),
      annotations: READS,
    },
    async (q) => say(sessionList((await sailed(supabase, userId)).sessions, q, Date.now())),
  )

  server.registerTool(
    'dettagli_uscita',
    {
      title: 'Dettagli di un’uscita',
      description: `Tutto quello che si sa delle uscite di un giorno, o di più giorni (al massimo ${MAX_DETAILS} uscite): oltre ai dati dell’elenco, le raffiche, i voli, le velocità su più tempi e distanze, il VMG nelle manovre, il battito e le note del rider.`,
      inputSchema: z.object({
        giorno: day.describe('Il giorno, AAAA-MM-GG'),
        fino_a: day.optional().describe('L’ultimo giorno, se sono più di uno, AAAA-MM-GG'),
      }),
      annotations: READS,
    },
    async (q) => say(sessionDetails((await sailed(supabase, userId)).sessions, q)),
  )

  server.registerTool(
    'attrezzatura',
    {
      title: 'Attrezzatura',
      description:
        'L’attrezzatura del rider (ali, tavole, foil) e quanto l’ha usata. Con «vento», invece, le combinazioni che ha usato con un vento simile, da quella andata meglio, e i suoi appunti di setting: per quando chiede che attrezzatura mettere.',
      inputSchema: z.object({ vento: wind.optional().describe('Il vento previsto o in acqua, in nodi') }),
      annotations: READS,
    },
    async ({ vento }) => {
      if (vento == null) {
        const { gear, sessions } = await sailed(supabase, userId)
        return say(gearList(gear, sessions))
      }
      const [{ gear, sessions }, notes] = await Promise.all([sailed(supabase, userId), written(supabase, userId)])
      return say(gearFor(vento, gear, sessions, notes))
    },
  )

  server.registerTool(
    'appunti',
    {
      title: 'Appunti',
      description: 'Gli appunti scritti dal rider: manovre, andature, setting, meteo, spot e altro.',
      inputSchema: z.object({
        tipo: z.enum(NOTE_KINDS.map((k) => k.key)).optional().describe('Solo gli appunti di questo tipo'),
        cerca: z.string().max(100).optional().describe('Parole da trovare nel titolo o nel testo'),
      }),
      annotations: READS,
    },
    async (q) => say(noteList(await written(supabase, userId), q)),
  )
  return server
}

/** The rows of a query; an error goes to the function's log, and in plain words to Claude. */
async function read<T>(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await query
  if (error) {
    console.error('FoilLog: lettura non riuscita', error)
    throw new Error('FoilLog non riesce a leggere i dati in questo momento: riprova tra poco.')
  }
  return data as T[]
}

type SessionRow = ExportRow & { center_lat: number; center_lon: number; spot: { name: string } | null }

/** The rider's sessions and gear. */
async function sailed(supabase: SupabaseClient, userId: string): Promise<{ sessions: AskedSession[]; gear: GearItem[] }> {
  const [rows, profile] = await Promise.all([
    read<SessionRow>(
      supabase
        .from('sessions')
        .select('title, notes, wind_speed, gear, water, summary, center_lat, center_lon, spot:spots(name)')
        .eq('user_id', userId)
        .order('started_at', { ascending: false }),
    ),
    read<{ gear: GearItem[] | null }>(supabase.from('profiles').select('gear').eq('id', userId)),
  ])
  const gear = profile[0]?.gear ?? []
  return { gear, sessions: rows.map((r) => ({ ...fromRow(r, r.spot?.name ?? position(r), gear), named: r.spot != null })) }
}

/** «45.70° N 13.75° E», to a kilometre: enough for Claude to know the place. */
const position = (r: SessionRow) =>
  `${Math.abs(r.center_lat).toFixed(2)}° ${r.center_lat < 0 ? 'S' : 'N'} ${Math.abs(r.center_lon).toFixed(2)}° ${r.center_lon < 0 ? 'W' : 'E'}`

type NoteRow = Pick<Note, 'id' | 'kind' | 'title' | 'body' | 'photos'> & { created_at: string; updated_at: string }

/** The rider's notes. */
async function written(supabase: SupabaseClient, userId: string): Promise<Note[]> {
  const rows = await read<NoteRow>(supabase.from('notes').select('id, kind, title, body, photos, created_at, updated_at').eq('user_id', userId))
  return rows.map(({ created_at, updated_at, ...n }) => ({ ...n, createdAt: Date.parse(created_at), updatedAt: Date.parse(updated_at) }))
}

/**
 * Answers Claude's requests. Without a sign-in it says where to get one (the first middleware); the
 * second lets in only riders of FoilLog, with their own rights on the database.
 */
export const handler = pipeline(
  [
    withOAuthProtectedResource({ resourceServer: CLAUDE_URL, authorizationServer: fromSupabaseUrl(SUPABASE_URL) }),
    withSupabase({ auth: 'user', env: { url: SUPABASE_URL, publishableKeys: { default: SUPABASE_KEY } } }),
  ],
  (req, { supabase, userClaims }) =>
    createMcpHandler(() => foillog(supabase, userClaims!.id), { onerror: (e) => console.error('FoilLog: richiesta non riuscita', e) }).fetch(req),
)
