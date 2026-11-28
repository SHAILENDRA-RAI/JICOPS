import { supabase } from "./client";
import { platform } from "../platform/native";
import { PushNotifications } from "@capacitor/push-notifications";
import { initializeOfflineStore, offlineStore } from "../offline/store";

function fromBase64Url(value: string) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const raw = atob((value + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((char) => char.charCodeAt(0)));
}

async function enableWebPush(profileId: string) {
  const publicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;
  if (!publicKey) throw new Error("Web Push is not configured. Mission Control must add the public VAPID key.");
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("Push notifications are not supported on this device.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Notification permission was not granted.");
  const registration = await navigator.serviceWorker.getRegistration() || await navigator.serviceWorker.register("/sw.js");
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64Url(publicKey) });
  const json = subscription.toJSON();
  const { error } = await supabase.from("push_subscriptions").upsert({
    profile_id: profileId,
    endpoint: json.endpoint,
    p256dh: json.keys?.p256dh,
    auth_key: json.keys?.auth,
    user_agent: navigator.userAgent,
    updated_at: new Date().toISOString(),
  }, { onConflict: "endpoint" });
  if (error) throw error;
}

async function disableWebPush() {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;
  await supabase.from("push_subscriptions").delete().eq("endpoint", subscription.endpoint);
  await subscription.unsubscribe();
}

async function nativeDeviceId() {
  await initializeOfflineStore();
  const existing = await offlineStore.getMeta("nativeDeviceId");
  if (existing) return existing;
  const id = crypto.randomUUID();
  await offlineStore.setMeta("nativeDeviceId", id);
  return id;
}

async function enableNativePush(profileId: string, groupId: string) {
  const permission = await PushNotifications.requestPermissions();
  if (permission.receive !== "granted") throw new Error("Notification permission was not granted.");
  const token = await new Promise<string>((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error("Native push registration timed out. Verify FCM/APNs configuration.")), 15_000);
    let tokenHandle: { remove: () => Promise<void> } | undefined;
    let errorHandle: { remove: () => Promise<void> } | undefined;
    void PushNotifications.addListener("registration", ({ value }) => {
      clearTimeout(timeout); void tokenHandle?.remove(); void errorHandle?.remove(); resolve(value);
    }).then((handle) => { tokenHandle = handle; });
    void PushNotifications.addListener("registrationError", (reason) => {
      clearTimeout(timeout); void tokenHandle?.remove(); void errorHandle?.remove();
      reject(new Error(`Native push registration failed: ${JSON.stringify(reason)}`));
    }).then((handle) => { errorHandle = handle; });
    void PushNotifications.register();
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
  const deviceId = await nativeDeviceId();
  const { error } = await supabase.from("native_push_tokens").update({ revoked_at: new Date().toISOString() }).eq("device_id", deviceId);
  if (error) throw error;
  await PushNotifications.removeAllListeners();
  await offlineStore.setMeta("nativePushEnabled", "false");
}

export async function enablePush(profileId: string, groupId: string) {
  return platform.isNative ? enableNativePush(profileId, groupId) : enableWebPush(profileId);
}

export async function disablePush() {
  return platform.isNative ? disableNativePush() : disableWebPush();
}
