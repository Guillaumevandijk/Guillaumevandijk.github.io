-- Piano practice app (/piano/): songs are private to their owner (copyrighted sheet music).
-- One row per song per user; photos live in the private storage bucket "piano" under <user id>/<slug>/.

create table if not exists public.piano_songs (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]*$'),
  title text not null default '',
  artist text not null default '',
  data jsonb not null,
  prev jsonb,                       -- the version before the last change (like song.json.bak)
  updated_at timestamptz not null default now(),
  primary key (user_id, slug)
);

alter table public.piano_songs enable row level security;

revoke all on public.piano_songs from anon;
grant select, insert, update, delete on public.piano_songs to authenticated;

drop policy if exists piano_songs_owner_select on public.piano_songs;
drop policy if exists piano_songs_owner_insert on public.piano_songs;
drop policy if exists piano_songs_owner_update on public.piano_songs;
drop policy if exists piano_songs_owner_delete on public.piano_songs;
create policy piano_songs_owner_select on public.piano_songs for select to authenticated
  using (user_id = (select auth.uid()));
create policy piano_songs_owner_insert on public.piano_songs for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy piano_songs_owner_update on public.piano_songs for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy piano_songs_owner_delete on public.piano_songs for delete to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.piano_songs_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.data is distinct from old.data then
    new.prev := old.data;
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists piano_songs_touch on public.piano_songs;
create trigger piano_songs_touch before update on public.piano_songs
  for each row execute function public.piano_songs_touch();

-- Private photo bucket: each user can only see and write their own folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('piano', 'piano', false, 10485760, array['image/jpeg', 'image/png', 'image/heic', 'image/webp'])
on conflict (id) do update set public = false;

drop policy if exists piano_photos_owner_select on storage.objects;
drop policy if exists piano_photos_owner_insert on storage.objects;
drop policy if exists piano_photos_owner_update on storage.objects;
drop policy if exists piano_photos_owner_delete on storage.objects;
create policy piano_photos_owner_select on storage.objects for select to authenticated
  using (bucket_id = 'piano' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy piano_photos_owner_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'piano' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy piano_photos_owner_update on storage.objects for update to authenticated
  using (bucket_id = 'piano' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy piano_photos_owner_delete on storage.objects for delete to authenticated
  using (bucket_id = 'piano' and (storage.foldername(name))[1] = (select auth.uid())::text);
