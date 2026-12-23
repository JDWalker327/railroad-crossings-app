-- Company crews: match people by a normalized company name so "Track Source",
-- "track source" and "Track Source LLC" count as the same company.
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe,
-- after 20261245_subscriber_profiles.sql.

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

drop policy if exists "accounts_select_company" on public.accounts;
create policy "accounts_select_company" on public.accounts for select
  using (
    public.is_company_lead()
    and public.my_company() <> ''
    and public.company_key(company) = public.my_company()
  );
