import { describe, expect, it } from "vitest";
import { canRelay, createUnsignedHeader, hopLimitFor, priorityFor, validateMeshEnvelope, type MeshEnvelope, type MeshEventType } from "./mesh";
const now = Date.parse("2026-03-01T10:00:00.000Z");
const token = "abcdefghijklmnop";
const eventId = "123e4567-e89b-42d3-a456-426614174000";
function makeEnvelope(eventType: MeshEventType = "location.update", overrides: Partial<MeshEnvelope["header"]> = {}): MeshEnvelope {
  const header = {
    ...createUnsignedHeader({ eventType, groupTag: token, originDeviceFingerprint: token, originSequence: 10, keyEpoch: 1, nonce: token, ciphertextHash: token }),
    eventId, createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + (eventType === "location.update" ? 5 : 15) * 60_000).toISOString(),
    ...overrides,
  };
  return { header, ciphertext: token, signature: token, certificate: token };
}
describe("JICOPS mesh protocol v2", () => {
  it("accepts a structurally valid bounded location envelope", () => {
    const e = makeEnvelope("location.update", { expiresAt: new Date(now + 4 * 60_000).toISOString() });
    expect(validateMeshEnvelope(e, now)).toEqual({ valid: true, remainingMs: 4 * 60_000 });
  });
  it("rejects expired and over-TTL location envelopes", () => {
    expect(validateMeshEnvelope(makeEnvelope("location.update", { expiresAt: new Date(now).toISOString() }), now)).toMatchObject({ valid: false });
    expect(validateMeshEnvelope(makeEnvelope("location.update", { expiresAt: new Date(now + 6 * 60_000).toISOString() }), now)).toEqual({ valid: false, reason: "ttl_exceeded" });
  });
  it("rejects malformed authentication fields", () => {
    const e = makeEnvelope(); e.signature = "bad";
    expect(validateMeshEnvelope(e, now)).toEqual({ valid: false, reason: "missing_authentication" });
  });
  it("blocks duplicate and over-hop relays", () => {
    const e = makeEnvelope();
    expect(canRelay(e, 0, false, now)).toBe(true);
    expect(canRelay(e, 0, true, now)).toBe(false);
    expect(canRelay(e, 3, false, now)).toBe(false);
  });
  it("prioritises revocation and SOS over ordinary location", () => {
    expect(priorityFor("location.revoke")).toBeLessThan(priorityFor("sos.create"));
    expect(priorityFor("sos.create")).toBeLessThan(priorityFor("location.update"));
    expect(hopLimitFor("sos.create")).toBeGreaterThan(hopLimitFor("location.update"));
  });
});
