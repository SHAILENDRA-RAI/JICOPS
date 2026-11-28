-- Run only after the core migration and after the intended Mission Control user
-- has authenticated once. Replace the placeholder UUID with that auth.users id.
begin;

insert into public.groups (name, slug, description)
values ('JIC · IIT Bombay Mission', 'jic-iit-bombay', 'JICOPS founding mission group')
on conflict (slug) do update set name = excluded.name
returning id;

-- Replace both placeholders before running:
insert into public.group_members (group_id, profile_id, member_number, role, status, approved_by, approved_at)
select id, '00000000-0000-0000-0000-000000000000'::uuid, 1, 'super_admin', 'active',
       '00000000-0000-0000-0000-000000000000'::uuid, now()
from public.groups where slug = 'jic-iit-bombay'
on conflict (group_id, profile_id) do update
set role = 'super_admin', status = 'active', approved_at = now();

commit;
