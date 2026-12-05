-- Run this entire file in Supabase SQL Editor.
-- Public visitors can read published event/photo metadata.
-- Only an authenticated account whose app_metadata.role is "admin" can write.

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  event_date date,
  location text,
  description text,
  is_published boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.photos (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  storage_path text not null unique,
  caption text,
  source_drive_file_id text,
  created_at timestamptz not null default now()
);

create index if not exists photos_event_id_idx on public.photos(event_id);
create index if not exists events_published_date_idx on public.events(is_published, event_date desc);

alter table public.events enable row level security;
alter table public.photos enable row level security;

drop policy if exists "Public can read published events" on public.events;
create policy "Public can read published events"
on public.events for select
using (is_published = true or (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Admins can manage events" on public.events;
create policy "Admins can manage events"
on public.events for all
using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Public can read photos of published events" on public.photos;
create policy "Public can read photos of published events"
on public.photos for select
using (
  exists (
    select 1 from public.events e
    where e.id = photos.event_id and e.is_published = true
  )
  or (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
);

drop policy if exists "Admins can manage photos" on public.photos;
create policy "Admins can manage photos"
on public.photos for all
using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('race-photos', 'race-photos', true, 12582912, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = true, file_size_limit = 12582912,
  allowed_mime_types = array['image/jpeg','image/png','image/webp'];

drop policy if exists "Public can view race photos" on storage.objects;
create policy "Public can view race photos"
on storage.objects for select
using (bucket_id = 'race-photos');

drop policy if exists "Admins can upload race photos" on storage.objects;
create policy "Admins can upload race photos"
on storage.objects for insert
with check (
  bucket_id = 'race-photos'
  and (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
);

drop policy if exists "Admins can update race photos" on storage.objects;
create policy "Admins can update race photos"
on storage.objects for update
using (bucket_id = 'race-photos' and (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
with check (bucket_id = 'race-photos' and (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Admins can delete race photos" on storage.objects;
create policy "Admins can delete race photos"
on storage.objects for delete
using (bucket_id = 'race-photos' and (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

-- Safe to run on an existing installation as well:
alter table public.photos add column if not exists source_drive_file_id text;
create unique index if not exists photos_source_drive_file_id_uidx
  on public.photos(source_drive_file_id) where source_drive_file_id is not null;

-- Cloudflare R2 object metadata. Photo binaries are stored in R2, not Supabase Storage.
alter table public.photos add column if not exists r2_object_key text;
alter table public.photos add column if not exists mime_type text;
alter table public.photos add column if not exists file_size bigint;
alter table public.photos add column if not exists backup_status text not null default 'pending';
alter table public.photos add column if not exists backed_up_at timestamptz;
create unique index if not exists photos_r2_object_key_uidx
  on public.photos(r2_object_key) where r2_object_key is not null;
create index if not exists photos_event_r2_object_key_idx
  on public.photos(event_id, r2_object_key);


-- Photographer accounts: each account can upload only to explicitly assigned events.
create table if not exists public.photographers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  email text not null unique,
  created_at timestamptz not null default now()
);
create table if not exists public.photographer_event_access (
  photographer_id uuid not null references public.photographers(user_id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (photographer_id, event_id)
);
alter table public.photographers enable row level security;
alter table public.photographer_event_access enable row level security;
drop policy if exists "Photographers can read own profile" on public.photographers;
create policy "Photographers can read own profile" on public.photographers
  for select using (user_id = auth.uid() or (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');
drop policy if exists "Photographers can read own event access" on public.photographer_event_access;
create policy "Photographers can read own event access" on public.photographer_event_access
  for select using (photographer_id = auth.uid() or (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');
drop policy if exists "Photographers can read assigned events" on public.events;
create policy "Photographers can read assigned events" on public.events
  for select using (
    is_published = true
    or (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    or exists (
      select 1 from public.photographer_event_access a
      where a.event_id = events.id and a.photographer_id = auth.uid()
    )
  );
