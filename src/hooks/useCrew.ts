import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import { useOffline } from "../contexts/OfflineContext";
import { listCrew, subscribeToCrew } from "../lib/supabase/api";
import type { Member } from "../types";
import { initializeOfflineStore, offlineStore } from "../lib/offline/store";

const MAX_CACHED_LOCATION_AGE_MS = 24 * 60 * 60_000;
const MAX_ALLOWED_FUTURE_SKEW_MS = 2 * 60_000;

/**
 * Keep the offline directory useful while avoiding long-lived copies of phone,
 * email, social URLs, profile photos and biography text in browser storage.
 * Coordinates older than one day are removed from the offline map snapshot.
 */
function makeOfflineCrewSnapshot(members: Member[]): Member[] {
  const now = Date.now();

  return members.map((member): Member => {
    const capturedAt = member.capturedAt ? Date.parse(member.capturedAt) : Number.NaN;
    const locationAge = Number.isFinite(capturedAt) ? now - capturedAt : Number.POSITIVE_INFINITY;
    const coordinatesAreUsable =
      member.sharing !== "paused" &&
      typeof member.latitude === "number" &&
      Number.isFinite(member.latitude) &&
      member.latitude >= -90 && member.latitude <= 90 &&
      typeof member.longitude === "number" &&
      Number.isFinite(member.longitude) &&
      member.longitude >= -180 && member.longitude <= 180 &&
      locationAge >= -MAX_ALLOWED_FUTURE_SKEW_MS &&
      locationAge <= MAX_CACHED_LOCATION_AGE_MS;

    return {
      id: member.id,
      profileId: member.profileId,
      name: member.name,
      initials: member.initials,
      role: member.role,
      college: member.college,
      // Activity is a last-reported status while offline, never a live signal.
      activity: member.activity,
      activityDetail: member.activityDetail,
      sharing: member.sharing === "paused" ? "paused" : "stale",
      lastSeen: member.lastSeen,
      distance: "—",
      phone: "",
      photo: "",
      email: "",
      bio: "",
      instagramUrl: "",
      linkedinUrl: "",
      githubUrl: "",
      portfolioUrl: "",
      x: member.x,
      y: member.y,
      favorite: member.favorite,
      ...(coordinatesAreUsable ? {
        latitude: member.latitude,
        longitude: member.longitude,
        accuracyM: member.accuracyM,
        capturedAt: member.capturedAt,
        receivedAt: member.receivedAt,
        locationSource: "cached" as const,
      } : {
        locationSource: "none" as const,
      }),
    };
  });
}

export function useCrew() {
  const { membership } = useAuth();
  const { mode } = useOffline();
  const [crew, setCrew] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestVersion = useRef(0);
  const lastScope = useRef<string>("");

  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    const groupId = membership?.group_id;

    if (!groupId || membership?.status !== "active") {
      setCrew([]);
      setError(null);
      setLoading(false);
      return;
    }

    try {
      await initializeOfflineStore();
      if (mode === "offline") throw new Error("Offline");

      const fresh = await listCrew(groupId);
      if (version !== requestVersion.current) return;

      setCrew(fresh);
      // Cache persistence is best-effort: a local storage error must not turn a
      // successful cloud response into a failed directory refresh.
      try {
        await offlineStore.putCache("members", groupId, makeOfflineCrewSnapshot(fresh));
      } catch (cacheReason) {
        console.warn("JICOPS could not refresh the offline crew snapshot:", cacheReason);
      }
      if (version === requestVersion.current) setError(null);
    } catch (reason) {
      if (version !== requestVersion.current) return;
      try {
        const cached = await offlineStore.getCache<Member[]>("members", groupId);
        if (version !== requestVersion.current) return;

        if (cached) {
          const safeSnapshot = makeOfflineCrewSnapshot(cached.value);
          setCrew(safeSnapshot);
          // Rewrite old v1 cache entries as the smaller, privacy-limited format.
          try {
            await offlineStore.putCache("members", groupId, safeSnapshot);
          } catch (cacheWriteReason) {
            console.warn("JICOPS could not sanitise the stored crew snapshot:", cacheWriteReason);
          }
          setError(null);
        } else {
          setCrew([]);
          setError(reason instanceof Error && reason.message !== "Offline"
            ? reason.message
            : "No cached crew data is available yet. Connect once to prepare an offline snapshot.");
        }
      } catch (cacheReason) {
        if (version === requestVersion.current) {
          setError(cacheReason instanceof Error ? cacheReason.message : "The local crew snapshot could not be read.");
        }
      }
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [membership?.group_id, membership?.status, mode]);

  useEffect(() => {
    const nextScope = membership?.status === "active" && membership.group_id
      ? membership.group_id
      : "";
    if (lastScope.current !== nextScope) {
      // Never render another group's previous crew list while a new group is loading.
      lastScope.current = nextScope;
      setCrew([]);
      setError(null);
    }
    setLoading(true);
    void refresh();

    if (!membership?.group_id || membership.status !== "active") {
      return () => { requestVersion.current += 1; };
    }

    const channel = subscribeToCrew(membership.group_id, () => void refresh());
    return () => {
      requestVersion.current += 1;
      void channel.unsubscribe();
    };
  }, [membership?.group_id, membership?.status, refresh]);

  return { crew, loading, error, refresh };
}
