/**
 * snapshotStore — last visit's rows and last visit's numbers.
 *
 * What matters here: a snapshot round-trips intact, anything that does not
 * look like a snapshot is ignored rather than painted, and a write that fails
 * changes nothing else (the app falls back to loading normally).
 *
 * `fake-indexeddb` is not a dependency of this repo, so the calls the store
 * makes (open / get / put) are backed by a minimal in-memory stand-in.
 */

import {
  saveDatasetSnapshot,
  saveMetricsSnapshot,
  getDatasetSnapshot,
  getMetricsSnapshot,
  scheduleIdle,
  resetSnapshotWarning,
} from '../snapshotStore';
import { invalidateCache, clearAllCaches } from '../dataCache';

// ---- Minimal in-memory IndexedDB ----
const stores = new Map<string, Map<string, any>>();
const created = new Set<string>();
let dbVersion = 0;
let failWrites = false;
const writtenRecords: any[] = [];

function storeFor(name: string) {
  let s = stores.get(name);
  if (!s) { s = new Map(); stores.set(name, s); }
  return s;
}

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
    objectStoreNames: { contains: (name: string) => created.has(name) },
    createObjectStore: (name: string) => { created.add(name); storeFor(name); },
    close: () => {},
    transaction: (name: string) => {
      const transaction: any = { oncomplete: null, onabort: null, onerror: null };
      const complete = () => transaction.oncomplete?.();
      transaction.objectStore = () => ({
        get: (key: string) => request(() => storeFor(name).get(key), complete),
        put: (value: any) => request(() => {
          if (failWrites) throw new Error('QuotaExceededError');
          writtenRecords.push(value);
          storeFor(name).set(value.orgId, value);
        }, complete),
        delete: (key: string) => request(() => { storeFor(name).delete(key); }, complete),
        clear: () => request(() => { storeFor(name).clear(); }, complete),
      });
      return transaction;
    },
  };
}

const fakeIndexedDB = {
  open: (_name: string, version: number) => {
    const req: any = { result: null, error: null, onupgradeneeded: null, onsuccess: null, onerror: null };
    Promise.resolve().then(() => {
      dbVersion = Math.max(dbVersion, version);
      req.result = makeDb();
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

beforeAll(() => {
  (global as any).indexedDB = fakeIndexedDB;
});

beforeEach(() => {
  stores.clear();
  created.clear();
  dbVersion = 0;
  failWrites = false;
  writtenRecords.length = 0;
  resetSnapshotWarning();
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

/** `scheduleIdle` falls back to a 2s timeout when there is no idle callback. */
async function flushIdleWrites() {
  jest.advanceTimersByTime(2000);
  for (let turn = 0; turn < 12; turn += 1) await Promise.resolve();
}

const dataset = () => ({
  requisitions: [{ req_id: 'R1', opened_at: new Date('2026-01-05T00:00:00Z') }] as any[],
  candidates: [{ candidate_id: 'C1', req_id: 'R1', applied_at: null }] as any[],
  events: [{ event_id: 'E1', req_id: 'R1', event_at: new Date('2026-02-01T00:00:00Z') }] as any[],
  users: [{ user_id: 'U1' }] as any[],
  isDemo: false,
});

const metricsResults = () => ({
  overview: { totalHires: 4 } as any,
  hmFriction: [{ hmId: 'U1' }] as any,
  qualityMetrics: { score: 1 } as any,
  weeklyTrends: [{ week: '2026-W01' }] as any,
  ccWorkerData: { reqHealth: [], pendingActions: [], hmRollups: [], hmMetricsMap: {}, workloadAnalysis: null } as any,
});

describe('scheduleIdle', () => {
  it('uses requestIdleCallback when the browser has one', () => {
    const ric = jest.fn((cb: any) => cb());
    (window as any).requestIdleCallback = ric;
    const fn = jest.fn();
    scheduleIdle(fn);
    expect(ric).toHaveBeenCalled();
    expect(fn).toHaveBeenCalled();
    delete (window as any).requestIdleCallback;
  });

  it('still runs within 2s when it does not', () => {
    const fn = jest.fn();
    scheduleIdle(fn);
    expect(fn).not.toHaveBeenCalled();
    jest.advanceTimersByTime(2000);
    expect(fn).toHaveBeenCalled();
  });
});

describe('dataset snapshot', () => {
  it('coalesces queued writes so only the newest large dataset is cloned', async () => {
    saveDatasetSnapshot('org1', 'OLD|cfg|build', dataset());
    saveDatasetSnapshot('org1', 'NEW|cfg|build', dataset());
    expect(jest.getTimerCount()).toBe(1);
    await flushIdleWrites();
    expect(writtenRecords).toHaveLength(1);
    expect(writtenRecords[0].dataVersion).toBe('NEW|cfg|build');
  });

  it('keeps different organizations and snapshot types independent', async () => {
    saveDatasetSnapshot('org1', 'DATA-1', dataset());
    saveDatasetSnapshot('org2', 'DATA-2', dataset());
    saveMetricsSnapshot('org1', 'METRICS-1', metricsResults());
    await flushIdleWrites();
    expect(writtenRecords).toHaveLength(3);
  });

  it('preserves demo history alongside the rows used to paint the dashboard', async () => {
    const history = { ...dataset(), isDemo: true, snapshots: [{ snapshot_id: 'S1' }] as any[], snapshotEvents: [{ event_id: 'SE1' }] as any[] };
    saveDatasetSnapshot('org1', 'DATA-1', history);
    await flushIdleWrites();
    const saved = await getDatasetSnapshot('org1');
    expect(saved?.snapshots).toEqual(history.snapshots);
    expect(saved?.snapshotEvents).toEqual(history.snapshotEvents);
  });

  it('does not return a snapshot whose generation was cleared during the read', async () => {
    saveDatasetSnapshot('org1', 'DATA-1', dataset());
    await flushIdleWrites();
    const pending = getDatasetSnapshot('org1');
    await invalidateCache('org1');
    expect(await pending).toBeNull();
  });

  it('round-trips the rows, the version and the counts', async () => {
    saveDatasetSnapshot('org1', 'MARK|cfg|build', dataset());
    await flushIdleWrites();

    const back = await getDatasetSnapshot('org1');
    expect(back).not.toBeNull();
    expect(back!.dataVersion).toBe('MARK|cfg|build');
    expect(back!.counts).toEqual({ requisitions: 1, candidates: 1, events: 1, users: 1 });
    expect(back!.candidates[0].candidate_id).toBe('C1');
    // Structured clone keeps Dates; a null stays null.
    expect(back!.requisitions[0].opened_at).toBeInstanceOf(Date);
    expect(back!.candidates[0].applied_at).toBeNull();
  });

  it('is absent for an org that has never been loaded here', async () => {
    expect(await getDatasetSnapshot('org-never-seen')).toBeNull();
  });

  it('ignores a record that is not shaped like a snapshot', async () => {
    saveDatasetSnapshot('org1', 'MARK|cfg|build', dataset());
    await flushIdleWrites();
    // Something wrote a half-record under our key.
    stores.get('dataset-snapshot')!.set('org1', { orgId: 'org1', dataVersion: 'MARK|cfg|build', savedAt: 1 });
    expect(await getDatasetSnapshot('org1')).toBeNull();
  });

  it('refuses a record written for another org', async () => {
    stores.get('dataset-snapshot') ?? stores.set('dataset-snapshot', new Map());
    stores.get('dataset-snapshot')!.set('org1', {
      ...dataset(), orgId: 'org2', dataVersion: 'M|c|b', savedAt: Date.now(), counts: {},
    });
    expect(await getDatasetSnapshot('org1')).toBeNull();
  });

  it('swallows a failed write and leaves everything else alone', async () => {
    failWrites = true;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => { });
    expect(() => saveDatasetSnapshot('org1', 'MARK|cfg|build', dataset())).not.toThrow();
    await flushIdleWrites();
    expect(await getDatasetSnapshot('org1')).toBeNull();
    warn.mockRestore();
  });

  it('writes nothing without a version to key it by', async () => {
    saveDatasetSnapshot('org1', '', dataset());
    await flushIdleWrites();
    expect(await getDatasetSnapshot('org1')).toBeNull();
  });
});

describe('metrics snapshot', () => {
  it('round-trips the numbers and the version', async () => {
    saveMetricsSnapshot('org1', 'MARK|cfg|build|2026-06-01|2026-09-09', metricsResults());
    await flushIdleWrites();

    const back = await getMetricsSnapshot('org1');
    expect(back).not.toBeNull();
    expect(back!.metricsVersion).toBe('MARK|cfg|build|2026-06-01|2026-09-09');
    expect(back!.overview).toEqual({ totalHires: 4 });
    expect(back!.hmFriction).toHaveLength(1);
    expect(back!.ccWorkerData).not.toBeNull();
  });

  it('keeps the clock the weekly trends were worked out with', async () => {
    const asOf = new Date(2026, 8, 28, 9, 15);
    saveMetricsSnapshot('org1', 'MARK|cfg|build|f', { ...metricsResults(), weeklyTrendsAsOf: asOf });
    await flushIdleWrites();
    expect((await getMetricsSnapshot('org1'))!.weeklyTrendsAsOf).toEqual(asOf);
  });

  it('ignores a record with no version', async () => {
    stores.set('metrics-snapshot', new Map([['org1', { orgId: 'org1', savedAt: 1, hmFriction: [], weeklyTrends: [] }]]));
    expect(await getMetricsSnapshot('org1')).toBeNull();
  });

  it('never paints numbers saved before screens were counted when held', async () => {
    // Same field names, other meaning: its weekly screens were stage entries.
    stores.set('metrics-snapshot', new Map([['org1', {
      orgId: 'org1', metricsVersion: 'MARK|cfg|dev|f', savedAt: 1, hmFriction: [],
      weeklyTrends: [{ weekStart: new Date(2026, 8, 14), screens: 18, submissions: 3, onsites: 1 }],
    }]]));
    expect(await getMetricsSnapshot('org1')).toBeNull();
  });
});

describe('invalidateCache', () => {
  it.each(['organization', 'all'])('does not let a deferred write resurrect a cleared %s cache', async scope => {
    saveDatasetSnapshot('org1', 'OLD|cfg|build', dataset());
    saveMetricsSnapshot('org1', 'OLD|cfg|build|f', metricsResults());
    if (scope === 'all') await clearAllCaches();
    else await invalidateCache('org1');
    await flushIdleWrites();
    expect(await getDatasetSnapshot('org1')).toBeNull();
    expect(await getMetricsSnapshot('org1')).toBeNull();
  });

  it('allows a fresh write after clearing without restoring a previously scheduled version', async () => {
    saveDatasetSnapshot('org1', 'OLD|cfg|build', dataset());
    await invalidateCache('org1');
    saveDatasetSnapshot('org1', 'NEW|cfg|build', dataset());
    await flushIdleWrites();
    expect((await getDatasetSnapshot('org1'))?.dataVersion).toBe('NEW|cfg|build');
  });

  it('drops both snapshots as well as the raw rows — a cleared org must not paint last visit', async () => {
    saveDatasetSnapshot('org1', 'MARK|cfg|build', dataset());
    saveMetricsSnapshot('org1', 'MARK|cfg|build|f', metricsResults());
    await flushIdleWrites();
    expect(await getDatasetSnapshot('org1')).not.toBeNull();

    await invalidateCache('org1');

    expect(await getDatasetSnapshot('org1')).toBeNull();
    expect(await getMetricsSnapshot('org1')).toBeNull();
  });
});
