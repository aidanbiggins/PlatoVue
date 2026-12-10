/**
 * dataCache — cache entries now carry a sync mark and a schema version.
 *
 * `fake-indexeddb` is not a dependency of this repo, so the handful of
 * IndexedDB calls dataCache makes (open / get / put / delete / clear) are
 * backed by a minimal in-memory stand-in.
 */

import {
    getCachedData,
    setCachedData,
    updateCachedData,
    invalidateCache,
    isReconcileDue,
    CACHE_SCHEMA_VERSION,
    CACHE_COLUMNS,
    RECONCILE_MS,
} from '../dataCache';

// ---- Minimal in-memory IndexedDB ----
const store = new Map<string, any>();
let storeCreated = false;
const createdStores = new Set<string>();
let dbVersion = 0;

function request<T>(compute: () => T, onComplete?: () => void) {
    const req: any = { result: undefined, error: null, onsuccess: null, onerror: null };
    Promise.resolve().then(() => {
        try {
            req.result = compute();
            req.onsuccess?.();
        onComplete?.();
        } catch (err) {
            req.error = err;
            req.onerror?.();
        }
    });
    return req;
}

function makeDb() {
  return {
    get version() { return dbVersion; },
    objectStoreNames: { contains: (name: string) => createdStores.has(name) || (name === 'dashboard-data' && storeCreated) },
    createObjectStore: (name: string) => { createdStores.add(name); storeCreated = true; },
    close: () => {},
    transaction: (name: string) => {
      const transaction: any = { oncomplete: null, onabort: null, onerror: null };
      const complete = () => transaction.oncomplete?.();
      transaction.objectStore = () => ({
        get: (key: string) => request(() => store.get(key), complete),
        put: (value: any) => request(() => {
          store.set(value.orgId, value);
        }, complete),
        delete: (key: string) => request(() => { store.delete(key); }, complete),
        clear: () => request(() => { store.clear(); }, complete),
      });
      return transaction;
    },
  };
}

const fakeIndexedDB = {
    open: (_name: string, version: number) => {
        const req: any = { result: null, error: null, onupgradeneeded: null, onsuccess: null, onerror: null };
        Promise.resolve().then(() => {
            const upgrading = version > dbVersion;
            dbVersion = Math.max(dbVersion, version);
            req.result = makeDb();
            if (upgrading || !storeCreated) req.onupgradeneeded?.();
            req.onsuccess?.();
        });
        return req;
    },
};

beforeAll(() => {
    (global as any).indexedDB = fakeIndexedDB;
});

beforeEach(() => {
    store.clear();
    createdStores.clear();
    storeCreated = false;
    dbVersion = 0;
});

const rows = () => ({
    requisitions: [{ req_id: 'r1' }],
    candidates: [{ candidate_id: 'c1' }],
    events: [{ event_id: 'e1' }],
    users: [{ user_id: 'u1' }],
});

const MARK = '2026-09-09T18:13:00.123456+00:00';

describe('setCachedData / getCachedData', () => {
    it('round-trips rows plus the sync mark and schema version', async () => {
        await setCachedData('org-1', rows(), { syncMark: MARK, fullSyncAt: 1_700_000_000_000 });

        const entry = await getCachedData('org-1');
        expect(entry).not.toBeNull();
        expect(entry!.syncMark).toBe(MARK);
        expect(entry!.fullSyncAt).toBe(1_700_000_000_000);
        expect(entry!.schemaVersion).toBe(CACHE_SCHEMA_VERSION);
        expect(entry!.candidates).toEqual([{ candidate_id: 'c1' }]);
    });

    it('returns null when the org has no entry', async () => {
        expect(await getCachedData('missing')).toBeNull();
    });

    it('does not expire an old entry — an old cache is still the fastest start', async () => {
        await setCachedData('org-1', rows(), { syncMark: MARK, fullSyncAt: 0 });
        store.get('org-1').cachedAt = Date.now() - 30 * 24 * 60 * 60 * 1000;

        expect(await getCachedData('org-1')).not.toBeNull();
    });
});

describe('legacy entries', () => {
    it('treats a v1 entry (no syncMark) as absent and deletes it', async () => {
        storeCreated = true;
        store.set('org-1', { orgId: 'org-1', ...rows(), cachedAt: Date.now() });

        expect(await getCachedData('org-1')).toBeNull();
        // Deletion is fire-and-forget; let its microtasks run.
        await new Promise(r => setTimeout(r, 0));
        expect(store.has('org-1')).toBe(false);
    });

    it('treats an entry written by a different schema version as absent', async () => {
        storeCreated = true;
        store.set('org-1', {
            orgId: 'org-1', ...rows(), cachedAt: Date.now(),
            syncMark: MARK, fullSyncAt: Date.now(), schemaVersion: CACHE_SCHEMA_VERSION + 1,
        });

        expect(await getCachedData('org-1')).toBeNull();
    });
});

describe('column list', () => {
    it('treats an entry read under another candidate column list as absent', async () => {
        storeCreated = true;
        // A build before removed_in_ats_at: its rows cannot say an application was deleted.
        store.set('org-1', {
            orgId: 'org-1', ...rows(), cachedAt: Date.now(),
            syncMark: MARK, fullSyncAt: Date.now(), schemaVersion: CACHE_SCHEMA_VERSION,
            columns: CACHE_COLUMNS.replace(',removed_in_ats_at', ''),
        });

        expect(await getCachedData('org-1')).toBeNull();
    });

    it('treats an entry with no column list as absent', async () => {
        storeCreated = true;
        store.set('org-1', {
            orgId: 'org-1', ...rows(), cachedAt: Date.now(),
            syncMark: MARK, fullSyncAt: Date.now(), schemaVersion: CACHE_SCHEMA_VERSION,
        });

        expect(await getCachedData('org-1')).toBeNull();
    });

    it('stamps the current column list on a full write and on a delta patch', async () => {
        await setCachedData('org-1', rows(), { syncMark: MARK, fullSyncAt: Date.now() });
        expect(store.get('org-1').columns).toBe(CACHE_COLUMNS);

        store.set('org-1', { ...store.get('org-1'), columns: 'stale' });
        await updateCachedData('org-1', { syncMark: MARK });
        expect(store.get('org-1').columns).toBe(CACHE_COLUMNS);
    });
});

describe('updateCachedData', () => {
    it('merges rows and the new mark while preserving fullSyncAt', async () => {
        const fullSyncAt = Date.now() - 1000;
        await setCachedData('org-1', rows(), { syncMark: MARK, fullSyncAt });

        const newMark = '2026-09-09T18:20:00.987654+00:00';
        await updateCachedData('org-1', {
            candidates: [{ candidate_id: 'c1' }, { candidate_id: 'c2' }],
            syncMark: newMark,
        });

        const entry = await getCachedData('org-1');
        expect(entry!.syncMark).toBe(newMark);
        expect(entry!.fullSyncAt).toBe(fullSyncAt);
        expect(entry!.candidates).toHaveLength(2);
        // Untouched tables survive the patch.
        expect(entry!.requisitions).toEqual([{ req_id: 'r1' }]);
    });

    it('does nothing when there is no entry to patch', async () => {
        await updateCachedData('org-nope', { syncMark: MARK });
        expect(store.has('org-nope')).toBe(false);
    });
});

describe('invalidateCache', () => {
    it('removes the entry', async () => {
        await setCachedData('org-1', rows(), { syncMark: MARK, fullSyncAt: Date.now() });
        await invalidateCache('org-1');
        expect(await getCachedData('org-1')).toBeNull();
    });
});

describe('isReconcileDue', () => {
    it('is false inside the reconcile window', () => {
        expect(isReconcileDue({ fullSyncAt: Date.now() - 1000 })).toBe(false);
    });

    it('is true once the last full pull is older than the window', () => {
        expect(isReconcileDue({ fullSyncAt: Date.now() - RECONCILE_MS - 1000 })).toBe(true);
    });

    it('is true when there is nothing to measure', () => {
        expect(isReconcileDue(null)).toBe(true);
        expect(isReconcileDue({ fullSyncAt: undefined as unknown as number })).toBe(true);
    });
});
