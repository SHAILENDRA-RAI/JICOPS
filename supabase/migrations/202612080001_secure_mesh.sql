-- JICOPS application-level BLE mesh control plane.
-- Additive migration; existing native_capabilities tables are retained.
-- Apply with the Supabase SQL editor or `supabase db push` before deploying mesh-control.

create table if not exists public.mesh_registration_challenges (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null,
  group_id uuid not null references public.groups(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  platform public.device_platform not null check (platform in ('android','ios')),
  signing_public_key text not null,
  agreement_public_key text not null,
  challenge text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists mesh_registration_challenges_expiry_idx on public.mesh_registration_challenges(expires_at);
alter table public.mesh_registration_challenges enable row level security;
revoke all on table public.mesh_registration_challenges from public, anon, authenticated;
grant all on table public.mesh_registration_challenges to service_role;

create table if not exists public.mesh_key_epochs (
  group_id uuid not null references public.groups(id) on delete cascade,
  epoch integer not null check (epoch > 0),
  group_tag text not null,
  master_nonce text not null,
  encrypted_group_key text not null,
  activated_at timestamptz not null default now(),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (group_id, epoch),
  unique (group_id, group_tag)
);
alter table public.mesh_key_epochs enable row level security;
revoke all on table public.mesh_key_epochs from public, anon, authenticated;
grant all on table public.mesh_key_epochs to service_role;

create table if not exists public.device_mesh_keys (
  device_id uuid not null references public.devices(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  epoch integer not null,
  ephemeral_public_key text not null,
  nonce text not null,
  wrapped_group_key text not null,
  issued_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (device_id, epoch),
  foreign key (group_id, epoch) references public.mesh_key_epochs(group_id, epoch) on delete cascade
);
alter table public.device_mesh_keys enable row level security;
revoke all on table public.device_mesh_keys from public, anon, authenticated;
grant all on table public.device_mesh_keys to service_role;

create table if not exists public.mesh_events (
  group_id uuid not null references public.groups(id) on delete cascade,
  event_id uuid not null,
  source_device_id uuid not null references public.devices(id) on delete restrict,
  event_type text not null,
  encrypted_envelope jsonb not null,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  received_at timestamptz not null default now(),
  primary key (group_id, event_id),
  check (expires_at > created_at),
  check (expires_at <= created_at + interval '7 days')
);
create index if not exists mesh_events_group_received_idx on public.mesh_events(group_id, received_at desc);
create index if not exists mesh_events_expiry_idx on public.mesh_events(expires_at);
alter table public.mesh_events enable row level security;
revoke all on table public.mesh_events from public, anon, authenticated;
grant select on table public.mesh_events to authenticated;
grant insert, select, update, delete on table public.mesh_events to service_role;
create policy "active group members read encrypted mesh events" on public.mesh_events
for select to authenticated using (public.is_group_member(group_id));

alter table public.mesh_receipts add column if not exists signature text;
alter table public.mesh_receipts add column if not exists certificate text;

-- Clients cannot insert or update server-issued device credentials directly.
create or replace function public.jicops_guard_mesh_device_credentials()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    if tg_op = 'INSERT' and (new.signing_public_key is not null or new.agreement_public_key is not null or new.certificate is not null) then
      raise exception 'Mesh device credentials can only be provisioned by the mesh control service';
    end if;
    if tg_op = 'UPDATE' and (
      new.signing_public_key is distinct from old.signing_public_key or
      new.agreement_public_key is distinct from old.agreement_public_key or
      new.certificate is distinct from old.certificate or
      new.certificate_expires_at is distinct from old.certificate_expires_at
    ) then
      raise exception 'Mesh device credentials can only be changed by the mesh control service';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists jicops_guard_mesh_device_credentials on public.devices;
create trigger jicops_guard_mesh_device_credentials before insert or update on public.devices
for each row execute function public.jicops_guard_mesh_device_credentials();

create or replace function public.purge_jicops_expired_mesh_events()
returns integer language plpgsql security definer set search_path = public as $$
declare removed integer;
begin
  delete from public.mesh_events where expires_at <= now();
  get diagnostics removed = row_count;
  delete from public.mesh_registration_challenges where expires_at <= now() or consumed_at is not null;
  return removed;
end $$;
revoke all on function public.purge_jicops_expired_mesh_events() from public, anon, authenticated;
grant execute on function public.purge_jicops_expired_mesh_events() to service_role;

comment on table public.mesh_events is 'Opaque, end-to-end encrypted JICOPS mesh envelopes. The server never stores decrypted chat or SOS payloads.';
comment on table public.mesh_key_epochs is 'Group keys are encrypted at rest with JICOPS_MESH_MASTER_KEY; only service-role edge code can read them.';
comment on table public.device_mesh_keys is 'Per-device ECDH/HKDF wrapped copies of the current encrypted group key.';
