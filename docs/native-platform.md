# JICOPS native platform handoff

JICOPS retains the React/Vite frontend and packages the same production bundle
with Capacitor. Native projects live in `android/` and `ios/`.

## Commands

- `pnpm native:sync` builds the web app and synchronises both native projects.
- `pnpm native:android` synchronises and opens Android Studio.
- `pnpm native:ios` synchronises and opens Xcode. This requires macOS.

## Implemented foundation

- Branded Android, iOS and PWA icons plus branded launch screens.
- iPhone safe-area and Android gesture-navigation spacing.
- Foreground location permission and watch adapters in
  `src/lib/platform/location.ts`.
- Native status bar, splash screen, deep-link and network-state initialisation.
- Push permission and registration entry point. Permission is never requested
  automatically.
- Camera/gallery profile-photo picker with explicit permission requests.
- `tel:` calling, WhatsApp and external Google Maps actions remain compatible
  with native WebViews.
- PWA manifest, install icons, application shortcuts and an offline shell cache.
- Custom links use `jicops://...`.

## External configuration still required

- Add Supabase environment details after the project is connected, then replace
  the mock `JicopsDataSource`.
- Configure Firebase Cloud Messaging for Android and APNs capabilities,
  certificates and provisioning in Xcode for iOS push delivery.
- Add the final production domain as an Android App Link and iOS Universal Link
  after DNS and association files exist.
- Add Mapbox access tokens and native SDK configuration when Mapbox is connected.
- Sign Android in Android Studio and iOS in Xcode with the organisation's
  developer accounts.
- Validate privacy declarations and store metadata before release.

## Location boundary

Only foreground location is prepared. No background-location permission,
background mode or persistent native service is declared. Background tracking
requires a separate product and privacy review, platform-specific implementation,
OS-compliant disclosure and explicit member consent. It must not be represented
as available until tested on physical devices.
