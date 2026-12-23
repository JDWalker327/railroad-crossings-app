-- Company crews: create the company-lead helpers (in case the company-crews
-- migration was skipped) and match people by a normalized company name so
-- "Track Source", "track source" and "Track Source LLC" count as one company.
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe.

alter table public.accounts add column if not exists company_lead boolean not null default false;

alter table public.accounts drop constraint if exists accounts_account_type_check;
alter table public.accounts add constraint accounts_account_type_check
  check (account_type in ('contractor', 'agency', 'office', 'supervisor'));

alter table public.planned_closures add column if not exists subdivision text;
alter table public.planned_closures add column if not exists milepost text;

create index if not exists planned_closures_subdivision_idx
  on public.planned_closures (subdivision, closure_start);

create or replace function public.company_key(txt text) returns text
language sql immutable as $$
  select btrim(regexp_replace(
    regexp_replace(lower(btrim(coalesce(txt, ''))), '\s+', ' ', 'g'),
    '[\s,.]+(llc|inc|incorporated|co|company|corp|corporation|ltd|limited)\.?$', ''
  ));
$$;
revoke all on function public.company_key(text) from public;
grant execute on function public.company_key(text) to authenticated, anon;

create or replace function public.my_company() returns text
language sql security definer set search_path = public stable as $$
  select public.company_key(company) from public.accounts where id = auth.uid();
$$;
revoke all on function public.my_company() from public;
grant execute on function public.my_company() to authenticated;

create or replace function public.is_company_lead() returns boolean
language sql security definer set search_path = public stable as $$
  select coalesce((select (company_lead or is_admin) from public.accounts where id = auth.uid()), false);
$$;
revoke all on function public.is_company_lead() from public;
grant execute on function public.is_company_lead() to authenticated;

drop policy if exists "accounts_select_company" on public.accounts;
create policy "accounts_select_company" on public.accounts for select
  using (
    public.is_company_lead()
    and public.my_company() <> ''
    and public.company_key(company) = public.my_company()
  );
