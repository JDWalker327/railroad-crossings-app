-- Blocked Crossings (temporary feature branch)
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe.

create table if not exists public.crossing_reports (
  id uuid primary key default gen_random_uuid(),
  dot_number text not null,
  lat double precision,
  lon double precision,
  railroad text,
  role text not null default 'driver' check (role in ('driver', 'responder')),
  note text,
  status text not null default 'blocked' check (status in ('blocked', 'cleared')),
  confirm_count integer not null default 1,
  device_id text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists crossing_reports_active_idx on public.crossing_reports (status, expires_at);
create index if not exists crossing_reports_dot_idx on public.crossing_reports (dot_number);

alter table public.crossing_reports enable row level security;

drop policy if exists "crossing_reports_read" on public.crossing_reports;
create policy "crossing_reports_read" on public.crossing_reports for select using (true);

drop policy if exists "crossing_reports_insert" on public.crossing_reports;
create policy "crossing_reports_insert" on public.crossing_reports for insert
  with check (
    status = 'blocked'
    and char_length(dot_number) between 3 and 20
    and expires_at > now()
    and expires_at <= now() + interval '30 minutes'
  );

drop policy if exists "crossing_reports_update" on public.crossing_reports;
create policy "crossing_reports_update" on public.crossing_reports for update
  using (true)
  with check (expires_at <= now() + interval '30 minutes');
