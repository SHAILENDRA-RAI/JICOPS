-- JICOPS open registration: authentication -> profile -> admin approval.
-- Keeps existing active memberships and administrator roles intact.
begin;

alter table public.profiles
  add column if not exists onboarding_completed_at timestamptz,
  add column if not exists onboarding_skipped_at timestamptz;

alter table public.group_members
  add column if not exists registration_source text not null default 'existing';

create index if not exists group_members_pending_registration_idx
  on public.group_members (group_id, joined_at)
  where status = 'pending';

-- Every newly-created Supabase Auth user receives a profile and a pending
-- membership in the existing JIC group. Existing memberships are never reset.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  target_group uuid;
  provider_name text;
begin
  select g.id into target_group
  from public.groups g
  where g.slug = 'jic-iit-bombay'
     or exists (
       select 1 from public.group_members gm
       where gm.group_id = g.id
         and gm.role = 'super_admin'
         and gm.status = 'active'
     )
  order by case when g.slug = 'jic-iit-bombay' then 0 else 1 end, g.created_at asc
  limit 1;

  if target_group is null then
    raise exception 'JICOPS group jic-iit-bombay was not found. Registration is temporarily unavailable.';
  end if;

  provider_name := coalesce(new.raw_app_meta_data->>'provider', 'unknown');

  insert into public.profiles (id, phone, email, full_name, account_status)
  values (
    new.id,
    new.phone,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', ''),
    'pending'
  )
  on conflict (id) do update set
    phone = coalesce(excluded.phone, public.profiles.phone),
    email = coalesce(excluded.email, public.profiles.email),
    full_name = case
      when coalesce(trim(public.profiles.full_name), '') = '' then excluded.full_name
      else public.profiles.full_name
    end;

  insert into public.group_members (
    group_id, profile_id, role, status, registration_source
  ) values (
    target_group, new.id, 'member', 'pending', provider_name
  )
  on conflict (group_id, profile_id) do nothing;

  return new;
end;
$$;

-- Repair older Auth users who were created before automatic registration.
-- This only adds a missing JIC membership; it does not change any existing row.
do $$
declare
  target_group uuid;
begin
  select g.id into target_group
  from public.groups g
  where g.slug = 'jic-iit-bombay'
     or exists (
       select 1 from public.group_members gm
       where gm.group_id = g.id
         and gm.role = 'super_admin'
         and gm.status = 'active'
     )
  order by case when g.slug = 'jic-iit-bombay' then 0 else 1 end, g.created_at asc
  limit 1;

  if target_group is null then
    raise exception 'JICOPS group jic-iit-bombay was not found. Apply this migration after confirming the group exists.';
  end if;

  insert into public.profiles (id, phone, email, full_name, account_status)
  select
    u.id,
    u.phone,
    u.email,
    coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', ''),
    'pending'
  from auth.users u
  on conflict (id) do nothing;

  insert into public.group_members (group_id, profile_id, role, status, registration_source)
  select target_group, u.id, 'member', 'pending', 'legacy-registration'
  from auth.users u
  where not exists (
    select 1
    from public.group_members gm
    where gm.group_id = target_group
      and gm.profile_id = u.id
  )
  on conflict (group_id, profile_id) do nothing;

  update public.profiles p
  set account_status = gm.status
  from public.group_members gm
  where gm.group_id = target_group
    and gm.profile_id = p.id;
end;
$$;

-- Used when an existing Auth account has no JIC group membership yet.
-- A removed/suspended membership is deliberately not reactivated here.
create or replace function public.ensure_jicops_registration()
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
  target_group uuid;
  auth_user auth.users%rowtype;
begin
  if current_user_id is null then
    raise exception 'You must be signed in to register.';
  end if;

  select * into auth_user from auth.users where id = current_user_id;
  if auth_user.id is null then
    raise exception 'Authenticated account was not found.';
  end if;

  select g.id into target_group
  from public.groups g
  where g.slug = 'jic-iit-bombay'
     or exists (
       select 1 from public.group_members gm
       where gm.group_id = g.id
         and gm.role = 'super_admin'
         and gm.status = 'active'
     )
  order by case when g.slug = 'jic-iit-bombay' then 0 else 1 end, g.created_at asc
  limit 1;

  if target_group is null then
    raise exception 'JICOPS group jic-iit-bombay was not found.';
  end if;

  insert into public.profiles (id, phone, email, full_name, account_status)
  values (
    current_user_id,
    auth_user.phone,
    auth_user.email,
    coalesce(auth_user.raw_user_meta_data->>'full_name', auth_user.raw_user_meta_data->>'name', ''),
    'pending'
  )
  on conflict (id) do update set
    phone = coalesce(excluded.phone, public.profiles.phone),
    email = coalesce(excluded.email, public.profiles.email),
    full_name = case
      when coalesce(trim(public.profiles.full_name), '') = '' then excluded.full_name
      else public.profiles.full_name
    end;

  insert into public.group_members (group_id, profile_id, role, status, registration_source)
  values (
    target_group,
    current_user_id,
    'member',
    'pending',
    coalesce(auth_user.raw_app_meta_data->>'provider', 'existing-account')
  )
  on conflict (group_id, profile_id) do nothing;

  return target_group;
end;
$$;

-- Admin-only queue. The security-definer function returns only registration
-- details needed for review and does not broaden direct profile table access.
create or replace function public.admin_list_pending_registrations(p_group_id uuid)
returns table (
  profile_id uuid,
  member_number integer,
  role public.app_role,
  status public.membership_status,
  full_name text,
  email text,
  phone text,
  avatar_path text,
  college text,
  department text,
  bio text,
  registered_at timestamptz,
  email_verified boolean,
  phone_verified boolean,
  onboarding_completed_at timestamptz,
  onboarding_skipped_at timestamptz,
  registration_source text
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if not public.is_group_admin(p_group_id) then
    raise exception 'Not authorised to view registrations.';
  end if;

  return query
  select
    gm.profile_id,
    gm.member_number,
    gm.role,
    gm.status,
    p.full_name,
    p.email,
    p.phone,
    p.avatar_path,
    p.college,
    p.department,
    p.bio,
    u.created_at,
    (u.email_confirmed_at is not null),
    (u.phone_confirmed_at is not null),
    p.onboarding_completed_at,
    p.onboarding_skipped_at,
    gm.registration_source
  from public.group_members gm
  join public.profiles p on p.id = gm.profile_id
  join auth.users u on u.id = gm.profile_id
  where gm.group_id = p_group_id
    and gm.status = 'pending'
    and (u.email_confirmed_at is not null or u.phone_confirmed_at is not null)
  order by u.created_at asc;
end;
$$;

-- Registration approval is performed through this checked RPC, not direct
-- updates to group_members. Member numbers are allocated while the group row
-- is locked, preventing duplicate numbers during simultaneous approvals.
create or replace function public.approve_registration(
  p_group_id uuid,
  p_profile_id uuid,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  next_member_number integer;
  identity_verified boolean;
begin
  if p_status not in ('active', 'removed', 'suspended') then
    raise exception 'Unsupported registration status.';
  end if;

  if not public.is_group_admin(p_group_id) then
    raise exception 'Not authorised to manage registrations.';
  end if;

  perform 1 from public.groups where id = p_group_id for update;
  if not found then
    raise exception 'JICOPS group was not found.';
  end if;

  if not exists (
    select 1 from public.group_members gm
    where gm.group_id = p_group_id
      and gm.profile_id = p_profile_id
      and gm.status = 'pending'
  ) then
    raise exception 'This registration is no longer pending.';
  end if;

  select (u.email_confirmed_at is not null or u.phone_confirmed_at is not null)
  into identity_verified
  from auth.users u
  where u.id = p_profile_id;

  if identity_verified is distinct from true then
    raise exception 'The member must verify their email or phone before approval.';
  end if;

  if p_status = 'active' then
    select coalesce(max(gm.member_number), 0) + 1
    into next_member_number
    from public.group_members gm
    where gm.group_id = p_group_id;
  else
    next_member_number := null;
  end if;

  update public.group_members
  set status = p_status::public.membership_status,
      member_number = case
        when p_status = 'active' then coalesce(member_number, next_member_number)
        else member_number
      end,
      approved_by = case when p_status = 'active' then auth.uid() else approved_by end,
      approved_at = case when p_status = 'active' then now() else approved_at end,
      updated_at = now()
  where group_id = p_group_id
    and profile_id = p_profile_id;

  update public.profiles
  set account_status = p_status::public.membership_status,
      updated_at = now()
  where id = p_profile_id;
end;
$$;

-- Do not allow an ordinary admin to promote a member or edit a super-admin's
-- membership row. Role changes are reserved for super-admin-controlled tools.
create or replace function public.guard_group_member_role_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_role public.app_role;
begin
  if auth.uid() is null then
    return new;
  end if;

  select gm.role into actor_role
  from public.group_members gm
  where gm.group_id = old.group_id
    and gm.profile_id = auth.uid()
    and gm.status = 'active';

  if old.role = 'super_admin' and actor_role is distinct from 'super_admin' then
    raise exception 'Only a super-admin can modify a super-admin membership.';
  end if;

  if new.role is distinct from old.role and actor_role is distinct from 'super_admin' then
    raise exception 'Only a super-admin can change member roles.';
  end if;

  return new;
end;
$$;

drop trigger if exists guard_group_member_role_change on public.group_members;
create trigger guard_group_member_role_change
before update on public.group_members
for each row execute function public.guard_group_member_role_change();

-- Remove direct administrator writes to membership rows. Approval/removal is
-- now performed by approve_registration(), which validates verification.
drop policy if exists "admin manages members" on public.group_members;

-- Invitation database objects are removed by migration 202611290002 after the new frontend is deployed.

revoke all on function public.ensure_jicops_registration() from public, anon;
revoke all on function public.admin_list_pending_registrations(uuid) from public, anon;
revoke all on function public.approve_registration(uuid, uuid, text) from public, anon;
grant execute on function public.ensure_jicops_registration() to authenticated;
grant execute on function public.admin_list_pending_registrations(uuid) to authenticated;
grant execute on function public.approve_registration(uuid, uuid, text) to authenticated;

comment on function public.ensure_jicops_registration() is
  'Creates a pending JICOPS membership for the signed-in user only when no membership row exists.';
comment on function public.approve_registration(uuid, uuid, text) is
  'Admin-only, verified-registration approval. Preserves role and assigns a member number.';

commit;
