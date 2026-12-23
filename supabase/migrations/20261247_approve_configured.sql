-- Accounts an admin already set up (position, company or group in the
-- subscriber list) are approved automatically instead of waiting for approval.
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe.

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
    when sub.account_type is not null
      or coalesce(btrim(sub.company), '') <> ''
      or coalesce(btrim(sub.group_name), '') <> '' then 'approved'
    when new.account_type = 'agency' and new.email ~* '@[^@\s]+\.(gov|us)$' then 'approved'
    else 'pending'
  end;
  return new;
end;
$$;

-- Approve the accounts that are already waiting and were set up by an admin.
update public.accounts a
set status = 'approved'
where a.status = 'pending'
  and (
    coalesce(btrim(a.company), '') <> ''
    or coalesce(btrim(a.group_name), '') <> ''
    or exists (select 1 from public.subscriber_companies s where s.email = a.email)
  );
