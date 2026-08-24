-- Streaks without nail-biting. One running row per user (ended_at is null).

create table if not exists public.nagelbijt_streaks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_seconds integer,
  created_at timestamptz not null default now(),
  constraint nagelbijt_streaks_times_check
    check (ended_at is null or ended_at >= started_at),
  constraint nagelbijt_streaks_duration_check
    check (duration_seconds is null or duration_seconds >= 0)
);

create table if not exists public.nagelbijt_streaks_dev (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_seconds integer,
  created_at timestamptz not null default now(),
  constraint nagelbijt_streaks_dev_times_check
    check (ended_at is null or ended_at >= started_at),
  constraint nagelbijt_streaks_dev_duration_check
    check (duration_seconds is null or duration_seconds >= 0)
);

create unique index if not exists nagelbijt_streaks_one_running
  on public.nagelbijt_streaks (user_id)
  where ended_at is null;

create unique index if not exists nagelbijt_streaks_dev_one_running
  on public.nagelbijt_streaks_dev (user_id)
  where ended_at is null;

create index if not exists nagelbijt_streaks_user_ended_idx
  on public.nagelbijt_streaks (user_id, ended_at desc);

create index if not exists nagelbijt_streaks_dev_user_ended_idx
  on public.nagelbijt_streaks_dev (user_id, ended_at desc);

alter table public.nagelbijt_streaks enable row level security;
alter table public.nagelbijt_streaks_dev enable row level security;

grant all on public.nagelbijt_streaks to anon, authenticated, service_role;
grant all on public.nagelbijt_streaks_dev to anon, authenticated, service_role;

drop policy if exists own_rows on public.nagelbijt_streaks;
create policy own_rows on public.nagelbijt_streaks
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists own_rows on public.nagelbijt_streaks_dev;
create policy own_rows on public.nagelbijt_streaks_dev
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());
