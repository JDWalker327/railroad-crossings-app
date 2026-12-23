-- Position (account type) for paying subscribers who have no app account yet.
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe,
-- after 20261243_subscribers.sql.

alter table public.subscriber_companies add column if not exists account_type text;

alter table public.subscriber_companies drop constraint if exists subscriber_companies_account_type_check;
alter table public.subscriber_companies add constraint subscriber_companies_account_type_check
  check (account_type is null or account_type in ('contractor', 'agency', 'office', 'supervisor'));

-- When a subscriber creates their app account, use the position and company
-- an admin assigned to them.
create or replace function public.accounts_before_insert()
returns trigger
language plpgsql
set search_path = public
as $$
declare sub record;
begin
  new.email := lower(coalesce(new.email, ''));
  new.is_admin := false;
  select account_type, company into sub from public.subscriber_companies where email = new.email;
  if sub.account_type is not null then
    new.account_type := sub.account_type;
  end if;
  if new.company is null and sub.company is not null then
    new.company := sub.company;
  end if;
  new.status := case
    when new.account_type = 'agency' and new.email ~* '@[^@\s]+\.(gov|us)$' then 'approved'
    else 'pending'
  end;
  return new;
end;
$$;
