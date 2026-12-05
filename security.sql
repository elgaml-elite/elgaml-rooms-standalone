-- ELGAML ELITE — Rooms · security hardening (invite-only rooms)
-- Run after schema.sql. Idempotent.

-- ---------- membership ----------
create table if not exists public.room_members (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member',
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
alter table public.room_members enable row level security;

-- everyone who is already in a room becomes a member (host = host)
insert into public.room_members (room_id, user_id, role)
select r.id, r.host_id, 'host' from public.rooms r
on conflict do nothing;

create or replace function public.is_member(p_room uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.room_members m
                 where m.room_id = p_room and m.user_id = auth.uid());
$$;

create or replace function public.is_host(p_room uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.rooms r
                 where r.id = p_room and r.host_id = auth.uid());
$$;

create or replace function public.room_from_path(p text) returns uuid
language sql immutable as $$
  select case when p ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
              then p::uuid else null end;
$$;

-- ---------- room_members policies ----------
drop policy if exists members_sel on public.room_members;
create policy members_sel on public.room_members for select to authenticated
  using (user_id = auth.uid() or public.is_member(room_id));
revoke insert, update, delete on public.room_members from anon, authenticated;

-- ---------- rooms policies ----------
drop policy if exists rooms_sel on public.rooms;
drop policy if exists rooms_ins on public.rooms;
drop policy if exists rooms_upd on public.rooms;
create policy rooms_sel on public.rooms for select to authenticated using (public.is_member(id));
create policy rooms_upd on public.rooms for update to authenticated using (public.is_host(id)) with check (public.is_host(id));
create policy rooms_del on public.rooms for delete to authenticated using (public.is_host(id));
revoke insert on public.rooms from anon, authenticated;

-- ---------- strokes policies ----------
drop policy if exists strokes_sel on public.strokes;
drop policy if exists strokes_ins on public.strokes;
drop policy if exists strokes_del on public.strokes;
create policy strokes_sel on public.strokes for select to authenticated using (public.is_member(room_id));
create policy strokes_ins on public.strokes for insert to authenticated
  with check (public.is_member(room_id) and author = auth.uid());
create policy strokes_del on public.strokes for delete to authenticated
  using (public.is_host(room_id) or author = auth.uid());

-- ---------- profiles: only yourself and people you share a room with ----------
drop policy if exists profiles_sel on public.profiles;
create policy profiles_sel on public.profiles for select to authenticated using (
  id = auth.uid() or exists (
    select 1 from public.room_members a join public.room_members b on a.room_id = b.room_id
    where a.user_id = auth.uid() and b.user_id = profiles.id)
);

-- ---------- RPCs (server-side, no direct table writes) ----------
create or replace function public.create_room(p_name text, p_subject text default null)
returns public.rooms language plpgsql security definer set search_path = public as $$
declare v_code text; v_room public.rooms; i int := 0;
begin
  if auth.uid() is null then raise exception 'auth required'; end if;
  if coalesce(trim(p_name),'') = '' then raise exception 'name required'; end if;
  loop
    v_code := lpad((floor(random()*900000)+100000)::int::text, 6, '0');
    exit when not exists (select 1 from public.rooms r where r.code = v_code);
    i := i + 1; if i > 30 then raise exception 'could not allocate code'; end if;
  end loop;
  insert into public.rooms (code, name, subject, host_id, host_name, open)
  values (v_code, trim(p_name), nullif(trim(coalesce(p_subject,'')),''), auth.uid(),
          coalesce((select name from public.profiles where id = auth.uid()), 'مضيف'), true)
  returning * into v_room;
  insert into public.room_members (room_id, user_id, role) values (v_room.id, auth.uid(), 'host')
  on conflict do nothing;
  return v_room;
end; $$;

create or replace function public.join_room(p_code text)
returns public.rooms language plpgsql security definer set search_path = public as $$
declare v_room public.rooms;
begin
  if auth.uid() is null then raise exception 'auth required'; end if;
  select * into v_room from public.rooms r where r.code = trim(p_code) limit 1;
  if v_room.id is null then raise exception 'no room with this code'; end if;
  if not v_room.open then raise exception 'room closed'; end if;
  insert into public.room_members (room_id, user_id, role) values (v_room.id, auth.uid(), 'member')
  on conflict do nothing;
  return v_room;
end; $$;

create or replace function public.live_rooms()
returns table (id uuid, name text, subject text, host_name text, created_at timestamptz,
               last_seen timestamptz, has_file boolean, member_count int)
language sql stable security definer set search_path = public as $$
  select r.id, r.name, r.subject, r.host_name, r.created_at, r.last_seen,
         (r.file is not null),
         (select count(*)::int from public.room_members m where m.room_id = r.id)
  from public.rooms r where r.open order by r.created_at desc limit 40;
$$;

create or replace function public.touch_room(p_room uuid)
returns void language sql security definer set search_path = public as $$
  update public.rooms set last_seen = now() where id = p_room and public.is_member(p_room);
$$;

create or replace function public.set_room_file(p_room uuid, p_file jsonb)
returns void language sql security definer set search_path = public as $$
  update public.rooms set file = p_file where id = p_room and public.is_member(p_room);
$$;

create or replace function public.close_room(p_room uuid)
returns void language sql security definer set search_path = public as $$
  update public.rooms set open = false, last_seen = now() where id = p_room and public.is_host(p_room);
$$;

create or replace function public.transfer_host(p_room uuid, p_next uuid, p_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_host(p_room) then raise exception 'host only'; end if;
  if not public.is_member(p_room) or not exists (select 1 from public.room_members m where m.room_id = p_room and m.user_id = p_next) then
    raise exception 'next host must be in the room';
  end if;
  update public.rooms set host_id = p_next, host_name = coalesce(p_name, host_name) where id = p_room;
  update public.room_members set role = 'host' where room_id = p_room and user_id = p_next;
end; $$;

revoke all on function public.create_room(text,text) from anon;
revoke all on function public.join_room(text) from anon;
grant execute on function public.create_room(text,text), public.join_room(text), public.live_rooms(),
  public.touch_room(uuid), public.set_room_file(uuid,jsonb), public.close_room(uuid),
  public.transfer_host(uuid,uuid,text), public.is_member(uuid), public.is_host(uuid) to authenticated;

-- ---------- storage: private bucket, member-only, path = <room_id>/<file> ----------
update storage.buckets set public = false where id = 'room-files';
drop policy if exists "room files read" on storage.objects;
drop policy if exists "room files write" on storage.objects;
drop policy if exists room_files_sel on storage.objects;
drop policy if exists room_files_ins on storage.objects;
drop policy if exists room_files_del on storage.objects;
create policy room_files_sel on storage.objects for select to authenticated
  using (bucket_id = 'room-files' and public.is_member(public.room_from_path((storage.foldername(name))[1])));
create policy room_files_ins on storage.objects for insert to authenticated
  with check (bucket_id = 'room-files' and public.is_member(public.room_from_path((storage.foldername(name))[1])));
create policy room_files_del on storage.objects for delete to authenticated
  using (bucket_id = 'room-files' and (public.is_host(public.room_from_path((storage.foldername(name))[1]))
          or owner = auth.uid()));

-- ---------- realtime: private channels, members only ----------
-- (realtime.messages already has RLS enabled by Supabase)
drop policy if exists room_rt_read on realtime.messages;
drop policy if exists room_rt_write on realtime.messages;
create policy room_rt_read on realtime.messages for select to authenticated
  using (realtime.topic() like 'room:%'
         and public.is_member(public.room_from_path(substring(realtime.topic() from 6))));
create policy room_rt_write on realtime.messages for insert to authenticated
  with check (realtime.topic() like 'room:%'
         and public.is_member(public.room_from_path(substring(realtime.topic() from 6))));
