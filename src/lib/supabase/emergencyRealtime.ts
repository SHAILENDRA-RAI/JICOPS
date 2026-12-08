import { supabase } from "./client";

/**
 * Creates a dedicated Realtime channel for one EmergencyInbox instance.
 *
 * Supabase caches channels by topic. Reusing the fixed topic
 * `jicops-emergencies:${groupId}` can return a channel that has already
 * subscribed, which makes a later `.on("postgres_changes", ...)` throw.
 * Every call below therefore gets a fresh topic.
 */
export function subscribeToEmergencyAlerts(
  groupId: string,
  onChange: () => void,
) {
  const instanceId =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

  const channel = supabase.channel(
    `jicops-emergencies:${groupId}:${instanceId}`,
  );

  // Register every database listener before starting the subscription.
  channel.on(
    "postgres_changes",
    {
      event: "*",
      schema: "public",
      table: "emergency_alerts",
      filter: `group_id=eq.${groupId}`,
    },
    onChange,
  );

  return channel.subscribe((status) => {
    if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
      console.error(
        "JICOPS emergency Realtime subscription failed:",
        status,
        `group=${groupId}`,
      );
    }
  });
}

/** Fully removes the channel when its React component unmounts. */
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
