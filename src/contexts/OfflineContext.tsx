import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from "react";
import { Network } from "@capacitor/network";
import { useAuth } from "./AuthContext";
import { offlineStore, initializeOfflineStore, createSyncOperation, type SyncOperationType } from "../lib/offline/store";
import { publishLocation, setLocationSharing, updateActivity } from "../lib/supabase/api";
import { dispatchEmergencyAlert } from "../lib/supabase/emergency";
import { supabase } from "../lib/supabase/client";

export type ConnectionMode = "online" | "offline" | "syncing";
type OfflineState = {
  mode: ConnectionMode;
  networkOnline: boolean;
  supabaseOnline: boolean;
  pendingCount: number;
  lastSync: string | null;
  syncError: string | null;
  queue: (type: SyncOperationType, payload: Record<string, unknown>, id?: string) => Promise<string>;
  syncNow: () => Promise<void>;
};

const OfflineContext = createContext<OfflineState | null>(null);

function isTransientNetworkError(message: string) {
  return /failed to fetch|network|offline|timeout|connection|load failed|econnreset|err_network/i.test(message);
}

export function OfflineProvider({ children }: PropsWithChildren) {
  const { user, membership } = useAuth();
  const [networkOnline, setNetworkOnline] = useState(navigator.onLine);
  const [supabaseOnline, setSupabaseOnline] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const syncingRef = useRef(false);

  const refreshMeta = useCallback(async () => {
    await initializeOfflineStore();
    setPendingCount((await offlineStore.pending()).length);
    setLastSync(await offlineStore.getMeta("lastSuccessfulSync") ?? null);
  }, []);

  const syncNow = useCallback(async () => {
    if (!networkOnline || !user?.id || !membership?.group_id || membership.status !== "active" || syncingRef.current) return;

    syncingRef.current = true;
    setSyncing(true);
    setSyncError(null);
    let successfulCount = 0;
    let failedCount = 0;
    let firstFailure: string | null = null;
    let transientFailure = false;
    let serverResponded = false;

    try {
      await initializeOfflineStore();
      const operations = (await offlineStore.pending()).sort((a, b) => {
        const byTime = Date.parse(a.createdAt) - Date.parse(b.createdAt);
        if (byTime !== 0) return byTime;
        // When timestamps share a millisecond, enable-sharing must precede
        // the first GPS sample that depends on it.
        const priority = (type: SyncOperationType, payload: Record<string, unknown>) => type === "location_state" && payload.enabled === true ? -1 : 0;
        return priority(a.type, a.payload) - priority(b.type, b.payload);
      });

      for (const operation of operations) {
        try {
          if (operation.profileId !== user.id || operation.groupId !== membership.group_id) {
            // Preserve another account's pending data. It must never be replayed
            // under this session, but it must not be silently discarded either.
            failedCount += 1;
            firstFailure ??= "A queued item belongs to a different account or group. Sign in to its original account to sync it.";
            continue;
          }

          if (operation.type === "location_state") {
            await setLocationSharing(operation.groupId, operation.profileId, Boolean(operation.payload.enabled));
          } else if (operation.type === "location") {
            await publishLocation(
              operation.groupId,
              operation.profileId,
              Number(operation.payload.latitude),
              Number(operation.payload.longitude),
              Number(operation.payload.accuracyM),
              String(operation.payload.capturedAt),
              operation.id,
            );
          } else if (operation.type === "activity") {
            await updateActivity(
              operation.groupId,
              operation.profileId,
              String(operation.payload.activityType),
              String(operation.payload.detail ?? ""),
              operation.id,
              operation.createdAt,
            );
          } else if (operation.type === "checkin") {
            const { error } = await supabase.from("meetup_checkins").upsert({
              meetup_id: operation.payload.meetupId,
              profile_id: operation.profileId,
              client_id: operation.id,
            });
            if (error) throw error;
          } else if (operation.type === "emergency") {
            const { data: savedAlert, error } = await supabase
              .from("emergency_alerts")
              .upsert({
                ...operation.payload,
                group_id: operation.groupId,
                profile_id: operation.profileId,
                client_id: operation.id,
              }, { onConflict: "client_id" })
              .select("id")
              .single();
            if (error) throw error;

            // The SOS record is already safely saved. Push is best-effort and
            // idempotent; provider failure must not keep the local SOS queued.
            void dispatchEmergencyAlert(String(savedAlert.id)).catch((reason) => {
              console.warn("JICOPS saved the offline SOS, but push dispatch failed:", reason);
            });
          }

          await offlineStore.removeOperation(operation.id);
          successfulCount += 1;
          serverResponded = true;
        } catch (reason) {
          const message = reason instanceof Error ? reason.message : "Synchronisation failed.";
          await offlineStore.failOperation(operation.id, message);
          failedCount += 1;
          firstFailure ??= message;
          if (isTransientNetworkError(message)) {
            transientFailure = true;
            break;
          }
          serverResponded = true;
        }
      }

      if (transientFailure) {
        setSupabaseOnline(false);
      } else if (serverResponded) {
        // A non-network response (for example an RLS rejection) still proves
        // that the API responded, but the failed operation remains queued.
        setSupabaseOnline(true);
      }

      if (successfulCount > 0) {
        const now = new Date().toISOString();
        await offlineStore.setMeta("lastSuccessfulSync", now);
        setLastSync(now);
      }

      if (failedCount > 0) {
        setSyncError(`${failedCount} queued item${failedCount === 1 ? "" : "s"} could not be synced. ${firstFailure || "Check the connection and access policies."}`);
      }
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "The local sync queue could not be read.";
      setSyncError(message);
      if (isTransientNetworkError(message)) setSupabaseOnline(false);
      throw reason;
    } finally {
      syncingRef.current = false;
      setSyncing(false);
      try {
        setPendingCount((await offlineStore.pending()).length);
      } catch {
        setSyncError((current) => current || "Pending queue count could not be refreshed.");
      }
    }
  }, [networkOnline, user?.id, membership?.group_id, membership?.status]);

  const queue = useCallback(async (type: SyncOperationType, payload: Record<string, unknown>, id?: string) => {
    if (!user?.id || !membership?.group_id) {
      throw new Error("A signed-in group session is required to queue this operation.");
    }

    await initializeOfflineStore();
    const operation = createSyncOperation(type, membership.group_id, user.id, payload, id);
    await offlineStore.enqueue(operation);
    setPendingCount((await offlineStore.pending()).length);
    if (networkOnline) queueMicrotask(() => { void syncNow().catch(() => undefined); });
    return operation.id;
  }, [user?.id, membership?.group_id, networkOnline, syncNow]);

  useEffect(() => {
    void refreshMeta().catch((reason) => {
      setSyncError(reason instanceof Error ? reason.message : "Offline storage could not be initialised.");
    });

    void Network.getStatus().then(({ connected }) => setNetworkOnline(connected)).catch(() => undefined);
    const listener = Network.addListener("networkStatusChange", ({ connected }) => setNetworkOnline(connected));
    const online = () => setNetworkOnline(true);
    const offline = () => setNetworkOnline(false);
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);

    return () => {
      void listener.then((handle) => handle.remove());
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
    };
  }, [refreshMeta]);

  const userId = user?.id;
  useEffect(() => {
    if (!networkOnline || !userId) {
      setSupabaseOnline(false);
      return;
    }

    const channel = supabase.channel(`connectivity:${userId}`).subscribe((status) => {
      if (status === "SUBSCRIBED") {
        setSupabaseOnline(true);
        void syncNow().catch(() => undefined);
      }
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        setSupabaseOnline(false);
      }
    });

    const interval = window.setInterval(() => { void syncNow().catch(() => undefined); }, 30_000);
    return () => {
      clearInterval(interval);
      void supabase.removeChannel(channel);
    };
  }, [networkOnline, userId, syncNow]);

  const mode: ConnectionMode = syncing ? "syncing" : networkOnline && supabaseOnline ? "online" : "offline";
  const value = useMemo(() => ({
    mode,
    networkOnline,
    supabaseOnline,
    pendingCount,
    lastSync,
    syncError,
    queue,
    syncNow,
  }), [mode, networkOnline, supabaseOnline, pendingCount, lastSync, syncError, queue, syncNow]);

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}

export function useOffline() {
  const context = useContext(OfflineContext);
  if (!context) throw new Error("useOffline must be used inside OfflineProvider");
  return context;
}
