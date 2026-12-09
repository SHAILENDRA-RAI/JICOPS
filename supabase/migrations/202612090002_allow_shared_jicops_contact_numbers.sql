-- JICOPS: contact numbers are profile contact details, not authentication IDs.
-- Different Google/email identities may belong to the same crew member and
-- therefore may legitimately share a phone number.
-- The phone hash in private.travel_member_contact_keys remains unique per
-- travel roster member and continues to control train-profile claiming.

alter table public.profiles
  drop constraint if exists profiles_phone_key;

comment on column public.profiles.phone is
  'Crew contact number. Not an authentication identifier; separate JICOPS accounts may share a number.';

create index if not exists profiles_phone_lookup_idx
  on public.profiles (phone)
  where phone is not null;
