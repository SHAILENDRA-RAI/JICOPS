-- JICOPS: crew public profiles, mandatory contact visibility and account deletion.
-- Run this migration in the Supabase SQL Editor before deploying the web patch.

alter table public.profiles
  add column if not exists instagram_url text,
  add column if not exists linkedin_url text,
  add column if not exists github_url text,
  add column if not exists portfolio_url text;

-- Contact numbers are part of the authorised crew profile, not an opt-in field.
-- Backfill from Supabase Auth where an account already has a verified phone.
update public.profiles as p
set phone = coalesce(nullif(btrim(p.phone), ''), nullif(btrim(u.phone), '')),
    contact_visible = true
from auth.users as u
where u.id = p.id;

update public.profiles set contact_visible = true where contact_visible is distinct from true;
alter table public.profiles alter column contact_visible set default true;

create or replace function public.jicops_force_contact_visibility()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.contact_visible := true;
  return new;
end;
$$;

drop trigger if exists profiles_force_contact_visibility on public.profiles;
create trigger profiles_force_contact_visibility
before insert or update on public.profiles
for each row execute function public.jicops_force_contact_visibility();

-- Keep profile photos private. Crew photo access is through signed URLs and
-- the same-group policy below, not a globally public Storage bucket.
insert into storage.buckets (id, name, public)
values ('profile-photos', 'profile-photos', false)
on conflict (id) do update set public = false;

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

-- This is called only by the trusted delete-account Edge Function using the
-- Supabase service-role key. Shared group records are reassigned to another
-- member where possible; the departing user's private/personal records go.
create or replace function public.prepare_jicops_account_deletion(p_profile_id uuid)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  group_item record;
  replacement_id uuid;
  departing_role public.app_role;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Not authorised';
  end if;

  if p_profile_id is null then
    raise exception 'Profile id is required';
  end if;

  for group_item in
    select gm.group_id
    from public.group_members as gm
    where gm.profile_id = p_profile_id
  loop
    replacement_id := null;
    departing_role := 'member';

    select gm.role
      into departing_role
    from public.group_members as gm
    where gm.group_id = group_item.group_id
      and gm.profile_id = p_profile_id;

    select gm.profile_id
      into replacement_id
    from public.group_members as gm
    where gm.group_id = group_item.group_id
      and gm.profile_id <> p_profile_id
      and gm.status = 'active'
    order by
      case when gm.role in ('super_admin', 'admin') then 0 else 1 end,
      gm.joined_at asc
    limit 1;

    if replacement_id is null then
      select gm.profile_id
        into replacement_id
      from public.group_members as gm
      where gm.group_id = group_item.group_id
        and gm.profile_id <> p_profile_id
        and gm.status = 'pending'
      order by gm.joined_at asc
      limit 1;
    end if;

    if replacement_id is not null then
      -- Preserve group administration when the departing account was an admin.
      if departing_role = 'super_admin' then
        update public.group_members set role = 'super_admin'
          where group_id = group_item.group_id and profile_id = replacement_id;
      elsif departing_role = 'admin' then
        update public.group_members set role = 'admin'
          where group_id = group_item.group_id and profile_id = replacement_id
            and role = 'member';
      end if;

      update public.announcements set created_by = replacement_id
        where group_id = group_item.group_id and created_by = p_profile_id;
      update public.meetup_points set created_by = replacement_id
        where group_id = group_item.group_id and created_by = p_profile_id;
      update public.itinerary_events set created_by = replacement_id
        where group_id = group_item.group_id and created_by = p_profile_id;
      update public.polls set created_by = replacement_id
        where group_id = group_item.group_id and created_by = p_profile_id;
      update public.side_quests set created_by = replacement_id
        where group_id = group_item.group_id and created_by = p_profile_id;
      update public.media set uploaded_by = replacement_id
        where group_id = group_item.group_id and uploaded_by = p_profile_id;
      update public.documents set uploaded_by = replacement_id
        where group_id = group_item.group_id and uploaded_by = p_profile_id;
      update public.expenses
        set created_by = case when created_by = p_profile_id then replacement_id else created_by end,
            paid_by = case when paid_by = p_profile_id then replacement_id else paid_by end
        where group_id = group_item.group_id
          and (created_by = p_profile_id or paid_by = p_profile_id);
      update public.emergency_alerts
        set acknowledged_by = case when acknowledged_by = p_profile_id then replacement_id else acknowledged_by end,
            resolved_by = case when resolved_by = p_profile_id then replacement_id else resolved_by end
        where group_id = group_item.group_id
          and (acknowledged_by = p_profile_id or resolved_by = p_profile_id);
    else
      -- No remaining member can own these group-scoped records. Remove only
      -- records authored/paid/uploaded by the departing account.
      delete from public.announcements
        where group_id = group_item.group_id and created_by = p_profile_id;
      delete from public.meetup_points
        where group_id = group_item.group_id and created_by = p_profile_id;
      delete from public.itinerary_events
        where group_id = group_item.group_id and created_by = p_profile_id;
      delete from public.polls
        where group_id = group_item.group_id and created_by = p_profile_id;
      delete from public.side_quests
        where group_id = group_item.group_id and created_by = p_profile_id;
      delete from public.media
        where group_id = group_item.group_id and uploaded_by = p_profile_id;
      delete from public.documents
        where group_id = group_item.group_id and uploaded_by = p_profile_id;
      delete from public.expenses
        where group_id = group_item.group_id
          and (created_by = p_profile_id or paid_by = p_profile_id);
    end if;
  end loop;

  -- Clear personal actor references from retained shared records and remove
  -- audit entries authored by the departing account.
  update public.groups set created_by = null where created_by = p_profile_id;
  update public.group_members set approved_by = null where approved_by = p_profile_id;
  update public.user_achievements set awarded_by = null where awarded_by = p_profile_id;
  delete from public.audit_logs where actor_id = p_profile_id;
  update public.emergency_alerts
    set acknowledged_by = null where acknowledged_by = p_profile_id;
  update public.emergency_alerts
    set resolved_by = null where resolved_by = p_profile_id;

  -- Personal emergency reports and capability-test audit rows are removed.
  delete from public.emergency_alerts where profile_id = p_profile_id;
  delete from public.capability_test_gates where created_by = p_profile_id;
end;
$$;

revoke all on function public.prepare_jicops_account_deletion(uuid) from public, anon, authenticated;
grant execute on function public.prepare_jicops_account_deletion(uuid) to service_role;

comment on function public.prepare_jicops_account_deletion(uuid) is
  'Trusted account-deletion cleanup. Reassigns shared group records where possible and removes personal records before auth.users deletion.';

-- Supabase Realtime must publish profile UPDATEs so every open crew map can
-- refresh signed avatar URLs and public profile fields after an edit.
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'profiles'
  ) then
    execute 'alter publication supabase_realtime add table public.profiles';
  end if;
end;
$$;
