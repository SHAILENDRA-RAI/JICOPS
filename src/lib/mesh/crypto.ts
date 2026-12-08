import { openDB, type IDBPDatabase } from "idb";
import { jicopsMesh } from "../platform/jicops-mesh";
import {
  createUnsignedHeader,
  validateMeshEnvelope,
  type MeshEnvelope,
  type MeshEventType,
} from "../offline/mesh";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const DB_NAME = "jicops-mesh-crypto-v1";
const STORE = "epochs";
const MAX_CLOCK_SKEW_MS = 5 * 60_000;

export interface MeshCertificateClaims {
  iss: string;
  aud: "jicops-mesh";
  sub: string;
  device_id: string;
  profile_id: string;
  group_id: string;
  signing_public_key: string;
  agreement_public_key: string;
  iat: number;
  exp: number;
  jti: string;
  key_epoch: number;
  group_tag: string;
}

export interface MeshDeviceIdentity {
  deviceId: string;
  signingPublicKey: string; // uncompressed P-256 X9.63 point, base64url
  agreementPublicKey: string;
  fingerprint: string;
}

export interface MeshSession {
  device: MeshDeviceIdentity;
  profileId: string;
  groupId: string;
  groupTag: string;
  keyEpoch: number;
  certificate: string;
  certificateExpiresAt: string;
  groupKey: CryptoKey;
  signingPublicJwk: JsonWebKey;
  agreementPublicJwk: JsonWebKey;
}

interface StoredEpoch {
  key: string;
  groupId: string;
  epoch: number;
  groupKey: CryptoKey;
  certificate: string;
  certificateExpiresAt: string;
  profileId: string;
  groupTag: string;
  device: MeshDeviceIdentity;
  signingPublicJwk: JsonWebKey;
  agreementPublicJwk: JsonWebKey;
}

function b64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromB64url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`;
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

async function openDb(): Promise<IDBPDatabase<{ epochs: StoredEpoch }>> {
  return openDB<{ epochs: StoredEpoch }>(DB_NAME, 1, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "key" });
    },
  });
}

export function rawPointToJwk(raw: string): JsonWebKey {
  const bytes = fromB64url(raw);
  if (bytes.length !== 65 || bytes[0] !== 4) throw new Error("Native key returned an invalid P-256 public point");
  return {
    kty: "EC", crv: "P-256", x: b64url(bytes.slice(1, 33)), y: b64url(bytes.slice(33, 65)), ext: true,
  };
}

function certificateParts(token: string) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Invalid membership certificate format");
  const header = JSON.parse(decoder.decode(fromB64url(parts[0]))) as Record<string, unknown>;
  const claims = JSON.parse(decoder.decode(fromB64url(parts[1]))) as MeshCertificateClaims;
  return { parts, header, claims, signature: fromB64url(parts[2]) };
}

export async function verifyMembershipCertificate(
  token: string,
  caPublicJwk: JsonWebKey,
  expected: { groupId: string; profileId: string; deviceId: string },
  now = Date.now(),
): Promise<MeshCertificateClaims> {
  const { parts, header, claims, signature } = certificateParts(token);
  if (header.alg !== "ES256" || header.typ !== "JWT") throw new Error("Unsupported certificate algorithm");
  if (claims.aud !== "jicops-mesh" || claims.iss !== "jicops-mesh-ca" || claims.sub !== claims.profile_id) throw new Error("Untrusted certificate issuer or subject");
  if (claims.group_id !== expected.groupId || claims.profile_id !== expected.profileId || claims.device_id !== expected.deviceId) {
    throw new Error("Certificate identity does not match this JICOPS session");
  }
  const nowSeconds = Math.floor(now / 1000);
  if (!Number.isInteger(claims.iat) || !Number.isInteger(claims.exp) || claims.iat > nowSeconds + 30 || claims.exp <= nowSeconds || claims.exp - claims.iat > 24 * 60 * 60) {
    throw new Error("Membership certificate is expired or outside its validity window");
  }
  const key = await crypto.subtle.importKey("jwk", caPublicJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" }, key, signature,
    encoder.encode(`${parts[0]}.${parts[1]}`),
  );
  if (!valid) throw new Error("Membership certificate signature is invalid");
  return claims;
}

export async function createDeviceIdentity(): Promise<MeshDeviceIdentity> {
  const identity = await jicopsMesh.getIdentity();
  const signingJwk = rawPointToJwk(identity.signingPublicKey);
  const fingerprint = b64url((await sha256(encoder.encode(canonical(signingJwk)))).slice(0, 20));
  return { ...identity, fingerprint };
}

export async function signDeviceData(data: Uint8Array): Promise<Uint8Array> {
  const signature = await jicopsMesh.signBytes(b64url(data));
  return fromB64url(signature);
}

export async function deriveDeviceSecret(peerPublicKey: string): Promise<Uint8Array> {
  return fromB64url(await jicopsMesh.deriveSharedSecret(peerPublicKey));
}

export async function unwrapGroupKey(input: {
  peerEphemeralPublicKey: string;
  nonce: string;
  ciphertext: string;
  groupId: string;
  deviceId: string;
  epoch: number;
}): Promise<CryptoKey> {
  const secret = await deriveDeviceSecret(input.peerEphemeralPublicKey);
  const material = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  const salt = encoder.encode(`${input.groupId}:${input.epoch}`);
  const wrappingKey = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: encoder.encode("JICOPS-MESH-GROUP-KEY-WRAP-v1") },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const aad = encoder.encode(`${input.groupId}:${input.epoch}:${input.deviceId}`);
  const rawKey = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromB64url(input.nonce), additionalData: aad, tagLength: 128 },
    wrappingKey,
    fromB64url(input.ciphertext),
  );
  if (rawKey.byteLength !== 32) throw new Error("The issued group key has an invalid size");
  return crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function saveMeshSession(session: MeshSession): Promise<void> {
  const db = await openDb();
  const record: StoredEpoch = {
    key: `${session.groupId}:${session.keyEpoch}`,
    groupId: session.groupId,
    epoch: session.keyEpoch,
    groupKey: session.groupKey,
    certificate: session.certificate,
    certificateExpiresAt: session.certificateExpiresAt,
    profileId: session.profileId,
    groupTag: session.groupTag,
    device: session.device,
    signingPublicJwk: session.signingPublicJwk,
    agreementPublicJwk: session.agreementPublicJwk,
  };
  await db.put(STORE, record);
  await db.close();
}

export async function loadMeshSession(groupId: string): Promise<MeshSession | null> {
  const db = await openDb();
  const records = await db.getAll(STORE);
  await db.close();
  const record = records.filter((item) => item.groupId === groupId).sort((a, b) => b.epoch - a.epoch)[0];
  if (!record || Date.parse(record.certificateExpiresAt) <= Date.now()) return null;
  return {
    device: record.device, profileId: record.profileId, groupId: record.groupId,
    groupTag: record.groupTag, keyEpoch: record.epoch, certificate: record.certificate,
    certificateExpiresAt: record.certificateExpiresAt, groupKey: record.groupKey,
    signingPublicJwk: record.signingPublicJwk, agreementPublicJwk: record.agreementPublicJwk,
  };
}

export async function clearMeshSession(groupId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  const records = await tx.store.getAll();
  for (const record of records) if (record.groupId === groupId) await tx.store.delete(record.key);
  await tx.done;
  await db.close();
}

export async function createSecureEnvelope<T>(input: {
  eventType: MeshEventType;
  payload: T;
  session: MeshSession;
  originSequence: number;
}): Promise<MeshEnvelope & { certificate: string }> {
  if (Date.parse(input.session.certificateExpiresAt) <= Date.now()) throw new Error("Mesh certificate expired; reconnect to JICOPS to renew it");
  const nonceBytes = crypto.getRandomValues(new Uint8Array(12));
  const nonce = b64url(nonceBytes);
  const unsigned = createUnsignedHeader({
    eventType: input.eventType,
    groupTag: input.session.groupTag,
    originDeviceFingerprint: input.session.device.fingerprint,
    originSequence: input.originSequence,
    keyEpoch: input.session.keyEpoch,
    nonce,
    ciphertextHash: "pending-ciphertext-hash-value",
  });
  const aadHeader = { ...unsigned } as Record<string, unknown>;
  delete aadHeader.ciphertextHash;
  const clear = encoder.encode(JSON.stringify(input.payload));
  const ciphertextBytes = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonceBytes, additionalData: encoder.encode(canonical(aadHeader)), tagLength: 128 },
    input.session.groupKey,
    clear,
  ));
  const ciphertext = b64url(ciphertextBytes);
  const ciphertextHash = b64url(await sha256(ciphertextBytes));
  const header = { ...unsigned, ciphertextHash };
  const signatureInput = encoder.encode(`${canonical(header)}.${ciphertext}`);
  const signature = b64url(await signDeviceData(signatureInput));
  return { header, ciphertext, signature, certificate: input.session.certificate };
}

export async function verifySecureEnvelope(
  envelope: MeshEnvelope & { certificate?: string },
  expectedGroupId: string,
  caPublicJwk: JsonWebKey,
): Promise<{ valid: true; claims: MeshCertificateClaims } | { valid: false; reason: string }> {
  const structural = validateMeshEnvelope(envelope);
  if (!structural.valid) return { valid: false, reason: structural.reason };
  if (!envelope.certificate) return { valid: false, reason: "missing_device_certificate" };
  try {
    const claims = await verifyMembershipCertificate(envelope.certificate, caPublicJwk, {
      groupId: expectedGroupId,
      profileId: certificateParts(envelope.certificate).claims.profile_id,
      deviceId: certificateParts(envelope.certificate).claims.device_id,
    });
    if (claims.group_id !== expectedGroupId || claims.key_epoch !== envelope.header.keyEpoch || claims.group_tag !== envelope.header.groupTag) throw new Error("Certificate group or key epoch mismatch");
    const signingJwk = rawPointToJwk(claims.signing_public_key);
    const pub = await crypto.subtle.importKey("jwk", signingJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const bytes = fromB64url(envelope.ciphertext);
    if (b64url(await sha256(bytes)) !== envelope.header.ciphertextHash) throw new Error("Ciphertext hash mismatch");
    const header = { ...envelope.header } as Record<string, unknown>;
    const valid = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" }, pub, fromB64url(envelope.signature),
      encoder.encode(`${canonical(header)}.${envelope.ciphertext}`),
    );
    if (!valid) throw new Error("Envelope signature is invalid");
    const fp = b64url((await sha256(encoder.encode(canonical(signingJwk)))).slice(0, 20));
    if (fp !== envelope.header.originDeviceFingerprint) throw new Error("Device fingerprint mismatch");
    return { valid: true, claims };
  } catch (error) {
    return { valid: false, reason: error instanceof Error ? error.message : "cryptographic_verification_failed" };
  }
}

export async function decryptSecureEnvelope<T>(envelope: MeshEnvelope, session: MeshSession): Promise<T> {
  if (envelope.header.groupTag !== session.groupTag || envelope.header.keyEpoch !== session.keyEpoch) throw new Error("This message belongs to a different group key epoch");
  const aadHeader = { ...envelope.header } as Record<string, unknown>;
  delete aadHeader.ciphertextHash;
  const clear = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromB64url(envelope.header.nonce), additionalData: encoder.encode(canonical(aadHeader)), tagLength: 128 },
    session.groupKey,
    fromB64url(envelope.ciphertext),
  );
  return JSON.parse(decoder.decode(clear)) as T;
}

export function meshCaPublicJwk(): JsonWebKey {
  const value = import.meta.env.VITE_MESH_CA_PUBLIC_JWK;
  if (!value) throw new Error("VITE_MESH_CA_PUBLIC_JWK is not configured");
  const parsed = JSON.parse(value) as JsonWebKey;
  if (parsed.kty !== "EC" || parsed.crv !== "P-256" || !parsed.x || !parsed.y) throw new Error("VITE_MESH_CA_PUBLIC_JWK must be a P-256 public JWK");
  return parsed;
}

export function bytesToBase64Url(value: Uint8Array): string { return b64url(value); }
export function base64UrlToBytes(value: string): Uint8Array { return fromB64url(value); }
export function canonicalMeshJson(value: unknown): string { return canonical(value); }
