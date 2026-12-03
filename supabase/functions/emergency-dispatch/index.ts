import { createClient } from "jsr:@supabase/supabase-js@2.49.8";
import webpush from "npm:web-push@3.6.7";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: Record<string, unknown>, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json" },
});

const encoder = new TextEncoder();
const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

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

async function signedJwt(
  algorithm: "RS256" | "ES256",
  privateKey: string,
  header: Record<string, unknown>,
  claims: Record<string, unknown>,
) {
  const input = `${base64Url(JSON.stringify({ alg: algorithm, typ: "JWT", ...header }))}.${base64Url(JSON.stringify(claims))}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemBytes(privateKey),
    algorithm === "RS256"
      ? { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }
      : { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    algorithm === "RS256"
      ? "RSASSA-PKCS1-v1_5"
      : { name: "ECDSA", hash: "SHA-256" },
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
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!response.ok) throw new Error(`FCM OAuth failed (${response.status})`);
  const body = await response.json();
  fcmAccessToken = {
    value: body.access_token,
    expiresAt: Date.now() + Number(body.expires_in ?? 3600) * 1000,
  };
  return fcmAccessToken.value;
}

async function sendFcm(token: string, payload: Record<string, string>) {
  const projectId = Deno.env.get("FCM_PROJECT_ID");
  if (!projectId) throw new Error("FCM project is not configured");
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${await getFcmAccessToken()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      message: {
        token,
        notification: { title: payload.title, body: payload.message },
        data: payload,
        android: {
          priority: "high",
          notification: {
            channel_id: "jicops_emergencies_v2",
            sound: "jicops_sos_alarm",
            tag: `jicops-sos-${payload.alert_id}`,
            visibility: "public",
          },
        },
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
  const value = await signedJwt("ES256", privateKey, { kid: keyId }, {
    iss: teamId,
    iat: Math.floor(Date.now() / 1000),
  });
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
      "apns-priority": "10",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      aps: {
        alert: { title: payload.title, body: payload.message },
        sound: "default",
      },
      ...payload,
    }),
  });
  if (!response.ok) throw new Error(`APNs rejected notification (${response.status}): ${await response.text()}`);
}

async function authenticatedUser(request: Request) {
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return null;
  const client = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  });
  const { data, error } = await client.auth.getUser();
  if (error) return null;
  return data.user;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const user = await authenticatedUser(request);
    if (!user) return json({ error: "Unauthorised" }, 401);

    const body = await request.json().catch(() => ({}));
    const alertId = typeof body.alertId === "string" ? body.alertId : "";
    if (!alertId) return json({ error: "alertId is required" }, 400);

    const { data: alert, error: alertError } = await admin
      .from("emergency_alerts")
      .select("id,group_id,profile_id,category,detail,status,latitude,longitude")
      .eq("id", alertId)
      .maybeSingle();
    if (alertError || !alert) return json({ error: "SOS alert not found" }, 404);
    if (alert.profile_id !== user.id) return json({ error: "Only the SOS reporter can request its initial dispatch" }, 403);
    if (alert.status !== "active") return json({ error: "Only active SOS alerts can be dispatched" }, 409);

    const { data: callerMembership, error: membershipError } = await admin
      .from("group_members")
      .select("status")
      .eq("group_id", alert.group_id)
      .eq("profile_id", user.id)
      .maybeSingle();
    if (membershipError || callerMembership?.status !== "active") return json({ error: "Active group membership is required" }, 403);

    const { data: members, error: membersError } = await admin
      .from("group_members")
      .select("profile_id")
      .eq("group_id", alert.group_id)
      .eq("status", "active")
      .neq("profile_id", alert.profile_id);
    if (membersError) throw membersError;

    const recipientIds = [...new Set((members ?? []).map((row) => row.profile_id as string))];
    const { data: reporter } = await admin
      .from("profiles")
      .select("full_name")
      .eq("id", alert.profile_id)
      .maybeSingle();
    const reporterName = reporter?.full_name?.trim() || "A JICOPS crew member";
    const mapUrl = alert.latitude != null && alert.longitude != null
      ? `https://www.google.com/maps/search/?api=1&query=${alert.latitude},${alert.longitude}`
      : "";
    const detail = typeof alert.detail === "string" ? alert.detail.trim() : "";
    const payload: Record<string, string> = {
      id: `jicops-sos-${alert.id}`,
      alert_id: alert.id,
      group_id: alert.group_id,
      type: "emergency_alert",
      title: "JICOPS SOS · Emergency assistance requested",
      message: `${reporterName} · ${alert.category}${detail ? ` · ${detail.slice(0, 140)}` : ""}`,
      url: "/app/hq",
      ...(mapUrl ? { map_url: mapUrl } : {}),
    };

    const [{ data: subscriptions, error: webError }, { data: nativeTokens, error: nativeError }] = recipientIds.length
      ? await Promise.all([
        admin.from("push_subscriptions")
          .select("profile_id,endpoint,p256dh,auth_key")
          .in("profile_id", recipientIds),
        admin.from("native_push_tokens")
          .select("profile_id,provider,token,environment")
          .in("profile_id", recipientIds)
          .is("revoked_at", null),
      ])
      : [{ data: [], error: null }, { data: [], error: null }];

    if (webError) throw webError;
    if (nativeError) throw nativeError;

    const webPublic = Deno.env.get("VAPID_PUBLIC_KEY");
    const webPrivate = Deno.env.get("VAPID_PRIVATE_KEY");
    const webSubject = Deno.env.get("VAPID_SUBJECT");
    const webConfigured = Boolean(webPublic && webPrivate && webSubject);

    // Store factories rather than already-running promises so the unique
    // dispatch claim is committed before any external provider is contacted.
    const deliveries: Array<() => Promise<unknown>> = [];
    if ((subscriptions ?? []).length > 0) {
      if (webConfigured) {
        webpush.setVapidDetails(webSubject!, webPublic!, webPrivate!);
        for (const subscription of subscriptions ?? []) {
          deliveries.push(() => webpush.sendNotification({
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.p256dh, auth: subscription.auth_key },
          }, JSON.stringify(payload), { TTL: 3600, urgency: "high" }));
        }
      } else {
        deliveries.push(() => Promise.reject(new Error("VAPID push is not configured for registered web subscribers")));
      }
    }
    for (const token of nativeTokens ?? []) {
      deliveries.push(() => token.provider === "fcm"
        ? sendFcm(token.token, payload)
        : sendApns(token.token, token.environment, payload));
    }

    const { error: claimError } = await admin.from("emergency_push_dispatches").insert({
      alert_id: alert.id,
      group_id: alert.group_id,
      requested_by: user.id,
      status: deliveries.length > 0 ? "sending" : "no_endpoints",
      attempted: deliveries.length,
    });
    if (claimError?.code === "23505") {
      return json({ alreadyDispatched: true, attempted: 0, accepted: 0, failed: 0 });
    }
    if (claimError) throw claimError;

    if (deliveries.length === 0) {
      return json({
        attempted: 0,
        accepted: 0,
        failed: 0,
        recipients: recipientIds.length,
        note: "No registered push endpoints were available. Foreground JICOPS sessions can still receive the live Realtime SOS event.",
      }, 202);
    }

    const results = await Promise.allSettled(deliveries.map((deliver) => deliver()));
    const accepted = results.filter((result) => result.status === "fulfilled").length;
    const failed = results.length - accepted;
    const status = accepted === results.length ? "sent" : accepted > 0 ? "partial" : "failed";
    const failureMessages = results
      .filter((result): result is PromiseRejectedResult => result.status === "rejected")
      .slice(0, 3)
      .map((result) => result.reason instanceof Error ? result.reason.message : String(result.reason));

    await admin.from("emergency_push_dispatches").update({
      status,
      accepted,
      failed,
      last_error: failureMessages.join(" | ").slice(0, 900) || null,
      updated_at: new Date().toISOString(),
    }).eq("alert_id", alert.id);

    return json({
      attempted: deliveries.length,
      accepted,
      failed,
      recipients: recipientIds.length,
      note: "Accepted means the provider accepted the push request, not that a person heard or acknowledged it.",
    });
  } catch (reason) {
    console.error("JICOPS emergency push dispatch failed:", reason);
    return json({ error: reason instanceof Error ? reason.message : "Emergency push dispatch failed" }, 500);
  }
});
