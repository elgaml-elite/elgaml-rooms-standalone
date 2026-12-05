-- ELGAML ELITE — Rooms · database schema (run once in Supabase SQL editor)

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  handle text not null unique,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
drop policy if exists profiles_sel on public.profiles;
create policy profiles_sel on public.profiles for select using (true);
drop policy if exists profiles_ins on public.profiles;
create policy profiles_ins on public.profiles for insert to authenticated with check (auth.uid() = id);
drop policy if exists profiles_upd on public.profiles;
create policy profiles_upd on public.profiles for update to authenticated using (auth.uid() = id);

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text not null,
  subject text,
  host_id uuid not null,
  host_name text,
  open boolean not null default true,
  file jsonb,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index if not exists rooms_code_idx on public.rooms (code);
create index if not exists rooms_open_idx on public.rooms (open, created_at desc);
alter table public.rooms enable row level security;
drop policy if exists rooms_sel on public.rooms;
create policy rooms_sel on public.rooms for select using (true);
drop policy if exists rooms_ins on public.rooms;
create policy rooms_ins on public.rooms for insert to authenticated with check (auth.uid() = host_id);
drop policy if exists rooms_upd on public.rooms;
create policy rooms_upd on public.rooms for update to authenticated using (true);

create table if not exists public.strokes (
  id bigserial primary key,
  room_id uuid not null references public.rooms(id) on delete cascade,
  layer text not null default 'board',
  page int not null default 0,
  data jsonb not null,
  author uuid,
  created_at timestamptz not null default now()
);
create index if not exists strokes_room_idx on public.strokes (room_id, id);
alter table public.strokes enable row level security;
drop policy if exists strokes_sel on public.strokes;
create policy strokes_sel on public.strokes for select using (true);
drop policy if exists strokes_ins on public.strokes;
create policy strokes_ins on public.strokes for insert to authenticated with check (true);
drop policy if exists strokes_del on public.strokes;
create policy strokes_del on public.strokes for delete to authenticated using (true);

insert into storage.buckets (id, name, public) values ('room-files', 'room-files', true)
on conflict (id) do nothing;
drop policy if exists "room files read" on storage.objects;
create policy "room files read" on storage.objects for select using (bucket_id = 'room-files');
drop policy if exists "room files write" on storage.objects;
create policy "room files write" on storage.objects for insert to authenticated with check (bucket_id = 'room-files');
