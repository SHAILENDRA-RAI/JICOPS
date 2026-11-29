import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { Network } from "@capacitor/network";
import { PushNotifications } from "@capacitor/push-notifications";
import { SplashScreen } from "@capacitor/splash-screen";
import { StatusBar, Style } from "@capacitor/status-bar";
import { supabase } from "../supabase/client";

export const platform = {
  isNative: Capacitor.isNativePlatform(),
  name: Capacitor.getPlatform(),
};

async function handleAppUrl(url: string) {
  let target: URL;

  try {
    target = new URL(url);
  } catch {
    return;
  }

  if (
    target.protocol === "jicops:" &&
    target.hostname === "auth" &&
    target.pathname === "/callback"
  ) {
    const query = target.searchParams;
    const hash = new URLSearchParams(target.hash.replace(/^#/, ""));

    const code = query.get("code");
    const tokenHash = query.get("token_hash");
    const type = query.get("type");

    const accessToken =
      hash.get("access_token") ?? query.get("access_token");

    const refreshToken =
      hash.get("refresh_token") ?? query.get("refresh_token");

    let authError = query.get("error_description");

    if (!authError && code) {
      const { error } =
        await supabase.auth.exchangeCodeForSession(code);
      authError = error?.message ?? null;
    } else if (!authError && tokenHash && type) {
      const { error } = await supabase.auth.verifyOtp({
        token_hash: tokenHash,
        type: type as
          | "email"
          | "magiclink"
          | "recovery"
          | "invite"
          | "signup"
          | "email_change",
      });

      authError = error?.message ?? null;
    } else if (!authError && accessToken && refreshToken) {
      const { error } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });

      authError = error?.message ?? null;
    } else if (!authError) {
      authError = "Invalid or expired login link.";
    }

    if (authError) {
      console.error("JICOPS login failed:", authError);
      window.history.replaceState({}, "", "/login");
    } else {
      const destination =
        type === "recovery"
          ? "/login?mode=recovery"
          : "/app/hq";
      
      window.history.replaceState({}, "", destination);
    }
      

    window.dispatchEvent(new PopStateEvent("popstate"));
    return;
  }

  const path = target.pathname.startsWith("/app")
    ? target.pathname
    : `/app${target.pathname}`;

  window.history.pushState({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export async function initializeNativePlatform() {
  if (!platform.isNative) return;

  await StatusBar.setStyle({ style: Style.Dark });

  if (platform.name === "android") {
    await StatusBar.setBackgroundColor({ color: "#050505" });
  }

  await App.addListener("appUrlOpen", ({ url }) => {
    void handleAppUrl(url);
  });

  const launchUrl = await App.getLaunchUrl();

  if (launchUrl?.url) {
    await handleAppUrl(launchUrl.url);
  }

  await PushNotifications.addListener(
    "pushNotificationActionPerformed",
    ({ notification }) => {
      const path =
        typeof notification.data?.url === "string" &&
        notification.data.url.startsWith("/app/")
          ? notification.data.url
          : "/app/hq";

      window.history.pushState({}, "", path);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }
  );

  await SplashScreen.hide();
}

export async function requestPushPermission() {
  if (!platform.isNative) {
    if (!("Notification" in window)) return "unsupported";
    return Notification.requestPermission();
  }

  const permission = await PushNotifications.requestPermissions();

  if (permission.receive === "granted") {
    await PushNotifications.register();
  }

  return permission.receive;
}

export async function getNetworkState() {
  return Network.getStatus();
}

export function observeNetwork(
  listener: (connected: boolean) => void
) {
  return Network.addListener(
    "networkStatusChange",
    ({ connected }) => listener(connected)
  );
}
