-- StrideSnap Photographer Upload-Only accounts
-- Run once in Supabase SQL Editor.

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
  for select using (
    user_id = auth.uid()
    or (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
  );

drop policy if exists "Photographers can read own event access" on public.photographer_event_access;
create policy "Photographers can read own event access" on public.photographer_event_access
  for select using (
    photographer_id = auth.uid()
    or (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
  );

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
