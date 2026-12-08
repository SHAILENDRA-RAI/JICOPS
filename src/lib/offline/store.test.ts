import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import {
  createSyncOperation,
  initializeOfflineStore,
  offlineStore,
  WebOfflineStore,
} from "./store";
import {
  getOfflineMapContext,
  prepareOfflineMapContext,
} from "./mapPack";
import type { Member } from "../../types";

const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

describe("offline operation persistence", () => {
  it("survives reopening, preserves idempotency and retains retry state", async () => {
    const first = new WebOfflineStore();
    await first.init();

    const location = createSyncOperation("location", "group-1", "member-1", {
      latitude: 19.13,
      longitude: 72.91,
      accuracyM: 8,
      capturedAt: new Date().toISOString(),
    }, unique("location"));
    const activity = createSyncOperation("activity", "group-1", "member-1", {
      activityType: "Exploring",
      detail: "Offline test",
    }, unique("activity"));
    const otherGroupLocation = createSyncOperation("location", "group-2", "member-1", {
      latitude: 19.14,
      longitude: 72.92,
      accuracyM: 12,
      capturedAt: new Date().toISOString(),
    }, unique("other-group-location"));

    await first.enqueue(location);
    await first.enqueue(activity);
    await first.enqueue(otherGroupLocation);
    await first.putCache("members", "group-1", [{ name: "Crew Member" }]);
    await first.setMeta("lastSync:test", "2026-12-08T10:42:00.000Z");
    await first.failOperation(location.id, "network unavailable", Date.now() + 5_000);

    // An OS/native sample may be drained more than once. Re-enqueueing the
    // same id must not reset attempts or its retry deadline.
    await first.enqueue(location);

    const reopened = new WebOfflineStore();
    await reopened.init();
    const queued = await reopened.pending();
    const savedLocation = queued.find((item) => item.id === location.id);

    expect(queued.map((item) => item.id)).toEqual(expect.arrayContaining([location.id, activity.id]));
    expect(savedLocation?.attempts).toBe(1);
    expect(savedLocation?.nextAttemptAt).toBeGreaterThan(Date.now());
    expect((await reopened.getCache<{ name: string }[]>("members", "group-1"))?.value[0].name).toBe("Crew Member");
    expect(await reopened.getMeta("lastSync:test")).toBe("2026-12-08T10:42:00.000Z");

    await reopened.removeOperations(["location"], "member-1", "group-1");
    const afterScopedRemoval = await reopened.pending();
    expect(afterScopedRemoval.some((item) => item.id === location.id)).toBe(false);
    expect(afterScopedRemoval.some((item) => item.id === otherGroupLocation.id)).toBe(true);
    await reopened.removeOperation(activity.id);
    await reopened.removeOperation(otherGroupLocation.id);
  });

  it("keeps queue records scoped to the profile and group supplied by the operation", async () => {
    await initializeOfflineStore();
    const profileA = unique("profile-a");
    const profileB = unique("profile-b");
    const groupA = unique("group-a");
    const operation = createSyncOperation("activity", groupA, profileA, {
      activityType: "Resting",
      detail: "",
    }, unique("scoped-op"));

    await offlineStore.enqueue(operation);
    const stored = (await offlineStore.pending()).find((item) => item.id === operation.id);
    expect(stored?.profileId).toBe(profileA);
    expect(stored?.groupId).toBe(groupA);
    expect(stored?.profileId).not.toBe(profileB);
    await offlineStore.removeOperation(operation.id);
  });

  it("prunes expired cached context without touching the pending queue", async () => {
    await initializeOfflineStore();
    const key = unique("ttl-cache");
    const operation = createSyncOperation("activity", unique("ttl-group"), unique("ttl-profile"), {
      activityType: "Exploring",
      detail: "",
    }, unique("ttl-operation"));

    await offlineStore.putCache("map-regions", key, { old: true });
    await offlineStore.enqueue(operation);
    await offlineStore.pruneExpiredCache(Date.now() + 31 * 24 * 60 * 60_000);

    expect(await offlineStore.getCache("map-regions", key)).toBeUndefined();
    expect((await offlineStore.pending()).some((item) => item.id === operation.id)).toBe(true);
    await offlineStore.removeOperation(operation.id);
  });

  it("prepares a group-scoped map context without claiming to download map tiles", async () => {
    await initializeOfflineStore();
    const groupId = unique("map-group");
    const member = {
      id: 1,
      profileId: unique("profile"),
      name: "Test Member",
      initials: "TM",
      role: "member",
      college: "JIC",
      activity: "Exploring",
      activityDetail: "",
      sharing: "stale" as const,
      lastSeen: "10:42",
      distance: "—",
      phone: "",
      photo: "",
      x: 20,
      y: 30,
      latitude: 19.13,
      longitude: 72.91,
      capturedAt: new Date().toISOString(),
    } as Member;

    await offlineStore.putCache("members", groupId, [member]);
    const prepared = await prepareOfflineMapContext(groupId);
    const saved = await getOfflineMapContext(groupId);

    expect(prepared.groupId).toBe(groupId);
    expect(prepared.authorisedCrewCount).toBe(1);
    expect(prepared.crewWithLastKnownCoordinates).toBe(1);
    expect(prepared.tilesDownloaded).toBe(false);
    expect(prepared.basemap).toBe("online-tiles-only");
    expect(saved?.value.id).toBe(prepared.id);
  });
});
