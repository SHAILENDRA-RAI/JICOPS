begin;

drop function if exists public.admin_list_pending_registrations(uuid);

create function public.admin_list_pending_registrations(p_group_id uuid)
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
    and u.email_confirmed_at is not null
  order by u.created_at asc;
end;
$$;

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

  select (u.email_confirmed_at is not null)
  into identity_verified
  from auth.users u
  where u.id = p_profile_id;

  if identity_verified is distinct from true then
    raise exception 'The member must verify their email before approval.';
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

grant execute on function public.admin_list_pending_registrations(uuid)
to authenticated;

grant execute on function public.approve_registration(uuid, uuid, text)
to authenticated;

commit;
