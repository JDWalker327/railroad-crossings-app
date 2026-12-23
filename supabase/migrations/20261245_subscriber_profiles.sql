-- Subscribers get a full admin-editable profile so the list stays saved and
-- does not have to be re-scanned every time.
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe,
-- after 20261244_subscriber_positions.sql.

alter table public.subscriber_companies add column if not exists group_name text;
alter table public.subscriber_companies add column if not exists notify_closures boolean not null default false;
alter table public.subscriber_companies add column if not exists company_lead boolean not null default false;
alter table public.subscriber_companies add column if not exists sub_status text;
alter table public.subscriber_companies add column if not exists sub_source text;
alter table public.subscriber_companies add column if not exists no_email boolean not null default false;
alter table public.subscriber_companies add column if not exists last_seen timestamptz;

-- When a subscriber creates their app account, inherit everything an admin set.
create or replace function public.accounts_before_insert()
returns trigger
language plpgsql
set search_path = public
as $$
declare sub record;
begin
  new.email := lower(coalesce(new.email, ''));
  new.is_admin := false;
  select account_type, company, group_name, notify_closures, company_lead into sub
    from public.subscriber_companies where email = new.email;
  if sub.account_type is not null then
    new.account_type := sub.account_type;
  end if;
  if new.company is null and sub.company is not null then
    new.company := sub.company;
  end if;
  if sub.group_name is not null then
    new.group_name := sub.group_name;
  end if;
  if sub.notify_closures then
    new.notify_closures := true;
  end if;
  if sub.company_lead then
    new.company_lead := true;
  end if;
  new.status := case
    when new.account_type = 'agency' and new.email ~* '@[^@\s]+\.(gov|us)$' then 'approved'
    else 'pending'
  end;
  return new;
end;
$$;
