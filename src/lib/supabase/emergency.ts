import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "./client";

export type EmergencyLocation = {
  latitude: number;
  longitude: number;
  capturedAt: string;
};

export type EmergencyStatus = "active" | "acknowledged" | "resolved";

export type EmergencyAlert = {
  id: string;
  group_id: string;
  profile_id: string;
  category: string;
  detail: string | null;
  status: EmergencyStatus;
  latitude: number | null;
  longitude: number | null;
  location_captured_at: string | null;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
  reporter: {
    full_name: string | null;
    phone: string | null;
    email: string | null;
  } | null;
};

/**
 * Submit the alert first. Push delivery is a separate best-effort operation:
 * a provider outage must never undo or hide a successfully saved SOS record.
 */
export async function createEmergencyAlert(
  groupId: string,
  profileId: string,
  category: string,
  detail: string,
  clientId: string,
  location?: EmergencyLocation,
) {
  const { data, error } = await supabase
    .from("emergency_alerts")
    .upsert({
      group_id: groupId,
      profile_id: profileId,
      category,
      detail: detail.trim() || null,
      client_id: clientId,
      latitude: location?.latitude ?? null,
      longitude: location?.longitude ?? null,
      location_captured_at: location?.capturedAt ?? null,
    }, { onConflict: "client_id" })
    .select("id")
    .single();

  if (error) throw error;

  const alertId = String(data.id);
  void dispatchEmergencyAlert(alertId).catch((reason) => {
    console.warn("JICOPS saved the SOS record, but push dispatch could not be started:", reason);
  });
  return alertId;
}

/** Calls the trusted Edge Function; it fans out to every other active member's registered devices. */
export async function dispatchEmergencyAlert(alertId: string) {
  const { data, error } = await supabase.functions.invoke("emergency-dispatch", {
    body: { alertId },
  });
  if (error) throw error;
  return data as { attempted: number; accepted: number; failed: number; alreadyDispatched?: boolean };
}

/** Load the group's SOS records and resolve reporter details under profile RLS. */
export async function listEmergencyAlerts(groupId: string): Promise<EmergencyAlert[]> {
  const { data: rows, error } = await supabase
    .from("emergency_alerts")
    .select("id,group_id,profile_id,category,detail,status,latitude,longitude,location_captured_at,acknowledged_by,acknowledged_at,resolved_by,resolved_at,created_at")
    .eq("group_id", groupId)
    .order("created_at", { ascending: false })
    .limit(150);

  if (error) throw error;
  const alerts = rows ?? [];
  if (!alerts.length) return [];

  const profileIds = [...new Set(alerts.map((row) => row.profile_id as string))];
  const { data: profiles, error: profileError } = await supabase
    .from("profiles")
    .select("id,full_name,phone,email")
    .in("id", profileIds);

  if (profileError) throw profileError;
  const profileById = new Map((profiles ?? []).map((profile) => [profile.id, profile]));

  return alerts.map((row) => ({
    ...(row as Omit<EmergencyAlert, "reporter">),
    status: row.status as EmergencyStatus,
    reporter: profileById.get(row.profile_id) ?? null,
  }));
}

/** Only admins can update these records; the existing database RLS policy enforces it. */
export async function updateEmergencyAlertStatus(
  groupId: string,
  alertId: string,
  userId: string,
  status: Exclude<EmergencyStatus, "active">,
): Promise<void> {
  const now = new Date().toISOString();
  const updates = status === "acknowledged"
    ? { status, acknowledged_by: userId, acknowledged_at: now }
    : { status, resolved_by: userId, resolved_at: now };

  const { data, error } = await supabase
    .from("emergency_alerts")
    .update(updates)
    .eq("id", alertId)
    .eq("group_id", groupId)
    .select("id")
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error("The alert was not updated. Check your admin access and refresh the inbox.");
}

/** Return the alerts already marked as seen by this authenticated profile. */
export async function listSeenEmergencyAlertIds(groupId: string, profileId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from("emergency_alert_views")
    .select("alert_id")
    .eq("group_id", groupId)
    .eq("profile_id", profileId);
  if (error) throw error;
  return (data ?? []).map((row) => String(row.alert_id));
}

/** Save a personal seen marker without changing the group-wide SOS status. */
export async function markEmergencyAlertSeen(groupId: string, alertId: string): Promise<void> {
  const { error } = await supabase.rpc("mark_emergency_alert_seen", {
    p_group_id: groupId,
    p_alert_id: alertId,
  });
  if (error) throw error;
}

function realtimeInstanceId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** Give each mounted SOS consumer a unique topic; never add listeners after subscribe(). */
export function subscribeToEmergencyAlerts(groupId: string, onChange: () => void): RealtimeChannel {
  const channel = supabase.channel(`jicops-emergencies:${groupId}:${realtimeInstanceId()}`);
  channel.on("postgres_changes", {
    event: "*",
    schema: "public",
    table: "emergency_alerts",
    filter: `group_id=eq.${groupId}`,
  }, onChange);
  return channel.subscribe((status) => {
    if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
      console.error("JICOPS emergency Realtime subscription failed:", status, `group=${groupId}`);
    }
  });
}

/** Fully unregister the channel from the Supabase client registry. */
export async function unsubscribeFromEmergencyAlerts(channel: RealtimeChannel): Promise<void> {
  try {
    const result = await supabase.removeChannel(channel);
    if (result !== "ok") console.warn("JICOPS emergency channel cleanup:", result);
  } catch (reason) {
    console.warn("JICOPS emergency channel cleanup failed:", reason);
  }
}
