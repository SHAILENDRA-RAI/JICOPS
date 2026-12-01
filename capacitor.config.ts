import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "in.jicops.app",
  appName: "JICOPS",
  webDir: "dist",
  backgroundColor: "#050505",
  server: { androidScheme: "https" },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1800,
      launchAutoHide: true,
      backgroundColor: "#050505",
      showSpinner: false,
      androidScaleType: "CENTER_INSIDE",
      splashFullScreen: true,
      splashImmersive: true,
    },
    StatusBar: {
      style: "DARK",
      backgroundColor: "#050505",
      overlaysWebView: true,
    },
    // Foreground SOS uses the in-app repeating alarm. Background Android and
    // iOS notifications still use their OS notification-channel sound.
    PushNotifications: {
      presentationOptions: ["badge", "alert"],
    },
    CapacitorSQLite: {
      iosDatabaseLocation: "Library/CapacitorDatabase",
      iosIsEncryption: false,
      androidIsEncryption: false,
    },
  },
};

export default config;
