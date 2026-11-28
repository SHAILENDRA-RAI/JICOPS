import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import { listNotifications, markAllNotificationsRead, markNotificationRead, subscribeToNotifications, type AppNotification } from "../lib/supabase/api";

export function useNotifications() {
  const { user } = useAuth();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    if (!user) return;
    try { setItems(await listNotifications(user.id)); setError(null); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Notifications unavailable."); }
  }, [user]);
  useEffect(() => {
    void refresh();
    if (!user) return;
    const channel = subscribeToNotifications(user.id, (notification) => setItems((current) => [notification, ...current]));
    return () => { void channel.unsubscribe(); };
  }, [user, refresh]);
  return {
    items, error,
    unread: useMemo(() => items.filter((item) => !item.read_at).length, [items]),
    markRead: async (id: string) => { await markNotificationRead(id); setItems((current) => current.map((item) => item.id === id ? { ...item, read_at: new Date().toISOString() } : item)); },
    markAll: async () => { if (!user) return; await markAllNotificationsRead(user.id); setItems((current) => current.map((item) => ({ ...item, read_at: item.read_at || new Date().toISOString() }))); },
  };
}
