import {
  canRelay,
  validateMeshEnvelope,
  type MeshEnvelope,
  type MeshRelayReceipt,
} from "./mesh";

import {
  meshStore,
  type MeshOutboxRecord,
} from "./mesh-store";

import {
  jicopsMesh,
  type MeshReceivedEvent,
} from "../platform/jicops-mesh";

export class MeshRouter {
  private running = false;
  private unsubscribe?: { remove: () => Promise<void> };

  async init(): Promise<void> {
    await meshStore.init();
    await meshStore.purgeExpired();
  }

  async start(): Promise<void> {
    if (this.running) return;

    const capabilities = await jicopsMesh.capabilities();

    if (!capabilities.supported) {
      throw new Error(
        capabilities.limitation ?? "Mesh transport is unavailable",
      );
    }

    const permissions = await jicopsMesh.requestPermissions();

    if (!permissions.granted) {
      throw new Error(
        `Missing Bluetooth permissions: ${permissions.missing.join(", ")}`,
      );
    }

    const started = await jicopsMesh.start();

    if (started.state === "error" || started.state === "unavailable") {
      throw new Error("Native mesh transport failed to start");
    }

    this.unsubscribe = await jicopsMesh.onMessageReceived(
      (event) => {
        void this.handleIncoming(event);
      },
    );

    this.running = true;
    await this.flushOutbox();
  }

  async stop(): Promise<void> {
    if (!this.running) return;

    await this.unsubscribe?.remove();
    this.unsubscribe = undefined;

    await jicopsMesh.stop();
    this.running = false;
  }

  async queue(envelope: MeshEnvelope): Promise<void> {
    const validation = validateMeshEnvelope(envelope);

    if (!validation.valid) {
      throw new Error(`Invalid mesh envelope: ${validation.reason}`);
    }

    const record: MeshOutboxRecord = {
      eventId: envelope.header.eventId,
      envelope,
      state: "queued",
      attempts: 0,
      nextAttemptAt: Date.now(),
      createdAt: new Date().toISOString(),
    };

    await meshStore.enqueue(record);

    if (this.running) {
      await this.flushOutbox();
    }
  }

  async flushOutbox(): Promise<void> {
    if (!this.running) return;

    const now = Date.now();

    const pending = await meshStore.getOutbox();

    pending.sort((a, b) => {
      const priorityDifference =
        a.envelope.header.priority -
        b.envelope.header.priority;

      if (priorityDifference !== 0) {
        return priorityDifference;
      }

      return (
        Date.parse(a.createdAt) -
        Date.parse(b.createdAt)
      );
    });

    for (const record of pending) {
      if (record.nextAttemptAt > now) continue;

      const validation = validateMeshEnvelope(record.envelope);

      if (!validation.valid) {
        await meshStore.updateOutbox(record.eventId, {
          state:
            validation.reason === "expired"
              ? "expired"
              : "delivery_not_confirmed",
        });

        continue;
      }

      try {
        const result = await jicopsMesh.send(record.envelope);

        if (result.acceptedByNearbyPeer) {
          await meshStore.updateOutbox(record.eventId, {
            state: "sent_to_nearby",
            attempts: record.attempts + 1,
            nextAttemptAt: Date.now() + 30_000,
            lastError: undefined,
          });
        } else {
          await this.retry(record, "No nearby peer accepted the event");
        }
      } catch (error) {
        await this.retry(
          record,
          error instanceof Error ? error.message : "Unknown transport error",
        );
      }
    }
  }

  private async retry(
    record: MeshOutboxRecord,
    message: string,
  ): Promise<void> {
    const attempts = record.attempts + 1;
    const delay = Math.min(
      5 * 60_000,
      5_000 * 2 ** Math.min(attempts, 6),
    );

    await meshStore.updateOutbox(record.eventId, {
      attempts,
      nextAttemptAt: Date.now() + delay,
      lastError: message,
      state:
        attempts >= 10
          ? "delivery_not_confirmed"
          : "queued",
    });
  }

  private async handleIncoming(
    event: MeshReceivedEvent,
  ): Promise<void> {
    const envelope = event.envelope;
    const validation = validateMeshEnvelope(envelope);

    if (!validation.valid) return;

    const eventId = envelope.header.eventId;
    const seen = await meshStore.getSeen(eventId);

    if (seen) return;

    await meshStore.markSeen({
      eventId,
      expiresAt: Date.parse(envelope.header.expiresAt),
      highestHop: event.hopCount,
    });

    await meshStore.receive({
      eventId,
      envelope,
      receivedAt: event.receivedAt,
      processed: false,
    });

    /*
     * Decryption, certificate validation and signature verification
     * must happen before the envelope is forwarded or shown in Chat.
     *
     * The native crypto adapter is not installed yet, so this router
     * does not promote received data into trusted JICOPS messages.
     */
  }

  async acceptVerifiedReceipt(
    receipt: MeshRelayReceipt,
  ): Promise<void> {
    await meshStore.addReceipt(receipt);
  }

  async shouldRelay(
    envelope: MeshEnvelope,
    highestObservedHop: number,
  ): Promise<boolean> {
    const seen = await meshStore.getSeen(
      envelope.header.eventId,
    );

    return canRelay(
      envelope,
      highestObservedHop,
      Boolean(seen),
    );
  }
}

export const meshRouter = new MeshRouter();
