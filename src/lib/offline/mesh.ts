export type MeshMessageType = "location" | "emergency" | "emergency_ack" | "meetup" | "location_revoked";
export type MeshDeliveryState = "queued" | "sent_to_nearby" | "relayed" | "acknowledged" | "delivery_not_confirmed";

export type MeshEnvelopeHeader = {
  version: 1;
  messageId: string;
  type: MeshMessageType;
  groupTag: string;
  sourceCertificateFingerprint: string;
  sourceSequence: number;
  createdAt: string;
  expiresAt: string;
  keyEpoch: number;
  maxHops: number;
  nonce: string;
  ciphertextHash: string;
};

export type MeshEnvelope = {
  header: MeshEnvelopeHeader;
  ciphertext: string;
  signature: string;
};

export type MeshRelayReceipt = {
  messageId: string;
  reportingDeviceFingerprint: string;
  hopCount: number;
  observedAt: string;
  signature: string;
};

export type MeshValidation =
  | { valid: true; remainingMs: number }
  | { valid: false; reason: "unsupported_version" | "invalid_identifier" | "invalid_timestamp" | "expired" | "ttl_too_long" | "invalid_hop_limit" | "invalid_sequence" | "missing_authentication" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AUTH_VALUE = /^[A-Za-z0-9_-]{16,4096}$/;
const LOCATION_TTL_MS = 15 * 60_000;
const EMERGENCY_TTL_MS = 24 * 60 * 60_000;

export function maxTtlFor(type: MeshMessageType) {
  return type === "emergency" || type === "emergency_ack" ? EMERGENCY_TTL_MS : LOCATION_TTL_MS;
}

export function validateMeshEnvelope(envelope: MeshEnvelope, now = Date.now()): MeshValidation {
  const { header } = envelope;
  if (header.version !== 1) return { valid: false, reason: "unsupported_version" };
  if (!UUID.test(header.messageId)) return { valid: false, reason: "invalid_identifier" };
  if (!Number.isSafeInteger(header.sourceSequence) || header.sourceSequence < 0) return { valid: false, reason: "invalid_sequence" };
  if (!Number.isInteger(header.maxHops) || header.maxHops < 0 || header.maxHops > (header.type === "emergency" ? 6 : 3)) return { valid: false, reason: "invalid_hop_limit" };
  const created = Date.parse(header.createdAt);
  const expires = Date.parse(header.expiresAt);
  if (!Number.isFinite(created) || !Number.isFinite(expires) || expires <= created || created > now + 5 * 60_000) return { valid: false, reason: "invalid_timestamp" };
  if (expires - created > maxTtlFor(header.type)) return { valid: false, reason: "ttl_too_long" };
  if (expires <= now) return { valid: false, reason: "expired" };
  if (![header.groupTag, header.sourceCertificateFingerprint, header.nonce, header.ciphertextHash, envelope.ciphertext, envelope.signature].every((value) => AUTH_VALUE.test(value))) {
    return { valid: false, reason: "missing_authentication" };
  }
  return { valid: true, remainingMs: expires - now };
}

export function canRelay(envelope: MeshEnvelope, receipts: MeshRelayReceipt[], seenMessageIds: ReadonlySet<string>, now = Date.now()) {
  const validation = validateMeshEnvelope(envelope, now);
  if (!validation.valid || seenMessageIds.has(envelope.header.messageId)) return false;
  const highestHop = receipts
    .filter((receipt) => receipt.messageId === envelope.header.messageId)
    .reduce((highest, receipt) => Math.max(highest, receipt.hopCount), 0);
  return highestHop < envelope.header.maxHops;
}

export function meshPriority(type: MeshMessageType) {
  if (type === "location_revoked") return 0;
  if (type === "emergency" || type === "emergency_ack") return 1;
  if (type === "meetup") return 2;
  return 3;
}

export type PeerSignal = {
  profileId: string;
  latitude: number;
  longitude: number;
  accuracyM: number;
  capturedAt: string;
  signature: string;
};

export interface PeerTransport {
  readonly name: "bluetooth-le" | "wifi-direct";
  available(): Promise<boolean>;
  requestConsent(): Promise<boolean>;
  publish(envelope: MeshEnvelope): Promise<MeshDeliveryState>;
  subscribe(listener: (envelope: MeshEnvelope) => void): Promise<() => void>;
}

// Production gate: protocol validation exists, but no personal data is sent until
// certificate provisioning and Android-to-iPhone BLE tests pass.
export const meshCapability = {
  enabled: false,
  reason: "Authenticated device provisioning and a physically tested BLE transport are not configured.",
} as const;
