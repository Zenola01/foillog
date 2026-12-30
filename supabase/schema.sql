-- FoilLog · database per Supabase (Fase 2: crew)
--
-- Come si usa: nel progetto Supabase apri «SQL Editor», incolla tutto questo file e premi «Run».
-- Si può rieseguire senza perdere dati.
--
-- Regole di visibilità:
--   · vedi le uscite (e i profili) di chi è in almeno una crew con te, più le tue;
--   · un'uscita «solo per me» la vedi solo tu;
--   · modifichi e cancelli solo le cose tue;
--   · gli appunti li vedi solo tu, nemmeno la crew;
--   · in una crew si entra solo con il codice d'invito; chi la gestisce può cambiarlo e togliere una persona;
--   · uno spot lo vede chi l'ha aggiunto, con la sua crew, e chi può vedere un'uscita fatta lì;
--   · chi elimina il suo account porta via tutto ciò che ha caricato;
--   · un'app collegata al tuo account (Claude) legge le tue uscite, la tua attrezzatura e i tuoi
--     appunti: non cambia nulla e non vede la crew.

-- ─────────────────────────────────────────── Tabelle

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default 'Rider' check (char_length(display_name) between 1 and 40),
  created_at timestamptz not null default now()
);

create table if not exists public.crews (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  invite_code text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.crew_members (
  crew_id uuid not null references public.crews (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (crew_id, user_id)
);

create table if not exists public.spots (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  lat double precision not null,
  lon double precision not null,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  started_at timestamptz not null,
  ended_at timestamptz not null,
  visibility text not null default 'crew' check (visibility in ('crew', 'private')),
  spot_id uuid references public.spots (id) on delete set null,
  device text,
  format text,
  notes text not null default '',
  -- All the numbers shown in the feed (SessionSummary); the columns below repeat the ones
  -- used for sorting and leaderboards.
  summary jsonb not null,
  distance_m double precision not null default 0,
  max_2s double precision,
  max_10s double precision,
  best_500m double precision,
  foil_share double precision,
  center_lat double precision not null,
  center_lon double precision not null,
  -- Simplified track for thumbnails, [[lat, lon], ...].
  preview jsonb not null default '[]',
  -- Full track in the «tracks» storage bucket: {user_id}/{session_id}.json.gz
  track_path text,
  wind_override double precision,
  model_wind jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, started_at)
);
create index if not exists sessions_started_at_idx on public.sessions (started_at desc);
create index if not exists sessions_user_idx on public.sessions (user_id);
create index if not exists sessions_spot_idx on public.sessions (spot_id);

create table if not exists public.kudos (
  session_id uuid not null references public.sessions (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (session_id, user_id)
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists comments_session_idx on public.comments (session_id, created_at);

-- Added in December 2026: the rider's own notes (manoeuvres, mistakes to work on…), seen by nobody
-- else, not even the crew.
create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title text not null default '' check (char_length(title) <= 120),
  body text not null default '' check (char_length(body) <= 20000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists notes_user_idx on public.notes (user_id, updated_at desc);
-- What each note is about (manovre, andature, setting, meteo, spot, altro), added a few days later.
alter table public.notes add column if not exists kind text not null default 'altro' check (char_length(kind) <= 20);
-- Its photos, as [{id, w, h}] (the pictures are in the «note-photos» bucket), added at the end of December 2026.
alter table public.notes add column if not exists photos jsonb not null default '[]'
  check (case when jsonb_typeof(photos) = 'array' then jsonb_array_length(photos) <= 20 else false end);

-- Added in October 2026 (gear, and the mean wind on the water in m/s, typed in by the rider for
-- the polars): re-running the file adds them to databases created before.
alter table public.profiles add column if not exists gear jsonb not null default '[]' check (jsonb_typeof(gear) = 'array');
alter table public.sessions add column if not exists gear jsonb not null default '[]' check (jsonb_typeof(gear) = 'array');
alter table public.sessions add column if not exists wind_speed double precision check (wind_speed > 0 and wind_speed < 40);
-- The water as the rider says it was ({waves, crossWaves, strongCurrent, seaweed}), added at the end of December 2026.
alter table public.sessions add column if not exists water jsonb not null default '{}' check (jsonb_typeof(water) = 'object');
-- The wind strength first came as one of four ranges; the typed-in speed above replaced it.
alter table public.sessions drop column if exists wind_band;

-- At the end of December 2026 the invite codes became longer, so that nobody can guess one (those given
-- out before still work), and a crew stopped going away with the account of who had made it.
alter table public.crews alter column invite_code set default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12));
alter table public.crews alter column created_by drop not null;
alter table public.crews drop constraint if exists crews_created_by_fkey;
alter table public.crews add constraint crews_created_by_fkey foreign key (created_by) references public.profiles (id) on delete set null;
-- The heart rate, which says something of a rider's health, stays on their device since then.
update public.sessions set summary = summary - 'avgHr' - 'maxHr' where summary ?| array['avgHr', 'maxHr'];

-- ─────────────────────────────────────────── Funzioni
-- They run as the owner (security definer) so the policies can look at crew membership
-- without recursing into their own rules. Every name is schema-qualified (search_path = '').

-- True for the rider using FoilLog, false for an app connected to their account (Claude): Supabase
-- marks the tokens it gives to apps with a «client_id».
create or replace function public.in_person()
returns boolean
language sql stable set search_path = ''
as $$
  select (auth.jwt() ->> 'client_id') is null;
$$;

-- True when I share at least one crew with `other` (and for myself).
create or replace function public.shares_crew(other uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select other = auth.uid() or exists (
    select 1
    from public.crew_members a
    join public.crew_members b on b.crew_id = a.crew_id
    where a.user_id = auth.uid() and b.user_id = other
  );
$$;

create or replace function public.is_crew_member(crew uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.crew_members where crew_id = crew and user_id = auth.uid());
$$;

-- Who looks after a crew: whoever made it, then whoever has been in it longest (see after_leaving_crew).
create or replace function public.owns_crew(crew uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.crew_members where crew_id = crew and user_id = auth.uid() and role = 'owner');
$$;

create or replace function public.can_see_session(sid uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.sessions s
    where s.id = sid
      and (s.user_id = auth.uid() or (s.visibility = 'crew' and public.shares_crew(s.user_id)))
  );
$$;

-- Storage objects are named {user_id}/{session_id}.json.gz: readable by whoever can see the session.
create or replace function public.can_see_track(object_name text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
begin
  return public.can_see_session(split_part(storage.filename(object_name), '.', 1)::uuid);
exception when others then
  return false;
end;
$$;

create or replace function public.create_crew(crew_name text)
returns public.crews
language plpgsql security definer set search_path = ''
as $$
declare
  c public.crews;
begin
  if auth.uid() is null or not public.in_person() then
    raise exception 'Serve l''accesso';
  end if;
  insert into public.crews (name, created_by) values (trim(crew_name), auth.uid()) returning * into c;
  insert into public.crew_members (crew_id, user_id, role) values (c.id, auth.uid(), 'owner');
  return c;
end;
$$;

create or replace function public.join_crew(code text)
returns public.crews
language plpgsql security definer set search_path = ''
as $$
declare
  c public.crews;
begin
  if auth.uid() is null or not public.in_person() then
    raise exception 'Serve l''accesso';
  end if;
  select * into c from public.crews where invite_code = upper(trim(code));
  if c.id is null then
    raise exception 'Codice invito non valido';
  end if;
  insert into public.crew_members (crew_id, user_id) values (c.id, auth.uid()) on conflict do nothing;
  return c;
end;
$$;

-- Crew name for an invite code, so the join page can say which crew it is.
create or replace function public.crew_name_by_code(code text)
returns text
language sql stable security definer set search_path = ''
as $$
  select name from public.crews where invite_code = upper(trim(code)) and public.in_person();
$$;

-- A new invite code: the old one, and the links that carry it, stop working.
create or replace function public.renew_invite(crew uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.in_person() or not public.owns_crew(crew) then
    raise exception 'Può farlo solo chi gestisce la crew';
  end if;
  update public.crews set invite_code = default where id = crew;
end;
$$;

-- Takes somebody out of a crew. The invite code changes with it, or they could come back.
create or replace function public.remove_member(crew uuid, member uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.in_person() or not public.owns_crew(crew) or member = auth.uid() then
    raise exception 'Può farlo solo chi gestisce la crew';
  end if;
  delete from public.crew_members where crew_id = crew and user_id = member;
  update public.crews set invite_code = default where id = crew;
end;
$$;

-- A crew left by who looked after it passes to who has been in it longest; left by everybody, it goes.
create or replace function public.after_leaving_crew()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.crew_members where crew_id = old.crew_id) then
    delete from public.crews where id = old.crew_id;
  elsif not exists (select 1 from public.crew_members where crew_id = old.crew_id and role = 'owner') then
    update public.crew_members set role = 'owner'
    where crew_id = old.crew_id
      and user_id = (select user_id from public.crew_members where crew_id = old.crew_id order by joined_at, user_id limit 1);
  end if;
  return null;
end;
$$;

drop trigger if exists on_crew_left on public.crew_members;
create trigger on_crew_left
  after delete on public.crew_members
  for each row execute function public.after_leaving_crew();
-- The crews left that way before the trigger was there.
delete from public.crews c where not exists (select 1 from public.crew_members m where m.crew_id = c.id);
update public.crew_members m set role = 'owner'
where not exists (select 1 from public.crew_members o where o.crew_id = m.crew_id and o.role = 'owner')
  and m.user_id = (select f.user_id from public.crew_members f where f.crew_id = m.crew_id order by f.joined_at, f.user_id limit 1);

-- Deletes the account of who calls it, with all that hangs from it: profile, sessions, comments, notes,
-- places in the crews. False, and nothing done, while they still have tracks or photos: those are the
-- app's to delete, because from here only their rows would go and not the files.
create or replace function public.delete_account()
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not public.in_person() then
    raise exception 'Serve l''accesso';
  end if;
  if not has_table_privilege('auth.users', 'delete') then
    raise exception 'Il database non lascia eliminare gli account';
  end if;
  if exists (
    select 1 from storage.objects
    where bucket_id in ('tracks', 'note-photos') and (storage.foldername(name))[1] = auth.uid()::text
  ) then
    return false;
  end if;
  delete from auth.users where id = auth.uid();
  return true;
end;
$$;

-- A profile for every new account, named from the sign-up form.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(nullif(left(trim(new.raw_user_meta_data ->> 'display_name'), 40), ''), 'Rider'))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ─────────────────────────────────────────── Regole di accesso (RLS)

alter table public.profiles enable row level security;
alter table public.crews enable row level security;
alter table public.crew_members enable row level security;
alter table public.spots enable row level security;
alter table public.sessions enable row level security;
alter table public.kudos enable row level security;
alter table public.comments enable row level security;
alter table public.notes enable row level security;

drop policy if exists "profiles: crewmates" on public.profiles;
create policy "profiles: crewmates" on public.profiles
  for select to authenticated using (public.shares_crew(id));
drop policy if exists "profiles: own" on public.profiles;
create policy "profiles: own" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "crews: members" on public.crews;
create policy "crews: members" on public.crews
  for select to authenticated using (public.is_crew_member(id));
drop policy if exists "crews: owner renames" on public.crews;
create policy "crews: owner renames" on public.crews
  for update to authenticated using (public.owns_crew(id)) with check (public.owns_crew(id));

drop policy if exists "members: same crew" on public.crew_members;
create policy "members: same crew" on public.crew_members
  for select to authenticated using (public.is_crew_member(crew_id));
drop policy if exists "members: leave" on public.crew_members;
create policy "members: leave" on public.crew_members
  for delete to authenticated using (user_id = auth.uid());

-- The rules of the sessions hold in here too: those found are the ones the rider may see.
drop policy if exists "spots: read" on public.spots;
create policy "spots: read" on public.spots
  for select to authenticated
  using (public.shares_crew(created_by) or exists (select 1 from public.sessions s where s.spot_id = spots.id));
drop policy if exists "spots: add" on public.spots;
create policy "spots: add" on public.spots
  for insert to authenticated with check (created_by = auth.uid());
drop policy if exists "spots: rename own" on public.spots;
create policy "spots: rename own" on public.spots
  for update to authenticated using (created_by = auth.uid()) with check (created_by = auth.uid());

drop policy if exists "sessions: read" on public.sessions;
create policy "sessions: read" on public.sessions
  for select to authenticated
  using (user_id = auth.uid() or (visibility = 'crew' and public.shares_crew(user_id)));
drop policy if exists "sessions: add own" on public.sessions;
create policy "sessions: add own" on public.sessions
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "sessions: edit own" on public.sessions;
create policy "sessions: edit own" on public.sessions
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "sessions: delete own" on public.sessions;
create policy "sessions: delete own" on public.sessions
  for delete to authenticated using (user_id = auth.uid());

drop policy if exists "kudos: read" on public.kudos;
create policy "kudos: read" on public.kudos
  for select to authenticated using (public.can_see_session(session_id));
drop policy if exists "kudos: give" on public.kudos;
create policy "kudos: give" on public.kudos
  for insert to authenticated with check (user_id = auth.uid() and public.can_see_session(session_id));
drop policy if exists "kudos: take back" on public.kudos;
create policy "kudos: take back" on public.kudos
  for delete to authenticated using (user_id = auth.uid());

drop policy if exists "comments: read" on public.comments;
create policy "comments: read" on public.comments
  for select to authenticated using (public.can_see_session(session_id));
drop policy if exists "comments: write" on public.comments;
create policy "comments: write" on public.comments
  for insert to authenticated with check (user_id = auth.uid() and public.can_see_session(session_id));
drop policy if exists "comments: delete own" on public.comments;
create policy "comments: delete own" on public.comments
  for delete to authenticated using (user_id = auth.uid());

drop policy if exists "notes: own" on public.notes;
create policy "notes: own" on public.notes
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ─────────────────────────────────────────── Permessi espliciti
-- Since 2026 Supabase no longer exposes new tables to its API automatically: grant exactly what
-- the app needs, to signed-in users only. Nothing is granted to anonymous visitors.

grant usage on schema public to authenticated;
revoke all on public.profiles, public.crews, public.crew_members, public.spots, public.sessions, public.kudos,
  public.comments, public.notes from anon;
grant select, update on public.profiles to authenticated;
grant select, update on public.crews to authenticated;
grant select, delete on public.crew_members to authenticated;
grant select, insert, update on public.spots to authenticated;
grant select, insert, update, delete on public.sessions to authenticated;
grant select, insert, delete on public.kudos to authenticated;
grant select, insert, delete on public.comments to authenticated;
grant select, insert, update, delete on public.notes to authenticated;

revoke execute on function public.in_person(), public.shares_crew(uuid), public.is_crew_member(uuid), public.owns_crew(uuid),
  public.can_see_session(uuid), public.can_see_track(text), public.create_crew(text), public.join_crew(text),
  public.crew_name_by_code(text), public.renew_invite(uuid), public.remove_member(uuid, uuid), public.delete_account(),
  public.handle_new_user(), public.after_leaving_crew() from public, anon;
revoke execute on function public.handle_new_user(), public.after_leaving_crew() from authenticated;
grant execute on function public.in_person(), public.shares_crew(uuid), public.is_crew_member(uuid), public.owns_crew(uuid),
  public.can_see_session(uuid), public.can_see_track(text), public.create_crew(text), public.join_crew(text),
  public.crew_name_by_code(text), public.renew_invite(uuid), public.remove_member(uuid, uuid), public.delete_account()
  to authenticated;

-- ─────────────────────────────────────────── Archivio delle tracce

insert into storage.buckets (id, name, public, file_size_limit)
values ('tracks', 'tracks', false, 20971520)
on conflict (id) do nothing;

drop policy if exists "tracks: read" on storage.objects;
create policy "tracks: read" on storage.objects
  for select to authenticated
  using (bucket_id = 'tracks' and ((storage.foldername(name))[1] = auth.uid()::text or public.can_see_track(name)));
drop policy if exists "tracks: upload own" on storage.objects;
create policy "tracks: upload own" on storage.objects
  for insert to authenticated with check (bucket_id = 'tracks' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "tracks: replace own" on storage.objects;
create policy "tracks: replace own" on storage.objects
  for update to authenticated using (bucket_id = 'tracks' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "tracks: delete own" on storage.objects;
create policy "tracks: delete own" on storage.objects
  for delete to authenticated using (bucket_id = 'tracks' and (storage.foldername(name))[1] = auth.uid()::text);

-- ─────────────────────────────────────────── Foto degli appunti
-- {user_id}/{photo_id}.jpg, made small on the phone first. Like the notes, seen only by their owner.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('note-photos', 'note-photos', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "note photos: own" on storage.objects;
create policy "note photos: own" on storage.objects
  for all to authenticated
  using (bucket_id = 'note-photos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'note-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- ─────────────────────────────────────────── App collegate (Claude)
-- An app connected to an account comes in as its rider, and the rules above would let it do all that
-- the rider can. These come on top («restrictive»: they must agree too) and leave it only reading, and
-- only the rider's own sessions with their spots, profile with the gear, and notes. For the rider they
-- change nothing. In (select …) the check runs once per query, not once per row.

drop policy if exists "profiles: apps read own" on public.profiles;
create policy "profiles: apps read own" on public.profiles as restrictive
  for all to authenticated
  using ((select public.in_person()) or id = auth.uid()) with check ((select public.in_person()));
drop policy if exists "sessions: apps read own" on public.sessions;
create policy "sessions: apps read own" on public.sessions as restrictive
  for all to authenticated
  using ((select public.in_person()) or user_id = auth.uid()) with check ((select public.in_person()));
drop policy if exists "spots: apps read own" on public.spots;
create policy "spots: apps read own" on public.spots as restrictive
  for all to authenticated
  using (
    (select public.in_person())
    or exists (select 1 from public.sessions s where s.spot_id = spots.id and s.user_id = auth.uid())
  )
  with check ((select public.in_person()));
drop policy if exists "notes: apps read own" on public.notes;
create policy "notes: apps read own" on public.notes as restrictive
  for all to authenticated
  using ((select public.in_person()) or user_id = auth.uid()) with check ((select public.in_person()));

-- What can be read can be deleted, unless said here: a deletion looks at «using» alone.
drop policy if exists "profiles: apps keep" on public.profiles;
create policy "profiles: apps keep" on public.profiles as restrictive
  for delete to authenticated using ((select public.in_person()));
drop policy if exists "sessions: apps keep" on public.sessions;
create policy "sessions: apps keep" on public.sessions as restrictive
  for delete to authenticated using ((select public.in_person()));
drop policy if exists "spots: apps keep" on public.spots;
create policy "spots: apps keep" on public.spots as restrictive
  for delete to authenticated using ((select public.in_person()));
drop policy if exists "notes: apps keep" on public.notes;
create policy "notes: apps keep" on public.notes as restrictive
  for delete to authenticated using ((select public.in_person()));

-- Nothing at all of the crew, the tracks and the photos.
drop policy if exists "crews: no apps" on public.crews;
create policy "crews: no apps" on public.crews as restrictive
  for all to authenticated using ((select public.in_person())) with check ((select public.in_person()));
drop policy if exists "members: no apps" on public.crew_members;
create policy "members: no apps" on public.crew_members as restrictive
  for all to authenticated using ((select public.in_person())) with check ((select public.in_person()));
drop policy if exists "kudos: no apps" on public.kudos;
create policy "kudos: no apps" on public.kudos as restrictive
  for all to authenticated using ((select public.in_person())) with check ((select public.in_person()));
drop policy if exists "comments: no apps" on public.comments;
create policy "comments: no apps" on public.comments as restrictive
  for all to authenticated using ((select public.in_person())) with check ((select public.in_person()));
drop policy if exists "files: no apps" on storage.objects;
create policy "files: no apps" on storage.objects as restrictive
  for all to authenticated using ((select public.in_person())) with check ((select public.in_person()));
