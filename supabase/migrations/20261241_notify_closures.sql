-- Automatic closure notifications
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe,
-- after 20261240_account_groups.sql.

-- An admin marks which accounts get notified when any closure is posted.
alter table public.accounts add column if not exists notify_closures boolean not null default false;

drop function if exists public.notify_targets();
create function public.notify_targets()
returns table(id uuid, email text, account_type text, company text, is_admin boolean, group_name text, notify_closures boolean)
language sql
security definer
set search_path = public
stable
as $$
  select a.id, a.email, a.account_type, a.company, a.is_admin, a.group_name, a.notify_closures
  from public.accounts a
  where a.status = 'approved'
    and public.is_approved_poster()
  order by a.email;
$$;
revoke all on function public.notify_targets() from public;
grant execute on function public.notify_targets() to authenticated;
