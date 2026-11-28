import { describe, expect, it } from "vitest";
import { canRelay, meshPriority, validateMeshEnvelope, type MeshEnvelope } from "./mesh";

const now = Date.parse("2026-03-01T10:00:00.000Z");
const token = "abcdefghijklmnop";
const envelope = (patch: Partial<MeshEnvelope["header"]> = {}): MeshEnvelope => ({
  header: {
    version: 1,
    messageId: "123e4567-e89b-42d3-a456-426614174000",
    type: "location",
    groupTag: token,
    sourceCertificateFingerprint: token,
    sourceSequence: 10,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 15 * 60_000).toISOString(),
    keyEpoch: 1,
    maxHops: 3,
    nonce: token,
    ciphertextHash: token,
    ...patch,
  },
  ciphertext: token,
  signature: token,
});

describe("mesh envelope safety", () => {
  it("accepts a bounded authenticated location envelope", () => {
    expect(validateMeshEnvelope(envelope(), now)).toEqual({ valid: true, remainingMs: 15 * 60_000 });
  });

  it("rejects expired and overlong location messages", () => {
    expect(validateMeshEnvelope(envelope({ expiresAt: new Date(now).toISOString() }), now)).toMatchObject({ valid: false });
    expect(validateMeshEnvelope(envelope({ expiresAt: new Date(now + 16 * 60_000).toISOString() }), now)).toEqual({ valid: false, reason: "ttl_too_long" });
  });

  it("prevents duplicate and over-hop relays", () => {
    expect(canRelay(envelope(), [], new Set(), now)).toBe(true);
    expect(canRelay(envelope(), [], new Set([envelope().header.messageId]), now)).toBe(false);
    expect(canRelay(envelope(), [{ messageId: envelope().header.messageId, reportingDeviceFingerprint: token, hopCount: 3, observedAt: new Date(now).toISOString(), signature: token }], new Set(), now)).toBe(false);
  });

  it("prioritises revocation and emergencies over location", () => {
    expect(meshPriority("location_revoked")).toBeLessThan(meshPriority("emergency"));
    expect(meshPriority("emergency")).toBeLessThan(meshPriority("location"));
  });
});
