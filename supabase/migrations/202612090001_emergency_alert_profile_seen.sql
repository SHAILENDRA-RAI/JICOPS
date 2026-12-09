-- Profile-level SOS "seen" markers.
-- This allows a member's explicit "I've seen it" action to persist across
-- browsers and later sign-ins without changing the group-wide alert status.

create table if not exists public.emergency_alert_views (
  alert_id uuid not null references public.emergency_alerts(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  seen_at timestamptz not null default now(),
  constraint emergency_alert_views_alert_profile_pk primary key (alert_id, profile_id)
);

alter table public.emergency_alert_views enable row level security;

revoke all on table public.emergency_alert_views from public, anon, authenticated;
grant select on table public.emergency_alert_views to authenticated;

drop policy if exists "members read own emergency alert views" on public.emergency_alert_views;
create policy "members read own emergency alert views"
on public.emergency_alert_views
for select to authenticated
using (profile_id = auth.uid() and public.is_group_member(group_id));

create index if not exists emergency_alert_views_profile_group_idx
on public.emergency_alert_views(profile_id, group_id, seen_at desc);

create or replace function public.mark_emergency_alert_seen(
  p_group_id uuid,
  p_alert_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_profile_id uuid := auth.uid();
begin
  if v_profile_id is null then
    return jsonb_build_object('status', 'not_authenticated');
  end if;

  if not public.is_group_member(p_group_id) then
    return jsonb_build_object('status', 'not_active_group_member');
  end if;

  if not exists (
    select 1
    from public.emergency_alerts ea
    where ea.id = p_alert_id
      and ea.group_id = p_group_id
  ) then
    return jsonb_build_object('status', 'alert_not_found');
  end if;

  insert into public.emergency_alert_views (alert_id, group_id, profile_id, seen_at)
  values (p_alert_id, p_group_id, v_profile_id, now())
  on conflict (alert_id, profile_id)
  do update set group_id = excluded.group_id, seen_at = excluded.seen_at;

  return jsonb_build_object('status', 'marked');
end;
$function$;

revoke all on function public.mark_emergency_alert_seen(uuid, uuid) from public;
revoke all on function public.mark_emergency_alert_seen(uuid, uuid) from anon;
grant execute on function public.mark_emergency_alert_seen(uuid, uuid) to authenticated;

comment on table public.emergency_alert_views is
  'Profile-level SOS seen markers. A member silencing an alert on their profile remains silenced across later sessions and devices; other members are unaffected.';
