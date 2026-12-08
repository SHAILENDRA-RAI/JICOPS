import { canRelay, validateMeshEnvelope, type MeshEnvelope, type MeshRelayReceipt } from "./mesh";
import { meshStore, type MeshOutboxRecord } from "./mesh-store";
import { jicopsMesh, type MeshReceivedEvent } from "../platform/jicops-mesh";
import { createSecureEnvelope, decryptSecureEnvelope, loadMeshSession, meshCaPublicJwk, verifySecureEnvelope } from "../mesh/crypto";
import { supabase } from "../supabase/client";

function nextMeshSequence(groupId: string, deviceId: string): number {
  const key = `jicops:mesh-seq:${groupId}:${deviceId}`;
  const previous = Number(localStorage.getItem(key) || "0");
  const next = Math.max(Number.isSafeInteger(previous) ? previous + 1 : 1, Date.now() * 1000);
  localStorage.setItem(key, String(next));
  return next;
}

export class MeshRouter {
  private running = false;
  private groupId: string | null = null;
  private listeners: Array<{ remove: () => Promise<void> }> = [];
  private cloudTimer?: number;

  async init(): Promise<void> { await meshStore.init(); await meshStore.purgeExpired(); }

  async start(groupId: string): Promise<void> {
    if (this.running && this.groupId === groupId) return;
    await this.stop();
    const session = await loadMeshSession(groupId);
    if (!session) throw new Error("No valid mesh membership certificate is installed for this group.");
    const capabilities = await jicopsMesh.capabilities();
    if (!capabilities.supported) throw new Error(capabilities.limitation || "Native BLE mesh is unavailable.");
    const permissions = await jicopsMesh.requestPermissions();
    if (!permissions.granted) throw new Error(`Bluetooth permissions are missing: ${permissions.missing.join(", ")}`);
    this.groupId = groupId;
    this.listeners.push(await jicopsMesh.onMessageReceived((event) => { void this.handleIncoming(event); }));
    this.listeners.push(await jicopsMesh.onStateChanged((state) => { if (state === "connected" || state === "discovering") void this.flushOutbox(); }));
    this.listeners.push(await jicopsMesh.onRelayReceipt((receipt) => { void this.acceptVerifiedReceipt(receipt); }));
    try {
      const started = await jicopsMesh.start();
      if (started.state === "error" || started.state === "unavailable") throw new Error("Native BLE transport did not start.");
    } catch (error) {
      this.listeners.forEach((listener) => { void listener.remove(); });
      this.listeners = [];
      this.groupId = null;
      throw error;
    }
    this.running = true;
    window.addEventListener("online", this.onOnline);
    this.cloudTimer = window.setInterval(() => { void this.flushCloud(); }, 30_000);
    await this.flushOutbox();
    await this.flushCloud();
  }

  private onOnline = () => { void this.flushCloud(); };

  async stop(): Promise<void> {
    this.listeners.forEach((listener) => { void listener.remove(); });
    this.listeners = [];
    if (this.cloudTimer !== undefined) window.clearInterval(this.cloudTimer);
    this.cloudTimer = undefined;
    window.removeEventListener("online", this.onOnline);
    if (this.running) await jicopsMesh.stop();
    this.running = false;
    this.groupId = null;
  }

  get isRunning(): boolean { return this.running; }

  async queue(envelope: MeshEnvelope & { certificate?: string }, groupId = this.groupId): Promise<void> {
    if (!groupId) throw new Error("A group ID is required to queue a mesh envelope.");
    const session = await loadMeshSession(groupId);
    if (!session) throw new Error("Mesh session is missing or expired.");
    const result = await verifySecureEnvelope(envelope, groupId, meshCaPublicJwk());
    if (!result.valid) throw new Error(`Cryptographic envelope verification failed: ${result.reason}`);
    if (result.claims.profile_id !== session.profileId || result.claims.device_id !== session.device.deviceId) throw new Error("Cannot queue an envelope signed by another device.");
    const structural = validateMeshEnvelope(envelope);
    if (!structural.valid) throw new Error(`Invalid mesh envelope: ${structural.reason}`);
    const record: MeshOutboxRecord = { eventId: envelope.header.eventId, envelope, state: "queued", attempts: 0, nextAttemptAt: Date.now(), createdAt: new Date().toISOString() };
    await meshStore.enqueue(record);
    // Prevent a device from treating its own relayed copy as an incoming message.
    await meshStore.markSeen({ eventId: envelope.header.eventId, expiresAt: Date.parse(envelope.header.expiresAt), highestHop: 0 });
    if (this.running && this.groupId === groupId) await this.flushOutbox();
  }

  async flushOutbox(): Promise<void> {
    if (!this.running || !this.groupId) return;
    const session = await loadMeshSession(this.groupId);
    if (!session) return;
    const pending = (await meshStore.getOutbox()).sort((a, b) => a.envelope.header.priority - b.envelope.header.priority || Date.parse(a.createdAt) - Date.parse(b.createdAt));
    for (const record of pending) {
      if (record.nextAttemptAt > Date.now() || ["delivered", "read", "expired", "delivery_not_confirmed"].includes(record.state)) continue;
      const structural = validateMeshEnvelope(record.envelope);
      if (!structural.valid) { await meshStore.updateOutbox(record.eventId, { state: structural.reason === "expired" ? "expired" : "delivery_not_confirmed" }); continue; }
      const verified = await verifySecureEnvelope(record.envelope, this.groupId, meshCaPublicJwk());
      if (!verified.valid || verified.claims.device_id !== session.device.deviceId) {
        await meshStore.updateOutbox(record.eventId, { state: "delivery_not_confirmed", lastError: verified.valid ? "Source device mismatch" : verified.reason });
        continue;
      }
      try {
        const result = await jicopsMesh.send(record.envelope, 0);
        if (result.acceptedByNearbyPeer) await meshStore.updateOutbox(record.eventId, { state: "sent_to_nearby", attempts: record.attempts + 1, nextAttemptAt: Date.now() + 30_000, lastError: undefined });
        else await this.retry(record, "No nearby GATT peer accepted the packet.");
      } catch (error) { await this.retry(record, error instanceof Error ? error.message : "BLE transfer failed"); }
    }
  }

  private async retry(record: MeshOutboxRecord, message: string): Promise<void> {
    const attempts = record.attempts + 1;
    const delay = Math.min(5 * 60_000, 5_000 * 2 ** Math.min(attempts, 6));
    await meshStore.updateOutbox(record.eventId, { attempts, nextAttemptAt: Date.now() + delay, lastError: message, state: attempts >= 10 ? "delivery_not_confirmed" : "queued" });
  }

  async sendReceipt(eventId: string, state: "relayed" | "delivered" | "read", hopCount = 0): Promise<void> {
    if (!this.groupId) return;
    const session = await loadMeshSession(this.groupId);
    if (!session) return;
    const marker = `jicops:mesh-receipt:${this.groupId}:${eventId}:${state}:${session.profileId}`;
    if (localStorage.getItem(marker)) return;
    const envelope = await createSecureEnvelope({
      eventType: "delivery.receipt",
      originSequence: nextMeshSequence(this.groupId, session.device.deviceId),
      session,
      payload: { eventId, state, hopCount, recipientProfileId: session.profileId, observedAt: new Date().toISOString() },
    });
    await this.queue(envelope, this.groupId);
    localStorage.setItem(marker, "1");
  }

  private async handleIncoming(event: MeshReceivedEvent): Promise<void> {
    if (!this.groupId) return;
    const envelope = event.envelope;
    const session = await loadMeshSession(this.groupId);
    if (!session) return;
    const verified = await verifySecureEnvelope(envelope, this.groupId, meshCaPublicJwk());
    if (!verified.valid || verified.claims.device_id === session.device.deviceId) return;
    const seen = await meshStore.getSeen(envelope.header.eventId);
    if (seen) return;
    let payload: unknown;
    try { payload = await decryptSecureEnvelope<unknown>(envelope, session); } catch { return; }
    await meshStore.markSeen({ eventId: envelope.header.eventId, expiresAt: Date.parse(envelope.header.expiresAt), highestHop: event.hopCount });
    await meshStore.receive({ eventId: envelope.header.eventId, envelope, receivedAt: event.receivedAt, processed: true, verified: true, decryptedPayload: payload, sourceProfileId: verified.claims.profile_id, sourceDeviceId: verified.claims.device_id } as never);

    if (navigator.onLine) void supabase.functions.invoke("mesh-control", { body: { action: "reconcile", envelope } }).catch(() => undefined);

    if (envelope.header.eventType === "delivery.receipt") {
      const receipt = payload as { eventId?: string; state?: string; recipientProfileId?: string };
      if (receipt?.eventId && receipt.recipientProfileId === verified.claims.profile_id) {
        const nextState = receipt.state === "read" ? "read" : receipt.state === "delivered" ? "delivered" : receipt.state === "relayed" ? "relayed" : null;
        if (nextState) {
          const ownOutbox = await meshStore.getOutbox();
          if (ownOutbox.some((row) => row.eventId === receipt.eventId)) await meshStore.updateOutbox(receipt.eventId, { state: nextState });
        }
      }
    } else {
      // A source envelope reaching this device earns a signed application receipt.
      await this.sendReceipt(envelope.header.eventId, "delivered");
    }

    // The opaque source envelope is relayed unchanged. The hop count is out-of-band
    // transport metadata and each receiver authenticates the source envelope again.
    const hopLimit = envelope.header.hopLimit;
    if (event.hopCount < hopLimit && canRelay(envelope, event.hopCount, false)) {
      const relayed = await jicopsMesh.send(envelope, event.hopCount + 1, event.peerFingerprint).catch(() => ({ acceptedByNearbyPeer: false }));
      if (relayed.acceptedByNearbyPeer) await this.sendReceipt(envelope.header.eventId, "relayed", event.hopCount + 1);
    }
    void this.flushCloud();
  }

  async acceptVerifiedReceipt(receipt: MeshRelayReceipt): Promise<void> {
    const session = this.groupId ? await loadMeshSession(this.groupId) : null;
    if (!session || receipt.hopCount < 0 || receipt.hopCount > 6) return;
    await meshStore.addReceipt(receipt);
    const outbox = await meshStore.getOutbox();
    if (outbox.some((row) => row.eventId === receipt.eventId)) await meshStore.updateOutbox(receipt.eventId, { state: "relayed" });
  }

  async flushCloud(): Promise<void> {
    if (!this.groupId || !navigator.onLine) return;
    const rows = await meshStore.getOutbox();
    for (const row of rows) {
      if (row.state === "expired" || row.state === "delivery_not_confirmed") continue;
      const { error } = await supabase.functions.invoke("mesh-control", { body: { action: "reconcile", envelope: row.envelope } });
      // A cloud write is reconciliation, not a nearby or recipient acknowledgement.
      if (error) continue;
    }

    // Receipts are themselves encrypted/signed mesh envelopes in the cloud log.
    // Apply them locally only after CA, origin signature, ciphertext hash, and AEAD checks.
    const session = await loadMeshSession(this.groupId);
    if (!session) return;
    const { data: receiptRows } = await supabase.from("mesh_events")
      .select("event_id,encrypted_envelope,received_at")
      .eq("group_id", this.groupId).eq("event_type", "delivery.receipt")
      .gt("expires_at", new Date().toISOString()).order("received_at", { ascending: false }).limit(100);
    for (const row of receiptRows ?? []) {
      const receiptEnvelope = row.encrypted_envelope as MeshEnvelope & { certificate?: string };
      if (await meshStore.getSeen(String(row.event_id))) continue;
      const verified = await verifySecureEnvelope(receiptEnvelope, this.groupId, meshCaPublicJwk());
      if (!verified.valid || verified.claims.device_id === session.device.deviceId) continue;
      try {
        const receipt = await decryptSecureEnvelope<{ eventId?: string; state?: string; recipientProfileId?: string }>(receiptEnvelope, session);
        if (!receipt.eventId || receipt.recipientProfileId !== verified.claims.profile_id) continue;
        const nextState = receipt.state === "read" ? "read" : receipt.state === "delivered" ? "delivered" : receipt.state === "relayed" ? "relayed" : null;
        if (nextState) {
          const ownOutbox = await meshStore.getOutbox();
          if (ownOutbox.some((item) => item.eventId === receipt.eventId)) await meshStore.updateOutbox(receipt.eventId, { state: nextState });
        }
        await meshStore.markSeen({ eventId: String(row.event_id), expiresAt: Date.parse(receiptEnvelope.header.expiresAt), highestHop: 0 });
      } catch { /* It may belong to a previous group-key epoch not installed on this device. */ }
    }
  }
}

export const meshRouter = new MeshRouter();
