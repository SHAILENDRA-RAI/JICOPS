import { initializeOfflineStore, offlineStore } from "./store";

export const iitBombayCampusPack = {
  id: "iit-bombay-campus-v1",
  name: "IIT Bombay Campus",
  bounds: { north: 19.145, south: 19.118, east: 72.93, west: 72.895 },
  downloadedAt: "",
  renderer: "JICOPS local operational map",
  routes: [
    { id: "main-gate-auditorium", label: "Main Gate to Main Auditorium", distanceM: 1150 },
    { id: "hostel-main-gate", label: "Accommodation to Main Gate", distanceM: 1640 },
  ],
};

export async function downloadCampusMapPack() {
  await initializeOfflineStore();
  const pack = { ...iitBombayCampusPack, downloadedAt: new Date().toISOString() };
  await offlineStore.putCache("map-regions", pack.id, pack);
  if (typeof window !== "undefined" && "caches" in window) {
    const cache = await caches.open("jicops-campus-v1");
    await cache.addAll(["/", "/brand/jicops-official.png", "/icons/icon-192.png"]);
  }
  return pack;
}

export async function getCampusMapPack() {
  await initializeOfflineStore();
  return offlineStore.getCache<typeof iitBombayCampusPack>("map-regions", iitBombayCampusPack.id);
}
