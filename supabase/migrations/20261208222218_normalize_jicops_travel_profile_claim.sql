-- One-time name + phone linking for an already-authenticated JICOPS profile.
-- This writes only travel_members.linked_profile_id; it does not modify profiles or auth.users.

create or replace function public.claim_jicops_travel_profile(
  p_full_name text,
  p_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_group_id uuid := 'a2521461-074a-4143-99e1-36febb3b404e'::uuid;
  v_name_normalized text;
  v_phone_normalized text;
  v_phone_sha256 text;
  v_member_id uuid;
  v_linked_profile_id uuid;
begin
  if v_user_id is null then
    return jsonb_build_object('status', 'not_authenticated');
  end if;

  if not public.is_group_member(v_group_id) then
    return jsonb_build_object('status', 'not_active_group_member');
  end if;

  v_name_normalized := regexp_replace(lower(trim(coalesce(p_full_name, ''))), '[[:space:]]+', ' ', 'g');
  v_phone_normalized := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');

  if length(v_phone_normalized) = 12 and left(v_phone_normalized, 2) = '91' then
    v_phone_normalized := right(v_phone_normalized, 10);
  elsif length(v_phone_normalized) = 11 and left(v_phone_normalized, 1) = '0' then
    v_phone_normalized := right(v_phone_normalized, 10);
  end if;

  if v_name_normalized = '' or length(v_phone_normalized) <> 10 then
    return jsonb_build_object('status', 'invalid_input');
  end if;

  v_phone_sha256 := encode(extensions.digest(v_phone_normalized, 'sha256'), 'hex');

  select tm.id, tm.linked_profile_id
    into v_member_id, v_linked_profile_id
  from public.travel_members tm
  join private.travel_member_contact_keys ck
    on ck.travel_member_id = tm.id
   and ck.group_id = tm.group_id
  where tm.group_id = v_group_id
    and regexp_replace(lower(trim(tm.member_name)), '[[:space:]]+', ' ', 'g') = v_name_normalized
    and ck.phone_sha256 = v_phone_sha256
  for update of tm;

  if v_member_id is null then
    return jsonb_build_object('status', 'no_match');
  end if;

  if v_linked_profile_id = v_user_id then
    return jsonb_build_object('status', 'already_linked');
  end if;

  if v_linked_profile_id is not null then
    return jsonb_build_object('status', 'already_linked_to_another_account');
  end if;

  if exists (
    select 1 from public.travel_members other_member
    where other_member.linked_profile_id = v_user_id
      and other_member.id <> v_member_id
  ) then
    return jsonb_build_object('status', 'account_already_linked');
  end if;

  update public.travel_members
     set linked_profile_id = v_user_id, linked_at = now(), updated_at = now()
   where id = v_member_id;

  return jsonb_build_object('status', 'linked', 'travel_member_id', v_member_id);
end;
$function$;

revoke all on function public.claim_jicops_travel_profile(text, text) from public;
revoke all on function public.claim_jicops_travel_profile(text, text) from anon;
grant execute on function public.claim_jicops_travel_profile(text, text) to authenticated;
