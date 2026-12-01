import { supabase } from "./client";

export type EmergencyLocation = {
  latitude: number;
  longitude: number;
  capturedAt: string;
};

/**
 * Creates an idempotent emergency record. `client_id` is also used by the
 * offline queue, so a retry after a dropped connection will not create a
 * second alert when the database enforces the matching unique constraint.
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
  return String(data.id);
}
