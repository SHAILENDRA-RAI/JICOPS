import { supabase } from "./client";
import { platform } from "../platform/native";
import { PushNotifications } from "@capacitor/push-notifications";
import { initializeOfflineStore, offlineStore } from "../offline/store";

function fromBase64Url(value: string) {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const raw = atob((value + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

function isPushSupported() {
  return typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;
}

async function serviceWorkerRegistration() {
  if (!isPushSupported()) {
    throw new Error("Web push notifications are not supported in this browser.");
  }

  return await navigator.serviceWorker.getRegistration() ??
    await navigator.serviceWorker.register("/sw.js");
}

async function enableWebPush(profileId: string) {
  const publicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;
  if (!isPushSupported()) {
    throw new Error("Web push notifications are not supported in this browser.");
  }
  if (!publicKey) {
    throw new Error("Web Push is not configured. Add VITE_VAPID_PUBLIC_KEY and configure the server-side VAPID private key.");
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error("Notification permission was not granted.");
  }

  const registration = await serviceWorkerRegistration();
  let subscription = await registration.pushManager.getSubscription();
  let createdHere = false;

  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: fromBase64Url(publicKey),
    });
    createdHere = true;
  }

  const json = subscription.toJSON();
  const p256dh = json.keys?.p256dh;
  const authKey = json.keys?.auth;
  if (!json.endpoint || !p256dh || !authKey) {
    if (createdHere) await subscription.unsubscribe();
    throw new Error("The browser returned an incomplete push subscription.");
  }

  const { error } = await supabase.from("push_subscriptions").upsert({
    profile_id: profileId,
    endpoint: json.endpoint,
    p256dh,
    auth_key: authKey,
    user_agent: navigator.userAgent,
    updated_at: new Date().toISOString(),
  }, { onConflict: "endpoint" });

  if (error) {
    // Do not destroy a pre-existing subscription on a transient backend error.
    if (createdHere) await subscription.unsubscribe().catch(() => false);
    throw error;
  }
}

async function disableWebPush(profileId?: string) {
  if (!isPushSupported()) return;

  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return;

  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;

  const request = profileId
    ? supabase.from("push_subscriptions").delete().eq("endpoint", subscription.endpoint).eq("profile_id", profileId)
    : supabase.from("push_subscriptions").delete().eq("endpoint", subscription.endpoint);

  const { error } = await request;
  if (error) throw error;

  const unsubscribed = await subscription.unsubscribe();
  if (!unsubscribed) {
    throw new Error("The server subscription was removed, but this browser could not unsubscribe locally. Retry from this device.");
  }
}

async function nativeDeviceId() {
  await initializeOfflineStore();
  const existing = await offlineStore.getMeta("nativeDeviceId");
  if (existing) return existing;

  const id = crypto.randomUUID();
  await offlineStore.setMeta("nativeDeviceId", id);
  return id;
}

async function getNativeDeviceIdWithoutCreating() {
  await initializeOfflineStore();
  return offlineStore.getMeta("nativeDeviceId");
}

async function enableNativePush(profileId: string, groupId: string) {
  const permission = await PushNotifications.requestPermissions();
  if (permission.receive !== "granted") {
    throw new Error("Notification permission was not granted.");
  }

  const token = await new Promise<string>((resolve, reject) => {
    let tokenHandle: { remove: () => Promise<void> } | undefined;
    let errorHandle: { remove: () => Promise<void> } | undefined;
    let settled = false;

    const cleanup = () => {
      if (tokenHandle) void tokenHandle.remove();
      if (errorHandle) void errorHandle.remove();
    };

    const timeout = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("Native push registration timed out. Verify FCM/APNs configuration and the Android/iOS build."));
    }, 15_000);

    void (async () => {
      try {
        tokenHandle = await PushNotifications.addListener("registration", ({ value }) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          cleanup();
          resolve(value);
        });
        errorHandle = await PushNotifications.addListener("registrationError", (reason) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          cleanup();
          reject(new Error(`Native push registration failed: ${JSON.stringify(reason)}`));
        });
        await PushNotifications.register();
      } catch (reason) {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        cleanup();
        reject(reason instanceof Error ? reason : new Error("Native push registration failed."));
      }
    })();
  });

  const deviceId = await nativeDeviceId();
  const now = new Date().toISOString();
  const { error: deviceError } = await supabase.from("devices").upsert({
    id: deviceId,
    group_id: groupId,
    profile_id: profileId,
    platform: platform.name,
    label: `${platform.name} JICOPS device`,
    last_seen_at: now,
    revoked_at: null,
  }, { onConflict: "id" });
  if (deviceError) throw deviceError;

  const { error } = await supabase.from("native_push_tokens").upsert({
    profile_id: profileId,
    device_id: deviceId,
    provider: platform.name === "ios" ? "apns" : "fcm",
    token,
    environment: import.meta.env.DEV ? "development" : "production",
    last_seen_at: now,
    revoked_at: null,
  }, { onConflict: "provider,token_hash" });
  if (error) throw error;

  await offlineStore.setMeta("nativePushEnabled", "true");
}

async function disableNativePush() {
  const deviceId = await getNativeDeviceIdWithoutCreating();
  if (!deviceId) return;

  const { error } = await supabase.from("native_push_tokens")
    .update({ revoked_at: new Date().toISOString() })
    .eq("device_id", deviceId)
    .is("revoked_at", null);
  if (error) throw error;

  // Do not call removeAllListeners(): native.ts owns the app-wide notification
  // action listener used to route a tapped notification into JICOPS.
  await offlineStore.setMeta("nativePushEnabled", "false");
}

export async function getPushEnabled(profileId: string): Promise<boolean> {
  if (platform.isNative) {
    const permission = await PushNotifications.checkPermissions();
    if (permission.receive !== "granted") return false;
    const deviceId = await getNativeDeviceIdWithoutCreating();
    if (!deviceId) return false;

    const { data, error } = await supabase.from("native_push_tokens")
      .select("device_id")
      .eq("profile_id", profileId)
      .eq("device_id", deviceId)
      .is("revoked_at", null)
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return Boolean(data);
  }

  if (!isPushSupported() || Notification.permission !== "granted") return false;
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return false;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return false;

  const { data, error } = await supabase.from("push_subscriptions")
    .select("endpoint")
    .eq("profile_id", profileId)
    .eq("endpoint", subscription.endpoint)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function enablePush(profileId: string, groupId: string) {
  return platform.isNative
    ? enableNativePush(profileId, groupId)
    : enableWebPush(profileId);
}

export async function disablePush(profileId?: string) {
  return platform.isNative
    ? disableNativePush()
    : disableWebPush(profileId);
}
