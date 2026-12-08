import {
  initializeOfflineStore,
  offlineStore,
  type CachedValue,
} from "./store";

export type OfflineMapContext = {
  id: string;
  groupId: string;
  preparedAt: string;
  crewSnapshotUpdatedAt: string | null;
  authorisedCrewCount: number;
  crewWithLastKnownCoordinates: number;
  basemap: "online-tiles-only";
  tilesDownloaded: false;
  note: string;
};

type CachedCrewMember = {
  latitude?: number;
  longitude?: number;
  sharing?: string;
  capturedAt?: string;
};

const SHELL_CACHE = "jicops-shell-v4";
const SHELL_ASSETS = [
  "/",
  "/manifest.webmanifest",
  "/brand/jicops-official.png",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
] as const;

async function warmSameOriginShell(): Promise<void> {
  if (typeof window === "undefined" || typeof caches === "undefined") return;

  try {
    const cache = await caches.open(SHELL_CACHE);
    await Promise.all(SHELL_ASSETS.map(async (path) => {
      try {
        const url = new URL(path, window.location.origin);
        if (url.origin !== window.location.origin) return;
        const response = await fetch(url.toString(), { credentials: "same-origin" });
        if (response.ok) await cache.put(url.toString(), response.clone());
      } catch {
        // One missing icon or a temporary offline fetch must not invalidate the
        // local crew snapshot or the rest of the prepared offline context.
      }
    }));
  } catch {
    // Cache Storage is optional in some embedded WebViews. The IndexedDB /
    // SQLite crew cache remains the durable offline reference in that case.
  }
}

/**
 * Prepare a group-scoped offline reference from the existing local crew cache.
 * This deliberately does not download street-map tiles.
 */
export async function prepareOfflineMapContext(
  groupId: string,
): Promise<OfflineMapContext> {
  if (!groupId.trim()) throw new Error("An active JICOPS group is required.");

  await initializeOfflineStore();
  const crewCache = await offlineStore.getCache<CachedCrewMember[]>("members", groupId);
  if (!crewCache || !Array.isArray(crewCache.value)) {
    throw new Error("No local crew snapshot is available yet. Open the Crew section while connected, then prepare the offline map context.");
  }

  const crew = crewCache.value;
  const locatedCrew = crew.filter((member) =>
    member.sharing !== "paused" &&
    typeof member.latitude === "number" &&
    Number.isFinite(member.latitude) &&
    member.latitude >= -90 && member.latitude <= 90 &&
    typeof member.longitude === "number" &&
    Number.isFinite(member.longitude) &&
    member.longitude >= -180 && member.longitude <= 180,
  );

  const pack: OfflineMapContext = {
    id: `offline-map-context:${groupId}`,
    groupId,
    preparedAt: new Date().toISOString(),
    crewSnapshotUpdatedAt: crewCache.updatedAt,
    authorisedCrewCount: crew.length,
    crewWithLastKnownCoordinates: locatedCrew.length,
    basemap: "online-tiles-only",
    tilesDownloaded: false,
    note: "Last-known crew context and the local app shell are cached. Street-map tiles are not downloaded; the road basemap needs an internet connection.",
  };

  await offlineStore.putCache("map-regions", groupId, pack);
  await warmSameOriginShell();
  return pack;
}

export async function getOfflineMapContext(
  groupId: string,
): Promise<CachedValue<OfflineMapContext> | undefined> {
  if (!groupId.trim()) return undefined;
  await initializeOfflineStore();
  return offlineStore.getCache<OfflineMapContext>("map-regions", groupId);
}
