-- Priority and difficulty are 1 (green) – 3 (red).

update public.feedback
set priority = 3
where priority is not null and priority > 3;

update public.feedback
set ease = 3
where ease is not null and ease > 3;

update public.feedback_dev
set priority = 3
where priority is not null and priority > 3;

update public.feedback_dev
set ease = 3
where ease is not null and ease > 3;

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
