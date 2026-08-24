-- Developer inbox: priority, ease, and update/delete for Guillaume only.

alter table public.feedback
  add column if not exists priority smallint;

alter table public.feedback
  add column if not exists ease smallint;

alter table public.feedback_dev
  add column if not exists priority smallint;

alter table public.feedback_dev
  add column if not exists ease smallint;

alter table public.feedback
  drop constraint if exists feedback_priority_check;
alter table public.feedback
  add constraint feedback_priority_check
  check (priority is null or (priority >= 1 and priority <= 3));

alter table public.feedback
  drop constraint if exists feedback_ease_check;
alter table public.feedback
  add constraint feedback_ease_check
  check (ease is null or (ease >= 1 and ease <= 3));

alter table public.feedback_dev
  drop constraint if exists feedback_dev_priority_check;
alter table public.feedback_dev
  add constraint feedback_dev_priority_check
  check (priority is null or (priority >= 1 and priority <= 3));

alter table public.feedback_dev
  drop constraint if exists feedback_dev_ease_check;
alter table public.feedback_dev
  add constraint feedback_dev_ease_check
  check (ease is null or (ease >= 1 and ease <= 3));

drop policy if exists developer_update on public.feedback;
create policy developer_update on public.feedback
  for update to authenticated
  using ((select auth.jwt() ->> 'email') = 'guillaumevandijk@gmail.com')
  with check ((select auth.jwt() ->> 'email') = 'guillaumevandijk@gmail.com');

drop policy if exists developer_delete on public.feedback;
create policy developer_delete on public.feedback
  for delete to authenticated
  using ((select auth.jwt() ->> 'email') = 'guillaumevandijk@gmail.com');

drop policy if exists developer_update on public.feedback_dev;
create policy developer_update on public.feedback_dev
  for update to authenticated
  using ((select auth.jwt() ->> 'email') = 'guillaumevandijk@gmail.com')
  with check ((select auth.jwt() ->> 'email') = 'guillaumevandijk@gmail.com');

drop policy if exists developer_delete on public.feedback_dev;
create policy developer_delete on public.feedback_dev
  for delete to authenticated
  using ((select auth.jwt() ->> 'email') = 'guillaumevandijk@gmail.com');
