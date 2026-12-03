-- JICOPS SOS push dispatch audit/idempotency.
-- Apply once in Supabase SQL Editor before deploying emergency-dispatch.
-- Only the Edge Function service-role client can access this table.

create table if not exists public.emergency_push_dispatches (
  alert_id uuid primary key references public.emergency_alerts(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  requested_by uuid references public.profiles(id) on delete set null,
  status text not null default 'sending'
    check (status in ('sending', 'sent', 'partial', 'no_endpoints', 'failed')),
  attempted integer not null default 0 check (attempted >= 0),
  accepted integer not null default 0 check (accepted >= 0),
  failed integer not null default 0 check (failed >= 0),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists emergency_push_dispatches_group_time_idx
  on public.emergency_push_dispatches(group_id, created_at desc);

alter table public.emergency_push_dispatches enable row level security;
revoke all on table public.emergency_push_dispatches from public, anon, authenticated;

comment on table public.emergency_push_dispatches is
  'Private idempotency and provider-result log for emergency push fan-out. The service-role Edge Function is the only intended reader/writer.';
grant all on table public.emergency_push_dispatches to service_role;
