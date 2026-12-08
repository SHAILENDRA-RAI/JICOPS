import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import { Network } from "@capacitor/network";
import { useAuth } from "./AuthContext";
import {
  offlineStore,
  initializeOfflineStore,
  createSyncOperation,
  type SyncOperation,
  type SyncOperationType,
} from "../lib/offline/store";
import {
  belongsToSyncSession,
  computeNextRetryAt,
  getSyncErrorMessage,
  isOperationDue,
  isRetryableSyncError,
  MAX_SYNC_OPERATIONS_PER_RUN,
  orderSyncOperations,
  PERMANENT_RETRY_SENTINEL,
  syncStreamKey,
  validateSyncOperation,
} from "../lib/offline/sync-policy";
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
  /** force=true is used only by an explicit user retry; it ignores retry backoff. */
  syncNow: (force?: boolean) => Promise<void>;
};

const OfflineContext = createContext<OfflineState | null>(null);
const SYNC_INTERVAL_MS = 30_000;
const MAX_SYNC_PASSES = 3;

function lastSyncMetaKey(profileId: string, groupId: string) {
  return `lastSuccessfulSync:${profileId}:${groupId}`;
}

function inCurrentSession(operations: SyncOperation[], profileId?: string, groupId?: string) {
  if (!profileId || !groupId) return [];
  return operations.filter((operation) =>
    belongsToSyncSession(operation, { profileId, groupId }),
  );
}

export function OfflineProvider({ children }: PropsWithChildren) {
  const { user, membership } = useAuth();
  const profileId = user?.id;
  const groupId = membership?.group_id;
  const activeMembership = membership?.status === "active";

  const [networkOnline, setNetworkOnline] = useState(
    () => typeof navigator !== "undefined" && navigator.onLine,
  );
  const [supabaseOnline, setSupabaseOnline] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const syncingRef = useRef(false);
  const syncRequestedRef = useRef(false);
  const forceSyncRequestedRef = useRef(false);
  const syncNowRef = useRef<(force?: boolean) => Promise<void>>(async () => undefined);

  const refreshMeta = useCallback(async () => {
    await initializeOfflineStore();
    await offlineStore.pruneExpiredCache().catch(() => 0);
    const scoped = inCurrentSession(await offlineStore.pending(), profileId, groupId);
    setPendingCount(scoped.length);
    const metaKey = profileId && groupId ? lastSyncMetaKey(profileId, groupId) : null;
    setLastSync(metaKey ? (await offlineStore.getMeta(metaKey) ?? null) : null);
    const retainedError = scoped.find((operation) => operation.lastError)?.lastError ?? null;
    setSyncError(retainedError);
  }, [profileId, groupId]);

  const syncNow = useCallback(async (force = false) => {
    if (!networkOnline || !profileId || !groupId || !activeMembership) return;
    if (syncingRef.current) {
      syncRequestedRef.current = true;
      if (force) forceSyncRequestedRef.current = true;
      return;
    }

    syncingRef.current = true;
    setSyncing(true);
    setSyncError(null);

    let successfulCount = 0;
    let failedCount = 0;
    let firstFailure: string | null = null;
    let transientFailure = false;
    let serverResponded = false;
    let attemptedCount = 0;
    const attemptedIds = new Set<string>();

    try {
      await initializeOfflineStore();

      for (let pass = 0; pass < MAX_SYNC_PASSES && attemptedCount < MAX_SYNC_OPERATIONS_PER_RUN; pass += 1) {
        const operations = inCurrentSession(
          await offlineStore.pending(),
          profileId,
          groupId,
        ).sort(orderSyncOperations);

        if (!operations.length) break;
        const blockedStreams = new Set<string>();
        let attemptedThisPass = 0;

        for (const operation of operations) {
          const stream = syncStreamKey(operation);
          if (blockedStreams.has(stream)) continue;
          if (attemptedIds.has(operation.id)) {
            // A record can be retried only once per invocation, even when a
            // manual retry temporarily ignores its saved backoff deadline.
            blockedStreams.add(stream);
            continue;
          }

          const now = Date.now();
          if (!isOperationDue(operation, now, force)) {
            // A later event in the same stream must not overtake an older retry.
            blockedStreams.add(stream);
            continue;
          }

          if (attemptedCount >= MAX_SYNC_OPERATIONS_PER_RUN) break;
          attemptedCount += 1;
          attemptedThisPass += 1;
          attemptedIds.add(operation.id);

          const invalidReason = validateSyncOperation(operation);
          if (invalidReason) {
            const message = `Queued ${operation.type} update was not sent: ${invalidReason}`;
            await offlineStore.failOperation(
              operation.id,
              message,
              PERMANENT_RETRY_SENTINEL,
            );
            failedCount += 1;
            firstFailure ??= message;
            blockedStreams.add(stream);
            continue;
          }

          try {
            await sendQueuedOperation(operation);
            await offlineStore.removeOperation(operation.id);
            successfulCount += 1;
            serverResponded = true;
          } catch (reason) {
            const message = getSyncErrorMessage(reason);
            const retryable = isRetryableSyncError(reason);
            const nextAttemptAt = retryable
              ? computeNextRetryAt((operation.attempts ?? 0) + 1)
              : PERMANENT_RETRY_SENTINEL;

            await offlineStore.failOperation(operation.id, message, nextAttemptAt);
            failedCount += 1;
            firstFailure ??= message;

            if (retryable) {
              transientFailure = true;
              break;
            }

            // A permanent rejection is retained for an explicit retry, while
            // unrelated streams can still sync. Dependent events stay ordered.
            serverResponded = true;
            blockedStreams.add(stream);
          }
        }

        if (transientFailure || attemptedThisPass === 0) break;
      }

      if (transientFailure) {
        setSupabaseOnline(false);
      } else if (serverResponded) {
        // A server-side RLS/validation response still confirms backend reachability.
        setSupabaseOnline(true);
      }

      if (successfulCount > 0) {
        const timestamp = new Date().toISOString();
        await offlineStore.setMeta(lastSyncMetaKey(profileId, groupId), timestamp);
        setLastSync(timestamp);
      }

      const remaining = inCurrentSession(
        await offlineStore.pending(),
        profileId,
        groupId,
      );
      setPendingCount(remaining.length);

      if (failedCount > 0) {
        setSyncError(
          `${failedCount} queued item${failedCount === 1 ? "" : "s"} could not be synced. ${firstFailure ?? "Review the queued item and retry."}`,
        );
      } else {
        // Preserve a blocked error while its manual-retry record remains queued.
        setSyncError(remaining.find((operation) => operation.lastError)?.lastError ?? null);
      }
    } catch (reason) {
      const message = getSyncErrorMessage(reason);
      setSyncError(message);
      if (isRetryableSyncError(reason)) setSupabaseOnline(false);
      throw reason;
    } finally {
      syncingRef.current = false;
      setSyncing(false);

      try {
        const remaining = inCurrentSession(
          await offlineStore.pending(),
          profileId,
          groupId,
        );
        setPendingCount(remaining.length);
      } catch {
        // Keep the last known count if local storage is temporarily unavailable.
      }

      // Continue in bounded batches if a large offline queue remains. Delayed
      // retry records will stop naturally because their nextAttemptAt is future.
      if (attemptedCount >= MAX_SYNC_OPERATIONS_PER_RUN) {
        syncRequestedRef.current = true;
        if (force) forceSyncRequestedRef.current = true;
      }
      if (syncRequestedRef.current) {
        syncRequestedRef.current = false;
        const forceRequested = forceSyncRequestedRef.current;
        forceSyncRequestedRef.current = false;
        if (networkOnline) queueMicrotask(() => void syncNowRef.current(forceRequested).catch(() => undefined));
      }
    }
  }, [networkOnline, profileId, groupId, activeMembership]);

  // A ref avoids a circular callback initializer while still scheduling the
  // freshest callback after a bounded batch or an enqueue during active sync.
  syncNowRef.current = syncNow;

  const queue = useCallback(async (
    type: SyncOperationType,
    payload: Record<string, unknown>,
    id?: string,
  ) => {
    if (!profileId || !groupId || !activeMembership) {
      throw new Error("An active, signed-in JICOPS group session is required to queue this update.");
    }

    await initializeOfflineStore();
    const operation = createSyncOperation(type, groupId, profileId, payload, id);
    await offlineStore.enqueue(operation);
    const scoped = inCurrentSession(await offlineStore.pending(), profileId, groupId);
    setPendingCount(scoped.length);

    if (networkOnline) {
      if (syncingRef.current) syncRequestedRef.current = true;
      else queueMicrotask(() => void syncNow().catch(() => undefined));
    }
    return operation.id;
  }, [profileId, groupId, activeMembership, networkOnline, syncNow]);

  useEffect(() => {
    void refreshMeta().catch((reason) => {
      setSyncError(getSyncErrorMessage(reason));
    });
  }, [refreshMeta]);

  useEffect(() => {
    let disposed = false;
    let networkListener: { remove: () => Promise<void> } | undefined;

    void Network.getStatus()
      .then(({ connected }) => {
        if (!disposed) setNetworkOnline(connected);
      })
      .catch(() => undefined);

    void Network.addListener("networkStatusChange", ({ connected }) => {
      setNetworkOnline(connected);
    }).then((listener) => {
      if (disposed) void listener.remove();
      else networkListener = listener;
    }).catch(() => undefined);

    const online = () => setNetworkOnline(true);
    const offline = () => setNetworkOnline(false);
    if (typeof window !== "undefined") {
      window.addEventListener("online", online);
      window.addEventListener("offline", offline);
    }

    return () => {
      disposed = true;
      void networkListener?.remove();
      if (typeof window !== "undefined") {
        window.removeEventListener("online", online);
        window.removeEventListener("offline", offline);
      }
    };
  }, []);

  useEffect(() => {
    if (!networkOnline || !profileId) {
      setSupabaseOnline(false);
      return;
    }

    const channel = supabase.channel(`connectivity:${profileId}`).subscribe((status) => {
      if (status === "SUBSCRIBED") {
        setSupabaseOnline(true);
        void syncNow().catch(() => undefined);
      }
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        setSupabaseOnline(false);
      }
    });

    const interval = window.setInterval(() => {
      void syncNow().catch(() => undefined);
    }, SYNC_INTERVAL_MS);

    return () => {
      clearInterval(interval);
      void supabase.removeChannel(channel);
    };
  }, [networkOnline, profileId, syncNow]);

  const mode: ConnectionMode = syncing
    ? "syncing"
    : networkOnline && supabaseOnline
      ? "online"
      : "offline";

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

async function sendQueuedOperation(operation: SyncOperation): Promise<void> {
  if (operation.type === "location_state") {
    await setLocationSharing(
      operation.groupId,
      operation.profileId,
      Boolean(operation.payload.enabled),
    );
    return;
  }

  if (operation.type === "location") {
    await publishLocation(
      operation.groupId,
      operation.profileId,
      Number(operation.payload.latitude),
      Number(operation.payload.longitude),
      Number(operation.payload.accuracyM),
      String(operation.payload.capturedAt),
      operation.id,
    );
    return;
  }

  if (operation.type === "activity") {
    await updateActivity(
      operation.groupId,
      operation.profileId,
      String(operation.payload.activityType),
      String(operation.payload.detail ?? ""),
      operation.id,
      operation.createdAt,
    );
    return;
  }

  if (operation.type === "checkin") {
    const { error } = await supabase.from("meetup_checkins").upsert({
      meetup_id: operation.payload.meetupId,
      profile_id: operation.profileId,
      client_id: operation.id,
    }, {
      // The table's primary key is meetup_id + profile_id. Ignore an already
      // recorded check-in rather than failing on a second device or retry.
      onConflict: "meetup_id,profile_id",
      ignoreDuplicates: true,
    });
    if (error) throw error;
    return;
  }

  if (operation.type === "emergency") {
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

    // Saving the SOS is the durable operation. Push delivery is a separate,
    // idempotent best-effort dispatch and must not replay the SOS insert.
    void dispatchEmergencyAlert(String(savedAlert.id)).catch((reason) => {
      console.warn("JICOPS saved the queued SOS, but push dispatch failed:", reason);
    });
  }
}

export function useOffline() {
  const context = useContext(OfflineContext);
  if (!context) throw new Error("useOffline must be used inside OfflineProvider.");
  return context;
}
