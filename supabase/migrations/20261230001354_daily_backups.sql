-- One copy of everyone's data a day, kept for good, so any past day can be looked at or restored.
-- The free plan has no backups of its own. Workouts aren't copied: that table is append only, so the
-- history as of a day is its rows with created_at up to that day.

create table public.daily_backups (
  user_id uuid not null references auth.users (id) on delete cascade,
  -- The day in Toronto that this is the end of.
  day date not null,
  state jsonb not null,
  -- When that data was last changed on the phone (user_state.updated_at).
  updated_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);

-- No policies and no grants: the app can neither read nor touch the backups, so nothing it does can lose them.
alter table public.daily_backups enable row level security;
revoke all on public.daily_backups from anon, authenticated;

create schema if not exists private;

-- Runs just after midnight, so by default it saves the day that just ended. A second run the same day changes nothing.
create function private.take_daily_backup(for_day date default (now() at time zone 'America/Toronto')::date - 1)
returns void language sql set search_path = '' as $$
  insert into public.daily_backups (user_id, day, state, updated_at)
  select user_id, for_day, state, updated_at from public.user_state
  on conflict (user_id, day) do nothing;
$$;
revoke all on function private.take_daily_backup(date) from public;

-- 05:05 UTC is 00:05 in Toronto in winter and 01:05 in summer.
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('daily-backup', '5 5 * * *', 'select private.take_daily_backup()');
