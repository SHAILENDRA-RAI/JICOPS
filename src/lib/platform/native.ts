import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { Network } from "@capacitor/network";
import { PushNotifications } from "@capacitor/push-notifications";
import { SplashScreen } from "@capacitor/splash-screen";
import { StatusBar, Style } from "@capacitor/status-bar";

export const platform = {
  isNative: Capacitor.isNativePlatform(),
  name: Capacitor.getPlatform(),
};

export async function initializeNativePlatform() {
  if (!platform.isNative) return;
  await StatusBar.setStyle({ style: Style.Dark });
  if (platform.name === "android") await StatusBar.setBackgroundColor({ color: "#050505" });
  await App.addListener("appUrlOpen", ({ url }) => {
    const target = new URL(url);
    const path = target.pathname.startsWith("/app") ? target.pathname : `/app${target.pathname}`;
    window.history.pushState({}, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
    const path = typeof notification.data?.url === "string" && notification.data.url.startsWith("/app/")
      ? notification.data.url
      : "/app/hq";
    window.history.pushState({}, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await SplashScreen.hide();
}

export async function requestPushPermission() {
  if (!platform.isNative) {
    if (!("Notification" in window)) return "unsupported";
    return Notification.requestPermission();
  }
  const permission = await PushNotifications.requestPermissions();
  if (permission.receive === "granted") await PushNotifications.register();
  return permission.receive;
}

export async function getNetworkState() {
  return Network.getStatus();
}

export function observeNetwork(listener: (connected: boolean) => void) {
  return Network.addListener("networkStatusChange", ({ connected }) => listener(connected));
}
