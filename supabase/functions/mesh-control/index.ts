import { createClient } from "jsr:@supabase/supabase-js@2.49.8";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: Record<string, unknown>, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const enc = new TextEncoder();
const url = Deno.env.get("SUPABASE_URL")!;
const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

function b64u(data: Uint8Array): string { let s = ""; data.forEach((b) => s += String.fromCharCode(b)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""); }
function unb64u(s: string): Uint8Array { const v = s.replace(/-/g, "+").replace(/_/g, "/"); return Uint8Array.from(atob(v + "=".repeat((4 - v.length % 4) % 4)), c => c.charCodeAt(0)); }
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map(k => `${JSON.stringify(k)}:${canonical(record[k])}`).join(",")}}`;
}
async function sha256(bytes: Uint8Array) { return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)); }
function pemBytes(value: string) { const raw = value.replace(/\\n/g, "\n").replace(/-----[^-]+-----/g, "").replace(/\s/g, ""); return Uint8Array.from(atob(raw), c => c.charCodeAt(0)); }
async function userFrom(request: Request) {
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return null;
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: authorization } } });
  const { data, error } = await client.auth.getUser();
  return error ? null : data.user;
}
async function activeMember(groupId: string, profileId: string) {
  const { data, error } = await admin.from("group_members").select("status").eq("group_id", groupId).eq("profile_id", profileId).maybeSingle();
  if (error) throw error;
  return data?.status === "active";
}
async function verifyP256(rawPublic: string, message: Uint8Array, signature: string) {
  const raw = unb64u(rawPublic);
  if (raw.length !== 65 || raw[0] !== 4) throw new Error("Public key must be an uncompressed P-256 point");
  const jwk = { kty: "EC", crv: "P-256", x: b64u(raw.slice(1,33)), y: b64u(raw.slice(33,65)), ext: true };
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, unb64u(signature), message);
}
async function importCaPrivate() {
  const jwk = Deno.env.get("JICOPS_MESH_CA_PRIVATE_JWK");
  if (!jwk) throw new Error("JICOPS_MESH_CA_PRIVATE_JWK is not configured");
  return crypto.subtle.importKey("jwk", JSON.parse(jwk), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}
async function signJwt(claims: Record<string, unknown>) {
  const kid = Deno.env.get("JICOPS_MESH_CA_KID") || "jicops-mesh-ca-v1";
  const header = b64u(enc.encode(JSON.stringify({ alg: "ES256", typ: "JWT", kid })));
  const payload = b64u(enc.encode(JSON.stringify(claims)));
  const input = `${header}.${payload}`;
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await importCaPrivate(), enc.encode(input));
  return `${input}.${b64u(new Uint8Array(signature))}`;
}
async function verifyJwt(token: string) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed certificate");
  const header = JSON.parse(new TextDecoder().decode(unb64u(parts[0])));
  const claims = JSON.parse(new TextDecoder().decode(unb64u(parts[1]))) as Record<string, any>;
  const pub = Deno.env.get("JICOPS_MESH_CA_PUBLIC_JWK");
  if (!pub || header.alg !== "ES256" || header.typ !== "JWT") throw new Error("Mesh CA verification is not configured");
  const key = await crypto.subtle.importKey("jwk", JSON.parse(pub), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, unb64u(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`));
  const now = Math.floor(Date.now() / 1000);
  if (!valid || claims.iss !== "jicops-mesh-ca" || claims.aud !== "jicops-mesh" ||
      !Number.isInteger(claims.iat) || !Number.isInteger(claims.exp) ||
      Number(claims.iat) > now + 30 || Number(claims.exp) <= now ||
      Number(claims.exp) <= Number(claims.iat) ||
      Number(claims.exp) - Number(claims.iat) > 24 * 60 * 60 ||
      claims.sub !== claims.profile_id || typeof claims.group_id !== "string" ||
      typeof claims.device_id !== "string") {
    throw new Error("Invalid or expired device certificate");
  }
  return claims;
}
async function masterKey() {
  const value = Deno.env.get("JICOPS_MESH_MASTER_KEY");
  if (!value) throw new Error("JICOPS_MESH_MASTER_KEY is not configured");
  const raw = unb64u(value);
  if (raw.length !== 32) throw new Error("JICOPS_MESH_MASTER_KEY must decode to 32 bytes");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function getOrCreateEpoch(groupId: string) {
  const { data: rows, error } = await admin.from("mesh_key_epochs").select("*").eq("group_id", groupId).is("revoked_at", null).order("epoch", { ascending: false }).limit(1);
  if (error) throw error;
  if (rows?.[0]) {
    const row = rows[0];
    const raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(row.master_nonce), tagLength: 128 }, await masterKey(), unb64u(row.encrypted_group_key));
    return { epoch: Number(row.epoch), groupTag: row.group_tag as string, groupKey: new Uint8Array(raw) };
  }
  return await createEpoch(groupId, 1);
}
async function createEpoch(groupId: string, epoch: number) {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const groupTag = b64u(crypto.getRandomValues(new Uint8Array(12)));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, await masterKey(), raw);
  const { error } = await admin.from("mesh_key_epochs").insert({ group_id: groupId, epoch, group_tag: groupTag, master_nonce: b64u(nonce), encrypted_group_key: b64u(new Uint8Array(sealed)) });
  if (error) throw error;
  return { epoch, groupTag, groupKey: raw };
}
function rawPoint(jwk: JsonWebKey): Uint8Array {
  if (!jwk.x || !jwk.y) throw new Error("Missing EC coordinates");
  const x = unb64u(jwk.x), y = unb64u(jwk.y);
  const out = new Uint8Array(65); out[0] = 4; out.set(x, 1); out.set(y, 33); return out;
}
async function wrapGroupKey(groupKey: Uint8Array, deviceAgreementKey: string, groupId: string, deviceId: string, epoch: number) {
  const raw = unb64u(deviceAgreementKey);
  const peerJwk = { kty: "EC", crv: "P-256", x: b64u(raw.slice(1,33)), y: b64u(raw.slice(33,65)), ext: true };
  const peer = await crypto.subtle.importKey("jwk", peerJwk, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ephemeral = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const secret = await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, ephemeral.privateKey, 256);
  const material = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  const wrapping = await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode(`${groupId}:${epoch}`), info: enc.encode("JICOPS-MESH-GROUP-KEY-WRAP-v1") }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const aad = enc.encode(`${groupId}:${epoch}:${deviceId}`);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: 128 }, wrapping, groupKey);
  const publicKey = await crypto.subtle.exportKey("raw", ephemeral.publicKey);
  return { ephemeralPublicKey: b64u(new Uint8Array(publicKey)), nonce: b64u(nonce), ciphertext: b64u(new Uint8Array(ciphertext)) };
}
function certSigningPoint(claim: Record<string, any>) {
  const signing = unb64u(String(claim.signing_public_key));
  const x = b64u(signing.slice(1,33)), y = b64u(signing.slice(33,65));
  return { kty: "EC", crv: "P-256", x, y, ext: true };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const user = await userFrom(request);
    if (!user) return json({ error: "Unauthorised" }, 401);
    const body = await request.json().catch(() => ({}));
    const action = String(body.action || "");

    if (action === "challenge") {
      const groupId = String(body.groupId || ""), deviceId = String(body.deviceId || ""), platform = String(body.platform || "");
      if (!/^[0-9a-f-]{36}$/i.test(groupId) || !/^[0-9a-f-]{36}$/i.test(deviceId) || !["ios", "android"].includes(platform)) return json({ error: "Invalid group, device or platform" }, 400);
      if (!await activeMember(groupId, user.id)) return json({ error: "Active group membership is required" }, 403);
      const signingPublicKey = String(body.signingPublicKey || ""), agreementPublicKey = String(body.agreementPublicKey || "");
      for (const key of [signingPublicKey, agreementPublicKey]) if (unb64u(key).length !== 65 || unb64u(key)[0] !== 4) return json({ error: "Invalid P-256 device public key" }, 400);
      const challenge = b64u(crypto.getRandomValues(new Uint8Array(32)));
      const { error } = await admin.from("mesh_registration_challenges").insert({ device_id: deviceId, group_id: groupId, profile_id: user.id, platform, signing_public_key: signingPublicKey, agreement_public_key: agreementPublicKey, challenge, expires_at: new Date(Date.now()+5*60_000).toISOString() });
      if (error) throw error;
      return json({ challenge });
    }

    if (action === "issue") {
      const groupId = String(body.groupId || ""), deviceId = String(body.deviceId || ""), proof = String(body.proof || "");
      const { data: challenge, error } = await admin.from("mesh_registration_challenges").select("*").eq("device_id", deviceId).eq("group_id", groupId).eq("profile_id", user.id).is("consumed_at", null).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (error) throw error;
      if (!challenge || !await activeMember(groupId, user.id)) return json({ error: "No valid challenge or active membership" }, 403);
      if (!await verifyP256(challenge.signing_public_key, enc.encode(challenge.challenge), proof)) return json({ error: "Device key possession proof failed" }, 401);
      const { data: existingDevice, error: existingDeviceError } = await admin.from("devices")
        .select("id,group_id,profile_id,signing_public_key,agreement_public_key")
        .eq("id", deviceId).maybeSingle();
      if (existingDeviceError) throw existingDeviceError;
      if (existingDevice && (existingDevice.group_id !== groupId || existingDevice.profile_id !== user.id ||
          existingDevice.signing_public_key !== challenge.signing_public_key || existingDevice.agreement_public_key !== challenge.agreement_public_key)) {
        return json({ error: "This device ID is already registered to a different cryptographic identity" }, 409);
      }
      const epoch = await getOrCreateEpoch(groupId);
      const now = Math.floor(Date.now()/1000);
      const claims = {
        iss: "jicops-mesh-ca", aud: "jicops-mesh", sub: user.id, profile_id: user.id,
        device_id: deviceId, group_id: groupId, signing_public_key: challenge.signing_public_key,
        agreement_public_key: challenge.agreement_public_key, iat: now, exp: now+24*60*60,
        jti: crypto.randomUUID(), key_epoch: epoch.epoch, group_tag: epoch.groupTag,
      };
      const certificate = await signJwt(claims);
      const wrapped = await wrapGroupKey(epoch.groupKey, challenge.agreement_public_key, groupId, deviceId, epoch.epoch);
      const { error: deviceError } = await admin.from("devices").upsert({
        id: deviceId, group_id: groupId, profile_id: user.id, platform: challenge.platform,
        signing_public_key: challenge.signing_public_key, agreement_public_key: challenge.agreement_public_key,
        certificate, certificate_expires_at: new Date(claims.exp*1000).toISOString(), last_seen_at: new Date().toISOString(), revoked_at: null,
      }, { onConflict: "id" });
      if (deviceError) throw deviceError;
      const { error: keyError } = await admin.from("device_mesh_keys").upsert({ device_id: deviceId, group_id: groupId, epoch: epoch.epoch, ephemeral_public_key: wrapped.ephemeralPublicKey, nonce: wrapped.nonce, wrapped_group_key: wrapped.ciphertext, revoked_at: null }, { onConflict: "device_id,epoch" });
      if (keyError) throw keyError;
      const { error: consentError } = await admin.from("location_consents").upsert({ group_id: groupId, profile_id: user.id, device_id: deviceId, mesh_enabled: true, policy_version: "jicops-mesh-v1", granted_at: new Date().toISOString(), revoked_at: null }, { onConflict: "group_id,profile_id,device_id" });
      if (consentError) throw consentError;
      await admin.from("mesh_registration_challenges").update({ consumed_at: new Date().toISOString() }).eq("id", challenge.id);
      const signing = certSigningPoint(claims);
      const agreementRaw = unb64u(challenge.agreement_public_key);
      return json({ certificate, groupKeyWrap: wrapped, claims: { signingX: signing.x, signingY: signing.y, agreementX: b64u(agreementRaw.slice(1,33)), agreementY: b64u(agreementRaw.slice(33,65)) } });
    }

    if (action === "revoke") {
      const groupId = String(body.groupId || "");
      if (!await activeMember(groupId, user.id)) return json({ error: "Active group membership is required" }, 403);
      const { data: activeDevices, error: devicesError } = await admin.from("devices").select("id").eq("group_id", groupId).eq("profile_id", user.id).is("revoked_at", null);
      if (devicesError) throw devicesError;
      const ids = (activeDevices || []).map(row => row.id);
      const now = new Date().toISOString();
      if (ids.length) {
        const { error: revokeError } = await admin.from("devices").update({ revoked_at: now }).in("id", ids);
        if (revokeError) throw revokeError;
        await admin.from("location_consents").update({ mesh_enabled: false, revoked_at: now, updated_at: now }).in("device_id", ids);
        await admin.from("device_mesh_keys").update({ revoked_at: now }).in("device_id", ids);
      }
      const { data: epochRows, error: epochError } = await admin.from("mesh_key_epochs").select("epoch").eq("group_id", groupId).is("revoked_at", null).order("epoch", { ascending: false }).limit(1);
      if (epochError) throw epochError;
      const nextEpoch = Number(epochRows?.[0]?.epoch || 0) + 1;
      await admin.from("mesh_key_epochs").update({ revoked_at: now }).eq("group_id", groupId).is("revoked_at", null);
      await createEpoch(groupId, nextEpoch);
      return json({ revokedDevices: ids.length, newKeyEpoch: nextEpoch, note: "All devices must re-provision to obtain the rotated group key." });
    }

    if (action === "reconcile") {
      const envelope = body.envelope as Record<string, any> | undefined;
      const header = envelope?.header as Record<string, any> | undefined;
      if (!envelope || !header || typeof envelope.certificate !== "string") return json({ error: "A signed envelope with device certificate is required" }, 400);
      const claims = await verifyJwt(envelope.certificate);
      const allowedTypes = new Set(["chat.message", "chat.edit", "chat.delete", "chat.reaction", "location.update", "location.pause", "location.revoke", "sos.create", "sos.acknowledge", "sos.resolve", "mission.announcement", "mission.update", "meetup.create", "meetup.checkin", "crew.status", "delivery.receipt", "membership.revocation"]);
      const ttlByType: Record<string, number> = { "chat.message": 72*60*60_000, "chat.edit": 72*60*60_000, "chat.delete": 72*60*60_000, "chat.reaction": 72*60*60_000, "location.update": 5*60_000, "location.pause": 15*60_000, "location.revoke": 24*60*60_000, "sos.create": 24*60*60_000, "sos.acknowledge": 24*60*60_000, "sos.resolve": 24*60*60_000, "mission.announcement": 7*24*60*60_000, "mission.update": 7*24*60*60_000, "meetup.create": 24*60*60_000, "meetup.checkin": 24*60*60_000, "crew.status": 15*60_000, "delivery.receipt": 72*60*60_000, "membership.revocation": 7*24*60*60_000 };
      if (!allowedTypes.has(String(header.eventType)) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(header.eventId))) return json({ error: "Invalid mesh event type or event ID" }, 400);
      if (claims.profile_id !== user.id && !await activeMember(String(claims.group_id), user.id)) return json({ error: "Caller is not a member of this group" }, 403);
      if (!await activeMember(String(claims.group_id), String(claims.profile_id))) return json({ error: "Source member is no longer active" }, 403);
      const { data: device, error: deviceError } = await admin.from("devices").select("id,group_id,profile_id,signing_public_key,agreement_public_key,revoked_at").eq("id", claims.device_id).eq("group_id", claims.group_id).maybeSingle();
      if (deviceError) throw deviceError;
      if (!device || device.revoked_at || device.profile_id !== claims.profile_id || device.signing_public_key !== claims.signing_public_key || device.agreement_public_key !== claims.agreement_public_key) return json({ error: "Source device is revoked or its registered keys do not match the certificate" }, 403);
      if (Number(header.keyEpoch) !== Number(claims.key_epoch) || header.groupTag !== claims.group_tag) return json({ error: "Envelope key epoch or group tag mismatch" }, 400);
      const { data: epochRow, error: epochErr } = await admin.from("mesh_key_epochs").select("group_tag,revoked_at").eq("group_id", claims.group_id).eq("epoch", claims.key_epoch).maybeSingle();
      if (epochErr) throw epochErr;
      if (!epochRow || epochRow.revoked_at || epochRow.group_tag !== claims.group_tag) return json({ error: "The source key epoch has been revoked" }, 403);
      const created = Date.parse(String(header.createdAt)), expires = Date.parse(String(header.expiresAt));
      if (!Number.isSafeInteger(header.originSequence) || Number(header.originSequence) < 0 || !Number.isInteger(header.hopLimit) || Number(header.hopLimit) < 0 || Number(header.hopLimit) > 6 || !Number.isInteger(header.copyBudget) || Number(header.copyBudget) < 0 || Number(header.copyBudget) > 16 || !Number.isFinite(created) || !Number.isFinite(expires) || created > Date.now()+5*60_000 || expires <= Date.now() || expires <= created || expires-created > Number(ttlByType[String(header.eventType)] || 0)) return json({ error: "Envelope time, sequence, hop limit or TTL is invalid" }, 400);
      const ciphertextBytes = unb64u(String(envelope.ciphertext || ""));
      if (ciphertextBytes.length < 16 || ciphertextBytes.length > 256*1024) return json({ error: "Envelope ciphertext size is invalid" }, 400);
      if (b64u(await sha256(ciphertextBytes)) !== header.ciphertextHash) return json({ error: "Ciphertext digest mismatch" }, 400);
      const signing = unb64u(claims.signing_public_key);
      const jwk = { kty: "EC", crv: "P-256", x: b64u(signing.slice(1,33)), y: b64u(signing.slice(33,65)), ext: true };
      const publicKey = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      const valid = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, publicKey, unb64u(String(envelope.signature)), enc.encode(`${canonical(header)}.${envelope.ciphertext}`));
      if (!valid) return json({ error: "Envelope signature is invalid" }, 401);
      const fingerprint = b64u((await sha256(enc.encode(canonical(jwk)))).slice(0,20));
      if (fingerprint !== header.originDeviceFingerprint) return json({ error: "Source fingerprint mismatch" }, 400);
      const { error: insertError } = await admin.from("mesh_events").upsert({
        group_id: claims.group_id, event_id: header.eventId, source_device_id: claims.device_id,
        event_type: header.eventType, encrypted_envelope: envelope,
        created_at: header.createdAt, expires_at: header.expiresAt,
      }, { onConflict: "group_id,event_id", ignoreDuplicates: true });
      if (insertError) throw insertError;
      await admin.from("devices").update({ last_seen_at: new Date().toISOString() }).eq("id", claims.device_id);
      return json({ accepted: true, eventId: header.eventId, encryptedOnly: true });
    }

    if (action === "receipt") {
      const receipt = body.receipt as Record<string, any>;
      const certificate = String(body.certificate || "");
      if (!receipt || !certificate) return json({ error: "Receipt and certificate required" }, 400);
      const claims = await verifyJwt(certificate);
      if (!await activeMember(String(claims.group_id), user.id) || claims.profile_id !== user.id) return json({ error: "Receipt issuer must be the signed-in active member" }, 403);
      const signing = unb64u(claims.signing_public_key);
      const publicJwk = { kty: "EC", crv: "P-256", x: b64u(signing.slice(1,33)), y: b64u(signing.slice(33,65)), ext: true };
      const unsigned = { eventId: receipt.eventId, relayDeviceFingerprint: receipt.relayDeviceFingerprint, hopCount: receipt.hopCount, observedAt: receipt.observedAt };
      const verified = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, await crypto.subtle.importKey("jwk", publicJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]), unb64u(String(receipt.signature || "")), enc.encode(canonical(unsigned)));
      if (!verified || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(receipt.eventId || "")) || !Number.isInteger(receipt.hopCount) || receipt.hopCount < 0 || receipt.hopCount > 6) return json({ error: "Invalid relay receipt signature, event ID or hop count" }, 401);
      const { error } = await admin.from("mesh_receipts").upsert({ group_id: claims.group_id, message_id: receipt.eventId, source_device_id: claims.device_id, reporting_device_id: claims.device_id, state: "relayed", hop_count: receipt.hopCount, observed_at: receipt.observedAt, signature: receipt.signature, certificate }, { onConflict: "message_id,reporting_device_id,state", ignoreDuplicates: true });
      if (error) throw error;
      return json({ accepted: true });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (error) {
    console.error("mesh-control", error instanceof Error ? error.message : String(error));
    return json({ error: error instanceof Error ? error.message : "Mesh operation failed" }, 400);
  }
});
