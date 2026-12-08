import { Capacitor } from "@capacitor/core";
import {
  CapacitorSQLite,
  SQLiteConnection,
  type SQLiteDBConnection,
} from "@capacitor-community/sqlite";
import { openDB, type IDBPDatabase } from "idb";

export type CacheBucket =
  | "members"
  | "locations"
  | "activities"
  | "checkins"
  | "itinerary"
  | "announcements"
  | "meetups"
  | "routes"
  | "map-regions";

export type SyncOperationType =
  | "location_state"
  | "location"
  | "activity"
  | "checkin"
  | "emergency";

export type SyncOperation = {
  id: string;
  type: SyncOperationType;
  groupId: string;
  profileId: string;
  payload: Record<string, unknown>;
  createdAt: string;
  attempts: number;
  /** Epoch milliseconds. Missing on legacy queue rows means immediately due. */
  nextAttemptAt?: number;
  lastError?: string;
};

export type CachedValue<T = unknown> = {
  bucket: CacheBucket;
  key: string;
  value: T;
  updatedAt: string;
};

const CACHE_TTL_MS: Record<CacheBucket, number> = {
  members: 7 * 24 * 60 * 60_000,
  locations: 24 * 60 * 60_000,
  activities: 7 * 24 * 60 * 60_000,
  checkins: 30 * 24 * 60 * 60_000,
  itinerary: 30 * 24 * 60 * 60_000,
  announcements: 30 * 24 * 60 * 60_000,
  meetups: 30 * 24 * 60 * 60_000,
  routes: 7 * 24 * 60 * 60_000,
  "map-regions": 30 * 24 * 60 * 60_000,
};

interface OfflineStore {
  init(): Promise<void>;
  putCache<T>(bucket: CacheBucket, key: string, value: T): Promise<void>;
  getCache<T>(bucket: CacheBucket, key: string): Promise<CachedValue<T> | undefined>;
  listCache<T>(bucket: CacheBucket): Promise<CachedValue<T>[]>;
  pruneExpiredCache(now?: number): Promise<number>;
  enqueue(operation: SyncOperation): Promise<void>;
  pending(): Promise<SyncOperation[]>;
  removeOperation(id: string): Promise<void>;
  removeOperations(types: SyncOperationType[], profileId: string, groupId: string): Promise<void>;
  failOperation(id: string, message: string, nextAttemptAt: number): Promise<void>;
  setMeta(key: string, value: string): Promise<void>;
  getMeta(key: string): Promise<string | undefined>;
}

function isExpired(record: CachedValue, now = Date.now()): boolean {
  const updatedAt = Date.parse(record.updatedAt);
  if (!Number.isFinite(updatedAt)) return false;
  return now - updatedAt > CACHE_TTL_MS[record.bucket];
}

function safeJsonParse<T>(value: string): T | undefined {
  try {
    return JSON.parse(value) as T;
  } catch {
    return undefined;
  }
}

export class WebOfflineStore implements OfflineStore {
  private db?: IDBPDatabase;

  async init(): Promise<void> {
    this.db = await openDB("jicops-offline", 2, {
      upgrade(database, _oldVersion, _newVersion, transaction) {
        const cache = database.objectStoreNames.contains("cache")
          ? transaction.objectStore("cache")
          : database.createObjectStore("cache", { keyPath: ["bucket", "key"] });
        if (!cache.indexNames.contains("bucket")) {
          cache.createIndex("bucket", "bucket");
        }
        if (!cache.indexNames.contains("updatedAt")) {
          cache.createIndex("updatedAt", "updatedAt");
        }

        const queue = database.objectStoreNames.contains("sync_queue")
          ? transaction.objectStore("sync_queue")
          : database.createObjectStore("sync_queue", { keyPath: "id" });
        if (!queue.indexNames.contains("createdAt")) {
          queue.createIndex("createdAt", "createdAt");
        }
        if (!queue.indexNames.contains("profileId")) {
          queue.createIndex("profileId", "profileId");
        }
        if (!queue.indexNames.contains("groupId")) {
          queue.createIndex("groupId", "groupId");
        }

        if (!database.objectStoreNames.contains("meta")) {
          database.createObjectStore("meta");
        }
      },
    });
  }

  private ready(): IDBPDatabase {
    if (!this.db) throw new Error("Offline store is not ready.");
    return this.db;
  }

  async putCache<T>(bucket: CacheBucket, key: string, value: T): Promise<void> {
    await this.ready().put("cache", {
      bucket,
      key,
      value,
      updatedAt: new Date().toISOString(),
    });
  }

  async getCache<T>(bucket: CacheBucket, key: string): Promise<CachedValue<T> | undefined> {
    const db = this.ready();
    const record = await db.get("cache", [bucket, key]) as CachedValue<T> | undefined;
    if (record && isExpired(record)) {
      await db.delete("cache", [bucket, key]);
      return undefined;
    }
    return record;
  }

  async listCache<T>(bucket: CacheBucket): Promise<CachedValue<T>[]> {
    const db = this.ready();
    const records = await db.getAllFromIndex("cache", "bucket", bucket) as CachedValue<T>[];
    const fresh: CachedValue<T>[] = [];
    const tx = db.transaction("cache", "readwrite");
    for (const record of records) {
      if (isExpired(record)) {
        await tx.store.delete([record.bucket, record.key]);
      } else {
        fresh.push(record);
      }
    }
    await tx.done;
    return fresh;
  }

  async pruneExpiredCache(now = Date.now()): Promise<number> {
    const db = this.ready();
    const tx = db.transaction("cache", "readwrite");
    const records = await tx.store.getAll() as CachedValue[];
    let removed = 0;
    for (const record of records) {
      if (isExpired(record, now)) {
        await tx.store.delete([record.bucket, record.key]);
        removed += 1;
      }
    }
    await tx.done;
    return removed;
  }

  async enqueue(operation: SyncOperation): Promise<void> {
    const tx = this.ready().transaction("sync_queue", "readwrite");
    const existing = await tx.store.get(operation.id);
    // Re-draining the same native GPS sample must not reset its retry history.
    if (!existing) await tx.store.add(operation);
    await tx.done;
  }

  async pending(): Promise<SyncOperation[]> {
    return this.ready().getAll("sync_queue") as Promise<SyncOperation[]>;
  }

  async removeOperation(id: string): Promise<void> {
    await this.ready().delete("sync_queue", id);
  }

  async removeOperations(types: SyncOperationType[], profileId: string, groupId: string): Promise<void> {
    if (!types.length) return;
    const tx = this.ready().transaction("sync_queue", "readwrite");
    const operations = await tx.store.getAll() as SyncOperation[];
    for (const operation of operations) {
      if (operation.profileId === profileId && operation.groupId === groupId && types.includes(operation.type)) {
        await tx.store.delete(operation.id);
      }
    }
    await tx.done;
  }

  async failOperation(id: string, message: string, nextAttemptAt: number): Promise<void> {
    const db = this.ready();
    const operation = await db.get("sync_queue", id) as SyncOperation | undefined;
    if (!operation) return;
    await db.put("sync_queue", {
      ...operation,
      attempts: (operation.attempts ?? 0) + 1,
      nextAttemptAt,
      lastError: message,
    });
  }

  async setMeta(key: string, value: string): Promise<void> {
    await this.ready().put("meta", value, key);
  }

  async getMeta(key: string): Promise<string | undefined> {
    return this.ready().get("meta", key) as Promise<string | undefined>;
  }
}

export class NativeOfflineStore implements OfflineStore {
  private connection?: SQLiteDBConnection;

  async init(): Promise<void> {
    const sqlite = new SQLiteConnection(CapacitorSQLite);
    const consistency = await sqlite.checkConnectionsConsistency();
    const present = (await sqlite.isConnection("jicops", false)).result;
    this.connection = consistency.result && present
      ? await sqlite.retrieveConnection("jicops", false)
      : await sqlite.createConnection("jicops", false, "no-encryption", 1, false);

    await this.connection.open();
    await this.connection.execute(`
      CREATE TABLE IF NOT EXISTS offline_cache (
        bucket TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (bucket, key)
      );
      CREATE TABLE IF NOT EXISTS sync_queue (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        group_id TEXT NOT NULL,
        profile_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        next_attempt_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS offline_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sync_queue_account_time
        ON sync_queue(profile_id, group_id, created_at);
    `);

    // Upgrade databases created by the previous JICOPS offline-store version.
    const columns = await this.connection.query("PRAGMA table_info(sync_queue)");
    const hasRetryColumn = (columns.values ?? []).some((column: any) => column.name === "next_attempt_at");
    if (!hasRetryColumn) {
      await this.connection.execute(
        "ALTER TABLE sync_queue ADD COLUMN next_attempt_at INTEGER NOT NULL DEFAULT 0",
      );
    }
  }

  private ready(): SQLiteDBConnection {
    if (!this.connection) throw new Error("Offline store is not ready.");
    return this.connection;
  }

  async putCache<T>(bucket: CacheBucket, key: string, value: T): Promise<void> {
    await this.ready().run(
      "INSERT OR REPLACE INTO offline_cache(bucket,key,value,updated_at) VALUES(?,?,?,?)",
      [bucket, key, JSON.stringify(value), new Date().toISOString()],
    );
  }

  async getCache<T>(bucket: CacheBucket, key: string): Promise<CachedValue<T> | undefined> {
    const result = await this.ready().query(
      "SELECT bucket,key,value,updated_at FROM offline_cache WHERE bucket=? AND key=?",
      [bucket, key],
    );
    const row = result.values?.[0];
    if (!row) return undefined;
    const record: CachedValue<T> = {
      bucket,
      key,
      value: safeJsonParse<T>(row.value),
      updatedAt: row.updated_at,
    } as CachedValue<T>;
    if (record.value === undefined || isExpired(record)) {
      await this.ready().run("DELETE FROM offline_cache WHERE bucket=? AND key=?", [bucket, key]);
      return undefined;
    }
    return record;
  }

  async listCache<T>(bucket: CacheBucket): Promise<CachedValue<T>[]> {
    const result = await this.ready().query(
      "SELECT bucket,key,value,updated_at FROM offline_cache WHERE bucket=? ORDER BY updated_at DESC",
      [bucket],
    );
    const fresh: CachedValue<T>[] = [];
    for (const row of result.values ?? []) {
      const value = safeJsonParse<T>(row.value);
      const record = { bucket, key: row.key, value, updatedAt: row.updated_at } as CachedValue<T>;
      if (value === undefined || isExpired(record)) {
        await this.ready().run("DELETE FROM offline_cache WHERE bucket=? AND key=?", [bucket, row.key]);
      } else {
        fresh.push(record);
      }
    }
    return fresh;
  }

  async pruneExpiredCache(now = Date.now()): Promise<number> {
    const result = await this.ready().query("SELECT bucket,key,updated_at FROM offline_cache");
    let removed = 0;
    for (const row of result.values ?? []) {
      const record = { bucket: row.bucket as CacheBucket, key: row.key, value: null, updatedAt: row.updated_at };
      if (isExpired(record, now)) {
        await this.ready().run("DELETE FROM offline_cache WHERE bucket=? AND key=?", [row.bucket, row.key]);
        removed += 1;
      }
    }
    return removed;
  }

  async enqueue(operation: SyncOperation): Promise<void> {
    await this.ready().run(
      `INSERT OR IGNORE INTO sync_queue
       (id,type,group_id,profile_id,payload,created_at,attempts,last_error,next_attempt_at)
       VALUES(?,?,?,?,?,?,?,?,?)`,
      [
        operation.id,
        operation.type,
        operation.groupId,
        operation.profileId,
        JSON.stringify(operation.payload),
        operation.createdAt,
        operation.attempts ?? 0,
        operation.lastError ?? null,
        operation.nextAttemptAt ?? 0,
      ],
    );
  }

  async pending(): Promise<SyncOperation[]> {
    const result = await this.ready().query(
      "SELECT * FROM sync_queue ORDER BY created_at ASC",
    );
    const operations: SyncOperation[] = [];
    for (const row of result.values ?? []) {
      const payload = safeJsonParse<Record<string, unknown>>(row.payload);
      if (!payload) continue;
      operations.push({
        id: row.id,
        type: row.type as SyncOperationType,
        groupId: row.group_id,
        profileId: row.profile_id,
        payload,
        createdAt: row.created_at,
        attempts: Number(row.attempts) || 0,
        nextAttemptAt: Number(row.next_attempt_at) || 0,
        lastError: row.last_error ?? undefined,
      });
    }
    return operations;
  }

  async removeOperation(id: string): Promise<void> {
    await this.ready().run("DELETE FROM sync_queue WHERE id=?", [id]);
  }

  async removeOperations(types: SyncOperationType[], profileId: string, groupId: string): Promise<void> {
    if (!types.length) return;
    const placeholders = types.map(() => "?").join(",");
    await this.ready().run(
      `DELETE FROM sync_queue WHERE profile_id=? AND group_id=? AND type IN (${placeholders})`,
      [profileId, groupId, ...types],
    );
  }

  async failOperation(id: string, message: string, nextAttemptAt: number): Promise<void> {
    await this.ready().run(
      "UPDATE sync_queue SET attempts=attempts+1,last_error=?,next_attempt_at=? WHERE id=?",
      [message, nextAttemptAt, id],
    );
  }

  async setMeta(key: string, value: string): Promise<void> {
    await this.ready().run(
      "INSERT OR REPLACE INTO offline_meta(key,value) VALUES(?,?)",
      [key, value],
    );
  }

  async getMeta(key: string): Promise<string | undefined> {
    const result = await this.ready().query(
      "SELECT value FROM offline_meta WHERE key=?",
      [key],
    );
    return result.values?.[0]?.value;
  }
}

export const offlineStore: OfflineStore = Capacitor.isNativePlatform()
  ? new NativeOfflineStore()
  : new WebOfflineStore();

let initPromise: Promise<void> | undefined;
export function initializeOfflineStore(): Promise<void> {
  if (!initPromise) {
    initPromise = offlineStore.init().catch((reason) => {
      // A transient SQLite/IndexedDB startup error should be recoverable.
      initPromise = undefined;
      throw reason;
    });
  }
  return initPromise;
}

function createOperationId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
    return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`;
  }
  throw new Error("This device cannot create a secure offline operation ID.");
}

export function createSyncOperation(
  type: SyncOperationType,
  groupId: string,
  profileId: string,
  payload: Record<string, unknown>,
  id = createOperationId(),
): SyncOperation {
  return {
    id,
    type,
    groupId,
    profileId,
    payload,
    createdAt: new Date().toISOString(),
    attempts: 0,
    nextAttemptAt: 0,
  };
}
