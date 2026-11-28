# Native background tracking

## Status

**IMPLEMENTED BUT NOT DEVICE-TESTED.** Android and iOS source is present, but this Linux workspace has no Java toolchain, Xcode/Swift toolchain, signing environment, or attached devices. The rollout gate is therefore off by default.

Set `VITE_ENABLE_NATIVE_BACKGROUND_LOCATION=true` only in a build intended for the physical test plan. This does not bypass operating-system permissions or user consent.

## Android

`JicopsTrackingService` is a location foreground service backed by `FusedLocationProviderClient`.

- A persistent notification is shown while active.
- Notification actions pause, resume, or stop tracking.
- Foreground and background permissions are requested progressively.
- Balanced, battery, and active profiles configure interval, displacement, and accuracy.
- Samples are written to `jicops_native.db` before the WebView is notified.
- The service uses `START_STICKY` only while explicit consent remains stored.
- Force-stop, permission revocation, or Stop & revoke prevents continued collection.

Required permissions are declared in `AndroidManifest.xml`: fine/coarse location, background location, foreground service, foreground-service location, and notifications.

## iOS

`JicopsLocationManager` uses Core Location with Always authorization, background updates, automatic pausing, the blue background indicator, and distance/accuracy profiles.

- Samples are written to `jicops-native.sqlite`.
- Pause/resume/stop are native operations.
- `UIBackgroundModes/location` and both location privacy descriptions are configured.
- iOS controls scheduling and may pause updates.
- Force-quitting the app prevents ordinary continuous tracking until it is reopened.

## Encryption, revocation and retention

Native location queue payloads are encrypted with AES-256-GCM. Android stores a non-exportable AES key in Android Keystore. iOS stores a device-only key in Keychain using `AfterFirstUnlockThisDeviceOnly`. SQLite retains only ciphertext plus non-location scheduling metadata. Stop & revoke deletes the queue and key.

Stop & revoke:

1. Stops the native service/manager.
2. Deletes undrained native samples.
3. Deletes unsent local `location` and `location_state` operations.
4. Queues one final sharing-disabled state for Supabase.

Native sample queues purge records older than 24 hours. The additive Supabase migration must be deployed before consent/device records can be used in production.

## Required physical tests

Do not enable the production rollout until:

- Locked Android tracking and persistent notification are verified.
- Locked iPhone permitted behavior and indicator are verified.
- Airplane-mode samples survive app restart.
- Reconnect uploads are idempotent and do not replace newer locations.
- Pause, Stop & revoke, logout, permission revocation, and force-stop behavior are verified.
- Extended battery/thermal behavior is measured.

BLE Mesh remains disabled; background-mode declarations prepare the iOS project but are not evidence of a working mesh transport.
