-- Planned Road Closures
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe.

create table if not exists public.planned_closures (
  id uuid primary key default gen_random_uuid(),
  dot_number text not null,
  road_name text,
  city text,
  state text,
  railroad text,
  lat double precision,
  lon double precision,
  road_type text not null default 'county' check (road_type in ('state', 'county')),
  closure_start timestamptz not null,
  closure_end timestamptz not null,
  notified_at timestamptz,
  permit_status text not null default 'not_needed' check (permit_status in ('not_needed', 'requested', 'approved')),
  detour text,
  contact_name text,
  contact_phone text,
  notes text,
  status text not null default 'active' check (status in ('active', 'completed', 'cancelled')),
  reopened_at timestamptz,
  device_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists planned_closures_active_idx on public.planned_closures (status, closure_end);
create index if not exists planned_closures_dot_idx on public.planned_closures (dot_number);

alter table public.planned_closures enable row level security;

drop policy if exists "planned_closures_read" on public.planned_closures;
create policy "planned_closures_read" on public.planned_closures for select using (true);

drop policy if exists "planned_closures_insert" on public.planned_closures;
create policy "planned_closures_insert" on public.planned_closures for insert
  with check (
    char_length(dot_number) between 3 and 20
    and closure_end > closure_start
    and status = 'active'
  );

drop policy if exists "planned_closures_update" on public.planned_closures;
create policy "planned_closures_update" on public.planned_closures for update
  using (true)
  with check (char_length(dot_number) between 3 and 20);
