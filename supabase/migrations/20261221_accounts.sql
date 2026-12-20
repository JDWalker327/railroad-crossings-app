-- Accounts & approvals for road-closure posting
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe,
-- after 20261220_planned_closures.sql.
--
-- After signing in once in the app, make yourself an admin:
--   update public.accounts set is_admin = true, status = 'approved'
--   where email = 'you@example.com';

create table if not exists public.accounts (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  account_type text not null check (account_type in ('contractor', 'agency')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'suspended')),
  company text,
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.accounts enable row level security;

-- Helpers (security definer so policies on other tables can read accounts
-- without recursing into the accounts policies themselves).
create or replace function public.is_admin()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select coalesce((select is_admin from public.accounts where id = auth.uid()), false);
$$;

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
      and (is_admin or (status = 'approved' and account_type in ('contractor', 'agency')))
  );
$$;

revoke all on function public.is_admin() from public;
revoke all on function public.is_approved_poster() from public;
grant execute on function public.is_admin() to authenticated, anon;
grant execute on function public.is_approved_poster() to authenticated, anon;

-- New account rows: status is decided here (never by the client).
-- State / county agency accounts with a .gov or .us email are approved
-- automatically; everything else starts pending until an admin approves it.
create or replace function public.accounts_before_insert()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.email := lower(coalesce(new.email, ''));
  new.is_admin := false;
  new.status := case
    when new.account_type = 'agency' and new.email ~* '@[^@\s]+\.(gov|us)$' then 'approved'
    else 'pending'
  end;
  return new;
end;
$$;

drop trigger if exists accounts_before_insert on public.accounts;
create trigger accounts_before_insert
  before insert on public.accounts
  for each row execute function public.accounts_before_insert();

-- Accounts policies
drop policy if exists "accounts_select" on public.accounts;
create policy "accounts_select" on public.accounts for select
  using (id = auth.uid() or public.is_admin());

drop policy if exists "accounts_insert" on public.accounts;
create policy "accounts_insert" on public.accounts for insert
  with check (
    id = auth.uid()
    and email = lower(auth.jwt() ->> 'email')
  );

drop policy if exists "accounts_update" on public.accounts;
create policy "accounts_update" on public.accounts for update
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "accounts_delete" on public.accounts;
create policy "accounts_delete" on public.accounts for delete
  using (public.is_admin());

-- Planned closures: only approved accounts (or admins) can post or change closures.
alter table public.planned_closures add column if not exists posted_by uuid default auth.uid();

drop policy if exists "planned_closures_insert" on public.planned_closures;
create policy "planned_closures_insert" on public.planned_closures for insert
  with check (
    public.is_approved_poster()
    and char_length(dot_number) between 3 and 20
    and closure_end > closure_start
    and status = 'active'
  );

drop policy if exists "planned_closures_update" on public.planned_closures;
create policy "planned_closures_update" on public.planned_closures for update
  using (public.is_approved_poster())
  with check (public.is_approved_poster() and char_length(dot_number) between 3 and 20);
