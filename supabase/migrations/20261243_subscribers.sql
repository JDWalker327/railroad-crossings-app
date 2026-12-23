-- Subscribers recorded when /api/check-subscription confirms an active
-- subscription (written server-side with the service role key).
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe,
-- after 20261242_subscriber_companies.sql.

create table if not exists public.subscribers (
  email text primary key,
  status text,
  source text,
  updated_at timestamptz not null default now()
);

alter table public.subscribers enable row level security;

drop policy if exists "subscribers_select_admin" on public.subscribers;
create policy "subscribers_select_admin" on public.subscribers for select
  using (public.is_admin());
