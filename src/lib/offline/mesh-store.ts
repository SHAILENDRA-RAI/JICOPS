import { openDB, type IDBPDatabase } from "idb";
import type {
  MeshEnvelope,
  MeshDeliveryState,
  MeshRelayReceipt,
} from "./mesh";

export interface MeshOutboxRecord {
  eventId: string;
  envelope: MeshEnvelope;
  state: MeshDeliveryState;
  attempts: number;
  nextAttemptAt: number;
  createdAt: string;
  lastError?: string;
}

export interface MeshInboxRecord {
  eventId: string;
  envelope: MeshEnvelope & { certificate?: string };
  receivedAt: string;
  processed: boolean;
  verified?: boolean;
  decryptedPayload?: unknown;
  sourceProfileId?: string;
  sourceDeviceId?: string;
}

export interface MeshSeenRecord {
  eventId: string;
  expiresAt: number;
  highestHop: number;
}

export interface MeshPeerRecord {
  fingerprint: string;
  lastSeenAt: string;
  verified: boolean;
  capabilities: string[];
}

interface MeshDatabase {
  outbox: MeshOutboxRecord;
  inbox: MeshInboxRecord;
  seen: MeshSeenRecord;
  peers: MeshPeerRecord;
  receipts: MeshRelayReceipt;
}

export class MeshStore {
  private db?: IDBPDatabase<MeshDatabase>;

  async init(): Promise<void> {
    this.db = await openDB<MeshDatabase>(
      "jicops-mesh-store",
      1,
      {
        upgrade(db) {
          if (!db.objectStoreNames.contains("outbox")) {
            const store = db.createObjectStore("outbox", {
              keyPath: "eventId",
            });
            store.createIndex("state", "state");
            store.createIndex("nextAttemptAt", "nextAttemptAt");
          }

          if (!db.objectStoreNames.contains("inbox")) {
            const store = db.createObjectStore("inbox", {
              keyPath: "eventId",
            });
            store.createIndex("processed", "processed");
          }

          if (!db.objectStoreNames.contains("seen")) {
            db.createObjectStore("seen", {
              keyPath: "eventId",
            });
          }

          if (!db.objectStoreNames.contains("peers")) {
            db.createObjectStore("peers", {
              keyPath: "fingerprint",
            });
          }

          if (!db.objectStoreNames.contains("receipts")) {
            db.createObjectStore("receipts", {
              keyPath: ["eventId", "relayDeviceFingerprint"],
            });
          }
        },
      },
    );
  }

  private ready(): IDBPDatabase<MeshDatabase> {
    if (!this.db) {
      throw new Error("MeshStore is not initialized");
    }
    return this.db;
  }

  async enqueue(record: MeshOutboxRecord): Promise<void> {
    await this.ready().put("outbox", record);
  }

  async getOutbox(): Promise<MeshOutboxRecord[]> {
    return this.ready().getAll("outbox");
  }

  async removeOutbox(eventId: string): Promise<void> {
    await this.ready().delete("outbox", eventId);
  }

  async updateOutbox(
    eventId: string,
    patch: Partial<MeshOutboxRecord>,
  ): Promise<void> {
    const db = this.ready();
    const current = await db.get("outbox", eventId);

    if (!current) return;

    await db.put("outbox", {
      ...current,
      ...patch,
    });
  }

  async receive(record: MeshInboxRecord): Promise<void> {
    await this.ready().put("inbox", record);
  }

  async pendingInbox(): Promise<MeshInboxRecord[]> {
    return this.ready().getAllFromIndex("inbox", "processed", false);
  }

  async getInbox(): Promise<MeshInboxRecord[]> {
    return this.ready().getAll("inbox");
  }

  async markProcessed(eventId: string): Promise<void> {
    const db = this.ready();
    const record = await db.get("inbox", eventId);

    if (record) {
      await db.put("inbox", {
        ...record,
        processed: true,
      });
    }
  }

  async getSeen(eventId: string): Promise<MeshSeenRecord | undefined> {
    return this.ready().get("seen", eventId);
  }

  async markSeen(record: MeshSeenRecord): Promise<void> {
    await this.ready().put("seen", record);
  }

  async addReceipt(receipt: MeshRelayReceipt): Promise<void> {
    await this.ready().put("receipts", receipt);
  }

  async getReceipts(eventId: string): Promise<MeshRelayReceipt[]> {
    const all = await this.ready().getAll("receipts");
    return all.filter((receipt) => receipt.eventId === eventId);
  }

  async updatePeer(peer: MeshPeerRecord): Promise<void> {
    await this.ready().put("peers", peer);
  }

  async getPeers(): Promise<MeshPeerRecord[]> {
    return this.ready().getAll("peers");
  }

  async purgeExpired(now = Date.now()): Promise<void> {
    const db = this.ready();
    const tx = db.transaction(
      ["outbox", "inbox", "seen"],
      "readwrite",
    );

    const [outbox, inbox, seen] = await Promise.all([
      tx.objectStore("outbox").getAll(),
      tx.objectStore("inbox").getAll(),
      tx.objectStore("seen").getAll(),
    ]);

    for (const item of outbox) {
      if (Date.parse(item.envelope.header.expiresAt) <= now) {
        await tx.objectStore("outbox").delete(item.eventId);
      }
    }

    for (const item of inbox) {
      if (Date.parse(item.envelope.header.expiresAt) <= now) {
        await tx.objectStore("inbox").delete(item.eventId);
      }
    }

    for (const item of seen) {
      if (item.expiresAt <= now) {
        await tx.objectStore("seen").delete(item.eventId);
      }
    }

    await tx.done;
  }
}

export const meshStore = new MeshStore();
