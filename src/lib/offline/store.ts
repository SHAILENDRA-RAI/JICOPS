import { Capacitor } from "@capacitor/core";
import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from "@capacitor-community/sqlite";
import { openDB, type IDBPDatabase } from "idb";

export type CacheBucket = "members" | "locations" | "activities" | "checkins" | "itinerary" | "announcements" | "meetups" | "routes" | "map-regions";
export type SyncOperationType = "location_state" | "location" | "activity" | "checkin" | "emergency";

export type SyncOperation = {
  id: string;
  type: SyncOperationType;
  groupId: string;
  profileId: string;
  payload: Record<string, unknown>;
  createdAt: string;
  attempts: number;
  lastError?: string;
};

type CachedValue<T = unknown> = {
  bucket: CacheBucket;
  key: string;
  value: T;
  updatedAt: string;
};

interface OfflineStore {
  init(): Promise<void>;
  putCache<T>(bucket: CacheBucket, key: string, value: T): Promise<void>;
  getCache<T>(bucket: CacheBucket, key: string): Promise<CachedValue<T> | undefined>;
  listCache<T>(bucket: CacheBucket): Promise<CachedValue<T>[]>;
  enqueue(operation: SyncOperation): Promise<void>;
  pending(): Promise<SyncOperation[]>;
  removeOperation(id: string): Promise<void>;
  removeOperations(types: SyncOperationType[], profileId: string): Promise<void>;
  failOperation(id: string, message: string): Promise<void>;
  setMeta(key: string, value: string): Promise<void>;
  getMeta(key: string): Promise<string | undefined>;
}

export class WebOfflineStore implements OfflineStore {
  private db?: IDBPDatabase;
  async init() {
    this.db = await openDB("jicops-offline", 1, {
      upgrade(database) {
        const cache = database.createObjectStore("cache", { keyPath: ["bucket", "key"] });
        cache.createIndex("bucket", "bucket");
        database.createObjectStore("sync_queue", { keyPath: "id" });
        database.createObjectStore("meta");
      },
    });
  }
  private ready() { if (!this.db) throw new Error("Offline store is not ready"); return this.db; }
  async putCache<T>(bucket: CacheBucket, key: string, value: T) { await this.ready().put("cache", { bucket, key, value, updatedAt: new Date().toISOString() }); }
  async getCache<T>(bucket: CacheBucket, key: string) { return this.ready().get("cache", [bucket, key]) as Promise<CachedValue<T> | undefined>; }
  async listCache<T>(bucket: CacheBucket) { return this.ready().getAllFromIndex("cache", "bucket", bucket) as Promise<CachedValue<T>[]>; }
  async enqueue(operation: SyncOperation) { await this.ready().put("sync_queue", operation); }
  async pending() { return this.ready().getAll("sync_queue") as Promise<SyncOperation[]>; }
  async removeOperation(id: string) { await this.ready().delete("sync_queue", id); }
  async removeOperations(types: SyncOperationType[], profileId: string) {
    const transaction = this.ready().transaction("sync_queue", "readwrite");
    for (const operation of await transaction.store.getAll() as SyncOperation[]) {
      if (operation.profileId === profileId && types.includes(operation.type)) await transaction.store.delete(operation.id);
    }
    await transaction.done;
  }
  async failOperation(id: string, message: string) {
    const operation = await this.ready().get("sync_queue", id) as SyncOperation | undefined;
    if (operation) await this.ready().put("sync_queue", { ...operation, attempts: operation.attempts + 1, lastError: message });
  }
  async setMeta(key: string, value: string) { await this.ready().put("meta", value, key); }
  async getMeta(key: string) { return this.ready().get("meta", key) as Promise<string | undefined>; }
}

export class NativeOfflineStore implements OfflineStore {
  private connection?: SQLiteDBConnection;
  async init() {
    const sqlite = new SQLiteConnection(CapacitorSQLite);
    const existing = await sqlite.checkConnectionsConsistency();
    const present = (await sqlite.isConnection("jicops", false)).result;
    this.connection = existing.result && present
      ? await sqlite.retrieveConnection("jicops", false)
      : await sqlite.createConnection("jicops", false, "no-encryption", 1, false);
    await this.connection.open();
    await this.connection.execute(`
      CREATE TABLE IF NOT EXISTS offline_cache (
        bucket TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY (bucket, key)
      );
      CREATE TABLE IF NOT EXISTS sync_queue (
        id TEXT PRIMARY KEY, type TEXT NOT NULL, group_id TEXT NOT NULL, profile_id TEXT NOT NULL,
        payload TEXT NOT NULL, created_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT
      );
      CREATE TABLE IF NOT EXISTS offline_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
  }
  private ready() { if (!this.connection) throw new Error("Offline store is not ready"); return this.connection; }
  async putCache<T>(bucket: CacheBucket, key: string, value: T) {
    await this.ready().run("INSERT OR REPLACE INTO offline_cache(bucket,key,value,updated_at) VALUES(?,?,?,?)", [bucket, key, JSON.stringify(value), new Date().toISOString()]);
  }
  async getCache<T>(bucket: CacheBucket, key: string) {
    const result = await this.ready().query("SELECT * FROM offline_cache WHERE bucket=? AND key=?", [bucket, key]);
    const row = result.values?.[0];
    return row ? { bucket, key, value: JSON.parse(row.value) as T, updatedAt: row.updated_at } : undefined;
  }
  async listCache<T>(bucket: CacheBucket) {
    const result = await this.ready().query("SELECT * FROM offline_cache WHERE bucket=?", [bucket]);
    return (result.values ?? []).map((row) => ({ bucket, key: row.key, value: JSON.parse(row.value) as T, updatedAt: row.updated_at }));
  }
  async enqueue(operation: SyncOperation) {
    await this.ready().run("INSERT OR REPLACE INTO sync_queue(id,type,group_id,profile_id,payload,created_at,attempts,last_error) VALUES(?,?,?,?,?,?,?,?)", [operation.id, operation.type, operation.groupId, operation.profileId, JSON.stringify(operation.payload), operation.createdAt, operation.attempts, operation.lastError ?? null]);
  }
  async pending() {
    const result = await this.ready().query("SELECT * FROM sync_queue ORDER BY created_at");
    return (result.values ?? []).map((row) => ({ id: row.id, type: row.type, groupId: row.group_id, profileId: row.profile_id, payload: JSON.parse(row.payload), createdAt: row.created_at, attempts: row.attempts, lastError: row.last_error }));
  }
  async removeOperation(id: string) { await this.ready().run("DELETE FROM sync_queue WHERE id=?", [id]); }
  async removeOperations(types: SyncOperationType[], profileId: string) {
    if (!types.length) return;
    const placeholders = types.map(() => "?").join(",");
    await this.ready().run(`DELETE FROM sync_queue WHERE profile_id=? AND type IN (${placeholders})`, [profileId, ...types]);
  }
  async failOperation(id: string, message: string) { await this.ready().run("UPDATE sync_queue SET attempts=attempts+1,last_error=? WHERE id=?", [message, id]); }
  async setMeta(key: string, value: string) { await this.ready().run("INSERT OR REPLACE INTO offline_meta(key,value) VALUES(?,?)", [key, value]); }
  async getMeta(key: string) {
    const result = await this.ready().query("SELECT value FROM offline_meta WHERE key=?", [key]);
    return result.values?.[0]?.value;
  }
}

export const offlineStore: OfflineStore = Capacitor.isNativePlatform() ? new NativeOfflineStore() : new WebOfflineStore();
let initPromise: Promise<void> | undefined;
export function initializeOfflineStore() {
  initPromise ??= offlineStore.init();
  return initPromise;
}

export function createSyncOperation(type: SyncOperationType, groupId: string, profileId: string, payload: Record<string, unknown>, id = crypto.randomUUID()): SyncOperation {
  return { id, type, groupId, profileId, payload, createdAt: new Date().toISOString(), attempts: 0 };
}
