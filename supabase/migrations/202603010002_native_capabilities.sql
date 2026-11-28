create type public.device_platform as enum ('android', 'ios', 'web');
create type public.push_provider as enum ('fcm', 'apns');

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  platform device_platform not null,
  label text,
  signing_public_key text,
  agreement_public_key text,
  certificate text,
  certificate_expires_at timestamptz,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (group_id, profile_id, id)
);

create table public.location_consents (
  group_id uuid not null references public.groups(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  device_id uuid not null references public.devices(id) on delete cascade,
  foreground_enabled boolean not null default false,
  background_enabled boolean not null default false,
  mesh_enabled boolean not null default false,
  policy_version text not null,
  granted_at timestamptz,
  revoked_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (group_id, profile_id, device_id)
);

create table public.native_push_tokens (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  device_id uuid not null references public.devices(id) on delete cascade,
  provider push_provider not null,
  token text not null,
  token_hash text generated always as (encode(digest(token, 'sha256'), 'hex')) stored,
  environment text not null default 'production' check (environment in ('development', 'production')),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (provider, token_hash)
);

create table public.mesh_receipts (
  id bigint generated always as identity primary key,
  group_id uuid not null references public.groups(id) on delete cascade,
  message_id uuid not null,
  source_device_id uuid not null references public.devices(id) on delete cascade,
  reporting_device_id uuid not null references public.devices(id) on delete cascade,
  state text not null check (state in ('sent_to_nearby', 'relayed', 'acknowledged', 'expired')),
  hop_count integer not null default 0 check (hop_count between 0 and 16),
  observed_at timestamptz not null default now(),
  unique (message_id, reporting_device_id, state)
);

create table public.capability_test_gates (
  id uuid primary key default gen_random_uuid(),
  platform device_platform not null,
  capability text not null,
  app_version text not null,
  evidence_reference text,
  passed_at timestamptz,
  revoked_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (platform, capability, app_version)
);

create index devices_member_active_idx on public.devices(group_id, profile_id) where revoked_at is null;
create index native_push_member_active_idx on public.native_push_tokens(profile_id) where revoked_at is null;
create index mesh_receipts_group_time_idx on public.mesh_receipts(group_id, observed_at desc);

create trigger devices_touch before update on public.devices for each row execute function public.touch_updated_at();
create trigger location_consents_touch before update on public.location_consents for each row execute function public.touch_updated_at();

alter table public.devices enable row level security;
alter table public.location_consents enable row level security;
alter table public.native_push_tokens enable row level security;
alter table public.mesh_receipts enable row level security;
alter table public.capability_test_gates enable row level security;

create policy "members manage own devices" on public.devices for all
using (profile_id = auth.uid() and public.is_group_member(group_id))
with check (profile_id = auth.uid() and public.is_group_member(group_id));

create policy "members manage own location consent" on public.location_consents for all
using (profile_id = auth.uid() and public.is_group_member(group_id))
with check (
  profile_id = auth.uid() and public.is_group_member(group_id)
  and exists (
    select 1 from public.devices d
    where d.id = location_consents.device_id
      and d.profile_id = auth.uid()
      and d.group_id = location_consents.group_id
  )
);

create policy "members manage own native push tokens" on public.native_push_tokens for all
using (profile_id = auth.uid())
with check (
  profile_id = auth.uid()
  and exists (select 1 from public.devices d where d.id = device_id and d.profile_id = auth.uid() and d.revoked_at is null)
);

create policy "members view group mesh receipts" on public.mesh_receipts for select
using (public.is_group_member(group_id));

create policy "admins view capability gates" on public.capability_test_gates for select
using (
  exists (
    select 1 from public.group_members gm
    where gm.profile_id = auth.uid() and gm.status = 'active' and gm.role in ('admin', 'super_admin')
  )
);

comment on table public.location_consents is 'Explicit per-device consent. Admins have no write policy and cannot enable tracking for members.';
comment on table public.mesh_receipts is 'Delivery metadata only; no coordinates or decrypted message body.';
