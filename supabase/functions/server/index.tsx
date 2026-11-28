import { Hono } from "npm:hono";
import { cors } from "npm:hono/cors";
import { logger } from "npm:hono/logger";
import { createClient } from "jsr:@supabase/supabase-js@2.49.8";
import webpush from "npm:web-push@3.6.7";
const app = new Hono();

// Enable logger
app.use('*', logger(console.log));

// Enable CORS for all routes and methods
app.use(
  "/*",
  cors({
    origin: "*",
    allowHeaders: ["Content-Type", "Authorization"],
    allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    exposeHeaders: ["Content-Length"],
    maxAge: 600,
  }),
);

// Health check endpoint
const serviceClient = () => createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

const encoder = new TextEncoder();
function base64Url(value: Uint8Array | string) {
  const bytes = typeof value === "string" ? encoder.encode(value) : value;
  let binary = "";
  bytes.forEach((byte) => binary += String.fromCharCode(byte));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function pemBytes(value: string) {
  const raw = value.replace(/\\n/g, "\n").replace(/-----[^-]+-----/g, "").replace(/\s/g, "");
  return Uint8Array.from(atob(raw), (character) => character.charCodeAt(0));
}

async function signedJwt(algorithm: "RS256" | "ES256", privateKey: string, header: Record<string, unknown>, claims: Record<string, unknown>) {
  const input = `${base64Url(JSON.stringify({ alg: algorithm, typ: "JWT", ...header }))}.${base64Url(JSON.stringify(claims))}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemBytes(privateKey),
    algorithm === "RS256" ? { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } : { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    algorithm === "RS256" ? "RSASSA-PKCS1-v1_5" : { name: "ECDSA", hash: "SHA-256" },
    key,
    encoder.encode(input),
  );
  return `${input}.${base64Url(new Uint8Array(signature))}`;
}

let fcmAccessToken: { value: string; expiresAt: number } | null = null;
async function getFcmAccessToken() {
  if (fcmAccessToken && fcmAccessToken.expiresAt > Date.now() + 60_000) return fcmAccessToken.value;
  const clientEmail = Deno.env.get("FCM_CLIENT_EMAIL");
  const privateKey = Deno.env.get("FCM_PRIVATE_KEY");
  if (!clientEmail || !privateKey) throw new Error("FCM service account is not configured");
  const now = Math.floor(Date.now() / 1000);
  const assertion = await signedJwt("RS256", privateKey, {}, {
    iss: clientEmail,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  });
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  if (!response.ok) throw new Error(`FCM OAuth failed (${response.status})`);
  const body = await response.json();
  fcmAccessToken = { value: body.access_token, expiresAt: Date.now() + Number(body.expires_in ?? 3600) * 1000 };
  return fcmAccessToken.value;
}

async function sendFcm(token: string, payload: Record<string, string>) {
  const projectId = Deno.env.get("FCM_PROJECT_ID");
  if (!projectId) throw new Error("FCM project is not configured");
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await getFcmAccessToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        token,
        notification: { title: payload.title, body: payload.message },
        data: payload,
        android: { priority: payload.type === "emergency_alert" ? "high" : "normal", notification: { channel_id: payload.type === "emergency_alert" ? "jicops_emergencies" : "jicops_mission" } },
      },
    }),
  });
  if (!response.ok) throw new Error(`FCM rejected notification (${response.status}): ${await response.text()}`);
}

let apnsJwt: { value: string; expiresAt: number } | null = null;
async function getApnsJwt() {
  if (apnsJwt && apnsJwt.expiresAt > Date.now() + 60_000) return apnsJwt.value;
  const teamId = Deno.env.get("APNS_TEAM_ID");
  const keyId = Deno.env.get("APNS_KEY_ID");
  const privateKey = Deno.env.get("APNS_PRIVATE_KEY");
  if (!teamId || !keyId || !privateKey) throw new Error("APNs signing key is not configured");
  const value = await signedJwt("ES256", privateKey, { kid: keyId }, { iss: teamId, iat: Math.floor(Date.now() / 1000) });
  apnsJwt = { value, expiresAt: Date.now() + 45 * 60_000 };
  return value;
}

async function sendApns(token: string, environment: string, payload: Record<string, string>) {
  const topic = Deno.env.get("APNS_BUNDLE_ID");
  if (!topic) throw new Error("APNs bundle ID is not configured");
  const host = environment === "development" ? "api.sandbox.push.apple.com" : "api.push.apple.com";
  const response = await fetch(`https://${host}/3/device/${token}`, {
    method: "POST",
    headers: {
      authorization: `bearer ${await getApnsJwt()}`,
      "apns-topic": topic,
      "apns-push-type": "alert",
      "apns-priority": payload.type === "emergency_alert" ? "10" : "5",
      "content-type": "application/json",
    },
    body: JSON.stringify({ aps: { alert: { title: payload.title, body: payload.message }, sound: payload.type === "emergency_alert" ? "default" : undefined }, ...payload }),
  });
  if (!response.ok) throw new Error(`APNs rejected notification (${response.status}): ${await response.text()}`);
}

async function authenticatedUser(authorization?: string) {
  if (!authorization?.startsWith("Bearer ")) return null;
  const client = serviceClient();
  const { data } = await client.auth.getUser(authorization.slice(7));
  return data.user;
}

app.get("/make-server-27611b83/health", (c) => {
  return c.json({
    status: "ok",
    push: {
      web: Boolean(Deno.env.get("VAPID_PUBLIC_KEY") && Deno.env.get("VAPID_PRIVATE_KEY") && Deno.env.get("VAPID_SUBJECT")),
      fcm: Boolean(Deno.env.get("FCM_PROJECT_ID") && Deno.env.get("FCM_CLIENT_EMAIL") && Deno.env.get("FCM_PRIVATE_KEY")),
      apns: Boolean(Deno.env.get("APNS_TEAM_ID") && Deno.env.get("APNS_KEY_ID") && Deno.env.get("APNS_PRIVATE_KEY") && Deno.env.get("APNS_BUNDLE_ID")),
    },
  });
});

app.post("/make-server-27611b83/notifications/dispatch", async (c) => {
  const user = await authenticatedUser(c.req.header("Authorization"));
  if (!user) return c.json({ error: "Unauthorised" }, 401);
  const { notificationId } = await c.req.json();
  if (!notificationId) return c.json({ error: "notificationId is required" }, 400);
  const client = serviceClient();
  const { data: notification, error } = await client.from("notifications").select("*").eq("id", notificationId).single();
  if (error || !notification) return c.json({ error: "Notification not found" }, 404);
  const { data: membership } = await client.from("group_members").select("role,status").eq("group_id", notification.group_id).eq("profile_id", user.id).maybeSingle();
  if (notification.recipient_id !== user.id && (!membership || membership.status !== "active" || !["admin", "super_admin"].includes(membership.role))) {
    return c.json({ error: "Forbidden" }, 403);
  }
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  const subject = Deno.env.get("VAPID_SUBJECT");
  const { data: subscriptions } = await client.from("push_subscriptions").select("*").eq("profile_id", notification.recipient_id);
  const { data: nativeTokens } = await client.from("native_push_tokens").select("*").eq("profile_id", notification.recipient_id).is("revoked_at", null);
  const payload = {
    id: notification.id,
    type: notification.type,
    title: notification.title,
    message: notification.message,
    url: "/app/hq",
  };
  const deliveries: Promise<unknown>[] = [];
  if (publicKey && privateKey && subject) {
    webpush.setVapidDetails(subject, publicKey, privateKey);
    deliveries.push(...(subscriptions ?? []).map((subscription) => webpush.sendNotification({
      endpoint: subscription.endpoint,
      keys: { p256dh: subscription.p256dh, auth: subscription.auth_key },
    }, JSON.stringify(payload))));
  }
  deliveries.push(...(nativeTokens ?? []).map((token) =>
    token.provider === "fcm" ? sendFcm(token.token, payload) : sendApns(token.token, token.environment, payload)
  ));
  if (!deliveries.length) return c.json({ error: "No configured push endpoint exists for this recipient" }, 503);
  const results = await Promise.allSettled(deliveries);
  return c.json({
    accepted: results.filter((result) => result.status === "fulfilled").length,
    attempted: results.length,
    failed: results.filter((result) => result.status === "rejected").length,
    note: "Accepted means submitted to a provider, not read by the device.",
  });
});

Deno.serve(app.fetch);
