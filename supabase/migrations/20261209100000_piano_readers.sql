-- Share piano songs read-only with named people (by their confirmed account e-mail), not with every account:
-- anyone can sign up on the site, and the sheet music is copyrighted.

create table if not exists public.piano_readers (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  reader_email text not null check (reader_email = lower(btrim(reader_email))),
  created_at timestamptz not null default now(),
  primary key (owner_id, reader_email)
);

alter table public.piano_readers enable row level security;
revoke all on public.piano_readers from anon;
grant select, insert, delete on public.piano_readers to authenticated;

drop policy if exists piano_readers_select on public.piano_readers;
drop policy if exists piano_readers_owner_insert on public.piano_readers;
drop policy if exists piano_readers_owner_delete on public.piano_readers;
-- the owner sees their list; a reader sees the rows that name them (needed for the checks below)
create policy piano_readers_select on public.piano_readers for select to authenticated
  using (owner_id = (select auth.uid()) or reader_email = lower((select auth.jwt()) ->> 'email'));
create policy piano_readers_owner_insert on public.piano_readers for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy piano_readers_owner_delete on public.piano_readers for delete to authenticated
  using (owner_id = (select auth.uid()));

-- songs: owner reads + writes; listed readers only read
drop policy if exists piano_songs_owner_select on public.piano_songs;
drop policy if exists piano_songs_read on public.piano_songs;
create policy piano_songs_read on public.piano_songs for select to authenticated
  using (
    user_id = (select auth.uid())
    or exists (select 1 from public.piano_readers r
               where r.owner_id = piano_songs.user_id
                 and r.reader_email = lower((select auth.jwt()) ->> 'email'))
  );

-- photos: same rule, by the owner's folder
drop policy if exists piano_photos_owner_select on storage.objects;
drop policy if exists piano_photos_read on storage.objects;
create policy piano_photos_read on storage.objects for select to authenticated
  using (
    bucket_id = 'piano' and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (select 1 from public.piano_readers r
                 where r.owner_id::text = (storage.foldername(name))[1]
                   and r.reader_email = lower((select auth.jwt()) ->> 'email'))
    )
  );
