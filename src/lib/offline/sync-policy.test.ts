import { describe, expect, it } from "vitest";
import { createSyncOperation } from "./store";
import {
  belongsToSyncSession,
  computeNextRetryAt,
  isOperationDue,
  isRetryableSyncError,
  orderSyncOperations,
  PERMANENT_RETRY_SENTINEL,
  syncStreamKey,
  validateSyncOperation,
} from "./sync-policy";

describe("offline sync policy", () => {
  it("uses exponential retry delays with a finite ceiling", () => {
    expect(computeNextRetryAt(1, 1_000)).toBe(6_000);
    expect(computeNextRetryAt(2, 1_000)).toBe(11_000);
    expect(computeNextRetryAt(99, 1_000)).toBe(901_000);
  });

  it("keeps retries account- and group-scoped", () => {
    const operation = createSyncOperation("activity", "group-a", "profile-a", { activityType: "Exploring" }, "op-a");
    expect(belongsToSyncSession(operation, { profileId: "profile-a", groupId: "group-a" })).toBe(true);
    expect(belongsToSyncSession(operation, { profileId: "profile-b", groupId: "group-a" })).toBe(false);
    expect(belongsToSyncSession(operation, { profileId: "profile-a", groupId: "group-b" })).toBe(false);
  });

  it("does not let a later location sample pass a delayed location-state change", () => {
    const state = createSyncOperation("location_state", "g", "p", { enabled: true }, "state");
    const location = createSyncOperation("location", "g", "p", {
      latitude: 19.1, longitude: 72.9, accuracyM: 8, capturedAt: "2026-12-08T00:00:00.000Z",
    }, "location");
    const sameTimeState = { ...state, createdAt: "2026-12-08T00:00:00.000Z" };
    const sameTimeLocation = { ...location, createdAt: "2026-12-08T00:00:00.000Z" };
    expect(syncStreamKey(state)).toBe(syncStreamKey(location));
    expect(orderSyncOperations(sameTimeState, sameTimeLocation)).toBeLessThan(0);
    expect(isOperationDue({ ...state, nextAttemptAt: 50 }, 49)).toBe(false);
    expect(isOperationDue({ ...state, nextAttemptAt: PERMANENT_RETRY_SENTINEL }, 100)).toBe(false);
    expect(isOperationDue({ ...state, nextAttemptAt: PERMANENT_RETRY_SENTINEL }, 100, true)).toBe(true);
  });

  it("prioritises SOS delivery ahead of a GPS backlog", () => {
    const oldGps = createSyncOperation("location", "g", "p", {
      latitude: 19.1, longitude: 72.9, accuracyM: 8, capturedAt: "2026-12-07T00:00:00.000Z",
    }, "old-gps");
    const newSos = createSyncOperation("emergency", "g", "p", {
      category: "Medical assistance", detail: "Need help",
    }, "urgent-sos");
    expect(orderSyncOperations(newSos, oldGps)).toBeLessThan(0);
  });

  it("distinguishes retryable transport/server failures from permanent policy errors", () => {
    expect(isRetryableSyncError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isRetryableSyncError({ status: 0 })).toBe(true);
    expect(isRetryableSyncError({ status: 503 })).toBe(true);
    expect(isRetryableSyncError({ status: 403, message: "Not authorised" })).toBe(false);
  });

  it("rejects malformed GPS and SOS records before network submission", () => {
    const badGps = createSyncOperation("location", "g", "p", {
      latitude: 190, longitude: 72.9, accuracyM: 10, capturedAt: "2026-12-08T00:00:00.000Z",
    }, "bad-gps");
    const badSos = createSyncOperation("emergency", "g", "p", {
      category: "Medical assistance", detail: "Need help", latitude: 19.1,
    }, "bad-sos");
    expect(validateSyncOperation(badGps)).toContain("latitude");
    expect(validateSyncOperation(badSos)).toContain("incomplete");
  });
});
