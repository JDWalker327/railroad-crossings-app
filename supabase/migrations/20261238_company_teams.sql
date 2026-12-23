-- Company crews and the railroad-office subdivision view
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe,
-- after 20261221_accounts.sql.

-- A company lead (or admin) can see the people at their company.
alter table public.accounts add column if not exists company_lead boolean not null default false;

-- Railroad office accounts: view closures by subdivision and date. They can
-- never post closures (is_approved_poster only allows contractor / agency).
alter table public.accounts drop constraint if exists accounts_account_type_check;
alter table public.accounts add constraint accounts_account_type_check
  check (account_type in ('contractor', 'agency', 'office'));

-- Each closure keeps the subdivision and milepost of its crossing.
alter table public.planned_closures add column if not exists subdivision text;
alter table public.planned_closures add column if not exists milepost text;

-- Fill in subdivision on recent closures from the crossing table.
update public.planned_closures pc
set subdivision = r.subdivision, milepost = r.mile_post_num
from public.railroads r
where pc.subdivision is null
  and pc.closure_end > now() - interval '90 days'
  and upper(regexp_replace(r.dot_number, '[^A-Za-z0-9]', '', 'g')) = upper(pc.dot_number);

create index if not exists planned_closures_subdivision_idx
  on public.planned_closures (subdivision, closure_start);

create or replace function public.my_company() returns text
language sql security definer set search_path = public stable as $$
  select lower(coalesce(company, '')) from public.accounts where id = auth.uid();
$$;

create or replace function public.is_company_lead() returns boolean
language sql security definer set search_path = public stable as $$
  select coalesce((select (company_lead or is_admin) from public.accounts where id = auth.uid()), false);
$$;

revoke all on function public.my_company() from public;
revoke all on function public.is_company_lead() from public;
grant execute on function public.my_company() to authenticated;
grant execute on function public.is_company_lead() to authenticated;

drop policy if exists "accounts_select_company" on public.accounts;
create policy "accounts_select_company" on public.accounts for select
  using (
    public.is_company_lead()
    and public.my_company() <> ''
    and lower(coalesce(company, '')) = public.my_company()
  );
