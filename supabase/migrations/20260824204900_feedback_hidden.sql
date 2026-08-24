-- Hide from inbox without deleting the row.

alter table public.feedback
  add column if not exists hidden boolean not null default false;

