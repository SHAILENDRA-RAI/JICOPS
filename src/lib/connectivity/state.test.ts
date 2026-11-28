import { describe, expect, it } from "vitest";
import { deriveConnectionState } from "./state";

const base = { networkTransport: false, backendVerified: false, syncing: false, gpsActive: false, meshEnabled: false, meshSearching: false, authenticatedPeers: 0 };

describe("connection state derivation", () => {
  it("does not call a transport link online without backend verification", () => {
    expect(deriveConnectionState({ ...base, networkTransport: true })).toBe("internet_unavailable");
  });
  it("reports offline GPS independently", () => {
    expect(deriveConnectionState({ ...base, gpsActive: true })).toBe("offline_gps_active");
  });
  it("prioritises sync and authenticated offline mesh", () => {
    expect(deriveConnectionState({ ...base, syncing: true, gpsActive: true })).toBe("syncing");
    expect(deriveConnectionState({ ...base, meshEnabled: true, authenticatedPeers: 2 })).toBe("offline_mesh_active");
  });
});
