-- Assign a closure to a tech
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe,
-- after 20261248_tcp.sql.

alter table public.planned_closures add column if not exists assigned_to uuid references public.accounts(id) on delete set null;
alter table public.planned_closures add column if not exists assigned_at timestamptz;

create index if not exists planned_closures_assigned_idx on public.planned_closures (assigned_to, closure_start);

-- A company lead (or admin) can also flag a tech in the app when assigning.
drop policy if exists "closure_alerts_insert" on public.closure_alerts;
create policy "closure_alerts_insert" on public.closure_alerts for insert
  with check ((public.is_approved_poster() or public.is_company_lead()) and created_by = auth.uid());
