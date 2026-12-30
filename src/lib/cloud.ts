import { clear, createStore, del, get, set, type UseStore } from 'idb-keyval'
import { friendlyError } from './auth'
import { haversine } from './geo'
import { noteKind } from './noteKinds'
import { notePhotos } from './notePhotos'
import { getSessionData, listSessions, type SessionData, type SessionRecord } from './store'
import { supabase } from './supabase'
import { decodeTrackFile, encodeTrackFile, withoutHeartRate } from './trackCodec'
import type { GearItem, ModelWind, Note, NotePhoto, PolarPoint, SessionGear, SessionPerf, SessionSummary, WaterState } from './types'
import { waterState } from './water'

// Everything that talks to the crew's Supabase project. Row-level security decides what each
// query returns, so these functions simply ask for "everything" and get what the rider may see.

export interface Crew {
  id: string
  name: string
  invite_code: string
  /** The «owner» looks after the crew: changes the invite code and takes people out. */
  members: { user_id: string; role: 'owner' | 'member'; profile: { display_name: string } | null }[]
}

export interface Spot {
  id: string
  name: string
  lat: number
  lon: number
}

export interface CloudSession {
  id: string
  user_id: string
  title: string
  started_at: string
  ended_at: string
  visibility: 'crew' | 'private'
  spot_id: string | null
  device: string | null
  format: string | null
  notes: string
  summary: SessionSummary
  center_lat: number
  center_lon: number
  preview: [number, number][]
  track_path: string | null
  wind_override: number | null
  model_wind: ModelWind | null
  /** Mean wind on the water as the rider typed it in (m/s). */
  wind_speed: number | null
  gear: SessionGear[] | null
  /** Waves, current and seaweed as the rider said ({} when nothing). */
  water: WaterState | null
  created_at: string
  profile: { display_name: string } | null
  spot: { id: string; name: string } | null
  kudos: { user_id: string }[]
  comments: { count: number }[]
}

export interface Comment {
  id: string
  user_id: string
  body: string
  created_at: string
  profile: { display_name: string } | null
}

// Profiles are embedded through user_id explicitly: kudos and comments also link sessions and
// profiles (many-to-many), and an unqualified embed is rejected as ambiguous.
const SESSION_FIELDS =
  'id, user_id, title, started_at, ended_at, visibility, spot_id, device, format, notes, summary, center_lat, center_lon, preview, track_path, wind_override, model_wind, wind_speed, gear, water, created_at, profile:profiles!user_id(display_name), spot:spots(id, name), kudos(user_id), comments(count)'

/** Spots closer than this to a session's centre are taken as its spot. */
const SPOT_RADIUS_M = 3000

function check<T>(r: { data: T | null; error: unknown }): T {
  if (r.error) throw new Error(friendlyError(r.error))
  return r.data as T
}

export const inviteLink = (code: string) => `${location.origin}${location.pathname}#/entra/${code}`

// ─── Crews

export async function myCrews(): Promise<Crew[]> {
  return check(
    await supabase
      .from('crews')
      .select('id, name, invite_code, members:crew_members(user_id, role, profile:profiles!user_id(display_name))')
      .order('created_at'),
  ) as unknown as Crew[]
}

export async function createCrew(name: string): Promise<void> {
  check(await supabase.rpc('create_crew', { crew_name: name }))
}

export async function joinCrew(code: string): Promise<{ id: string; name: string }> {
  return check(await supabase.rpc('join_crew', { code })) as { id: string; name: string }
}

export async function crewNameByCode(code: string): Promise<string | null> {
  return check(await supabase.rpc('crew_name_by_code', { code })) as string | null
}

export async function leaveCrew(crewId: string, userId: string): Promise<void> {
  check(await supabase.from('crew_members').delete().eq('crew_id', crewId).eq('user_id', userId))
}

/** For the crew's owner. The invite code changes too, or they could come back with it. */
export async function removeMember(crewId: string, userId: string): Promise<void> {
  check(await supabase.rpc('remove_member', { crew: crewId, member: userId }))
}

/** For the crew's owner: the links sent so far stop working. */
export async function renewInvite(crewId: string): Promise<void> {
  check(await supabase.rpc('renew_invite', { crew: crewId }))
}

// ─── Spots

export async function listSpots(): Promise<Spot[]> {
  return check(await supabase.from('spots').select('id, name, lat, lon').order('name')) as Spot[]
}

export function nearestSpot(spots: Spot[], lat: number, lon: number, radius = SPOT_RADIUS_M): Spot | null {
  let best: Spot | null = null
  let bestD = radius
  for (const s of spots) {
    const d = haversine(lat, lon, s.lat, s.lon)
    if (d <= bestD) {
      best = s
      bestD = d
    }
  }
  return best
}

export async function createSpot(name: string, lat: number, lon: number): Promise<Spot> {
  return check(await supabase.from('spots').insert({ name: name.trim(), lat, lon }).select('id, name, lat, lon').single()) as Spot
}

// ─── Sessions

/** The numbers as they go to the server: the heart rate stays on the device (see trackCodec). */
function sharedSummary({ avgHr: _avg, maxHr: _max, ...rest }: SessionSummary): SessionSummary {
  return rest
}

/** Uploads a session (row + compressed track). Re-sharing the same session updates it. */
export async function shareSession(rec: SessionRecord, data: SessionData, userId: string): Promise<string> {
  const s = rec.summary
  const spot = nearestSpot(await listSpots(), s.center[0], s.center[1])
  const row = {
    user_id: userId,
    title: rec.title.slice(0, 120),
    started_at: new Date(s.start).toISOString(),
    ended_at: new Date(s.end).toISOString(),
    visibility: 'crew',
    spot_id: spot?.id ?? null,
    device: rec.device ?? null,
    format: rec.format,
    notes: rec.notes,
    summary: sharedSummary(s),
    distance_m: s.distance,
    max_2s: s.records.s2,
    max_10s: s.records.s10,
    best_500m: s.records.m500,
    foil_share: s.foilShare,
    center_lat: s.center[0],
    center_lon: s.center[1],
    preview: rec.preview,
    wind_override: rec.windOverride,
    model_wind: rec.modelWind,
    wind_speed: rec.windSpeed ?? null,
    gear: rec.gear ?? [],
    water: waterState(rec.water),
  }
  const saved = check(await supabase.from('sessions').upsert(row, { onConflict: 'user_id,started_at' }).select('id').single()) as { id: string }
  const path = `${userId}/${saved.id}.json.gz`
  const blob = await encodeTrackFile(data.track, data.wind)
  const up = await supabase.storage.from('tracks').upload(path, blob, { upsert: true, contentType: 'application/gzip' })
  if (up.error) throw new Error(friendlyError(up.error))
  check(await supabase.from('sessions').update({ track_path: path }).eq('id', saved.id))
  return saved.id
}

/** Newest first, a page at a time: everything the rider may see, or only `userId`'s. */
export async function feed(limit = 40, before?: string, userId?: string): Promise<CloudSession[]> {
  let q = supabase.from('sessions').select(SESSION_FIELDS).order('started_at', { ascending: false }).limit(limit)
  if (before) q = q.lt('started_at', before)
  if (userId) q = q.eq('user_id', userId)
  return check(await q) as unknown as CloudSession[]
}

export async function sessionsBetween(from: Date, to: Date): Promise<CloudSession[]> {
  return check(
    await supabase
      .from('sessions')
      .select(SESSION_FIELDS)
      .gte('started_at', from.toISOString())
      .lt('started_at', to.toISOString())
      .order('started_at'),
  ) as unknown as CloudSession[]
}

/** Answers kept for a minute: the banner, the crew's wind and the compare all ask for the same day. */
const dayCache = new Map<string, { at: number; rows: Promise<CloudSession[]> }>()
const DAY_CACHE_MS = 60_000

/** sessionsBetween, asked once a minute at most for the same account and the same times. */
export function sessionsBetweenCached(from: Date, to: Date, userId: string): Promise<CloudSession[]> {
  const key = `${userId}|${from.getTime()}|${to.getTime()}`
  const hit = dayCache.get(key)
  if (hit && Date.now() - hit.at < DAY_CACHE_MS) return hit.rows
  const rows = sessionsBetween(from, to)
  dayCache.set(key, { at: Date.now(), rows })
  // A failure is asked again next time.
  rows.catch(() => dayCache.get(key)?.rows === rows && dayCache.delete(key))
  return rows
}

export async function sessionsOf(userId: string): Promise<CloudSession[]> {
  return check(await supabase.from('sessions').select(SESSION_FIELDS).eq('user_id', userId).order('started_at', { ascending: false })) as unknown as CloudSession[]
}

/** A rider's session as the polar comparison, the gear picker and the gear totals need it. */
export interface HistoryRow {
  id: string
  started_at: string
  wind_speed: number | null
  gear: SessionGear[] | null
  polar: PolarPoint[] | null
  windDir: number | null
  vmgUp: number | null
  vmgDown: number | null
  duration: number
  movingTime: number
  foilTime: number
  distance: number
  s10: number | null
  perf: SessionPerf | null
}

/** All of a rider's sessions, only the few numbers above (not the whole summary and preview). */
export async function historyOf(userId: string): Promise<HistoryRow[]> {
  return check(
    await supabase
      .from('sessions')
      .select(
        'id, started_at, wind_speed, gear, polar:summary->polar, windDir:summary->windDir, vmgUp:summary->bestVmgUp, vmgDown:summary->bestVmgDown, duration:summary->duration, movingTime:summary->movingTime, foilTime:summary->foilTime, distance:summary->distance, s10:summary->records->s10, perf:summary->perf',
      )
      .eq('user_id', userId)
      .order('started_at', { ascending: false }),
  ) as unknown as HistoryRow[]
}

export async function sessionsAtSpot(spotId: string): Promise<CloudSession[]> {
  return check(await supabase.from('sessions').select(SESSION_FIELDS).eq('spot_id', spotId).order('started_at', { ascending: false })) as unknown as CloudSession[]
}

export async function getSession(id: string): Promise<CloudSession | null> {
  return check(await supabase.from('sessions').select(SESSION_FIELDS).eq('id', id).maybeSingle()) as unknown as CloudSession | null
}

export type SessionPatch = Partial<Pick<CloudSession, 'title' | 'notes' | 'visibility' | 'spot_id' | 'wind_override' | 'wind_speed' | 'gear' | 'water'>> & {
  summary?: SessionSummary
}

export async function updateSession(id: string, patch: SessionPatch): Promise<void> {
  const extra = patch.summary
    ? {
        summary: sharedSummary(patch.summary),
        distance_m: patch.summary.distance,
        max_2s: patch.summary.records.s2,
        max_10s: patch.summary.records.s10,
        best_500m: patch.summary.records.m500,
        foil_share: patch.summary.foilShare,
      }
    : {}
  check(await supabase.from('sessions').update({ ...patch, ...extra }).eq('id', id))
}

export async function deleteSession(s: CloudSession): Promise<void> {
  if (s.track_path) {
    const r = await supabase.storage.from('tracks').remove([s.track_path])
    if (r.error) console.warn('Traccia non rimossa dall’archivio', r.error)
  }
  check(await supabase.from('sessions').delete().eq('id', s.id))
  await del(s.id, trackCache())
}

// Tracks are cached on the device after the first download, so a session opens offline.
let cacheDb: UseStore | null = null
const trackCache = () => (cacheDb ??= createStore('foillog-cloud-tracks', 'tracks'))

export async function loadTrack(s: Pick<CloudSession, 'id' | 'track_path'>): Promise<SessionData> {
  // Imported on this device: the original, the only copy with the heart rate.
  const own = (await listSessions()).find((x) => x.cloudId === s.id)
  const original = own && (await getSessionData(own.id))
  if (original) return original
  try {
    const cached = await get<SessionData>(s.id, trackCache())
    // One kept here from when the heart rate was shared may still have it.
    if (cached) return { ...cached, track: { ...cached.track, hr: null } }
  } catch {
    // No IndexedDB here: download every time.
  }
  if (!s.track_path) throw new Error('La traccia di questa uscita non è ancora stata caricata.')
  const r = await supabase.storage.from('tracks').download(s.track_path)
  if (r.error || !r.data) throw new Error(friendlyError(r.error ?? 'Download non riuscito'))
  const data = await decodeTrackFile(r.data)
  try {
    await set(s.id, data, trackCache())
  } catch {
    // Not cached; fine.
  }
  return data
}

const CLEANED = 'foillog-heart-rate-out'

/** Until the end of 2026 the heart rate went up with the track: takes it out of the rider's own, once on each device. */
export async function takeOutHeartRates(userId: string): Promise<void> {
  if (localStorage.getItem(CLEANED) === userId) return
  // The Vakaros has none.
  const rows = check(await supabase.from('sessions').select('track_path').eq('user_id', userId).neq('format', 'vkx').not('track_path', 'is', null))
  const tracks = supabase.storage.from('tracks')
  for (const { track_path: path } of rows as { track_path: string }[]) {
    const { data: file, error } = await tracks.download(path)
    // A file that is not there any more has nothing to take out; anything else, and it is for the next time.
    if (error && !(await tracks.exists(path)).data) continue
    if (error) throw new Error(friendlyError(error))
    const without = await withoutHeartRate(file)
    if (without) check(await tracks.upload(path, without, { upsert: true, contentType: 'application/gzip' }))
  }
  localStorage.setItem(CLEANED, userId)
}

/** For who signs out: the crew's tracks go from this device. */
export async function forgetTracks(): Promise<void> {
  try {
    await clear(trackCache())
  } catch {
    // No IndexedDB here: nothing was kept.
  }
}

// ─── Gear (kept in the profile, so every device sees the same list)

export async function loadGear(userId: string): Promise<GearItem[]> {
  const r = check(await supabase.from('profiles').select('gear').eq('id', userId).maybeSingle()) as { gear: GearItem[] | null } | null
  return r?.gear ?? []
}

export async function saveGear(userId: string, gear: GearItem[]): Promise<void> {
  check(await supabase.from('profiles').update({ gear }).eq('id', userId))
}

// ─── Notes: the rider's own, which no crewmate can read

interface NoteRow {
  id: string
  kind: string
  title: string
  body: string
  photos: unknown
  created_at: string
  updated_at: string
}

export async function loadNotes(userId: string): Promise<Note[]> {
  const rows = check(
    await supabase.from('notes').select('id, kind, title, body, photos, created_at, updated_at').eq('user_id', userId).order('updated_at', { ascending: false }),
  ) as NoteRow[]
  return rows.map((r) => ({
    id: r.id,
    kind: noteKind(r.kind),
    title: r.title,
    body: r.body,
    photos: notePhotos(r.photos),
    createdAt: Date.parse(r.created_at),
    updatedAt: Date.parse(r.updated_at),
  }))
}

export async function saveNote(userId: string, n: Note): Promise<void> {
  check(
    await supabase.from('notes').upsert({
      id: n.id,
      user_id: userId,
      kind: n.kind,
      title: n.title,
      body: n.body,
      photos: n.photos,
      created_at: new Date(n.createdAt).toISOString(),
      updated_at: new Date(n.updatedAt).toISOString(),
    }),
  )
}

export async function deleteNote(id: string): Promise<void> {
  check(await supabase.from('notes').delete().eq('id', id))
}

// The pictures of the notes' photos, in the private «note-photos» bucket: {user_id}/{photo_id}.jpg.
const PHOTOS = 'note-photos'
const photoPath = (userId: string, p: Pick<NotePhoto, 'id'>) => `${userId}/${p.id}.jpg`

export async function uploadNotePhoto(userId: string, p: NotePhoto, picture: Blob): Promise<void> {
  const r = await supabase.storage.from(PHOTOS).upload(photoPath(userId, p), picture, { upsert: true, contentType: 'image/jpeg' })
  if (r.error) throw new Error(friendlyError(r.error))
}

/** Null when it cannot be had (offline, or removed meanwhile). */
export async function downloadNotePhoto(userId: string, p: Pick<NotePhoto, 'id'>): Promise<Blob | null> {
  const r = await supabase.storage.from(PHOTOS).download(photoPath(userId, p))
  return r.error || !r.data ? null : r.data
}

/** Best effort: a picture left behind costs space, not privacy. */
export async function removeNotePhotos(userId: string, photos: NotePhoto[]): Promise<void> {
  if (!photos.length) return
  const r = await supabase.storage.from(PHOTOS).remove(photos.map((p) => photoPath(userId, p)))
  if (r.error) console.warn('Foto non rimosse dall’archivio', r.error)
}

// ─── The account

/** Empties the rider's folder in a bucket: a thousand files at a time at most. */
async function emptyFolder(bucket: string, userId: string): Promise<void> {
  const files = supabase.storage.from(bucket)
  for (;;) {
    const { data, error } = await files.list(userId, { limit: 1000 })
    if (error) throw new Error(friendlyError(error))
    if (!data.length) return
    const gone = await files.remove(data.map((f) => `${userId}/${f.name}`))
    if (gone.error) throw new Error(friendlyError(gone.error))
    if (!gone.data.length) throw new Error('Non riesco a eliminare i file dal server: riprova tra poco.')
  }
}

/** Deletes the rider's account, with all they ever uploaded. */
export async function deleteAccount(userId: string): Promise<void> {
  // The database answers false while there are files left. Asked before touching them, it also tells
  // whether it can be done at all, so that nothing is lost by halves.
  const gone = async () => check(await supabase.rpc('delete_account')) as boolean
  if (await gone()) return
  await emptyFolder('tracks', userId)
  await emptyFolder(PHOTOS, userId)
  if (!(await gone())) throw new Error('Non riesco a eliminare tutti i file dal server: riprova tra poco.')
}

// ─── Kudos and comments

export async function setKudos(sessionId: string, userId: string, on: boolean): Promise<void> {
  if (on) check(await supabase.from('kudos').insert({ session_id: sessionId }))
  else check(await supabase.from('kudos').delete().eq('session_id', sessionId).eq('user_id', userId))
}

export async function listComments(sessionId: string): Promise<Comment[]> {
  return check(
    await supabase.from('comments').select('id, user_id, body, created_at, profile:profiles!user_id(display_name)').eq('session_id', sessionId).order('created_at'),
  ) as unknown as Comment[]
}

export async function addComment(sessionId: string, body: string): Promise<void> {
  check(await supabase.from('comments').insert({ session_id: sessionId, body: body.trim().slice(0, 1000) }))
}

export async function deleteComment(id: string): Promise<void> {
  check(await supabase.from('comments').delete().eq('id', id))
}

/** A cloud row in the shape the session views already use. */
export function asRecord(s: CloudSession): SessionRecord {
  return {
    id: s.id,
    createdAt: Date.parse(s.created_at),
    fileName: '',
    format: (s.format as SessionRecord['format']) ?? 'gpx',
    device: s.device ?? undefined,
    title: s.title,
    rider: s.profile?.display_name ?? 'Rider',
    notes: s.notes,
    foilOnKn: 0,
    windOverride: s.wind_override,
    modelWind: s.model_wind,
    windSpeed: s.wind_speed ?? null,
    gear: s.gear ?? [],
    water: waterState(s.water),
    summary: s.summary,
    preview: s.preview,
    warnings: [],
  }
}
