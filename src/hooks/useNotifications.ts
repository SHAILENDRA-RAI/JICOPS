import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  subscribeToNotifications,
  type AppNotification,
} from "../lib/supabase/api";

export function useNotifications() {
  const { user } = useAuth();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!user?.id) {
      setItems([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      setItems(await listNotifications(user.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Notifications are unavailable.");
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    let active = true;
    void refresh();
    if (!user?.id) return () => { active = false; };

    const channel = subscribeToNotifications(user.id, (notification) => {
      if (!active) return;
      setItems((current) => {
        const next = [notification, ...current.filter((item) => item.id !== notification.id)];
        return next.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, 50);
      });
    });

    return () => {
      active = false;
      void channel.unsubscribe();
    };
  }, [user?.id, refresh]);

  const markRead = useCallback(async (id: string) => {
    if (busyId || busy) return false;
    setBusyId(id);
    setActionError(null);
    try {
      await markNotificationRead(id);
      const readAt = new Date().toISOString();
      setItems((current) => current.map((item) => item.id === id ? { ...item, read_at: readAt } : item));
      return true;
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Notification could not be marked as read.");
      return false;
    } finally {
      setBusyId(null);
    }
  }, [busyId, busy]);

  const markAll = useCallback(async () => {
    if (!user?.id || busy || busyId) return false;
    setBusy(true);
    setActionError(null);
    try {
      await markAllNotificationsRead(user.id);
      const readAt = new Date().toISOString();
      setItems((current) => current.map((item) => ({ ...item, read_at: item.read_at || readAt })));
      return true;
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Notifications could not be marked as read.");
      return false;
    } finally {
      setBusy(false);
    }
  }, [user?.id, busy, busyId]);

  const unread = useMemo(() => items.filter((item) => !item.read_at).length, [items]);

  return { items, unread, loading, error, actionError, busy, busyId, refresh, markRead, markAll };
}
