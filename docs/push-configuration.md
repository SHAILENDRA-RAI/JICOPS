# JICOPS push configuration

## Implemented paths

- Web Push through the Service Worker and VAPID.
- Android token registration through Capacitor Push Notifications and FCM.
- iOS token registration through Capacitor Push Notifications and APNs.
- Supabase `native_push_tokens` ownership/RLS.
- Edge Function dispatch to Web Push, FCM HTTP v1, and APNs token authentication.
- Android emergency and mission notification channels.
- iOS Push Notifications entitlement and native registration callbacks.

Provider acceptance means submitted to the provider. It does not prove delivery or that a member read the notification.

## Web Push secrets

Configure as Supabase Edge Function secrets:

- `VAPID_PUBLIC_KEY`
- `VAPID_PRIVATE_KEY`
- `VAPID_SUBJECT`

Configure the public frontend value:

- `VITE_VAPID_PUBLIC_KEY`

## Firebase Cloud Messaging

Place `google-services.json` in `android/app/` outside source control.

Configure Edge Function secrets:

- `FCM_PROJECT_ID`
- `FCM_CLIENT_EMAIL`
- `FCM_PRIVATE_KEY`

The private key may contain escaped `\n`; the dispatcher normalizes it.

## Apple Push Notification service

Enable Push Notifications for bundle ID `in.jicops.app`, configure signing/provisioning, and set the correct release `aps-environment`.

Configure Edge Function secrets:

- `APNS_TEAM_ID`
- `APNS_KEY_ID`
- `APNS_PRIVATE_KEY`
- `APNS_BUNDLE_ID=in.jicops.app`

Development builds register tokens against the APNs sandbox; production builds use the production endpoint.

## Supabase deployment

Apply:

1. `202603010001_jicops_core.sql`
2. `202603010002_native_capabilities.sql`

Deploy `supabase/functions/server/index.tsx`. Configure a trusted database webhook or backend job to invoke notification dispatch after notification records are created. Do not expose service-role credentials to the application.

## Device tests

- Real Android with valid FCM credentials.
- Real iPhone with valid APNs entitlement/provisioning.
- Foreground, background, locked, terminated, and token-refresh scenarios.
- Emergency channel priority.
- Logout/token revocation.
- Invalid/expired token cleanup.
- Internet-loss behavior; cloud push cannot work offline.

Until these pass, native push is **REQUIRES EXTERNAL CONFIGURATION** and **NOT DEVICE-TESTED**.
