-- Traffic control plan (TCP) recorded with each closure.
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe.

alter table public.planned_closures add column if not exists tcp jsonb;
