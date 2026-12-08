export const meshCapability = {
  enabled: false,
  reason: "BLE mesh remains disabled until cryptographic verification and Android/iOS physical-device interoperability tests pass.",
} as const;

export type MeshEventType =
  | "chat.message"
  | "chat.edit"
  | "chat.delete"
  | "chat.reaction"
  | "location.update"
  | "location.pause"
  | "location.revoke"
  | "sos.create"
  | "sos.acknowledge"
  | "sos.resolve"
  | "mission.announcement"
  | "mission.update"
  | "meetup.create"
  | "meetup.checkin"
  | "crew.status"
  | "delivery.receipt"
  | "membership.revocation";

export type MeshDeliveryState =
  | "saved_on_device"
  | "queued"
  | "sent_to_nearby"
  | "relayed"
  | "delivered"
  | "read"
  | "delivery_not_confirmed"
  | "expired";

export type MeshPriority = 0 | 1 | 2 | 3 | 4 | 5;

export interface MeshHeader {
  version: 2;
  eventId: string;
  eventType: MeshEventType;
  groupTag: string;
  originDeviceFingerprint: string;
  originSequence: number;
  createdAt: string;
  expiresAt: string;
  keyEpoch: number;
  hopLimit: number;
  copyBudget: number;
  priority: MeshPriority;
  nonce: string;
  ciphertextHash: string;
}

export interface MeshEnvelope {
  header: MeshHeader;
  ciphertext: string;
  signature: string;
  /** Server-signed device membership certificate; relays must preserve it. */
  certificate?: string;
}

export interface MeshRelayReceipt {
  eventId: string;
  relayDeviceFingerprint: string;
  hopCount: number;
  observedAt: string;
  signature: string;
}

export interface MeshValidationSuccess {
  valid: true;
  remainingMs: number;
}

export interface MeshValidationFailure {
  valid: false;
  reason:
    | "unsupported_version"
    | "invalid_id"
    | "invalid_type"
    | "invalid_timestamp"
    | "expired"
    | "ttl_exceeded"
    | "invalid_hops"
    | "invalid_sequence"
    | "invalid_priority"
    | "missing_authentication";
}

export type MeshValidation =
  | MeshValidationSuccess
  | MeshValidationFailure;

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const BASE64URL = /^[A-Za-z0-9_-]+$/;

const MAX_TTL: Record<MeshEventType, number> = {
  "chat.message": 72 * 60 * 60_000,
  "chat.edit": 72 * 60 * 60_000,
  "chat.delete": 72 * 60 * 60_000,
  "chat.reaction": 72 * 60 * 60_000,
  "location.update": 5 * 60_000,
  "location.pause": 15 * 60_000,
  "location.revoke": 24 * 60 * 60_000,
  "sos.create": 24 * 60 * 60_000,
  "sos.acknowledge": 24 * 60 * 60_000,
  "sos.resolve": 24 * 60 * 60_000,
  "mission.announcement": 7 * 24 * 60 * 60_000,
  "mission.update": 7 * 24 * 60 * 60_000,
  "meetup.create": 24 * 60 * 60_000,
  "meetup.checkin": 24 * 60 * 60_000,
  "crew.status": 15 * 60_000,
  "delivery.receipt": 72 * 60 * 60_000,
  "membership.revocation": 7 * 24 * 60 * 60_000,
};

const ALLOWED_TYPES = new Set<MeshEventType>(
  Object.keys(MAX_TTL) as MeshEventType[],
);

export function priorityFor(type: MeshEventType): MeshPriority {
  switch (type) {
    case "membership.revocation":
    case "location.revoke":
      return 0;

    case "sos.create":
    case "sos.acknowledge":
    case "sos.resolve":
      return 1;

    case "mission.announcement":
    case "mission.update":
    case "meetup.create":
    case "meetup.checkin":
      return 2;

    case "chat.message":
    case "chat.edit":
    case "chat.delete":
    case "chat.reaction":
    case "delivery.receipt":
      return 3;

    case "location.update":
    case "location.pause":
    case "crew.status":
      return 4;

    default:
      return 5;
  }
}

export function hopLimitFor(type: MeshEventType): number {
  if (
    type === "sos.create" ||
    type === "sos.acknowledge" ||
    type === "sos.resolve"
  ) {
    return 6;
  }

  if (type === "membership.revocation" || type === "location.revoke") {
    return 6;
  }

  return 3;
}

export function validateMeshEnvelope(
  envelope: MeshEnvelope,
  now = Date.now(),
): MeshValidation {
  if (!envelope || !envelope.header) {
    return { valid: false, reason: "missing_authentication" };
  }

  const h = envelope.header;

  if (h.version !== 2) {
    return { valid: false, reason: "unsupported_version" };
  }

  if (!UUID.test(h.eventId)) {
    return { valid: false, reason: "invalid_id" };
  }

  if (!ALLOWED_TYPES.has(h.eventType)) {
    return { valid: false, reason: "invalid_type" };
  }

  if (
    !Number.isSafeInteger(h.originSequence) ||
    h.originSequence < 0 ||
    !Number.isSafeInteger(h.keyEpoch) ||
    h.keyEpoch < 0
  ) {
    return { valid: false, reason: "invalid_sequence" };
  }

  if (
    !Number.isInteger(h.hopLimit) ||
    h.hopLimit < 0 ||
    h.hopLimit > hopLimitFor(h.eventType) ||
    !Number.isInteger(h.copyBudget) ||
    h.copyBudget < 0 ||
    h.copyBudget > 16
  ) {
    return { valid: false, reason: "invalid_hops" };
  }

  if (
    h.priority !== priorityFor(h.eventType) ||
    !Number.isInteger(h.priority)
  ) {
    return { valid: false, reason: "invalid_priority" };
  }

  const created = Date.parse(h.createdAt);
  const expires = Date.parse(h.expiresAt);

  if (
    !Number.isFinite(created) ||
    !Number.isFinite(expires) ||
    expires <= created ||
    created > now + 5 * 60_000
  ) {
    return { valid: false, reason: "invalid_timestamp" };
  }

  if (expires - created > MAX_TTL[h.eventType]) {
    return { valid: false, reason: "ttl_exceeded" };
  }

  if (expires <= now) {
    return { valid: false, reason: "expired" };
  }

  const authenticatedValues = [
    h.groupTag,
    h.originDeviceFingerprint,
    h.nonce,
    h.ciphertextHash,
    envelope.ciphertext,
    envelope.signature,
  ];

  if (
    authenticatedValues.some(
      (value) =>
        typeof value !== "string" ||
        value.length < 16 ||
        value.length > 32_768 ||
        !BASE64URL.test(value),
    )
  ) {
    return { valid: false, reason: "missing_authentication" };
  }

  return {
    valid: true,
    remainingMs: expires - now,
  };
}

export function canRelay(
  envelope: MeshEnvelope,
  highestObservedHop: number,
  alreadySeen: boolean,
  now = Date.now(),
): boolean {
  const result = validateMeshEnvelope(envelope, now);

  if (!result.valid || alreadySeen) {
    return false;
  }

  if (envelope.header.copyBudget <= 0) {
    return false;
  }

  return highestObservedHop < envelope.header.hopLimit;
}

export function createUnsignedHeader(
  input: {
    eventType: MeshEventType;
    groupTag: string;
    originDeviceFingerprint: string;
    originSequence: number;
    keyEpoch: number;
    nonce: string;
    ciphertextHash: string;
    copyBudget?: number;
  },
): MeshHeader {
  const now = Date.now();
  const ttl = MAX_TTL[input.eventType];

  return {
    version: 2,
    eventId: crypto.randomUUID(),
    eventType: input.eventType,
    groupTag: input.groupTag,
    originDeviceFingerprint: input.originDeviceFingerprint,
    originSequence: input.originSequence,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttl).toISOString(),
    keyEpoch: input.keyEpoch,
    hopLimit: hopLimitFor(input.eventType),
    copyBudget: input.copyBudget ?? 4,
    priority: priorityFor(input.eventType),
    nonce: input.nonce,
    ciphertextHash: input.ciphertextHash,
  };
}
