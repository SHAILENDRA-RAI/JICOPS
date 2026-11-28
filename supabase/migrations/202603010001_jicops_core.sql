create extension if not exists pgcrypto;

create type public.app_role as enum ('super_admin', 'admin', 'member');
create type public.membership_status as enum ('pending', 'active', 'suspended', 'removed');
create type public.invitation_status as enum ('pending', 'accepted', 'expired', 'revoked');
create type public.sharing_state as enum ('live', 'stale', 'disabled', 'emergency');
create type public.emergency_status as enum ('active', 'acknowledged', 'resolved');

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  description text,
  branding jsonb not null default '{}'::jsonb,
  settings jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  phone text unique,
  email text,
  avatar_path text,
  college text,
  department text,
  bio text,
  contact_visible boolean not null default false,
  activity_visible boolean not null default true,
  profile_visible boolean not null default true,
  account_status membership_status not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  member_number integer,
  role app_role not null default 'member',
  status membership_status not null default 'pending',
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  joined_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (group_id, profile_id),
  unique (group_id, member_number)
);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  code_hash text not null unique,
  code_hint text not null,
  phone text,
  email text,
  role app_role not null default 'member',
  status invitation_status not null default 'pending',
  expires_at timestamptz not null default (now() + interval '7 days'),
  created_by uuid not null references auth.users(id),
  accepted_by uuid references auth.users(id),
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint invitation_recipient check (phone is not null or email is not null)
);

create table public.locations (
  group_id uuid not null references public.groups(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  latitude double precision,
  longitude double precision,
  accuracy_m double precision,
  sharing_enabled boolean not null default false,
  state sharing_state not null default 'disabled',
  captured_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (group_id, profile_id),
  constraint valid_latitude check (latitude is null or latitude between -90 and 90),
  constraint valid_longitude check (longitude is null or longitude between -180 and 180),
  constraint live_location_complete check (
    not sharing_enabled or (latitude is not null and longitude is not null and captured_at is not null)
  )
);

create table public.location_history (
  id bigint generated always as identity primary key,
  client_id uuid not null unique,
  group_id uuid not null references public.groups(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  accuracy_m double precision,
  captured_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table public.activities (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  activity_type text not null,
  detail text,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (group_id, profile_id)
);

create table public.activity_history (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null unique,
  group_id uuid not null references public.groups(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  activity_type text not null,
  detail text,
  created_at timestamptz not null default now()
);

create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  title text not null,
  body text not null,
  priority text not null default 'normal' check (priority in ('normal', 'important', 'emergency')),
  pinned boolean not null default false,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  type text not null,
  title text not null,
  message text not null,
  related_record_id uuid,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.notification_preferences (
  group_id uuid not null references public.groups(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  in_app_enabled boolean not null default true,
  push_enabled boolean not null default false,
  announcements boolean not null default true,
  meetups boolean not null default true,
  itinerary boolean not null default true,
  emergencies boolean not null default true,
  checkins boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (group_id, profile_id)
);

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth_key text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.emergency_alerts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid unique,
  group_id uuid not null references public.groups(id) on delete cascade,
  profile_id uuid not null references public.profiles(id),
  category text not null,
  detail text,
  status emergency_status not null default 'active',
  latitude double precision,
  longitude double precision,
  location_captured_at timestamptz,
  acknowledged_by uuid references auth.users(id),
  acknowledged_at timestamptz,
  resolved_by uuid references auth.users(id),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.meetup_points (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  title text not null,
  description text,
  latitude double precision not null,
  longitude double precision not null,
  starts_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'cancelled', 'completed')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.meetup_checkins (
  meetup_id uuid not null references public.meetup_points(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  client_id uuid unique,
  checked_in_at timestamptz not null default now(),
  primary key (meetup_id, profile_id)
);

create table public.itinerary_events (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  title text not null,
  description text,
  venue text,
  latitude double precision,
  longitude double precision,
  starts_at timestamptz not null,
  ends_at timestamptz,
  status text not null default 'upcoming' check (status in ('upcoming', 'active', 'completed', 'cancelled')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.polls (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  question text not null,
  options jsonb not null check (jsonb_typeof(options) = 'array'),
  closes_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.poll_responses (
  poll_id uuid not null references public.polls(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  option_index integer not null check (option_index >= 0),
  created_at timestamptz not null default now(),
  primary key (poll_id, profile_id)
);

create table public.media (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  uploaded_by uuid not null references auth.users(id),
  storage_path text not null unique,
  mime_type text,
  caption text,
  created_at timestamptz not null default now()
);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  title text not null,
  storage_path text not null unique,
  category text,
  uploaded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  description text not null,
  amount numeric(12,2) not null check (amount > 0),
  category text not null,
  paid_by uuid not null references public.profiles(id),
  expense_date date not null default current_date,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.expense_participants (
  expense_id uuid not null references public.expenses(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  share_amount numeric(12,2) not null check (share_amount >= 0),
  settled_at timestamptz,
  primary key (expense_id, profile_id)
);

create table public.side_quests (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  title text not null,
  description text,
  points integer not null default 0 check (points >= 0),
  status text not null default 'active' check (status in ('draft', 'active', 'completed', 'cancelled')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.quest_participants (
  quest_id uuid not null references public.side_quests(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (quest_id, profile_id)
);

create table public.achievements (
  id uuid primary key default gen_random_uuid(),
  group_id uuid references public.groups(id) on delete cascade,
  code text not null,
  title text not null,
  description text,
  icon text,
  created_at timestamptz not null default now(),
  unique (group_id, code)
);

create table public.user_achievements (
  achievement_id uuid not null references public.achievements(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  awarded_by uuid references auth.users(id),
  awarded_at timestamptz not null default now(),
  primary key (achievement_id, profile_id)
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  group_id uuid references public.groups(id) on delete set null,
  actor_id uuid references auth.users(id),
  action text not null,
  entity_type text not null,
  entity_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index group_members_profile_idx on public.group_members(profile_id, status);
create index invitations_group_status_idx on public.invitations(group_id, status);
create index locations_group_state_idx on public.locations(group_id, sharing_enabled, captured_at desc);
create index location_history_member_time_idx on public.location_history(group_id, profile_id, captured_at desc);
create index activity_history_member_time_idx on public.activity_history(group_id, profile_id, created_at desc);
create index notifications_recipient_time_idx on public.notifications(recipient_id, created_at desc);
create index notifications_unread_idx on public.notifications(recipient_id, read_at) where read_at is null;
create index emergency_group_status_idx on public.emergency_alerts(group_id, status, created_at desc);
create index itinerary_group_time_idx on public.itinerary_events(group_id, starts_at);
create index audit_group_time_idx on public.audit_logs(group_id, created_at desc);

create or replace function public.is_group_member(target_group uuid, allowed_status membership_status default 'active')
returns boolean language sql stable security definer set search_path = public
as $$ select exists (
  select 1 from public.group_members gm
  where gm.group_id = target_group and gm.profile_id = auth.uid() and gm.status = allowed_status
) $$;

create or replace function public.is_group_admin(target_group uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (
  select 1 from public.group_members gm
  where gm.group_id = target_group and gm.profile_id = auth.uid()
    and gm.status = 'active' and gm.role in ('admin', 'super_admin')
) $$;

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, phone, email, full_name)
  values (new.id, new.phone, new.email, coalesce(new.raw_user_meta_data->>'full_name', ''))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger auth_user_profile after insert on auth.users
for each row execute function public.handle_new_user();

create trigger groups_touch before update on public.groups for each row execute function public.touch_updated_at();
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();
create trigger members_touch before update on public.group_members for each row execute function public.touch_updated_at();
create trigger locations_touch before update on public.locations for each row execute function public.touch_updated_at();
create trigger activities_touch before update on public.activities for each row execute function public.touch_updated_at();

create or replace function public.create_invitation(
  p_group_id uuid, p_phone text default null, p_email text default null, p_role app_role default 'member'
) returns text language plpgsql security definer set search_path = public as $$
declare invite_code text;
begin
  if not public.is_group_admin(p_group_id) then raise exception 'Not authorised'; end if;
  invite_code := upper(encode(gen_random_bytes(5), 'hex'));
  insert into public.invitations(group_id, code_hash, code_hint, phone, email, role, created_by)
  values (p_group_id, encode(digest(invite_code, 'sha256'), 'hex'), right(invite_code, 4), p_phone, p_email, p_role, auth.uid());
  return invite_code;
end $$;

create or replace function public.redeem_invitation(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare invite public.invitations; member_no integer;
begin
  select * into invite from public.invitations
  where code_hash = encode(digest(upper(trim(p_code)), 'sha256'), 'hex')
    and status = 'pending' and expires_at > now()
  for update;
  if invite.id is null then raise exception 'Invalid or expired invitation'; end if;
  if invite.phone is not null and invite.phone <> (select phone from auth.users where id = auth.uid()) then
    raise exception 'Invitation does not match this phone number';
  end if;
  if invite.email is not null and lower(invite.email) <> lower((select email from auth.users where id = auth.uid())) then
    raise exception 'Invitation does not match this email';
  end if;
  select coalesce(max(member_number), 0) + 1 into member_no from public.group_members where group_id = invite.group_id;
  insert into public.group_members(group_id, profile_id, member_number, role, status)
  values (invite.group_id, auth.uid(), member_no, invite.role, 'pending')
  on conflict (group_id, profile_id) do update set status = 'pending';
  update public.invitations set status = 'accepted', accepted_by = auth.uid(), accepted_at = now() where id = invite.id;
  return invite.group_id;
end $$;

create or replace function public.sync_location(
  p_group_id uuid, p_profile_id uuid, p_client_id uuid,
  p_latitude double precision, p_longitude double precision,
  p_accuracy_m double precision, p_captured_at timestamptz
) returns void language plpgsql set search_path = public as $$
begin
  if p_profile_id <> auth.uid() or not public.is_group_member(p_group_id) then raise exception 'Not authorised'; end if;
  insert into public.location_history(client_id, group_id, profile_id, latitude, longitude, accuracy_m, captured_at)
  values (p_client_id, p_group_id, p_profile_id, p_latitude, p_longitude, p_accuracy_m, p_captured_at)
  on conflict (client_id) do nothing;
  insert into public.locations(group_id, profile_id, latitude, longitude, accuracy_m, captured_at, sharing_enabled, state)
  values (p_group_id, p_profile_id, p_latitude, p_longitude, p_accuracy_m, p_captured_at, true, 'live')
  on conflict (group_id, profile_id) do update set
    latitude = excluded.latitude, longitude = excluded.longitude, accuracy_m = excluded.accuracy_m,
    captured_at = excluded.captured_at, sharing_enabled = true, state = 'live'
  where public.locations.captured_at is null or excluded.captured_at >= public.locations.captured_at;
end $$;

create or replace function public.sync_activity(
  p_group_id uuid, p_profile_id uuid, p_client_id uuid,
  p_activity_type text, p_detail text, p_created_at timestamptz
) returns void language plpgsql set search_path = public as $$
begin
  if p_profile_id <> auth.uid() or not public.is_group_member(p_group_id) then raise exception 'Not authorised'; end if;
  insert into public.activity_history(client_id, group_id, profile_id, activity_type, detail, created_at)
  values (p_client_id, p_group_id, p_profile_id, p_activity_type, p_detail, p_created_at)
  on conflict (client_id) do nothing;
  insert into public.activities(group_id, profile_id, activity_type, detail, expires_at, updated_at)
  values (p_group_id, p_profile_id, p_activity_type, p_detail, p_created_at + interval '4 hours', p_created_at)
  on conflict (group_id, profile_id) do update set
    activity_type = excluded.activity_type, detail = excluded.detail,
    expires_at = excluded.expires_at, updated_at = excluded.updated_at
  where excluded.updated_at >= public.activities.updated_at;
end $$;

create or replace function public.notify_group_members()
returns trigger language plpgsql security definer set search_path = public as $$
declare notification_type text; notification_title text; notification_message text;
begin
  if tg_table_name = 'announcements' then
    notification_type := 'new_announcement'; notification_title := new.title; notification_message := new.body;
  elsif tg_table_name = 'emergency_alerts' then
    notification_type := 'emergency_alert'; notification_title := 'Emergency assistance requested'; notification_message := new.category;
  elsif tg_table_name = 'meetup_points' then
    notification_type := 'new_meetup'; notification_title := new.title; notification_message := coalesce(new.description, 'A new rendezvous point was created.');
  elsif tg_table_name = 'itinerary_events' then
    notification_type := 'itinerary_update'; notification_title := new.title; notification_message := coalesce(new.description, 'The mission itinerary was updated.');
  end if;
  insert into public.notifications(group_id, recipient_id, type, title, message, related_record_id)
  select new.group_id, gm.profile_id, notification_type, notification_title, notification_message, new.id
  from public.group_members gm
  where gm.group_id = new.group_id and gm.status = 'active';
  return new;
end $$;

create trigger announcement_notifications after insert on public.announcements
for each row execute function public.notify_group_members();
create trigger emergency_notifications after insert on public.emergency_alerts
for each row execute function public.notify_group_members();
create trigger meetup_notifications after insert on public.meetup_points
for each row execute function public.notify_group_members();
create trigger itinerary_notifications after insert on public.itinerary_events
for each row execute function public.notify_group_members();

alter table public.groups enable row level security;
alter table public.profiles enable row level security;
alter table public.group_members enable row level security;
alter table public.invitations enable row level security;
alter table public.locations enable row level security;
alter table public.location_history enable row level security;
alter table public.activities enable row level security;
alter table public.activity_history enable row level security;
alter table public.announcements enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.emergency_alerts enable row level security;
alter table public.meetup_points enable row level security;
alter table public.meetup_checkins enable row level security;
alter table public.itinerary_events enable row level security;
alter table public.polls enable row level security;
alter table public.poll_responses enable row level security;
alter table public.media enable row level security;
alter table public.documents enable row level security;
alter table public.expenses enable row level security;
alter table public.expense_participants enable row level security;
alter table public.side_quests enable row level security;
alter table public.quest_participants enable row level security;
alter table public.achievements enable row level security;
alter table public.user_achievements enable row level security;
alter table public.audit_logs enable row level security;

create policy "profile self read" on public.profiles for select using (id = auth.uid());
create policy "profile same group read" on public.profiles for select using (
  exists (select 1 from public.group_members mine join public.group_members theirs on mine.group_id = theirs.group_id
    where mine.profile_id = auth.uid() and mine.status = 'active' and theirs.profile_id = profiles.id and theirs.status = 'active')
);
create policy "profile self update" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());
create policy "members view own groups" on public.group_members for select using (
  profile_id = auth.uid() or public.is_group_member(group_id) or public.is_group_admin(group_id)
);
create policy "admin manages members" on public.group_members for all using (public.is_group_admin(group_id)) with check (public.is_group_admin(group_id));
create policy "members view group" on public.groups for select using (public.is_group_member(id) or public.is_group_admin(id));
create policy "admins update group" on public.groups for update using (public.is_group_admin(id)) with check (public.is_group_admin(id));
create policy "admins view invitations" on public.invitations for select using (public.is_group_admin(group_id));
create policy "admins manage invitations" on public.invitations for all using (public.is_group_admin(group_id)) with check (public.is_group_admin(group_id));

create policy "members view current or last known locations" on public.locations for select using (
  public.is_group_member(group_id)
);
create policy "members own location insert" on public.locations for insert with check (
  profile_id = auth.uid() and public.is_group_member(group_id)
);
create policy "members own location update" on public.locations for update using (
  profile_id = auth.uid() and public.is_group_member(group_id)
) with check (profile_id = auth.uid() and public.is_group_member(group_id));
create policy "members own history insert" on public.location_history for insert with check (
  profile_id = auth.uid() and public.is_group_member(group_id)
);
create policy "members own history read" on public.location_history for select using (
  profile_id = auth.uid() and public.is_group_member(group_id)
);

create policy "members view activities" on public.activities for select using (public.is_group_member(group_id));
create policy "members write own activity" on public.activities for all using (
  profile_id = auth.uid() and public.is_group_member(group_id)
) with check (profile_id = auth.uid() and public.is_group_member(group_id));
create policy "members view activity history" on public.activity_history for select using (public.is_group_member(group_id));
create policy "members insert own activity history" on public.activity_history for insert with check (
  profile_id = auth.uid() and public.is_group_member(group_id)
);

create policy "members view announcements" on public.announcements for select using (public.is_group_member(group_id));
create policy "admins manage announcements" on public.announcements for all using (public.is_group_admin(group_id)) with check (public.is_group_admin(group_id));
create policy "recipients view notifications" on public.notifications for select using (recipient_id = auth.uid());
create policy "recipients update notifications" on public.notifications for update using (recipient_id = auth.uid()) with check (recipient_id = auth.uid());
create policy "admins create notifications" on public.notifications for insert with check (public.is_group_admin(group_id));
create policy "users own notification preferences" on public.notification_preferences for all using (profile_id = auth.uid()) with check (profile_id = auth.uid() and public.is_group_member(group_id));
create policy "users own push subscriptions" on public.push_subscriptions for all using (profile_id = auth.uid()) with check (profile_id = auth.uid());

create policy "members view emergencies" on public.emergency_alerts for select using (public.is_group_member(group_id));
create policy "members create own emergencies" on public.emergency_alerts for insert with check (profile_id = auth.uid() and public.is_group_member(group_id));
create policy "admins manage emergencies" on public.emergency_alerts for update using (public.is_group_admin(group_id)) with check (public.is_group_admin(group_id));

create policy "members view meetups" on public.meetup_points for select using (public.is_group_member(group_id));
create policy "admins manage meetups" on public.meetup_points for all using (public.is_group_admin(group_id)) with check (public.is_group_admin(group_id));
create policy "members view meetup checkins" on public.meetup_checkins for select using (
  exists (select 1 from public.meetup_points m where m.id = meetup_id and public.is_group_member(m.group_id))
);
create policy "members own meetup checkin" on public.meetup_checkins for insert with check (
  profile_id = auth.uid() and exists (select 1 from public.meetup_points m where m.id = meetup_id and public.is_group_member(m.group_id))
);
create policy "members remove own meetup checkin" on public.meetup_checkins for delete using (profile_id = auth.uid());
create policy "members view itinerary" on public.itinerary_events for select using (public.is_group_member(group_id));
create policy "admins manage itinerary" on public.itinerary_events for all using (public.is_group_admin(group_id)) with check (public.is_group_admin(group_id));

create policy "members view polls" on public.polls for select using (public.is_group_member(group_id));
create policy "admins manage polls" on public.polls for all using (public.is_group_admin(group_id)) with check (public.is_group_admin(group_id));
create policy "members view poll responses" on public.poll_responses for select using (
  exists (select 1 from public.polls p where p.id = poll_id and public.is_group_member(p.group_id))
);
create policy "members own poll response" on public.poll_responses for all using (profile_id = auth.uid()) with check (profile_id = auth.uid());

create policy "members view media" on public.media for select using (public.is_group_member(group_id));
create policy "members upload media" on public.media for insert with check (uploaded_by = auth.uid() and public.is_group_member(group_id));
create policy "owners delete media" on public.media for delete using (uploaded_by = auth.uid() or public.is_group_admin(group_id));
create policy "members view documents" on public.documents for select using (public.is_group_member(group_id));
create policy "admins manage documents" on public.documents for all using (public.is_group_admin(group_id)) with check (public.is_group_admin(group_id));

create policy "members view expenses" on public.expenses for select using (public.is_group_member(group_id));
create policy "members create expenses" on public.expenses for insert with check (created_by = auth.uid() and public.is_group_member(group_id));
create policy "owners manage expenses" on public.expenses for update using (created_by = auth.uid() or public.is_group_admin(group_id));
create policy "members view expense participants" on public.expense_participants for select using (
  exists (select 1 from public.expenses e where e.id = expense_id and public.is_group_member(e.group_id))
);
create policy "expense owners manage participants" on public.expense_participants for all using (
  exists (select 1 from public.expenses e where e.id = expense_id and (e.created_by = auth.uid() or public.is_group_admin(e.group_id)))
) with check (
  exists (select 1 from public.expenses e where e.id = expense_id and (e.created_by = auth.uid() or public.is_group_admin(e.group_id)))
);

create policy "members view quests" on public.side_quests for select using (public.is_group_member(group_id));
create policy "admins manage quests" on public.side_quests for all using (public.is_group_admin(group_id)) with check (public.is_group_admin(group_id));
create policy "members view quest participants" on public.quest_participants for select using (
  exists (select 1 from public.side_quests q where q.id = quest_id and public.is_group_member(q.group_id))
);
create policy "members join quests" on public.quest_participants for insert with check (profile_id = auth.uid());
create policy "members view achievements" on public.achievements for select using (group_id is null or public.is_group_member(group_id));
create policy "admins manage achievements" on public.achievements for all using (group_id is not null and public.is_group_admin(group_id)) with check (group_id is not null and public.is_group_admin(group_id));
create policy "members view awarded achievements" on public.user_achievements for select using (
  profile_id = auth.uid() or exists (select 1 from public.group_members gm where gm.profile_id = user_achievements.profile_id and public.is_group_member(gm.group_id))
);
create policy "admins award achievements" on public.user_achievements for insert with check (
  exists (select 1 from public.achievements a where a.id = achievement_id and public.is_group_admin(a.group_id))
);
create policy "admins view audit logs" on public.audit_logs for select using (group_id is not null and public.is_group_admin(group_id));

insert into storage.buckets (id, name, public)
values ('profile-photos', 'profile-photos', false), ('group-media', 'group-media', false), ('group-documents', 'group-documents', false)
on conflict (id) do nothing;

create policy "users manage own profile photo" on storage.objects for all using (
  bucket_id = 'profile-photos' and (storage.foldername(name))[1] = auth.uid()::text
) with check (bucket_id = 'profile-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "group members read media" on storage.objects for select using (
  bucket_id in ('group-media', 'group-documents')
  and public.is_group_member(((storage.foldername(name))[1])::uuid)
);
create policy "group members upload media" on storage.objects for insert with check (
  bucket_id = 'group-media' and public.is_group_member(((storage.foldername(name))[1])::uuid)
);
create policy "group admins manage documents" on storage.objects for all using (
  bucket_id = 'group-documents' and public.is_group_admin(((storage.foldername(name))[1])::uuid)
) with check (
  bucket_id = 'group-documents' and public.is_group_admin(((storage.foldername(name))[1])::uuid)
);

alter publication supabase_realtime add table public.locations;
alter publication supabase_realtime add table public.activities;
alter publication supabase_realtime add table public.notifications;
alter publication supabase_realtime add table public.emergency_alerts;
