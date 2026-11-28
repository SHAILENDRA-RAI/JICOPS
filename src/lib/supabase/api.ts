export function subscribeToNotifications(
  userId: string,
  onInsert: (notification: AppNotification) => void
): RealtimeChannel {
  const channel = supabase
    .channel(`notifications:${userId}:${crypto.randomUUID()}`)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "notifications",
        filter: `recipient_id=eq.${userId}`,
      },
      (payload) => onInsert(payload.new as AppNotification)
    );

  return channel.subscribe();
}
