create or replace function public.revoke_location_sharing(p_group_id uuid, p_device_id uuid default null)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if not public.is_group_member(p_group_id) then raise exception 'Not authorised'; end if;

  update public.locations
  set sharing_enabled = false, state = 'disabled'
  where group_id = p_group_id and profile_id = auth.uid();

  update public.location_consents
  set foreground_enabled = false,
      background_enabled = false,
      mesh_enabled = false,
      revoked_at = now()
  where group_id = p_group_id
    and profile_id = auth.uid()
    and (p_device_id is null or device_id = p_device_id);

  insert into public.audit_logs(group_id, actor_id, action, entity_type, entity_id, metadata)
  values (p_group_id, auth.uid(), 'location_sharing_revoked', 'profile', auth.uid()::text, jsonb_build_object('device_id', p_device_id));
end;
$$;

create or replace function public.purge_jicops_expired_data()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  locations_deleted integer;
  receipts_deleted integer;
  notifications_deleted integer;
begin
  delete from public.location_history where captured_at < now() - interval '24 hours';
  get diagnostics locations_deleted = row_count;

  delete from public.mesh_receipts where observed_at < now() - interval '7 days';
  get diagnostics receipts_deleted = row_count;

  delete from public.notifications where created_at < now() - interval '30 days' and read_at is not null;
  get diagnostics notifications_deleted = row_count;

  return jsonb_build_object(
    'location_history', locations_deleted,
    'mesh_receipts', receipts_deleted,
    'read_notifications', notifications_deleted,
    'purged_at', now()
  );
end;
$$;

revoke all on function public.purge_jicops_expired_data() from public, anon, authenticated;
grant execute on function public.revoke_location_sharing(uuid, uuid) to authenticated;

comment on function public.purge_jicops_expired_data() is
  'Invoke daily from Supabase Cron or a trusted scheduler. Not executable by application users.';
