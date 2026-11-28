-- Apply only after the new JICOPS frontend is deployed to production.
begin;

drop function if exists public.create_invitation(uuid, text, text, public.app_role);
drop function if exists public.redeem_invitation(text);
drop table if exists public.invitations cascade;
drop type if exists public.invitation_status;

commit;
