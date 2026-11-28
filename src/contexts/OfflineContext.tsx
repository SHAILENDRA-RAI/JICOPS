import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from "react";
import { Network } from "@capacitor/network";
import { useAuth } from "./AuthContext";
import { offlineStore, initializeOfflineStore, createSyncOperation, type SyncOperationType } from "../lib/offline/store";
import { publishLocation, setLocationSharing, updateActivity } from "../lib/supabase/api";
import { supabase } from "../lib/supabase/client";

export type ConnectionMode = "online" | "offline" | "syncing";
type OfflineState = {
  mode: ConnectionMode;
  networkOnline: boolean;
  supabaseOnline: boolean;
  pendingCount: number;
  lastSync: string | null;
  queue: (type: SyncOperationType, payload: Record<string, unknown>, id?: string) => Promise<string>;
  syncNow: () => Promise<void>;
};
const OfflineContext = createContext<OfflineState | null>(null);

export function OfflineProvider({ children }: PropsWithChildren) {
  const { user, membership } = useAuth();
  const [networkOnline, setNetworkOnline] = useState(navigator.onLine);
  const [supabaseOnline, setSupabaseOnline] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const syncingRef = useRef(false);

  const refreshMeta = useCallback(async () => {
    await initializeOfflineStore();
    setPendingCount((await offlineStore.pending()).length);
    setLastSync(await offlineStore.getMeta("lastSync") ?? null);
  }, []);

  const syncNow = useCallback(async () => {
    if (!networkOnline || !user || !membership?.group_id || membership.status !== "active" || syncingRef.current) return;
    syncingRef.current = true; setSyncing(true);
    try {
      const operations = await offlineStore.pending();
      for (const operation of operations) {
        try {
          if (operation.type === "location_state") {
            await setLocationSharing(operation.groupId, operation.profileId, Boolean(operation.payload.enabled));
          } else if (operation.type === "location") {
            await publishLocation(operation.groupId, operation.profileId, Number(operation.payload.latitude), Number(operation.payload.longitude), Number(operation.payload.accuracyM), String(operation.payload.capturedAt), operation.id);
          } else if (operation.type === "activity") {
            await updateActivity(operation.groupId, operation.profileId, String(operation.payload.activityType), String(operation.payload.detail ?? ""), operation.id, operation.createdAt);
          } else if (operation.type === "checkin") {
            const { error } = await supabase.from("meetup_checkins").upsert({ meetup_id: operation.payload.meetupId, profile_id: operation.profileId, client_id: operation.id });
            if (error) throw error;
          } else if (operation.type === "emergency") {
            const { error } = await supabase.from("emergency_alerts").upsert({ ...operation.payload, group_id: operation.groupId, profile_id: operation.profileId, client_id: operation.id }, { onConflict: "client_id" });
            if (error) throw error;
          }
          await offlineStore.removeOperation(operation.id);
        } catch (reason) {
          const message = reason instanceof Error ? reason.message : "Synchronisation failed";
          await offlineStore.failOperation(operation.id, message);
          if (/fetch|network|offline|timeout/i.test(message)) { setSupabaseOnline(false); break; }
        }
      }
      const now = new Date().toISOString();
      await offlineStore.setMeta("lastSync", now);
      setLastSync(now); setSupabaseOnline(true);
    } finally {
      syncingRef.current = false; setSyncing(false);
      setPendingCount((await offlineStore.pending()).length);
    }
  }, [networkOnline, user, membership]);

  const queue = useCallback(async (type: SyncOperationType, payload: Record<string, unknown>, id?: string) => {
    if (!user || !membership?.group_id) throw new Error("An active group session is required.");
    await initializeOfflineStore();
    const operation = createSyncOperation(type, membership.group_id, user.id, payload, id);
    await offlineStore.enqueue(operation);
    setPendingCount((await offlineStore.pending()).length);
    if (networkOnline) queueMicrotask(() => void syncNow());
    return operation.id;
  }, [user, membership?.group_id, networkOnline, syncNow]);

  useEffect(() => {
    void refreshMeta();
    void Network.getStatus().then(({ connected }) => setNetworkOnline(connected));
    const listener = Network.addListener("networkStatusChange", ({ connected }) => setNetworkOnline(connected));
    const online = () => setNetworkOnline(true); const offline = () => setNetworkOnline(false);
    window.addEventListener("online", online); window.addEventListener("offline", offline);
    return () => { void listener.then((handle) => handle.remove()); window.removeEventListener("online", online); window.removeEventListener("offline", offline); };
  }, [refreshMeta]);

  useEffect(() => {
    if (!networkOnline || !user) { setSupabaseOnline(false); return; }
    const channel = supabase.channel(`connectivity:${user.id}`).subscribe((status) => {
      if (status === "SUBSCRIBED") { setSupabaseOnline(true); void syncNow(); }
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setSupabaseOnline(false);
    });
    const interval = window.setInterval(() => void syncNow(), 30_000);
    return () => { clearInterval(interval); void supabase.removeChannel(channel); };
  }, [networkOnline, user, syncNow]);

  const mode: ConnectionMode = syncing ? "syncing" : networkOnline && supabaseOnline ? "online" : "offline";
  const value = useMemo(() => ({ mode, networkOnline, supabaseOnline, pendingCount, lastSync, queue, syncNow }), [mode, networkOnline, supabaseOnline, pendingCount, lastSync, queue, syncNow]);
  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}

export function useOffline() {
  const context = useContext(OfflineContext);
  if (!context) throw new Error("useOffline must be used inside OfflineProvider");
  return context;
}
