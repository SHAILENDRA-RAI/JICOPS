-- JICOPS train-travel schema. Final-state schema for a fresh/dev database.
-- Phone match keys are SHA-256 hashes; raw phone numbers and PNRs are not stored.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists public.travel_members (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  member_name text not null,
  linked_profile_id uuid unique references public.profiles(id) on delete set null,
  linked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint travel_members_group_name_unique unique (group_id, member_name)
);

create table if not exists public.travel_journeys (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  journey_sequence smallint not null check (journey_sequence between 1 and 3),
  train_name text not null,
  train_number text not null,
  train_class text,
  source_station text not null,
  source_station_code text not null,
  destination_station text not null,
  destination_station_code text not null,
  journey_date date not null,
  departure_time time without time zone not null,
  arrival_time time without time zone not null,
  arrival_date date not null,
  created_at timestamptz not null default now(),
  constraint travel_journeys_group_sequence_unique unique (group_id, journey_sequence)
);

create table if not exists public.travel_allocations (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  travel_member_id uuid not null references public.travel_members(id) on delete cascade,
  journey_id uuid not null references public.travel_journeys(id) on delete cascade,
  coach_number text,
  seat_number text,
  berth_type text,
  train_class text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint travel_allocations_member_journey_unique unique (travel_member_id, journey_id)
);

create table if not exists private.travel_member_contact_keys (
  travel_member_id uuid primary key references public.travel_members(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  phone_sha256 text not null check (phone_sha256 ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  constraint travel_member_phone_hash_unique unique (group_id, phone_sha256)
);

alter table public.travel_members enable row level security;
alter table public.travel_journeys enable row level security;
alter table public.travel_allocations enable row level security;
alter table private.travel_member_contact_keys enable row level security;

revoke all on table private.travel_member_contact_keys from public, anon, authenticated;
revoke all on table public.travel_members, public.travel_journeys, public.travel_allocations from anon;
grant select, insert, update, delete on public.travel_members, public.travel_journeys, public.travel_allocations to authenticated;

create policy "travel members can read roster"
on public.travel_members for select to authenticated
using ((select public.is_group_member(group_id)));

create policy "travel admins manage roster"
on public.travel_members for all to authenticated
using ((select public.is_group_admin(group_id)))
with check ((select public.is_group_admin(group_id)));

create policy "travel members can read journeys"
on public.travel_journeys for select to authenticated
using ((select public.is_group_member(group_id)));

create policy "travel admins manage journeys"
on public.travel_journeys for all to authenticated
using ((select public.is_group_admin(group_id)))
with check ((select public.is_group_admin(group_id)));

create policy "travel members can read allocations"
on public.travel_allocations for select to authenticated
using ((select public.is_group_member(group_id)));

create policy "travel admins manage allocations"
on public.travel_allocations for all to authenticated
using ((select public.is_group_admin(group_id)))
with check ((select public.is_group_admin(group_id)));

create index if not exists travel_members_group_linked_idx
  on public.travel_members(group_id, linked_profile_id);
create index if not exists travel_allocations_member_idx
  on public.travel_allocations(travel_member_id);
create index if not exists travel_allocations_journey_idx
  on public.travel_allocations(journey_id);
create index if not exists travel_journeys_group_sequence_idx
  on public.travel_journeys(group_id, journey_sequence);

comment on table public.travel_members is
  'Preloaded JICOPS travel roster. linked_profile_id associates a roster entry with an existing Supabase profile.';
comment on table public.travel_journeys is
  'The three shared train journey segments for the JICOPS group.';
comment on table public.travel_allocations is
  'One member-specific coach/seat allocation per shared train journey. NULL allocation fields mean NOT AVAILABLE.';
comment on table private.travel_member_contact_keys is
  'Private phone SHA-256 keys used only by the one-time name+phone travel-profile linking function.';
