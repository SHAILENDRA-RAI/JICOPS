# JICOPS Supabase handoff

The prototype currently uses `src/lib/data-source.ts` and `src/data/mock.ts`. Once a
Supabase project is connected, add a `SupabaseDataSource` implementation without
changing screen components.

## Authentication and membership

- Use Supabase Auth for invitation-only email/password sessions.
- A database trigger creates a minimal `profiles` row after signup.
- Access to group data requires an active `group_members` row.
- Roles are `super_admin`, `admin`, and `member`; role checks always happen in RLS,
  never from frontend claims alone.
- Invitations contain a one-time token hash, group, role, expiry, and accepted time.

## Schema domains

| Domain | Tables |
| --- | --- |
| Identity | `groups`, `profiles`, `group_members`, `invitations` |
| Presence | `locations`, `location_history`, `activities`, `activity_history` |
| Coordination | `announcements`, `notifications`, `meetup_points`, `meetup_checkins`, `itinerary_events` |
| Safety | `emergency_alerts`, `audit_logs` |
| Social | `polls`, `poll_responses`, `side_quests`, `quest_participants`, `achievements`, `user_achievements` |
| Files and money | `media`, `documents`, `expenses`, `expense_participants` |

Every group-owned table includes `group_id`, `created_at`, and `created_by`.
Mutable rows also include `updated_at`. Location rows include coordinates,
accuracy, capture time, sharing state, and an explicit stale time. Phone numbers
and contact visibility belong on `profiles`, not location records.

## RLS invariants

1. Authenticated users can read a group row only when they have active membership.
2. Members can update their own profile, activity, and location only.
3. A location is readable only by active members of the same group and only when
   its owner has sharing enabled. The last-known timestamp is always returned with it.
4. Contact fields are readable only when the profile's contact visibility allows it.
5. Admin policies may manage invitations, itinerary, announcements, and meetups,
   but may not enable or write another member's location sharing.
6. Emergency records are insertable by their owner and readable by authorised
   group members. Acknowledgement and resolution are audited.
7. Storage buckets use matching membership policies for media and documents.
8. Service-role credentials never ship to the browser.

## Realtime channels

- `group:{group_id}:locations` — current location row changes only.
- `group:{group_id}:activity` — activity, announcement, and check-in changes.
- `group:{group_id}:safety` — emergency alerts and acknowledgements.

Clients unsubscribe on sign-out or group change. GPS events are not added to the
social feed. Connection state must be visible and reconnect with bounded backoff.

## Foreground location adapter

The future browser adapter wraps `navigator.geolocation.watchPosition()`:

1. Explain the permission and ask the member to opt in.
2. Start a watcher only while sharing is enabled.
3. Reject low-quality readings using a configurable accuracy ceiling.
4. Send an update after a minimum distance or maximum elapsed interval.
5. Persist `captured_at` and `accuracy_m` with coordinates.
6. Stop the watcher immediately when sharing is paused or the session ends.
7. Mark data stale based on server time; never label cached coordinates as live.
8. Report permission denial, offline state, and reconnecting state separately.

Mobile browsers cannot guarantee tracking while closed or locked. The first release
must describe this as foreground tracking and must never imply otherwise.
