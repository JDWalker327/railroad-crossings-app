-- Rail 1 supervisors + in-app closure alerts
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe,
-- after 20261238_company_teams.sql.

-- Supervisors (Rail 1) can post closures; office accounts still cannot.
alter table public.accounts drop constraint if exists accounts_account_type_check;
alter table public.accounts add constraint accounts_account_type_check
  check (account_type in ('contractor', 'agency', 'office', 'supervisor'));

create or replace function public.is_approved_poster()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.accounts
    where id = auth.uid()
      and (is_admin or (status = 'approved' and account_type in ('contractor', 'agency', 'supervisor')))
  );
$$;
revoke all on function public.is_approved_poster() from public;
grant execute on function public.is_approved_poster() to authenticated, anon;

-- In-app closure alerts: when someone posts a closure they can pick the
-- people who get a flag on their screen.
create table if not exists public.closure_alerts (
  id uuid primary key default gen_random_uuid(),
  closure_id uuid not null references public.planned_closures(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (closure_id, account_id)
);

create index if not exists closure_alerts_account_idx
  on public.closure_alerts (account_id, read_at);

alter table public.closure_alerts enable row level security;

drop policy if exists "closure_alerts_select" on public.closure_alerts;
create policy "closure_alerts_select" on public.closure_alerts for select
  using (account_id = auth.uid() or public.is_admin());

drop policy if exists "closure_alerts_insert" on public.closure_alerts;
create policy "closure_alerts_insert" on public.closure_alerts for insert
  with check (public.is_approved_poster() and created_by = auth.uid());

drop policy if exists "closure_alerts_update" on public.closure_alerts;
create policy "closure_alerts_update" on public.closure_alerts for update
  using (account_id = auth.uid() or public.is_admin())
  with check (account_id = auth.uid() or public.is_admin());

drop policy if exists "closure_alerts_delete" on public.closure_alerts;
create policy "closure_alerts_delete" on public.closure_alerts for delete
  using (public.is_admin());

-- Who can be picked as an alert target (approved accounts), readable by
-- approved posters so the closure form can show the list.
create or replace function public.notify_targets()
returns table(id uuid, email text, account_type text, company text, is_admin boolean)
language sql
security definer
set search_path = public
stable
as $$
  select a.id, a.email, a.account_type, a.company, a.is_admin
  from public.accounts a
  where a.status = 'approved'
    and public.is_approved_poster()
  order by a.email;
$$;
revoke all on function public.notify_targets() from public;
grant execute on function public.notify_targets() to authenticated;
