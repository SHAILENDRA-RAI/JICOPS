import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { createSyncOperation, WebOfflineStore } from "./store";
import { downloadCampusMapPack, getCampusMapPack } from "./mapPack";

describe("offline operation persistence", () => {
  it("survives a new repository instance and preserves multiple queued updates", async () => {
    const first = new WebOfflineStore();
    await first.init();
    const location = createSyncOperation("location", "group-1", "member-1", { latitude: 19.13, longitude: 72.91, accuracyM: 8 });
    const activity = createSyncOperation("activity", "group-1", "member-1", { activityType: "Exploring" });
    await first.enqueue(location);
    await first.enqueue(activity);
    await first.putCache("members", "group-1", [{ name: "Krishna" }]);
    await first.setMeta("lastSync", "2026-03-01T10:42:00.000Z");

    const reopened = new WebOfflineStore();
    await reopened.init();
    const queued = await reopened.pending();
    expect(queued.map((item) => item.id)).toEqual(expect.arrayContaining([location.id, activity.id]));
    expect((await reopened.getCache<{ name: string }[]>("members", "group-1"))?.value[0].name).toBe("Krishna");
    expect(await reopened.getMeta("lastSync")).toBe("2026-03-01T10:42:00.000Z");

    await reopened.failOperation(location.id, "network unavailable");
    expect((await reopened.pending()).find((item) => item.id === location.id)?.attempts).toBe(1);

    await reopened.removeOperations(["location"], "member-1");
    expect((await reopened.pending()).some((item) => item.id === location.id)).toBe(false);
    await reopened.removeOperation(activity.id);
  });

  it("keeps the IIT Bombay campus pack available without a network cache API", async () => {
    await downloadCampusMapPack();
    const cached = await getCampusMapPack();
    expect(cached?.value.name).toBe("IIT Bombay Campus");
    expect(cached?.value.routes.length).toBeGreaterThan(0);
  });
});
