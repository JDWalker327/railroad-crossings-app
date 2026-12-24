-- iPhone / Android app push tokens (APNs / FCM device tokens)
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe,
-- after 20261250_push_subscriptions.sql.

create table if not exists public.device_tokens (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  token text not null unique,
  platform text not null default 'ios',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists device_tokens_account_idx on public.device_tokens (account_id);

alter table public.device_tokens enable row level security;

drop policy if exists "device_tokens_select" on public.device_tokens;
create policy "device_tokens_select" on public.device_tokens for select
  using (account_id = auth.uid());

drop policy if exists "device_tokens_insert" on public.device_tokens;
create policy "device_tokens_insert" on public.device_tokens for insert
  with check (account_id = auth.uid());

drop policy if exists "device_tokens_update" on public.device_tokens;
create policy "device_tokens_update" on public.device_tokens for update
  using (account_id = auth.uid()) with check (account_id = auth.uid());

drop policy if exists "device_tokens_delete" on public.device_tokens;
create policy "device_tokens_delete" on public.device_tokens for delete
  using (account_id = auth.uid());
