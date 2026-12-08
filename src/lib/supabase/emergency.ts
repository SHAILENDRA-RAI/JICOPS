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

/**
 * Subscribe to group emergency changes using a unique topic for each mounted
 * consumer. The HQ screen mounts SOSHistory while AppShell also mounts
 * SOSAlertRuntime, so a fixed topic would be reused by Supabase and a second
 * .on("postgres_changes", ...) call could happen after the first subscribe().
 */
export function subscribeToEmergencyAlerts(groupId: string, onChange: () => void) {
  const instanceId =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

  const channel = supabase.channel(`jicops-emergencies:${groupId}:${instanceId}`);

  // Register the database listener before subscribing to the channel.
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

/** Remove the channel from the Supabase client when its React consumer unmounts. */
export async function unsubscribeFromEmergencyAlerts(
  channel: ReturnType<typeof supabase.channel>,
): Promise<void> {
  try {
    const result = await supabase.removeChannel(channel);
    if (result !== "ok") {
      console.warn("JICOPS emergency Realtime channel cleanup:", result);
    }
  } catch (error) {
    console.warn("JICOPS emergency Realtime channel cleanup failed:", error);
  }
}
