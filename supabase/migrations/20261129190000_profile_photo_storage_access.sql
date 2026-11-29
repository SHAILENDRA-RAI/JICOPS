-- JICOPS: private crew profile-photo access
-- The app uploads photos to: <auth-user-uuid>/avatar.jpg|png
-- Keep this bucket private. Active members can read photos of other active
-- members in their shared group; users can always read/upload their own photo.

insert into storage.buckets (id, name, public)
values ('profile-photos', 'profile-photos', false)
on conflict (id) do nothing;

drop policy if exists "JICOPS users can read crew profile photos" on storage.objects;
create policy "JICOPS users can read crew profile photos"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'profile-photos'
  and (
    split_part(name, '/', 1) = auth.uid()::text
    or exists (
      select 1
      from public.group_members as viewer
      join public.group_members as photo_owner
        on photo_owner.group_id = viewer.group_id
      where viewer.profile_id = auth.uid()
        and viewer.status = 'active'
        and photo_owner.profile_id::text = split_part(storage.objects.name, '/', 1)
        and photo_owner.status = 'active'
    )
  )
);

drop policy if exists "JICOPS users can upload their own profile photos" on storage.objects;
create policy "JICOPS users can upload their own profile photos"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'profile-photos'
  and split_part(name, '/', 1) = auth.uid()::text
);

drop policy if exists "JICOPS users can update their own profile photos" on storage.objects;
create policy "JICOPS users can update their own profile photos"
on storage.objects
for update
to authenticated
using (
  bucket_id = 'profile-photos'
  and split_part(name, '/', 1) = auth.uid()::text
)
with check (
  bucket_id = 'profile-photos'
  and split_part(name, '/', 1) = auth.uid()::text
);
