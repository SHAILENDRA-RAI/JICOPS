import { supabase } from "../supabase/client";
import { jicopsMesh } from "../platform/jicops-mesh";
import {
  clearMeshSession, createDeviceIdentity, loadMeshSession, meshCaPublicJwk,
  saveMeshSession, unwrapGroupKey, verifyMembershipCertificate,
  type MeshSession,
} from "./crypto";

const encoder = new TextEncoder();
const b64url = (bytes: Uint8Array) => {
  let binary = "";
  bytes.forEach((byte) => binary += String.fromCharCode(byte));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
};

export class MeshSessionManager {
  private activeGroupId: string | null = null;

  async get(groupId: string): Promise<MeshSession | null> {
    return loadMeshSession(groupId);
  }

  /** Call only after the member explicitly opts into Mesh Mode. */
  async enable(groupId: string, profileId: string, consentGiven: boolean): Promise<MeshSession> {
    if (!consentGiven) throw new Error("Explicit Mesh Mode consent is required");
    if (import.meta.env.VITE_ENABLE_MESH_BETA !== "true") throw new Error("Mesh beta is disabled in this build");
    const device = await createDeviceIdentity();
    const platform = await jicopsMesh.platform();
    const challenge = await supabase.functions.invoke("mesh-control", {
      body: {
        action: "challenge", groupId, deviceId: device.deviceId, platform,
        signingPublicKey: device.signingPublicKey,
        agreementPublicKey: device.agreementPublicKey,
      },
    });
    if (challenge.error) throw challenge.error;
    const challengeValue = challenge.data?.challenge;
    if (typeof challengeValue !== "string") throw new Error("Mesh server did not issue a registration challenge");
    const proof = await jicopsMesh.signBytes(b64url(encoder.encode(challengeValue)));
    const issued = await supabase.functions.invoke("mesh-control", {
      body: { action: "issue", groupId, deviceId: device.deviceId, proof },
    });
    if (issued.error) throw issued.error;
    const data = issued.data;
    if (!data?.certificate || !data?.groupKeyWrap || !data?.claims) throw new Error("Mesh certificate response is incomplete");
    const ca = meshCaPublicJwk();
    const claims = await verifyMembershipCertificate(data.certificate, ca, {
      groupId, profileId, deviceId: device.deviceId,
    });
    const groupKey = await unwrapGroupKey({
      peerEphemeralPublicKey: data.groupKeyWrap.ephemeralPublicKey,
      nonce: data.groupKeyWrap.nonce,
      ciphertext: data.groupKeyWrap.ciphertext,
      groupId, deviceId: device.deviceId, epoch: claims.key_epoch,
    });
    const signingPublicJwk = {
      kty: "EC", crv: "P-256", x: data.claims.signingX, y: data.claims.signingY, ext: true,
    } as JsonWebKey;
    const agreementPublicJwk = {
      kty: "EC", crv: "P-256", x: data.claims.agreementX, y: data.claims.agreementY, ext: true,
    } as JsonWebKey;
    const groupTag = claims.group_tag;
    const session: MeshSession = {
      device, profileId, groupId, groupTag, keyEpoch: claims.key_epoch,
      certificate: data.certificate,
      certificateExpiresAt: new Date(claims.exp * 1000).toISOString(),
      groupKey, signingPublicJwk, agreementPublicJwk,
    };
    await saveMeshSession(session);
    await jicopsMesh.configure({
      consent: true,
      securityReady: true,
      deviceFingerprint: device.fingerprint,
      certificateExpiresAt: session.certificateExpiresAt,
    });
    this.activeGroupId = groupId;
    return session;
  }

  async disable(groupId: string): Promise<void> {
    // Disable locally first, even when the device is offline. The server-side
    // revocation is best-effort and must not leave the local UI/session active.
    await jicopsMesh.stop();
    await jicopsMesh.configure({ consent: false, securityReady: false, deviceFingerprint: "", certificateExpiresAt: "" });
    await clearMeshSession(groupId);
    this.activeGroupId = null;
    const { error } = await supabase.functions.invoke("mesh-control", { body: { action: "revoke", groupId } });
    if (error) {
      throw new Error(`Mesh was disabled on this device, but server revocation could not be confirmed: ${error.message}`);
    }
  }

  getActiveGroupId() { return this.activeGroupId; }
}

export const meshSession = new MeshSessionManager();
