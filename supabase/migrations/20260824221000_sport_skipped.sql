-- Allow marking a planned sport session as skipped (niet gegaan), with a required note.

alter table public.sport_sessions
  drop constraint if exists sport_sessions_status_check;
alter table public.sport_sessions
  add constraint sport_sessions_status_check
  check (status in ('planned', 'done', 'skipped'));

alter table public.sport_sessions_dev
  drop constraint if exists sport_sessions_dev_status_check;
alter table public.sport_sessions_dev
  add constraint sport_sessions_dev_status_check
  check (status in ('planned', 'done', 'skipped'));

alter table public.sport_sessions
  drop constraint if exists sport_sessions_skipped_note_check;
alter table public.sport_sessions
  add constraint sport_sessions_skipped_note_check
  check (status <> 'skipped' or (note is not null and char_length(btrim(note)) > 0));

alter table public.sport_sessions_dev
  drop constraint if exists sport_sessions_dev_skipped_note_check;
alter table public.sport_sessions_dev
  add constraint sport_sessions_dev_skipped_note_check
  check (status <> 'skipped' or (note is not null and char_length(btrim(note)) > 0));
