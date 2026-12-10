/**
 * IndexedDB Cache for Supabase Dashboard Data
 *
 * Caches raw Supabase rows per org so subsequent page loads
 * skip the 20-60s network fetch and load from local storage in <1s.
 *
 * Stores raw JSON rows (ISO date strings) — date rehydration
 * happens downstream in fetchDashboardData / the metrics worker.
 *
 * The entry is never discarded for age: it carries a `syncMark` (a server
 * timestamp) and the next load asks the server only for rows that changed
 * after it (see services/cacheDelta.ts). An old cache is still the fastest
 * starting point there is.
 */

import { captureCacheGeneration, invalidateCacheWrites } from './cacheGeneration';
import { selectFor } from './tableColumns';

const DB_NAME = 'platovue-cache';
const STORE_NAME = 'dashboard-data';

/** Enriched rows from the last visit, painted before the server is checked. */
export const DATASET_SNAPSHOT_STORE = 'dataset-snapshot';
/** Last visit's computed numbers, painted alongside those rows. */
export const METRICS_SNAPSHOT_STORE = 'metrics-snapshot';

/**
 * Every store this database holds. One list, so both this module and
 * `snapshotStore.ts` create the same set in `onupgradeneeded` — a second
 * module opening the DB at the same version must not find its store missing.
 */
export const CACHE_STORES = [STORE_NAME, DATASET_SNAPSHOT_STORE, METRICS_SNAPSHOT_STORE] as const;

const DB_VERSION = 3;

/**
 * Bump when the shape of a cache entry changes. An entry written by an older
 * version is treated as absent (and deleted) rather than migrated.
 */
export const CACHE_SCHEMA_VERSION = 4;

/**
 * The candidate columns these rows were read with. A delta only re-reads rows
 * that changed, so rows cached under an older column list keep missing a new
 * column until they happen to change — and a tab still running an older build
 * keeps merging rows without it under a newer mark. Version 4 (2026-10-04):
 * a tab on an older build read a deleted application without
 * `removed_in_ats_at` and every newer tab trusted the cached copy. An entry
 * read under a different column list is treated as absent; the full pull that
 * follows writes it again under this one.
 */
export const CACHE_COLUMNS = selectFor('candidates');

/** A full re-pull is due once the cached rows are this old. */
export const RECONCILE_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface CachedDashboardData {
  orgId: string;
  requisitions: any[];
  candidates: any[];
  events: any[];
  users: any[];
  cachedAt: number; // Date.now() of the last write (full or delta)
  /**
   * Server timestamp the next delta fetches from, as the API returned it
   * (microsecond precision preserved — never round-tripped through `Date`
   * except for the fixed overlap subtraction that produced it).
   */
  syncMark: string;
  /** Date.now() of the last full pull — drives the daily reconcile. */
  fullSyncAt: number;
  /** The data window these rows were fetched under; null = everything. A different window means a different dataset. */
  windowDays?: number | null;
  schemaVersion: number;
  /** `CACHE_COLUMNS` of the build that last wrote the rows. */
  columns?: string;
}

export interface CacheSyncMeta {
  syncMark: string;
  fullSyncAt: number;
  windowDays?: number | null;
}

function createMissingStores(db: IDBDatabase): void {
  for (const name of CACHE_STORES) {
    if (!db.objectStoreNames.contains(name)) {
      db.createObjectStore(name, { keyPath: 'orgId' });
    }
  }
}

function hasAllStores(db: IDBDatabase): boolean {
  return CACHE_STORES.every(name => db.objectStoreNames.contains(name));
}

/**
 * Open the shared cache database, creating every store this app keeps.
 * Exported so `snapshotStore.ts` opens the same database at the same version
 * instead of racing it with a second `open()` at a different one.
 */
export function openDashboardDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let repaired = false;
    const timer = setTimeout(() => fail(new Error('Opening the local cache timed out')), 5000);
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };
    const open = (version?: number) => {
      let request: IDBOpenDBRequest;
      try {
        request = version === undefined ? indexedDB.open(DB_NAME) : indexedDB.open(DB_NAME, version);
      } catch (error) {
        fail(error);
        return;
      }
      request.onupgradeneeded = () => createMissingStores(request.result);
      request.onblocked = () => fail(new Error('The local cache is blocked by another tab'));
      request.onerror = () => {
        if (!settled && version !== undefined && request.error?.name === 'VersionError') open();
        else fail(request.error);
      };
      request.onsuccess = () => {
        const db = request.result;
        if (settled) { db.close(); return; }
        db.onversionchange = () => db.close();
        if (!hasAllStores(db)) {
          const nextVersion = Math.max(DB_VERSION, db.version + 1);
          db.close();
          if (repaired) { fail(new Error('The local cache schema could not be repaired')); return; }
          repaired = true;
          open(nextVersion);
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(db);
      };
    };
    open(DB_VERSION);
  });
}

export async function runDashboardTransaction<Result>(
  storeName: string,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<Result>,
  isCurrent: () => boolean = () => true
): Promise<Result | undefined> {
  const db = await openDashboardDB();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (!isCurrent()) return undefined;
    return await new Promise<Result>((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const request = operation(transaction.objectStore(storeName));
      timer = setTimeout(() => {
        try { transaction.abort(); } catch {}
        reject(new Error('The local cache transaction timed out'));
      }, 10000);
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? new Error('The local cache transaction was aborted'));
      transaction.onerror = () => reject(transaction.error ?? request.error);
      request.onerror = () => reject(request.error);
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    db.close();
  }
}

async function readEntry(orgId: string): Promise<CachedDashboardData | null> {
  return (await runDashboardTransaction(STORE_NAME, 'readonly', store => store.get(orgId))) ?? null;
}

async function writeEntry(entry: CachedDashboardData, isCurrent: () => boolean): Promise<void> {
  await runDashboardTransaction(STORE_NAME, 'readwrite', store => store.put(entry), isCurrent);
}

export async function getCachedData(orgId: string): Promise<CachedDashboardData | null> {
  const isCurrent = captureCacheGeneration(orgId);
  try {
    const entry = await readEntry(orgId);
    if (!entry || !isCurrent()) return null;
    // An entry from before the delta refresh has no mark to fetch from, so it
    // cannot be brought up to date incrementally — treat it as absent.
    if (entry.schemaVersion !== CACHE_SCHEMA_VERSION || !entry.syncMark || entry.columns !== CACHE_COLUMNS) {
      console.log(`[DataCache] Dropping cache entry for org ${orgId} — written by another cache schema or column list`);
      invalidateCache(orgId).catch(() => {});
      return null;
    }
    return entry;
  } catch (err) {
    console.warn('[DataCache] getCachedData failed, skipping cache:', err);
    return null;
  }
}

/** True once the cached rows are older than RECONCILE_MS and a full re-pull is due. */
export function isReconcileDue(entry: Pick<CachedDashboardData, 'fullSyncAt'> | null | undefined): boolean {
  if (!entry || typeof entry.fullSyncAt !== 'number') return true;
  return Date.now() - entry.fullSyncAt > RECONCILE_MS;
}

/** Write a complete row set — used after a full pull and after a reconcile. */
export async function setCachedData(
  orgId: string,
  data: { requisitions: any[]; candidates: any[]; events: any[]; users: any[] },
  meta: CacheSyncMeta
): Promise<void> {
  const isCurrent = captureCacheGeneration(orgId);
  try {
    await writeEntry({
      orgId,
      requisitions: data.requisitions,
      candidates: data.candidates,
      events: data.events,
      users: data.users,
      cachedAt: Date.now(),
      syncMark: meta.syncMark,
      fullSyncAt: meta.fullSyncAt,
      windowDays: meta.windowDays ?? null,
      schemaVersion: CACHE_SCHEMA_VERSION,
      columns: CACHE_COLUMNS,
    }, isCurrent);
  } catch (err) {
    console.warn('[DataCache] setCachedData failed, skipping cache write:', err);
  }
}

/**
 * Merge fields into the existing entry — used after a delta to store the
 * merged rows and the new mark without re-writing `fullSyncAt`.
 * No-op when there is no entry to patch (nothing to merge into).
 */
export async function updateCachedData(
  orgId: string,
  patch: Partial<Omit<CachedDashboardData, 'orgId' | 'schemaVersion' | 'columns'>>
): Promise<void> {
  const isCurrent = captureCacheGeneration(orgId);
  try {
    const existing = await readEntry(orgId);
    if (!isCurrent()) return;
    if (!existing) {
      console.warn(`[DataCache] updateCachedData: no entry for org ${orgId} — skipping patch`);
      return;
    }
    await writeEntry({
      ...existing,
      ...patch,
      orgId,
      cachedAt: patch.cachedAt ?? Date.now(),
      schemaVersion: CACHE_SCHEMA_VERSION,
      // The patched rows were read with this build's columns: stamp them so,
      // never the stamp of whoever wrote the entry before.
      columns: CACHE_COLUMNS,
    }, isCurrent);
  } catch (err) {
    console.warn('[DataCache] updateCachedData failed, skipping cache write:', err);
  }
}

/**
 * Drop everything this browser holds for an org — raw rows and both
 * snapshots. A cleared or re-imported org must not paint last visit's rows
 * before the server answers.
 */
export async function invalidateCache(orgId: string): Promise<void> {
  invalidateCacheWrites(orgId);
  try {
    for (const name of CACHE_STORES) {
      await runDashboardTransaction(name, 'readwrite', store => store.delete(orgId));
    }
  } catch (err) {
    console.warn('[DataCache] invalidateCache failed:', err);
  }
}

export async function clearAllCaches(): Promise<void> {
  invalidateCacheWrites();
  try {
    for (const name of CACHE_STORES) {
      await runDashboardTransaction(name, 'readwrite', store => store.clear());
    }
  } catch (err) {
    console.warn('[DataCache] clearAllCaches failed:', err);
  }
}
