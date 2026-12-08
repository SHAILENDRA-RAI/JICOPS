import type { SyncOperation } from "./store";

export const MAX_SYNC_OPERATIONS_PER_RUN = 100;
export const MAX_SYNC_RETRY_DELAY_MS = 15 * 60_000;
export const PERMANENT_RETRY_SENTINEL = Number.MAX_SAFE_INTEGER;
const BASE_SYNC_RETRY_DELAY_MS = 5_000;

export type SyncSession = { profileId: string; groupId: string };

export function belongsToSyncSession(
  operation: SyncOperation,
  session: SyncSession,
): boolean {
  return operation.profileId === session.profileId && operation.groupId === session.groupId;
}

/** Location permission state and coordinates form one ordered stream. */
export function syncStreamKey(operation: SyncOperation): string {
  if (operation.type === "location" || operation.type === "location_state") {
    return "location";
  }
  return operation.type;
}

export function orderSyncOperations(a: SyncOperation, b: SyncOperation): number {
  // Emergency alerts must not sit behind hours of lower-priority GPS history.
  const streamPriority: Record<SyncOperation["type"], number> = {
    emergency: 0,
    checkin: 1,
    activity: 2,
    location_state: 3,
    location: 3,
  };
  const streamDifference = streamPriority[a.type] - streamPriority[b.type];
  if (streamDifference !== 0 && syncStreamKey(a) !== syncStreamKey(b)) return streamDifference;

  // Preserve strict chronological ordering inside each operation stream.
  const byTime = Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (Number.isFinite(byTime) && byTime !== 0) return byTime;

  // Enabling sharing must precede the first GPS sample if timestamps tie.
  if (a.type === "location_state" && a.payload.enabled === true && b.type === "location") return -1;
  if (b.type === "location_state" && b.payload.enabled === true && a.type === "location") return 1;
  return a.id.localeCompare(b.id);
}

export function computeNextRetryAt(attemptsAfterFailure: number, now = Date.now()): number {
  const exponent = Math.min(12, Math.max(0, attemptsAfterFailure - 1));
  const delay = Math.min(MAX_SYNC_RETRY_DELAY_MS, BASE_SYNC_RETRY_DELAY_MS * (2 ** exponent));
  return now + delay;
}

export function isOperationDue(
  operation: SyncOperation,
  now = Date.now(),
  force = false,
): boolean {
  return force || (operation.nextAttemptAt ?? 0) <= now;
}

export function isRetryableSyncError(reason: unknown): boolean {
  if (reason && typeof reason === "object") {
    const error = reason as { status?: unknown; statusCode?: unknown; context?: { status?: unknown } };
    const rawStatus = error.status ?? error.statusCode ?? error.context?.status;
    const status = Number(rawStatus);
    if (Number.isFinite(status)) {
      return status === 0 || status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);
    }
  }

  if (reason instanceof TypeError) return true;
  const message = reason instanceof Error ? reason.message : String(reason ?? "");
  return /failed to fetch|failed to send|network|offline|timeout|connection|load failed|econnreset|enotfound|socket|temporarily unavailable|rate limit|\b429\b|\b5\d\d\b/i.test(message);
}

export function getSyncErrorMessage(reason: unknown): string {
  if (reason instanceof Error && reason.message.trim()) return reason.message.trim();
  if (reason && typeof reason === "object" && "message" in reason) {
    const message = String((reason as { message?: unknown }).message ?? "").trim();
    if (message) return message;
  }
  return "The queued update could not be synchronised.";
}

/** Reject corrupt queue rows before they reach Supabase. */
export function validateSyncOperation(operation: SyncOperation): string | null {
  if (!operation.id || !operation.profileId || !operation.groupId) {
    return "The queued item is missing its account, group or unique ID.";
  }
  if (!Number.isFinite(Date.parse(operation.createdAt))) {
    return "The queued item has an invalid creation timestamp.";
  }

  const payload = operation.payload ?? {};
  switch (operation.type) {
    case "location_state":
      return typeof payload.enabled === "boolean"
        ? null
        : "The location-sharing state is invalid.";

    case "location": {
      const latitude = payload.latitude;
      const longitude = payload.longitude;
      const accuracy = payload.accuracyM;
      const capturedAt = payload.capturedAt;
      if (typeof latitude !== "number" || !Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
        return "The queued GPS latitude is invalid.";
      }
      if (typeof longitude !== "number" || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        return "The queued GPS longitude is invalid.";
      }
      if (typeof accuracy !== "number" || !Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100_000) {
        return "The queued GPS accuracy is invalid.";
      }
      if (typeof capturedAt !== "string" || !Number.isFinite(Date.parse(capturedAt))) {
        return "The queued GPS timestamp is invalid.";
      }
      return null;
    }

    case "activity": {
      const activityType = payload.activityType;
      const detail = payload.detail ?? "";
      if (typeof activityType !== "string" || !activityType.trim() || activityType.length > 64) {
        return "The queued activity status is invalid.";
      }
      if (typeof detail !== "string" || detail.length > 280) {
        return "The queued activity note is too long or invalid.";
      }
      return null;
    }

    case "checkin":
      return typeof payload.meetupId === "string" && payload.meetupId.trim().length > 0
        ? null
        : "The queued meetup check-in is missing its meetup ID.";

    case "emergency": {
      const category = payload.category;
      const detail = payload.detail ?? "";
      if (typeof category !== "string" || !category.trim() || category.length > 80) {
        return "The queued SOS category is invalid.";
      }
      if (typeof detail !== "string" || detail.length > 1_200) {
        return "The queued SOS description is too long or invalid.";
      }
      const hasLatitude = payload.latitude !== undefined && payload.latitude !== null;
      const hasLongitude = payload.longitude !== undefined && payload.longitude !== null;
      if (hasLatitude !== hasLongitude) {
        return "The queued SOS location is incomplete.";
      }
      if (hasLatitude) {
        if (typeof payload.latitude !== "number" || !Number.isFinite(payload.latitude) || payload.latitude < -90 || payload.latitude > 90) {
          return "The queued SOS latitude is invalid.";
        }
        if (typeof payload.longitude !== "number" || !Number.isFinite(payload.longitude) || payload.longitude < -180 || payload.longitude > 180) {
          return "The queued SOS longitude is invalid.";
        }
        if (typeof payload.location_captured_at !== "string" || !Number.isFinite(Date.parse(payload.location_captured_at))) {
          return "The queued SOS location timestamp is invalid.";
        }
      }
      return null;
    }

    default:
      return "This queued operation type is not supported by this build.";
  }
}
