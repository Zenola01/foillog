import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'

// Runs supabase/schema.sql on an in-memory Postgres with the few Supabase pieces it relies on
// (auth.users, auth.uid(), auth.jwt(), the storage schema and the API roles), then checks who can see what.

const SUPABASE_STUBS = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb not null default '{}');
  create function auth.uid() returns uuid language sql stable as $$
    select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
  $$;
  create function auth.jwt() returns jsonb language sql stable as $$
    select nullif(current_setting('request.jwt.claims', true), '')::jsonb
  $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid(), auth.jwt() to anon, authenticated;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as $$
    select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
  $$;
  create function storage.filename(name text) returns text language sql immutable as $$
    select (string_to_array(name, '/'))[array_length(string_to_array(name, '/'), 1)]
  $$;
  grant usage on schema storage to anon, authenticated;
  grant select, insert, update, delete on storage.objects to authenticated;
`

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const C = '00000000-0000-4000-8000-00000000000c'
const schema = readFileSync(join(import.meta.dirname, '..', 'supabase', 'schema.sql'), 'utf8')

let db: PGlite

/** Runs `fn` as a signed-in user (or anonymous), with row-level security applied; `app`: through an app they connected. */
async function as<T>(user: string | null, fn: () => Promise<T>, app?: string): Promise<T> {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [user ? JSON.stringify({ sub: user, client_id: app }) : ''])
  await db.exec(`set role ${user ? 'authenticated' : 'anon'}`)
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
  }
}
/** Runs `fn` as Claude, connected to the account of `user`. */
const asApp = <T>(user: string, fn: () => Promise<T>) => as(user, fn, '30000000-0000-4000-8000-000000000001')
const rows = async (sql: string, params: unknown[] = []) => (await db.query<Record<string, unknown>>(sql, params)).rows

const session = (id: string, user: string, visibility: 'crew' | 'private', minute: number) =>
  db.query(
    `insert into public.sessions (id, user_id, title, started_at, ended_at, visibility, summary, center_lat, center_lon)
     values ($1, $2, 'Uscita', $3, $3, $4, '{}', 45.7, 13.75)`,
    [id, user, `2026-09-07T06:${String(minute).padStart(2, '0')}:00Z`, visibility],
  )

const S_CREW = '10000000-0000-4000-8000-000000000001'
const S_PRIVATE = '10000000-0000-4000-8000-000000000002'
let code = ''

beforeAll(async () => {
  db = new PGlite()
  await db.exec(SUPABASE_STUBS)
  await db.exec(schema)
  // Running it twice must work: the file is meant to be re-run after changes.
  await db.exec(schema)
  for (const [id, name] of [
    [A, 'Zeno'],
    [B, 'Marco'],
    [C, 'Estraneo'],
  ]) {
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name}@example.com`, { display_name: name }])
  }
})

describe('supabase schema', () => {
  it('creates a profile at sign-up, named from the form', async () => {
    const p = await rows(`select display_name from public.profiles where id = $1`, [B])
    expect(p[0].display_name).toBe('Marco')
  })

  it('lets a rider create a crew and a friend join it with the code', async () => {
    const crew = await as(A, () => rows(`select * from public.create_crew('Barcola')`))
    code = crew[0].invite_code as string
    expect(code).toMatch(/^[0-9A-F]{12}$/)
    expect(await as(B, () => rows(`select * from public.crews`))).toHaveLength(0)
    expect(await as(B, () => rows(`select public.crew_name_by_code($1) as n`, [code.toLowerCase()]))).toEqual([{ n: 'Barcola' }])
    await as(B, () => rows(`select * from public.join_crew($1)`, [code]))
    expect(await as(B, () => rows(`select name from public.crews`))).toEqual([{ name: 'Barcola' }])
    await expect(as(C, () => rows(`select * from public.join_crew('NOPE1234')`))).rejects.toThrow(/non valido/)
  })

  it('shows crew sessions and profiles to crewmates only, private sessions to nobody else', async () => {
    await as(A, () => session(S_CREW, A, 'crew', 0))
    await as(A, () => session(S_PRIVATE, A, 'private', 30))
    expect(await as(A, () => rows(`select id from public.sessions order by started_at`))).toHaveLength(2)
    expect(await as(B, () => rows(`select id from public.sessions`))).toEqual([{ id: S_CREW }])
    expect(await as(C, () => rows(`select id from public.sessions`))).toEqual([])
    expect(await as(B, () => rows(`select display_name from public.profiles order by display_name`))).toEqual([
      { display_name: 'Marco' },
      { display_name: 'Zeno' },
    ])
    expect(await as(C, () => rows(`select display_name from public.profiles`))).toEqual([{ display_name: 'Estraneo' }])
  })

  it('never lets anyone write in someone else’s name', async () => {
    await expect(as(B, () => session('10000000-0000-4000-8000-000000000003', A, 'crew', 45))).rejects.toThrow(/row-level security/)
    const changed = await as(B, () => db.query(`update public.sessions set title = 'hacked' where id = $1`, [S_CREW]))
    expect(changed.affectedRows).toBe(0)
    await as(B, () => db.query(`delete from public.sessions where id = $1`, [S_CREW]))
    expect(await as(A, () => rows(`select title from public.sessions where id = $1`, [S_CREW]))).toEqual([{ title: 'Uscita' }])
  })

  it('allows kudos and comments only on sessions you can see', async () => {
    await as(B, () => db.query(`insert into public.kudos (session_id) values ($1)`, [S_CREW]))
    await as(B, () => db.query(`insert into public.comments (session_id, body) values ($1, 'Che velocità!')`, [S_CREW]))
    await expect(as(B, () => db.query(`insert into public.kudos (session_id) values ($1)`, [S_PRIVATE]))).rejects.toThrow()
    await expect(as(C, () => db.query(`insert into public.kudos (session_id) values ($1)`, [S_CREW]))).rejects.toThrow()
    expect(await as(A, () => rows(`select body from public.comments`))).toEqual([{ body: 'Che velocità!' }])
    expect(await as(C, () => rows(`select * from public.comments`))).toEqual([])
  })

  it('stores tracks under your own folder, readable like the session', async () => {
    const put = (user: string, name: string) =>
      as(user, () => db.query(`insert into storage.objects (bucket_id, name) values ('tracks', $1)`, [name]))
    await put(A, `${A}/${S_CREW}.json.gz`)
    await put(A, `${A}/${S_PRIVATE}.json.gz`)
    await expect(put(B, `${A}/${S_CREW}.json.gz`)).rejects.toThrow(/row-level security/)
    const names = async (user: string) => (await as(user, () => rows(`select name from storage.objects order by name`))).map((r) => r.name)
    expect(await names(A)).toHaveLength(2)
    expect(await names(B)).toEqual([`${A}/${S_CREW}.json.gz`])
    expect(await names(C)).toEqual([])
  })

  it('keeps the gear in the profile, readable by the crew and changed only by its owner', async () => {
    const gear = [{ id: 'g1', kind: 'wing', name: 'Ala', size: '5' }]
    await as(A, () => db.query(`update public.profiles set gear = $1 where id = $2`, [JSON.stringify(gear), A]))
    expect(await as(B, () => rows(`select gear from public.profiles where id = $1`, [A]))).toEqual([{ gear }])
    const changed = await as(B, () => db.query(`update public.profiles set gear = '[]' where id = $1`, [A]))
    expect(changed.affectedRows).toBe(0)
    await expect(as(A, () => db.query(`update public.profiles set gear = '{}' where id = $1`, [A]))).rejects.toThrow(/check/)
  })

  it('stores the wind on the water, the gear and the water of a session', async () => {
    // Nothing said of the water yet.
    expect(await as(B, () => rows(`select water from public.sessions where id = $1`, [S_CREW]))).toEqual([{ water: {} }])
    const water = { waves: 1.5, crossWaves: true, seaweed: true }
    await as(A, () =>
      db.query(`update public.sessions set wind_speed = 8.2, gear = $1, water = $2 where id = $3`, [JSON.stringify([{ id: 'g1' }]), JSON.stringify(water), S_CREW]),
    )
    expect(await as(B, () => rows(`select wind_speed, gear, water from public.sessions where id = $1`, [S_CREW]))).toEqual([
      { wind_speed: 8.2, gear: [{ id: 'g1' }], water },
    ])
    await expect(as(A, () => db.query(`update public.sessions set wind_speed = -3 where id = $1`, [S_CREW]))).rejects.toThrow(/check/)
    await expect(as(A, () => db.query(`update public.sessions set water = '[]' where id = $1`, [S_CREW]))).rejects.toThrow(/check/)
  })

  it('keeps notes to the one who writes them, hidden even from the crew', async () => {
    await as(A, () => db.query(`insert into public.notes (kind, title, body) values ('manovre', 'Strambate', 'Guardare avanti')`))
    await as(A, () => db.query(`insert into public.notes (body) values ('Leash nuovo')`))
    expect(await as(A, () => rows(`select user_id, kind, title, body from public.notes order by kind desc`))).toEqual([
      { user_id: A, kind: 'manovre', title: 'Strambate', body: 'Guardare avanti' },
      // A note with no kind is «Altro».
      { user_id: A, kind: 'altro', title: '', body: 'Leash nuovo' },
    ])
    // B shares a crew with A, and still sees none of them.
    expect(await as(B, () => rows(`select * from public.notes`))).toEqual([])
    const changed = await as(B, () => db.query(`update public.notes set body = 'x'`))
    expect(changed.affectedRows).toBe(0)
    await expect(as(B, () => db.query(`insert into public.notes (user_id, body) values ($1, 'x')`, [A]))).rejects.toThrow(/row-level security/)
    await expect(as(null, () => rows(`select * from public.notes`))).rejects.toThrow(/permission denied/)
  })

  it('keeps the photos of the notes to their owner, the list in the note and the pictures in their own folder', async () => {
    const photo = { id: '20000000-0000-4000-8000-000000000001', w: 1600, h: 1200 }
    const picture = `${A}/${photo.id}.jpg`
    const put = (user: string, name: string) =>
      as(user, () => db.query(`insert into storage.objects (bucket_id, name) values ('note-photos', $1)`, [name]))
    await put(A, picture)
    await expect(put(B, `${A}/20000000-0000-4000-8000-000000000002.jpg`)).rejects.toThrow(/row-level security/)
    const pictures = async (user: string) =>
      (await as(user, () => rows(`select name from storage.objects where bucket_id = 'note-photos'`))).map((r) => r.name)
    expect(await pictures(A)).toEqual([picture])
    // B shares a crew with A, and still sees none of them, nor can take them away.
    expect(await pictures(B)).toEqual([])
    expect((await as(B, () => db.query(`delete from storage.objects where bucket_id = 'note-photos'`))).affectedRows).toBe(0)
    expect(await pictures(A)).toEqual([picture])

    await as(A, () => db.query(`update public.notes set photos = $1 where title = 'Strambate'`, [JSON.stringify([photo])]))
    expect(await as(A, () => rows(`select title, photos from public.notes order by kind desc`))).toEqual([
      { title: 'Strambate', photos: [photo] },
      // A note written before photos has none.
      { title: '', photos: [] },
    ])
    await expect(as(A, () => db.query(`update public.notes set photos = '{}' where title = 'Strambate'`))).rejects.toThrow(/check/)
  })

  describe('an app connected to an account', () => {
    const [BARCOLA, GRADO] = ['40000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000002']

    it('reads what is the rider’s own: sessions and their spots, gear, notes', async () => {
      await as(A, async () => {
        await db.query(`insert into public.spots (id, name, lat, lon) values ($1, 'Barcola', 45.7, 13.75), ($2, 'Grado', 45.68, 13.4)`, [BARCOLA, GRADO])
        await db.query(`update public.sessions set spot_id = $1 where id = $2`, [BARCOLA, S_CREW])
      })
      expect(await asApp(A, () => rows(`select id from public.sessions order by started_at`))).toEqual([{ id: S_CREW }, { id: S_PRIVATE }])
      expect(await asApp(A, () => rows(`select display_name, gear from public.profiles`))).toEqual([
        { display_name: 'Zeno', gear: [{ id: 'g1', kind: 'wing', name: 'Ala', size: '5' }] },
      ])
      expect(await asApp(A, () => rows(`select name from public.spots`))).toEqual([{ name: 'Barcola' }])
      expect(await asApp(A, () => rows(`select title from public.notes order by kind desc`))).toEqual([{ title: 'Strambate' }, { title: '' }])
    })

    it('sees nothing of the crew, nor of the tracks and the photos', async () => {
      // How many rows B sees, and how many an app of B's.
      const seen = async (sql: string) => [(await as(B, () => rows(sql))).length, (await asApp(B, () => rows(sql))).length]
      expect(await seen(`select id from public.sessions`)).toEqual([1, 0])
      expect(await seen(`select id from public.profiles`)).toEqual([2, 1])
      expect(await seen(`select id from public.spots`)).toEqual([2, 0])
      expect(await seen(`select id from public.crews`)).toEqual([1, 0])
      expect(await seen(`select user_id from public.crew_members`)).toEqual([2, 0])
      expect(await seen(`select user_id from public.kudos`)).toEqual([1, 0])
      expect(await seen(`select id from public.comments`)).toEqual([1, 0])
      expect(await as(A, () => rows(`select name from storage.objects`))).toHaveLength(3)
      expect(await asApp(A, () => rows(`select name from storage.objects`))).toEqual([])
      expect(await asApp(B, () => rows(`select public.crew_name_by_code($1) as n`, [code]))).toEqual([{ n: null }])
      await expect(asApp(C, () => rows(`select * from public.join_crew($1)`, [code]))).rejects.toThrow(/accesso/)
      await expect(asApp(C, () => rows(`select * from public.create_crew('Finta')`))).rejects.toThrow(/accesso/)
    })

    it('changes nothing', async () => {
      const refused = (sql: string, params: unknown[] = []) => expect(asApp(A, () => db.query(sql, params))).rejects.toThrow(/row-level security/)
      await expect(asApp(A, () => session('10000000-0000-4000-8000-000000000004', A, 'private', 50))).rejects.toThrow(/row-level security/)
      await refused(`insert into public.spots (name, lat, lon) values ('Muggia', 45.6, 13.7)`)
      await refused(`insert into public.notes (body) values ('x')`)
      await refused(`insert into public.kudos (session_id) values ($1)`, [S_CREW])
      await refused(`insert into public.comments (session_id, body) values ($1, 'x')`, [S_CREW])
      await refused(`insert into storage.objects (bucket_id, name) values ('tracks', $1)`, [`${A}/x.json.gz`])
      await refused(`update public.sessions set title = 'x'`)
      await refused(`update public.profiles set gear = '[]'`)
      await refused(`update public.notes set body = 'x'`)
      await refused(`update public.spots set name = 'x'`)
      for (const table of ['public.sessions', 'public.notes', 'public.crew_members', 'public.kudos', 'public.comments', 'storage.objects']) {
        expect((await asApp(A, () => db.query(`delete from ${table}`))).affectedRows, table).toBe(0)
      }
      expect(await as(A, () => rows(`select title from public.sessions`))).toEqual([{ title: 'Uscita' }, { title: 'Uscita' }])
      expect(await as(A, () => rows(`select body from public.notes order by kind desc`))).toEqual([{ body: 'Guardare avanti' }, { body: 'Leash nuovo' }])
    })

    it('has its rule on every table, those to come included', async () => {
      const without = await rows(`
        select t.tablename from pg_tables t
        where t.schemaname = 'public' and not exists (
          select 1 from pg_policies p
          where p.schemaname = 'public' and p.tablename = t.tablename
            and p.permissive = 'RESTRICTIVE' and p.cmd = 'ALL' and p.qual like '%in_person%' and p.with_check like '%in_person%'
        )`)
      expect(without).toEqual([])
    })
  })

  it('gives anonymous visitors nothing', async () => {
    await expect(as(null, () => rows(`select * from public.sessions`))).rejects.toThrow(/permission denied/)
    await expect(as(null, () => rows(`select public.crew_name_by_code('X')`))).rejects.toThrow(/permission denied/)
  })

  it('shows a spot to who added it, to their crew and to who can see a session sailed there', async () => {
    const names = async (user: string) => (await as(user, () => rows(`select name from public.spots order by name`))).map((r) => r.name)
    const sailedAt = (id: string, spot: string) => as(A, () => db.query(`update public.sessions set spot_id = $1 where id = $2`, [spot, id]))
    const SISTIANA = '40000000-0000-4000-8000-000000000003'
    await as(C, () => db.query(`insert into public.spots (id, name, lat, lon) values ($1, 'Sistiana', 45.77, 13.63)`, [SISTIANA]))
    expect(await names(B)).toEqual(['Barcola', 'Grado'])
    expect(await names(C)).toEqual(['Sistiana'])
    // On a session for its rider alone it stays theirs; on one for the crew, B sees it too.
    await sailedAt(S_PRIVATE, SISTIANA)
    expect(await names(A)).toEqual(['Barcola', 'Grado', 'Sistiana'])
    expect(await names(B)).toEqual(['Barcola', 'Grado'])
    await sailedAt(S_CREW, SISTIANA)
    expect(await names(B)).toEqual(['Barcola', 'Grado', 'Sistiana'])
  })

  it('takes the heart rate out of what was shared before it stayed on the device', async () => {
    await as(A, () => db.query(`update public.sessions set summary = '{"avgHr": 140, "maxHr": 171, "distance": 9}' where id = $1`, [S_CREW]))
    await db.exec(schema)
    expect(await rows(`select summary from public.sessions where id = $1`, [S_CREW])).toEqual([{ summary: { distance: 9 } }])
  })

  it('hides the crew again after leaving it', async () => {
    await as(B, () => db.query(`delete from public.crew_members where user_id = $1`, [B]))
    expect(await as(B, () => rows(`select id from public.sessions`))).toEqual([])
    expect(await as(B, () => rows(`select * from public.crews`))).toEqual([])
  })

  describe('looking after a crew', () => {
    const crew = async () => (await rows(`select id, invite_code from public.crews where name = 'Barcola'`))[0] as { id: string; invite_code: string } | undefined
    const join = (user: string, invite: string) => as(user, () => rows(`select * from public.join_crew($1)`, [invite]))
    const leave = (user: string) => as(user, () => db.query(`delete from public.crew_members where user_id = $1`, [user]))
    const renew = async (user: string, by = as) => {
      const { id } = (await crew())!
      return by(user, () => rows(`select public.renew_invite($1)`, [id]))
    }
    const remove = async (user: string, member: string) => {
      const { id } = (await crew())!
      return as(user, () => rows(`select public.remove_member($1, $2)`, [id, member]))
    }

    it('takes the short codes given out before', async () => {
      await db.query(`update public.crews set invite_code = '4F2A9C1B'`)
      await join(B, '4f2a9c1b')
      expect(await as(B, () => rows(`select name from public.crews`))).toEqual([{ name: 'Barcola' }])
    })

    it('lets only its owner change the code, and the old one stops working', async () => {
      const before = (await crew())!.invite_code
      await expect(renew(B)).rejects.toThrow(/gestisce/)
      await expect(renew(C)).rejects.toThrow(/gestisce/)
      await expect(renew(A, asApp)).rejects.toThrow(/gestisce/)
      expect((await as(B, () => db.query(`update public.crews set invite_code = 'MINE'`))).affectedRows).toBe(0)
      await renew(A)
      expect((await crew())!.invite_code).toMatch(/^[0-9A-F]{12}$/)
      await expect(join(C, before)).rejects.toThrow(/non valido/)
    })

    it('lets only its owner take somebody out, who cannot come back with the code they had', async () => {
      const before = (await crew())!.invite_code
      await expect(remove(B, A)).rejects.toThrow(/gestisce/)
      expect((await as(B, () => db.query(`delete from public.crew_members where user_id = $1`, [A]))).affectedRows).toBe(0)
      // The owner leaves like anybody else.
      await expect(remove(A, A)).rejects.toThrow(/gestisce/)
      await remove(A, B)
      expect(await as(B, () => rows(`select id from public.sessions`))).toEqual([])
      await expect(join(B, before)).rejects.toThrow(/non valido/)
    })

    it('passes to who has been in it longest when its owner leaves, and goes with the last one', async () => {
      const { invite_code } = (await crew())!
      await join(C, invite_code)
      // The clock here ticks once a millisecond: without this, now and then both joined at the same moment.
      await db.query(`update public.crew_members set joined_at = joined_at - interval '1 minute' where user_id = $1`, [C])
      await join(B, invite_code)
      await leave(A)
      expect(await rows(`select user_id, role from public.crew_members order by joined_at`)).toEqual([
        { user_id: C, role: 'owner' },
        { user_id: B, role: 'member' },
      ])
      await expect(renew(A)).rejects.toThrow(/gestisce/)
      await renew(C)
      await leave(C)
      await leave(B)
      expect(await crew()).toBeUndefined()
    })
  })

  describe('an account deleted by its rider', () => {
    const gone = (user: string, by = as) => by(user, async () => (await rows(`select public.delete_account() as gone`))[0].gone)

    it('waits for its tracks and photos to be deleted', async () => {
      expect(await gone(A)).toBe(false)
      expect(await as(A, () => rows(`select title from public.sessions`))).toHaveLength(2)
    })

    it('goes with all that was theirs, and leaves the crew and the spots to the others', async () => {
      const [{ invite_code }] = await as(A, () => rows(`select * from public.create_crew('Muggia')`))
      await as(B, () => rows(`select * from public.join_crew($1)`, [invite_code]))
      await as(B, () => session('10000000-0000-4000-8000-000000000005', B, 'crew', 10))
      for (const s of [S_CREW, '10000000-0000-4000-8000-000000000005']) {
        await as(A, () => db.query(`insert into public.comments (session_id, body) values ($1, 'Bella')`, [s]))
        await as(A, () => db.query(`insert into public.kudos (session_id) values ($1)`, [s]))
      }
      await expect(gone(A, asApp)).rejects.toThrow(/accesso/)
      await expect(as(null, () => rows(`select public.delete_account()`))).rejects.toThrow(/permission denied/)

      // As the app does, through the Storage API.
      await as(A, () => db.query(`delete from storage.objects`))
      expect(await gone(A)).toBe(true)
      for (const [table, whose] of [
        ['auth.users', 'id'],
        ['public.profiles', 'id'],
        ['public.sessions', 'user_id'],
        ['public.comments', 'user_id'],
        ['public.kudos', 'user_id'],
        ['public.notes', 'user_id'],
        ['public.crew_members', 'user_id'],
      ]) {
        expect(await rows(`select 1 from ${table} where ${whose} = $1`, [A]), table).toEqual([])
      }
      expect(await rows(`select c.name, m.user_id, m.role from public.crews c join public.crew_members m on m.crew_id = c.id`)).toEqual([
        { name: 'Muggia', user_id: B, role: 'owner' },
      ])
      expect(await as(B, () => rows(`select title from public.sessions`))).toEqual([{ title: 'Uscita' }])
      expect(await rows(`select name, created_by from public.spots order by name`)).toEqual([
        { name: 'Barcola', created_by: null },
        { name: 'Grado', created_by: null },
        { name: 'Sistiana', created_by: C },
      ])
    })
  })
})
