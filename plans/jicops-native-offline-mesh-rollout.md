# JICOPS Native Offline, Background Tracking, Mesh, and Push Rollout Plan

## 1. Purpose and delivery policy

Extend the existing React 19 + Vite + TypeScript + Tailwind application without deleting or redesigning existing screens, branding, routes, Supabase integration, Capacitor projects, PWA support, or offline data layer.

This is a production-safe staged rollout. Native background tracking, BLE mesh, native push, and native Mapbox offline packs must remain unavailable to ordinary users until their implementation has passed the applicable physical-device gate. A screen, interface, successful web build, simulator result, or native project sync is not sufficient to call a native feature complete.

Every capability requires all applicable gates:

1. Build-time capability flag is enabled.
2. Group rollout setting permits the capability.
3. The signed-in member has active membership.
4. The member has explicitly opted in.
5. Required OS permissions are granted.
6. Native capability self-check passes.
7. The platform/device test gate has been recorded as passed.

Admins may enable a rollout for a group but may never enable location sharing, background tracking, mesh visibility, or Bluetooth for another member.

## 2. Repository facts established by audit

### Existing and retained

- React/Vite web application and premium JICOPS visual identity.
- Capacitor 8 Android and iOS projects.
- Supabase Auth/application API, migration, RLS, Realtime subscriptions, and Edge Function source.
- IndexedDB web storage and native SQLite adapter.
- Durable sync queue for location state, locations, activity, check-ins, and emergencies.
- Foreground geolocation.
- Cached crew/mission data and bundled operational IIT Bombay map descriptor.
- Web Push source and Service Worker handling.
- Native Push Notifications package registration surface.
- Existing screens, mock fallback, creator credits, assets, and routing.

### Not yet implemented

- Android foreground location service and background location permissions.
- iOS background location mode, Always authorization, and native Core Location manager.
- Native BLE advertising, scanning, GATT, direct exchange, or relay.
- Mesh persistence, cryptography, device certificates, key rotation, protocol, map source indicators, or delivery receipts.
- Native FCM/APNs token persistence and server dispatch.
- Native Mapbox SDK/offline tile regions.
- Full connection-state model and tracking/connectivity settings route.
- Physical-device tests.

### Current external blockers

- The migration has not been applied to Supabase from this workspace.
- Phone Auth/SMS, VAPID, FCM, APNs, Mapbox, Apple signing, and production deployment are not configured here.
- Linux cannot perform the final iOS/Xcode build.
- Android compilation previously lacked Java/JAVA_HOME.
- No physical devices are attached.
- The Git repository has no remote. Do not guess a GitHub repository.
- `utils/` and `supabase/functions/server/kv_store.tsx` are pre-existing untracked managed files and must not be modified or accidentally included.

## 3. Status vocabulary

Use only these release labels:

- **IMPLEMENTED AND TESTED**: source is complete and the stated automated or physical test actually passed.
- **IMPLEMENTED BUT NOT DEVICE-TESTED**: source is complete and local/static tests pass, but required physical-device tests have not run.
- **REQUIRES EXTERNAL CONFIGURATION**: code exists but credentials, provider setup, deployment, signing, or a database migration is missing.
- **NOT SUPPORTED BY CURRENT PLATFORM**: the OS/browser cannot provide the requested behavior reliably.

The UI must distinguish “available,” “enabled,” “active,” “suspended by OS,” “searching,” “connected,” and “unverified.” It must never translate a configured flag into a delivery claim.

## 4. Target architecture

### 4.1 Shared React layer

Add:

- `src/contexts/ConnectivityContext.tsx`: authoritative state machine.
- `src/contexts/TrackingContext.tsx`: consent, foreground/background state, adaptive profile, and latest sample.
- `src/contexts/MeshContext.tsx`: availability, consent, peers, queue, receipts, limitations, and native events.
- `src/lib/platform/jicops-native.ts`: typed Capacitor bridge.
- `src/lib/mesh/protocol.ts`: common envelope types, validation, TTL/hop rules, and canonical fixture generation.
- `src/lib/mesh/repository.ts`: durable mesh queue and received-location repository.
- `src/lib/sync/engine.ts`: extracted sync processor with retry/backoff and per-operation handlers.
- `src/screens/ConnectivitySettings.tsx`: dedicated settings screen.
- Focused hooks for background tracking, native push, mesh status, storage usage, and capability gates.

Keep the existing `OfflineProvider` public behavior while moving implementation into the unified state machine. Avoid a second competing network monitor.

### 4.2 Custom native Capacitor plugin

Create one local plugin named `JicopsNative` with identical TypeScript, Kotlin, and Swift contracts.

Methods:

- `getCapabilities()`
- `getTrackingStatus()`
- `requestTrackingPermissions({ background })`
- `startTracking(config)`
- `pauseTracking()`
- `resumeTracking()`
- `stopTracking({ revoke })`
- `drainLocationSamples({ limit })`
- `getMeshStatus()`
- `requestBluetoothPermissions()`
- `configureMesh(config)`
- `startMesh()`
- `stopMesh({ revokeLocation })`
- `drainMeshEvents({ limit })`
- `acknowledgeMeshMessage({ messageId })`
- `getNativePushToken()`
- `getDiagnostics()`

Events:

- `locationSample`
- `trackingStateChanged`
- `meshStateChanged`
- `meshPeerChanged`
- `meshEnvelopeReceived`
- `meshDeliveryChanged`
- `nativePushTokenChanged`

All methods return explicit support and limitation codes instead of silently succeeding.

### 4.3 Native persistence

The native service must not depend on a live WebView.

- Android: dedicated SQLite database managed from Kotlin, with indexed sample, mesh envelope, peer, receipt, and metadata tables.
- iOS: dedicated SQLite database using SQLite3 with the same logical schema.
- Encrypt sensitive payload columns with AES-256-GCM. Store the non-exportable wrapping key in Android Keystore / iOS Keychain.
- Existing Capacitor SQLite remains the React cache/sync store. The bridge drains native records into it transactionally and marks native rows transferred only after insertion succeeds.
- Store profile images in authenticated application storage/Cache Storage with group/profile keys and purge them on logout/account removal.
- Never place access tokens, group keys, precise coordinates, or private keys in preferences, plist, logs, notifications, BLE advertisements, or plain JSON files.

## 5. Database and backend changes

Create a new additive migration; do not rewrite the already-created core migration after it may have been reviewed.

### 5.1 Tables

Add:

- `devices`: device ID, owner, group, platform, signing public key, key-agreement public key, certificate, certificate expiry, push capability, last seen, revoked timestamp.
- `mesh_key_epochs`: group, epoch number, activation/expiry, server-encrypted key material metadata.
- `device_mesh_keys`: device, epoch, wrapped group key, issued/revoked timestamps.
- `mesh_receipts`: group, message ID, source device, reporting device, receipt state, timestamps, hop count; no precise payload.
- `native_push_tokens`: profile, device, provider (`fcm`/`apns`), token hash/secret token storage, environment, last seen, revoked timestamp.
- `capability_test_gates`: platform, capability, version/build, passed timestamp, evidence reference, revoked timestamp.
- `location_consents`: user/group/device, foreground/background/mesh grants, policy version, granted/revoked timestamps.

Extend or add:

- Location source metadata (`cloud`, `mesh`, `local`) in client caches. Do not let mesh relay directly impersonate the source member in existing self-only `sync_location`.
- A server RPC `sync_relayed_mesh_location` that accepts a signed envelope, verifies active membership/device certificate/signature/sequence/TTL, enforces sharing consent, and only updates current location if newer.
- Idempotent mesh emergency ingestion and acknowledgement RPCs.
- Device registration, revocation, and group key rotation Edge Function endpoints.
- Account removal RPC that revokes devices/tokens, removes memberships according to policy, and schedules personal-data deletion.

### 5.2 RLS and authorization

- Members manage only their own devices, consents, tokens, and raw location writes.
- Group members may read active device presence only as aggregated data needed by product UI; public keys/certificates are distributed through authenticated endpoints.
- Relayed writes are accepted only by a security-definer RPC after cryptographic validation; clients cannot insert a location on behalf of another user directly.
- Admins see health/receipt aggregates but cannot read private keys, group symmetric keys, hidden contact data, or override consent.
- Device and push revocation is available to the owning member.
- Key rotation is mandatory when a member/device is removed or compromised.
- Existing RLS is regression-tested, including the invariant that admins cannot enable another user’s sharing.

### 5.3 Retention

- Detailed local GPS samples: 24 hours after successful cloud sync; unsynced records remain until sync or explicit revocation/account deletion.
- Cloud location history: 24 hours, enforced by a scheduled Supabase job.
- Current last-known location: retained only under the existing sharing/privacy policy and always timestamped.
- Mesh location envelopes: 15-minute expiry.
- Emergency mesh envelopes: 24-hour expiry unless resolved sooner.
- Receipts/audit records: retain only non-location metadata for the documented operational period.
- Sharing OFF immediately stops collection and removes unsent self-location records from both sync and mesh queues. It creates a signed high-priority location-revocation/tombstone envelope. Peers purge older cached/relay entries from that source and sequence. Offline peers that never receive revocation can retain an already-received message only until its 15-minute TTL; document this unavoidable limit.

## 6. Secure BLE protocol

### 6.1 Protocol choice

Do not claim Bluetooth Mesh Profile compatibility. Implement a JICOPS application protocol over BLE advertising + GATT with store-and-forward relaying.

Use only platform cryptography:

- Device signing identity: ECDSA P-256/SHA-256 keypair in Android Keystore / iOS Secure Enclave or Keychain-backed key where Secure Enclave is unavailable.
- Key agreement for provisioning: ECDH P-256 + HKDF-SHA-256.
- Message payload encryption: AES-256-GCM with a random 96-bit nonce and group key epoch.
- Server-issued signed device membership certificate, short-lived and bound to device, profile, group, public keys, and expiry.
- Common canonical JSON UTF-8 serialization with strict key order defined in protocol fixtures. Avoid an unverified third-party mesh library.

Server provisioning:

1. Device creates non-exportable keys.
2. Authenticated active member registers public keys and proves possession using a server challenge.
3. Server signs a short-lived device certificate.
4. Server wraps the current group epoch key to the device’s key-agreement public key.
5. Device unwraps and stores the group key in platform secure storage.
6. Certificates expire after 24 hours; mesh reports “authorization expired” when they cannot refresh. This bounds but cannot eliminate offline revocation delay.

### 6.2 Advertisement and connection

- Advertise only the JICOPS service UUID, protocol version, capability bits, and a rotating non-identifying discovery token.
- Never advertise profile ID, group ID, coordinates, phone, email, or emergency text.
- Scan only for the JICOPS service.
- GATT handshake exchanges certificates, nonce challenges, protocol versions, and supported MTU before payload transfer.
- Reject invalid, expired, revoked-known, wrong-group, replayed, or incompatible peers.
- Fragment encrypted envelopes to the negotiated write length; include fragment index/count and checksum.
- Use bounded connection and retransmission timers.

### 6.3 Envelope

Authenticated header:

- protocol version
- unique message ID (UUIDv7/UUID)
- message type
- opaque group discriminator
- source device certificate fingerprint
- creation and expiry timestamps
- source sequence number
- hop count and maximum hops
- key epoch
- nonce
- ciphertext length/hash

Encrypted payload:

- source profile ID
- destination profile ID or group scope
- latitude/longitude/accuracy/capture timestamp when permitted
- emergency category/detail when applicable
- control/tombstone/ack fields

Signature covers the canonical header and ciphertext. The AES-GCM additional authenticated data is the canonical immutable header. Relays may increment hop count only in a separately signed relay receipt; they must not mutate the source-signed envelope.

### 6.4 Relay and delivery

- Default location max hops: 3.
- Emergency max hops: 6.
- Per-device LRU duplicate set plus durable message-ID uniqueness.
- Priority order: revocation/tombstone, SOS/ack, meetup emergency change, location, ordinary coordination.
- Queue bounds by bytes and count; evict expired lowest-priority entries first, never an unresolved emergency before ordinary data.
- Relay only messages with valid signature/certificate, current key epoch or allowed grace epoch, unexpired TTL, remaining hop budget, and no local duplicate.
- Batch inventory exchange using compact message-ID digests before transferring full envelopes.
- Delivery states mean exactly:
  - `QUEUED`: only local persistence confirmed.
  - `SENT_TO_NEARBY_DEVICE`: one authenticated peer accepted the envelope.
  - `RELAYED`: a signed relay receipt was observed.
  - `ACKNOWLEDGED`: intended member/admin sent a valid application acknowledgement.
  - `DELIVERY_NOT_CONFIRMED`: no valid acknowledgement before expiry/timeout.
- Never show “sent to all” unless individually authenticated acknowledgements exist for all intended recipients.

### 6.5 Battery profile

- Battery saver: 12-second scan window every 60 seconds; location 120 seconds / 100 metres while stationary.
- Balanced default: 15-second scan window every 45 seconds; location 30 seconds / 20 metres, relaxing to 90 seconds / 75 metres when stationary.
- Active emergency: aggressive scan/location only while SOS is active and the user-visible OS indicator/Android foreground notification is present.
- Batch advertisements and queue inventory. Back off after repeated empty scans or connection errors.
- Display activity level, not a battery-life estimate or guarantee.

## 7. Android implementation

Use Kotlin for the native plugin and services while retaining the generated Java `MainActivity` unless plugin registration requires a minimal change.

### 7.1 Background location

- Add Google Play Services Location dependency.
- Implement `JicopsTrackingService` using `FusedLocationProviderClient`.
- Use a location foreground service with `android:foregroundServiceType="location"`.
- Persistent, non-misleading notification with Pause, Resume, Stop, and Open JICOPS actions.
- `START_STICKY` recovery only while persisted explicit consent remains valid; never restart after force-stop or revocation.
- Queue every accepted sample natively before emitting/uploading.
- Adaptive priority/interval/displacement based on battery profile and motion.
- Record provider, accuracy, capture time, monotonic sequence, and mocked-location flag; reject invalid coordinates and configurable poor accuracy.
- Use WorkManager for bounded upload/retry work when allowed. The foreground service may upload through authenticated native sync; failure always leaves the sample queued.
- Store/refresh Supabase session material only in encrypted platform storage. On auth expiry, continue local recording only if consent remains valid, label cloud sync paused, and require app reauthentication before upload.

Permissions/configuration:

- `ACCESS_COARSE_LOCATION`
- `ACCESS_FINE_LOCATION`
- `ACCESS_BACKGROUND_LOCATION`
- `FOREGROUND_SERVICE`
- `FOREGROUND_SERVICE_LOCATION`
- `POST_NOTIFICATIONS`
- Bluetooth permissions described below
- `RECEIVE_BOOT_COMPLETED` only if an explicit “resume after device restart” option is later approved and platform policy permits; default is off.

Request permissions progressively while the activity is visible. Explain why background access and the persistent notification are required. Do not route users to settings until normal permission flow has been attempted.

### 7.2 Android BLE

- `BLUETOOTH_SCAN`, `BLUETOOTH_ADVERTISE`, and `BLUETOOTH_CONNECT` for Android 12+ with runtime prompts.
- Legacy Bluetooth/location declarations scoped by `maxSdkVersion` where required.
- `android:usesPermissionFlags="neverForLocation"` is not used if scan results are part of a location-bearing peer feature; document Play policy accurately.
- Implement BLE scanner, advertiser, GATT server, and GATT client inside a bounded foreground mesh service when mesh is actively enabled.
- Use a visible persistent notification whenever background mesh work is active.
- Feature-detect advertiser/peripheral support and report unsupported hardware.
- Stop scans, advertising, connections, and location envelope generation immediately on mesh disable or sharing revocation.

## 8. iOS implementation

### 8.1 Background location

- Add a Swift `JicopsNativePlugin` and `JicopsLocationManager`.
- Request When In Use first; request Always only after a separate explanation and explicit background toggle.
- Configure `CLLocationManager` with `allowsBackgroundLocationUpdates`, `showsBackgroundLocationIndicator`, `pausesLocationUpdatesAutomatically`, appropriate `activityType`, `distanceFilter`, and adaptive `desiredAccuracy`.
- Persist samples before notifying the WebView or attempting upload.
- Resume after temporary interruptions and report authorization/accuracy changes.
- Stop standard/significant-change monitoring immediately on OFF/revocation.
- Add `NSLocationAlwaysAndWhenInUseUsageDescription` and retain the current When In Use description.
- Add `UIBackgroundModes/location`.

Limitations shown in product/documentation:

- iOS controls scheduling and may pause updates.
- Force-quitting the app prevents ordinary continuous tracking until the user reopens it.
- Background execution is not an always-on service.
- No claim of an exact frequency while locked.

### 8.2 iOS BLE

- Use `CBCentralManager` and `CBPeripheralManager`.
- Add `NSBluetoothAlwaysUsageDescription`.
- Add `UIBackgroundModes/bluetooth-central` and `bluetooth-peripheral`.
- Restore state where iOS supports it.
- Account for background advertisement changes, coalesced scans, reduced discovery cadence, and OS suspension.
- Report “suspended by iOS” or “background availability limited,” never continuously connected, when activity cannot be confirmed.
- Test central/peripheral role combinations against Android. Use a deterministic handshake to avoid both peers waiting on the same role.

## 9. Unified connection state

Replace the three-value mode with orthogonal facts and one derived presentation state.

Facts:

- transport connectivity from Capacitor/browser
- verified backend health (short authenticated Supabase health/RPC with bounded timeout)
- Realtime channel health
- sync queue count and active sync
- foreground/background GPS state
- mesh support/permission/searching/peer count/last exchange/OS suspension
- native push registration

Derived states:

- `online`
- `internet_unavailable`
- `offline_gps_active`
- `mesh_searching`
- `mesh_connected`
- `offline_mesh_active`
- `syncing`
- `connection_restored`

Wi-Fi/cellular link alone is not “online.” Only successful backend health plus usable session qualifies. Realtime health is displayed separately.

Use exponential backoff with jitter for backend probes and queue retries. Preserve FIFO within an entity stream while allowing emergency priority. Prevent an old queued location or activity from replacing a newer state.

## 10. React UI changes

### 10.1 Tracking and connectivity settings

Add `/app/connectivity` and link it from My Identity → App preferences.

Sections:

- Location: sharing ON/OFF, foreground/background mode, pause/resume, update profile, battery saver, latest sample, permission state, 24-hour retention explanation.
- Mesh: enable/disable, Bluetooth permission, visibility, current OS support, searching/peers, last exchange, limitations, authorization expiry.
- Offline: map packs, cached datasets, pending sync, last successful sync, storage usage, clear cache without deleting unsynced data.
- Notifications: in-app, web/native push, emergencies, announcements, meetups, itinerary.
- Privacy: policy version, explicit explanations, device list/revoke, remove account.

Use a two-step consent sheet before background tracking or mesh. Sharing OFF is always one action and has priority over pending starts.

### 10.2 Map and member model

Extend `Member` with:

- location source (`cloud`, `mesh`, `cached`, `none`)
- captured timestamp
- received timestamp
- sequence
- hop count
- explicit freshness

Indicators:

- Green: recent verified cloud location.
- Purple: unexpired authenticated mesh location.
- Orange: stale cloud/mesh/cached location.
- Grey: unavailable, expired, or not sharing.

Member sheets show source, age, accuracy, and mesh hops. “Live” applies only within the configured freshness window and with active sharing. Existing CSS operational map remains the fallback. Remove “DEMO MAP” only when the data source is genuinely live; otherwise retain an accurate warning.

### 10.3 SOS

- Always persist SOS locally first.
- Attempt cloud and mesh paths independently.
- Display each path and its truthful delivery state.
- Keep emergency service advice.
- Allow signed acknowledgements and resolution.
- Turning off ordinary location sharing does not silently attach location to SOS; location inclusion remains a separate explicit choice.

### 10.4 Mission Control

Replace hard-coded health counts with real aggregates:

- online/backend-reachable
- offline/stale
- sharing
- mesh-seen
- nearby peers on the admin’s own device
- last synchronization
- pending local operations
- active emergencies and receipt states
- backend/Realtime/push health

The dashboard must label local-device observations versus group-wide cloud aggregates. It cannot imply a complete global mesh topology.

## 11. Offline synchronization

Expand operation types:

- native location sample
- consent/state/tombstone
- relayed mesh location
- mesh emergency
- mesh acknowledgement
- native push registration/revocation

Processing:

1. Drain native queues transactionally.
2. Purge revoked/expired self-location messages.
3. Verify session and backend health.
4. Upload own locations with existing idempotent RPC.
5. Upload verified relayed envelopes through server validation RPC.
6. Synchronize activity/check-ins/emergencies.
7. Refresh profiles and mission content.
8. Restore Realtime.
9. Refresh notification records.
10. Mark native records transferred only after cloud acknowledgement.

Use per-operation next-attempt timestamps, bounded exponential backoff, retry classification, and a dead-letter diagnostic state for non-retryable validation failures. Never drop an operation merely because one batch failed.

## 12. Mapbox and routing

### Native

- Add a custom native Mapbox bridge using the supported Android/iOS Mapbox Maps SDK offline region/tile-store APIs.
- Download an explicitly bounded IIT Bombay region with size estimate, Wi-Fi preference, progress, cancellation, version, and deletion.
- Render the native offline pack through a native map surface or a documented native map route while preserving JICOPS React overlays and controls.
- Cache only routes previously returned by Directions.
- Recalculate moving-target routes only when online Directions is available.

### Web/PWA

- Keep the bundled operational map and route descriptors offline.
- Do not bulk-cache Mapbox tiles in the Service Worker unless Mapbox’s SDK and licensing explicitly support that approach.
- Classify full PWA Mapbox offline packs as unsupported if provider/browser APIs do not allow them.

Required external configuration:

- `VITE_MAPBOX_ACCESS_TOKEN` for web where used.
- Native Mapbox download token/secret configuration through Android/iOS build settings, never committed.

## 13. Push notifications

### Web

- Retain Service Worker/Web Push.
- Harden dispatch authorization, remove invalid subscriptions after 404/410, and record attempted/delivered outcomes.
- Require VAPID public/private keys and subject.

### Android

- Configure FCM via `google-services.json` supplied outside source control.
- Register notification channels: emergencies (high importance), mission updates, meetups, general.
- Persist token to `native_push_tokens`, rotate on token refresh, and revoke on logout/device removal.

### iOS

- Enable Push Notifications entitlement and `remote-notification` background mode.
- Register APNs through Capacitor, persist environment-aware token, and handle token changes.
- APNs credentials and provisioning remain external.

### Server

- Extend Edge Function dispatch to Web Push, FCM HTTP v1, and APNs.
- Trigger dispatch from an authenticated backend workflow/database webhook, not an untrusted client.
- Notification records remain the source of truth.
- A provider acceptance response means “submitted to provider,” not “read by device.”
- Cloud push is unavailable without internet; mesh emergency status remains separate.

## 14. Security, privacy, and logout

- Versioned consent records and in-app privacy explanation precede native permission prompts.
- Logout stops native tracking and mesh, revokes local native push registration, removes session tokens/group keys/private cached records, and preserves only explicitly permitted unsynced emergency evidence after warning/choice.
- Account removal revokes all devices/tokens and initiates server-side deletion.
- Logs redact coordinates, tokens, keys, message bodies, certificates, phone, and email.
- Release builds disable WebView debugging and use platform transport security.
- Add dependency review, secret scan, Android Network Security Configuration, iOS ATS review, and backup exclusions for sensitive databases.
- Set `android:allowBackup="false"` or explicit encrypted backup exclusions for precise location/key stores.
- Existing SQLite configuration with encryption disabled must not be called secure storage; either enable supported encrypted mode with a secure secret or rely on encrypted payload columns and document database metadata exposure.
- Emergency and mesh protocol code receives a threat-model review before rollout.

## 15. Implementation sequence and gates

### Phase 0 — Baseline and documentation

- Preserve current assets/screens.
- Add capability/status registry, architecture document, permissions document, environment template, and release checklist.
- Add tests around existing RLS/sync assumptions.
- Gate: current tests and production build pass.

### Phase 1 — Supabase completion

- Add migration, device/consent/key/receipt/push models, RPCs, Edge Function endpoints, retention jobs, and RLS tests.
- Apply migration in the intended Supabase project and configure Phone Auth/SMS.
- Test with at least two real accounts.
- Until deployment: **REQUIRES EXTERNAL CONFIGURATION**.

### Phase 2 — Native bridge and secure persistence

- Add Android Kotlin/iOS Swift plugin, secure keys, native SQLite queues, event/drain APIs, and logout cleanup.
- Add unit/native tests.
- Gate: Android build/instrumentation and Xcode/XCTest both pass.

### Phase 3 — Background location

- Implement Android foreground service and iOS Core Location manager.
- Wire settings/consent and cloud queue.
- Gate: physical Tests 1–5, 11–14 applicable to tracking pass.
- Before gate: group rollout default false.

### Phase 4 — Offline sync and map

- Complete sync engine and native queue drain.
- Add Mapbox native offline region behind token/config gate.
- Gate: airplane-mode restart/reconnect tests and offline pack verification.

### Phase 5 — BLE discovery/direct exchange

- Implement secure provisioning, BLE discovery/GATT, encrypted direct message exchange, and protocol fixtures.
- Gate: two Android devices and Android-to-iPhone direct tests pass.

### Phase 6 — Multi-hop relay

- Add inventory, TTL, duplicate protection, hop receipts, queue bounds, and relay.
- Gate: at least three physical devices demonstrate one intermediary hop with measured duplicate rate.

### Phase 7 — Mesh emergencies

- Add emergency priority, acknowledgements, expiry, UI states, and cloud reconciliation.
- Gate: physical emergency tests pass without false global-delivery claims.

### Phase 8 — Native push

- Configure FCM/APNs/Web Push dispatch and token lifecycle.
- Gate: actual provider credentials and physical Android/iPhone delivery tests pass.

### Phase 9 — Controlled pilot

- Enable for a small test group only.
- Collect opt-in diagnostics without precise-coordinate logging.
- Run extended battery, reconnect, expiry, revocation, and 30-member simulation.
- Expand rollout only after review.

## 16. Verification plan

### Automated shared tests

- Protocol canonicalization and cross-language golden vectors.
- AES-GCM/ECDSA success and tamper rejection.
- Certificate expiry/wrong-group/replay rejection.
- Fragmentation/reassembly at multiple MTUs.
- Duplicate detection, hop limits, TTL, priority eviction, and acknowledgements.
- Revocation tombstone and queue purge.
- Location conflict ordering and idempotent sync.
- Backoff/retry/dead-letter behavior.
- Connection-state derivation.
- Retention purge.
- Settings and privacy controls.
- RLS tests for member/admin/removed member/device.

### Android tests

- Service lifecycle, notification actions, permission transitions, SQLite recovery, WorkManager retry, reboot/force-stop policy, BLE scanner/advertiser/GATT instrumentation, token/key storage, and logout cleanup.

### iOS tests

- Authorization transitions, background mode configuration, pause/resume/interruption callbacks, SQLite recovery, Core Bluetooth state restoration, suspended state reporting, APNs registration, and logout cleanup.

### Physical test matrix

Record device model, OS version, app build, permission state, battery mode, start/end battery, and actual versus expected result.

1. Two Android devices online: live GPS.
2. Android + iPhone online: cross-platform cloud location.
3. Internet disabled: local GPS queue.
4. Locked Android: foreground service and persistent notification.
5. Locked iPhone: permitted Core Location behavior and indicator.
6. Two Android devices offline: BLE discovery/direct exchange.
7. Android-to-iPhone offline: both central/peripheral combinations.
8. Three or more devices: one-hop relay and duplicate suppression.
9. Mesh loss/reconnect.
10. Mesh SOS and acknowledgement with truthful status.
11. Restore internet: idempotent synchronization and newer-wins ordering.
12. Sharing OFF: native collection, cloud sends, new mesh sends, and queued self-location forwarding stop; tombstone propagates.
13. Process/device restart: queues survive; consent policy is respected.
14. Extended tracking: battery, thermal, and data measurements.
15. 30-member simulation: latency, delivery rate, reconnect time, sync time, duplicates, queue growth, and CPU/memory.

Tests 6–10 and real battery results must be physical-device tests. Simulator/mocked-transport results are reported separately.

## 17. Build and operations documentation

Update/add:

- Root README with pnpm, Capacitor, Android Studio, Xcode, migration, and deploy instructions.
- `docs/native-permissions.md`.
- `docs/background-tracking.md`.
- `docs/mesh-protocol.md`.
- `docs/mesh-threat-model.md`.
- `docs/push-configuration.md`.
- `docs/offline-map.md`.
- `docs/device-test-plan.md`.
- `docs/release-capability-matrix.md`.
- `.env.example` with public variable names only.
- Android/iOS credential file placement and `.gitignore` rules.

External configuration list:

- Supabase migration deployment and Edge Function deployment.
- Phone Auth/SMS provider.
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `VITE_VAPID_PUBLIC_KEY`.
- Mesh certificate-authority signing key and pinned public key/build configuration.
- FCM service account / `google-services.json`.
- APNs key/team/bundle/provisioning.
- Mapbox web/native tokens.
- Android signing key and Play configuration.
- Apple Developer team, entitlements, provisioning, and Xcode.
- Vercel project/environment.
- Intended GitHub repository/remote.

## 18. Git and release handling

- Preserve unrelated user changes and generated managed files.
- Use small phase commits; do not mix migration, native service, BLE protocol, and UI into one unreviewable change.
- Do not commit credentials, provider files, signing keys, tokens, generated build outputs, or local databases.
- Do not push until the user identifies or creates the intended GitHub repository and authorizes the push.
- Each release artifact includes the capability matrix and exact tests run.

## 19. Known platform limitations to communicate

- Web/PWA cannot provide reliable locked-screen background GPS or BLE mesh.
- iOS may suspend BLE and background work; force-quit prevents ordinary continuous tracking.
- Android OEM battery controls can interrupt services despite correct implementation.
- Offline revocation cannot reach a disconnected peer immediately; short TTL and key rotation bound exposure.
- BLE range/topology changes continuously; multi-hop delivery is best-effort, not guaranteed.
- Cloud push requires internet.
- BLE mesh does not imply Bluetooth Mesh Profile compatibility.
- New route calculation is unavailable offline unless an offline routing engine is separately added.
- Full Mapbox offline regions are native/provider-dependent; the bundled operational map remains the cross-platform fallback.
- No battery-life guarantee is made.

## 20. Completion criteria

The directive is complete only when:

1. Supabase migrations/functions are deployed and RLS tests pass.
2. Android and iOS native builds pass in their supported toolchains.
3. Background tracking passes locked-device physical tests.
4. BLE direct and Android/iPhone tests pass.
5. Multi-hop and emergency tests pass on physical devices.
6. FCM/APNs/Web Push are configured and tested.
7. Revocation, logout, expiry, and retention are verified.
8. Offline sync and conflict ordering are verified.
9. Capability matrix labels are accurate.
10. The intended GitHub remote is supplied and the reviewed changes are pushed.

Until then, staged features remain gated and are reported as **IMPLEMENTED BUT NOT DEVICE-TESTED** or **REQUIRES EXTERNAL CONFIGURATION**, never as production-complete.
