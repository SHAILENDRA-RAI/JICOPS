# JICOPS capability matrix

| Capability | Web/PWA | Android | iOS | Current classification |
| --- | --- | --- | --- | --- |
| Supabase Auth/RLS/Realtime source | Supported | Supported | Supported | Requires migration/Auth provider deployment |
| Foreground GPS | Browser permission | Native permission | Native permission | Implemented; web tests only |
| Locked-screen background GPS | Not reliable | Foreground service | Core Location | Implemented but not device-tested; rollout off |
| Offline queue | IndexedDB | SQLite | SQLite | Web tested; native not device-tested |
| Native queue encryption | N/A | AES-GCM + Keystore | AES-GCM + Keychain | Implemented but not native-compiled here |
| Operational offline campus map | Supported | Supported | Supported | Implemented and web tested |
| Native Mapbox tile pack | Not implemented | Requires Mapbox token/SDK | Requires Mapbox token/SDK | External configuration and implementation remaining |
| Mesh protocol validation | Shared core | Shared core | Shared core | Implemented and unit-tested |
| BLE discovery/GATT | Web unsupported | Not enabled | Not enabled | Native transport remaining |
| Multi-hop relay | Web unsupported | Not enabled | Not enabled | Physical transport/tests remaining |
| Web Push | Supported browsers | N/A | PWA support varies | Implemented; credentials/device testing required |
| Native push registration | N/A | FCM | APNs | Implemented; provider configuration/device tests required |
| Native push dispatch | N/A | FCM HTTP v1 | APNs | Implemented in Edge Function; not deployed/tested |

`VITE_ENABLE_NATIVE_BACKGROUND_LOCATION` and `VITE_ENABLE_MESH_BETA` default to false. Do not enable a capability based only on a successful JavaScript build or Capacitor sync.
