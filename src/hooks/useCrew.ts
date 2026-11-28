import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import { listCrew, subscribeToCrew } from "../lib/supabase/api";
import type { Member } from "../types";
import { initializeOfflineStore, offlineStore } from "../lib/offline/store";
import { useOffline } from "../contexts/OfflineContext";

export function useCrew() {
  const { membership } = useAuth();
  const { mode } = useOffline();
  const [crew, setCrew] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    if (!membership?.group_id || membership.status !== "active") return;
    try {
      await initializeOfflineStore();
      if (mode === "offline") throw new Error("Offline");
      const fresh = await listCrew(membership.group_id);
      setCrew(fresh); await offlineStore.putCache("members", membership.group_id, fresh); setError(null);
    } catch (reason) {
      const cached = await offlineStore.getCache<Member[]>("members", membership.group_id);
      if (cached) {
        setCrew(cached.value.map((member) => ({
          ...member,
          sharing: member.sharing === "paused" ? "paused" : "stale",
          locationSource: member.latitude != null ? "cached" : "none",
          lastSeen: member.lastSeen || cached.updatedAt,
        })));
        setError(null);
      } else setError(reason instanceof Error && reason.message !== "Offline" ? reason.message : "No cached crew data is available yet.");
    }
    finally { setLoading(false); }
  }, [membership?.group_id, membership?.status, mode]);
  useEffect(() => {
    void refresh();
    if (!membership?.group_id || membership.status !== "active") return;
    const channel = subscribeToCrew(membership.group_id, () => void refresh());
    return () => { void channel.unsubscribe(); };
  }, [membership?.group_id, membership?.status, refresh]);
  return { crew, loading, error, refresh };
}
