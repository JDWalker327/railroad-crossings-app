-- Company assignment for paying subscribers who have no app account yet.
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe,
-- after 20261241_notify_closures.sql.

create table if not exists public.subscriber_companies (
  email text primary key,
  company text,
  updated_at timestamptz not null default now()
);

alter table public.subscriber_companies enable row level security;

drop policy if exists "subscriber_companies_select" on public.subscriber_companies;
create policy "subscriber_companies_select" on public.subscriber_companies for select
  using (public.is_admin());

drop policy if exists "subscriber_companies_insert" on public.subscriber_companies;
create policy "subscriber_companies_insert" on public.subscriber_companies for insert
  with check (public.is_admin());

drop policy if exists "subscriber_companies_update" on public.subscriber_companies;
create policy "subscriber_companies_update" on public.subscriber_companies for update
  using (public.is_admin())
  with check (public.is_admin());
