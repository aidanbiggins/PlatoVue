/**
 * dbService — delta refresh of the browser cache.
 *
 * Production numbers this protects: a cache hit reaches the Command Center in
 * ~10s, a cache miss in 95-107s. Before deltas the cache was discarded on
 * almost every visit because the Greenhouse sync writes ~150 rows every 10
 * minutes. These tests pin the rules that let the cache survive: the compound
 * keyset cursor (a bulk statement stamps thousands of rows with one
 * `synced_at`), the size and availability escape hatches, and the marks.
 */

import { fetchDashboardData, fetchDashboardDataWithMeta, fetchDelta, getServerTime, reconcileCacheInBackground, onReconcileComplete, trimToWindow, FETCH_PAGE_SIZE } from '../dbService';
import { invalidateCacheWrites } from '../cacheGeneration';

// ---- Recording query builder ----
interface RecordedQuery {
    table: string;
    select: string | null;
    selectOpts: any;
    eq: Record<string, any>;
    gt: Record<string, any>;
    or: string | null;
    inFilter: Record<string, any[]>;
    lt: Record<string, any>;
    order: Array<{ column: string; ascending: boolean }>;
    limit: number | null;
    range: [number, number] | null;
}

interface QueryResponse { data: any[] | null; error: any; count?: number | null }

const mockQueries: RecordedQuery[] = [];
const mockRpc = jest.fn();
let mockQueryHandler: (q: RecordedQuery) => QueryResponse = () => ({ data: [], error: null });

function mockBuildQuery(table: string) {
    const q: RecordedQuery = {
        table, select: null, selectOpts: undefined,
        eq: {}, gt: {}, or: null, inFilter: {}, lt: {}, order: [], limit: null, range: null,
    };
    mockQueries.push(q);
    const builder: any = {
        select: (cols: string, opts?: any) => { q.select = cols; q.selectOpts = opts; return builder; },
        eq: (column: string, value: any) => { q.eq[column] = value; return builder; },
        gt: (column: string, value: any) => { q.gt[column] = value; return builder; },
        gte: () => builder,
        lt: (column: string, value: any) => { q.lt[column] = value; return builder; },
        in: (column: string, values: any[]) => { q.inFilter[column] = values; return builder; },
        or: (filter: string) => { q.or = filter; return builder; },
        order: (column: string, opts?: any) => { q.order.push({ column, ascending: opts?.ascending !== false }); return builder; },
        limit: (n: number) => { q.limit = n; return builder; },
        range: (from: number, to: number) => { q.range = [from, to]; return builder; },
        then: (resolve: any, reject: any) => Promise.resolve().then(() => mockQueryHandler(q)).then(resolve, reject),
    };
    return builder;
}

jest.mock('../../../lib/supabase', () => {
    const client = {
        from: (table: string) => mockBuildQuery(table),
        rpc: (...args: any[]) => mockRpc(...args),
    };
    return { __esModule: true, default: client, supabase: client, getSupabaseClient: () => client, isLocalhost: false, ALLOW_SERVICE_ROLE: false };
});

const mockGetCachedData = jest.fn();
const mockSetCachedData = jest.fn();
const mockUpdateCachedData = jest.fn();
const mockInvalidateCache = jest.fn();
const mockIsReconcileDue = jest.fn();

jest.mock('../dataCache', () => ({
    getCachedData: (...a: any[]) => mockGetCachedData(...a),
    setCachedData: (...a: any[]) => mockSetCachedData(...a),
    updateCachedData: (...a: any[]) => mockUpdateCachedData(...a),
    invalidateCache: (...a: any[]) => mockInvalidateCache(...a),
    isReconcileDue: (...a: any[]) => mockIsReconcileDue(...a),
    CACHE_SCHEMA_VERSION: 2,
    RECONCILE_MS: 24 * 60 * 60 * 1000,
}));

// ---- Fixtures ----
const ORG = 'org-1';
const SERVER_TIME = '2026-09-09T18:18:00.123456+00:00';
const OVERLAP_MS = 5 * 60_000;
const OLD_MARK = '2026-09-09T17:00:00.000000+00:00';
const T0 = '2026-09-09T10:00:00.000000+00:00';
const T1 = '2026-09-09T18:10:00.000000+00:00';
/** One bulk statement stamps every row it touched with the same instant. */
const TS_BULK = '2026-09-09T18:15:12.987654+00:00';

const FULL_ROWS: Record<string, any[]> = {
    requisitions: [{ req_id: 'r-full', req_title: 'Engineer', synced_at: T1 }],
    candidates: [{ candidate_id: 'c-full', current_stage: 'SCREEN', synced_at: T1 }],
    events: [{ event_id: 'e-full', event_at: '2026-09-01T00:00:00+00:00', synced_at: T1 }],
    users: [{ user_id: 'u-full', synced_at: T1 }],
};

function cachedEntry(overrides: Partial<any> = {}) {
    return {
        orgId: ORG,
        requisitions: [{ req_id: 'r1', req_title: 'Engineer', synced_at: T0 }],
        candidates: [{ candidate_id: 'c1', current_stage: 'SCREEN', synced_at: T0 }],
        events: [],
        users: [],
        cachedAt: Date.now(),
        syncMark: OLD_MARK,
        fullSyncAt: Date.now(),
        schemaVersion: 2,
        ...overrides,
    };
}

/**
 * The opening delta page for a table: no cursor yet, so it reads straight
 * from the stored mark. Later pages carry a cursor — either `synced_at` fixed
 * to the batch being drained, or `synced_at >` the last one seen.
 */
function isFirstDeltaPage(q: RecordedQuery, table: string): boolean {
    return q.table === table && q.eq.synced_at === undefined && q.gt.synced_at === OLD_MARK;
}

/** Full-fetch first pages resolve; every delta page is empty. */
function defaultHandler(q: RecordedQuery): QueryResponse {
    if (q.table === 'events' && !q.eq.event_at && !q.gt.event_at && !q.gt.synced_at && !q.eq.synced_at) {
        return { data: FULL_ROWS.events, error: null };
    }
    if (q.range) {
        const rows = FULL_ROWS[q.table] ?? [];
        return { data: rows, error: null, count: rows.length };
    }
    return { data: [], error: null };
}

beforeEach(() => {
    invalidateCacheWrites();
    mockQueries.length = 0;
    mockQueryHandler = defaultHandler;
    mockRpc.mockResolvedValue({ data: SERVER_TIME, error: null });
    mockGetCachedData.mockResolvedValue(null);
    mockSetCachedData.mockResolvedValue(undefined);
    mockUpdateCachedData.mockResolvedValue(undefined);
    mockInvalidateCache.mockResolvedValue(undefined);
    mockIsReconcileDue.mockReturnValue(false);
});

afterEach(() => {
    jest.useRealTimers();
});

const deltaQueries = (table: string) => mockQueries.filter(q => q.table === table && !q.range);

describe('getServerTime', () => {
    it('publishes reconciliation failure despite successful candidate reads and clears it only after a full recovery', async () => {
        const { getReconcileStatus, setReconcileStatus } = jest.requireActual('../reconcileStatus');
        setReconcileStatus(ORG, null);
        mockQueryHandler = query => query.table === 'events'
            ? { data: null, error: { code: '42501', message: 'events read denied' } }
            : defaultHandler(query);
        await reconcileCacheInBackground(ORG, require('../../../lib/supabase').supabase);
        expect(getReconcileStatus(ORG)).toBe('error');
        expect(getReconcileStatus('other-org')).toBeNull();
        expect(mockSetCachedData).not.toHaveBeenCalled();
        mockQueryHandler = defaultHandler;
        await reconcileCacheInBackground(ORG, require('../../../lib/supabase').supabase);
        expect(getReconcileStatus(ORG)).toBeNull();
        expect(mockSetCachedData).toHaveBeenCalledTimes(1);
    });
    it.each(['missing', 'stalled'])('rejects a %s tombstone cursor instead of accepting partial deletions', async kind => {
        mockQueryHandler = query => query.table === 'sync_tombstones'
            ? { data: [{ ...(kind === 'stalled' ? { id: 1 } : {}), table_name: 'candidates', row_id: 'c1', deleted_at: T1 }], error: null }
            : { data: [], error: null };
        const result = await fetchDelta(ORG, OLD_MARK, require('../../../lib/supabase').supabase, {});
        expect(result.unavailable).toBe(true);
        expect(result.reason).toMatch(/cursor/);
        expect(mockQueries.filter(query => query.table === 'sync_tombstones').length).toBeLessThanOrEqual(2);
    });

    it('stops a delta server that repeats the same cursor', async () => {
        mockQueryHandler = query => query.table === 'candidates'
            ? { data: [{ candidate_id: 'c1', synced_at: T1 }], error: null }
            : { data: [], error: null };
        const result = await fetchDelta(ORG, OLD_MARK, require('../../../lib/supabase').supabase, {});
        expect(result.unavailable).toBe(true);
        expect(result.reason).toMatch(/cursor did not advance/);
        expect(mockQueries.filter(query => query.table === 'candidates')).toHaveLength(2);
    });

    it('a completed reconcile invalidates older in-flight delta writes', async () => {
        mockGetCachedData.mockResolvedValue(cachedEntry());
        let finishDelta: (value: QueryResponse) => void = () => {};
        let announceDelta: () => void = () => {};
        const deltaStarted = new Promise<void>(resolve => { announceDelta = resolve; });
        mockQueryHandler = query => {
            if (isFirstDeltaPage(query, 'candidates')) {
                announceDelta();
                return new Promise<QueryResponse>(resolve => { finishDelta = resolve; }) as any;
            }
            return defaultHandler(query);
        };
        const oldLoad = fetchDashboardData(ORG);
        await deltaStarted;
        await reconcileCacheInBackground(ORG, require('../../../lib/supabase').supabase);
        finishDelta({ data: [{ candidate_id: 'c1', current_stage: 'OFFER', synced_at: T1 }], error: null });
        await oldLoad;
        expect(mockSetCachedData).toHaveBeenCalledTimes(1);
        expect(mockUpdateCachedData).not.toHaveBeenCalled();
    });

    it('keeps unread ATS raw blobs out of delta requests', async () => {
        const client = require('../../../lib/supabase').supabase;
        await fetchDelta(ORG, OLD_MARK, client, { requisitions: 1, candidates: 1, events: 0, users: 0 });
        const candidateQuery = mockQueries.find(query => query.table === 'candidates');
        expect(candidateQuery?.select).not.toBe('*');
        expect(candidateQuery?.select).not.toContain('raw_data');
    });

    it('returns the RPC value untouched, microseconds included', async () => {
        const client = require('../../../lib/supabase').supabase;
        expect(await getServerTime(client)).toBe(SERVER_TIME);
        expect(mockRpc).toHaveBeenCalledWith('server_time');
    });

    it('falls back to a minute ago on the local clock when the RPC fails', async () => {
        mockRpc.mockResolvedValue({ data: null, error: { message: 'function does not exist' } });
        const client = require('../../../lib/supabase').supabase;

        const value = await getServerTime(client);

        expect(Math.abs(Date.parse(value) - (Date.now() - 60_000))).toBeLessThan(2000);
    });
});

describe('fetchDashboardData — cache hit with a small delta', () => {
    it('merges the delta into the cache and stores the new mark', async () => {
        mockGetCachedData.mockResolvedValue(cachedEntry());
        mockQueryHandler = (q) => {
            // First delta page has the two rows; the confirming page after the
            // cursor is empty (a short page alone never ends a walk).
            if (isFirstDeltaPage(q, 'candidates')) {
                return {
                    data: [
                        { candidate_id: 'c1', current_stage: 'OFFER', synced_at: T1 },
                        { candidate_id: 'c2', current_stage: 'APPLIED', synced_at: T1 },
                    ],
                    error: null,
                };
            }
            return defaultHandler(q);
        };
        const onProgress = jest.fn();

        const result = await fetchDashboardData(ORG, onProgress);

        expect(result.candidates.map(c => c.candidate_id)).toEqual(['c1', 'c2']);
        expect(result.candidates[0].current_stage).toBe('OFFER');
        expect(result.requisitions).toHaveLength(1);

        // Delta path patches the cache; it never rewrites the whole entry.
        expect(mockSetCachedData).not.toHaveBeenCalled();
        expect(mockUpdateCachedData).toHaveBeenCalledTimes(1);
        const [orgArg, patch] = mockUpdateCachedData.mock.calls[0];
        expect(orgArg).toBe(ORG);
        expect(patch.candidates).toHaveLength(2);
        // The mark is server time rewound by the overlap window.
        expect(Date.parse(patch.syncMark)).toBe(Date.parse(SERVER_TIME) - OVERLAP_MS);

        // The saved copy's counts go to the loading counter.
        expect(onProgress).toHaveBeenCalledWith('cache', 1, 1, undefined, undefined, undefined, { requisitions: 1, candidates: 1, events: 0, users: 0 });
        expect(onProgress).toHaveBeenCalledWith('delta', 1, 1);
    });

    it('drops tombstoned rows from the merged result', async () => {
        mockGetCachedData.mockResolvedValue(cachedEntry());
        mockQueryHandler = (q) => {
            if (q.table === 'sync_tombstones' && q.gt.id === undefined) {
                return { data: [{ id: 1, table_name: 'candidates', row_id: 'c1', deleted_at: T1 }], error: null };
            }
            return defaultHandler(q);
        };

        const result = await fetchDashboardData(ORG);

        expect(result.candidates).toHaveLength(0);
        expect(result.requisitions).toHaveLength(1);
    });

    it('asks each table for rows written after the cached mark, ordered by (synced_at, key)', async () => {
        mockGetCachedData.mockResolvedValue(cachedEntry());

        await fetchDashboardData(ORG);

        const first = deltaQueries('candidates')[0];
        expect(first.eq.organization_id).toBe(ORG);
        expect(first.gt.synced_at).toBe(OLD_MARK);
        // No `or=` filter: PostgREST turns one into a Filter the composite
        // index cannot answer, and the read walks the org's whole history.
        expect(first.or).toBeNull();
        expect(first.order).toEqual([
            { column: 'synced_at', ascending: true },
            { column: 'candidate_id', ascending: true },
        ]);
        expect(first.limit).toBe(FETCH_PAGE_SIZE);

        const tombstones = deltaQueries('sync_tombstones')[0];
        expect(tombstones.gt.deleted_at).toBe(OLD_MARK);
        expect(tombstones.order).toEqual([{ column: 'id', ascending: true }]);
    });
});

describe('fetchDashboardData — nothing changed', () => {
    it('leaves the cache and its mark untouched when the delta is empty', async () => {
        mockGetCachedData.mockResolvedValue(cachedEntry());
        const result = await fetchDashboardData(ORG);
        expect(result.candidates).toHaveLength(1);
        expect(mockUpdateCachedData).not.toHaveBeenCalled();
        expect(mockSetCachedData).not.toHaveBeenCalled();
    });
});

describe('fetchDashboardData — compound keyset cursor', () => {
    /** A full page whose rows all share one synced_at, as a bulk statement writes them. */
    const bulkPage = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({
        candidate_id: `c${String(from + i).padStart(4, '0')}`,
        current_stage: 'SCREEN',
        synced_at: TS_BULK,
    }));

    it('drains the rest of a bulk batch before stepping past its timestamp', async () => {
        mockGetCachedData.mockResolvedValue(cachedEntry({ candidates: [] }));
        mockQueryHandler = (q) => {
            if (q.table !== 'candidates' || !q.order.some(order => order.column === 'synced_at' || order.column === 'candidate_id')) {
                return defaultHandler(q);
            }
            if (isFirstDeltaPage(q, 'candidates')) return { data: bulkPage(0, 1000), error: null };
            // The rest of the same batch, which a timestamp-only cursor would skip.
            if (q.eq.synced_at === TS_BULK && q.gt.candidate_id === 'c0999') return { data: bulkPage(1000, 500), error: null };
            return { data: [], error: null };
        };

        await fetchDashboardData(ORG);

        expect(mockUpdateCachedData.mock.calls[0][1].candidates).toHaveLength(1500);
    });

    it('carries the cursor as the raw strings PostgREST returned', async () => {
        mockGetCachedData.mockResolvedValue(cachedEntry({ candidates: [] }));
        mockQueryHandler = (q) => {
            if (q.table === 'candidates' && q.order.some(order => order.column === 'synced_at')) {
                return isFirstDeltaPage(q, 'candidates') ? { data: bulkPage(0, 1000), error: null } : { data: [], error: null };
            }
            if (q.table === 'candidates') return { data: [], error: null };
            return defaultHandler(q);
        };

        await fetchDashboardData(ORG);

        // The batch is drained with equality on the timestamp and a key
        // cursor, never an `or=`: both columns stay index conditions, where
        // the OR that says the same thing degrades to a Filter over the
        // org's whole history and times the read out.
        const drain = deltaQueries('candidates').find(q => q.eq.synced_at !== undefined);
        expect(drain).toBeDefined();
        expect(drain!.eq.synced_at).toBe(TS_BULK);
        // Microseconds intact — the cursor is never round-tripped through Date.
        expect(drain!.eq.synced_at).toContain('.987654+00:00');
        expect(drain!.gt.candidate_id).toBe('c0999');
        expect(drain!.order).toEqual([{ column: 'candidate_id', ascending: true }]);
        expect(deltaQueries('candidates').every(q => q.or === null)).toBe(true);
    });

    it('steps past the batch once it is drained, and stops on an empty page', async () => {
        mockGetCachedData.mockResolvedValue(cachedEntry({ candidates: [] }));
        const later = '2026-09-09T18:16:00.000000+00:00';
        mockQueryHandler = (q) => {
            if (q.table !== 'candidates') return defaultHandler(q);
            if (isFirstDeltaPage(q, 'candidates')) return { data: bulkPage(0, 1000), error: null };
            if (q.eq.synced_at === TS_BULK) return { data: [], error: null };
            if (q.gt.synced_at === TS_BULK) {
                return { data: [{ candidate_id: 'c9999', current_stage: 'OFFER', synced_at: later }], error: null };
            }
            return { data: [], error: null };
        };

        await fetchDashboardData(ORG);

        const cached = mockUpdateCachedData.mock.calls[0][1].candidates;
        expect(cached).toHaveLength(1001);
        expect(cached[cached.length - 1].candidate_id).toBe('c9999');
    });
});

describe('fetchDashboardData — escape hatches', () => {
    it('falls back to a full fetch when a table delta is too large', async () => {
        mockGetCachedData.mockResolvedValue(cachedEntry({ candidates: [] }));
        let page = 0;
        mockQueryHandler = (q) => {
            if (q.table === 'candidates' && q.order.some(order => order.column === 'synced_at')) {
                page++;
                return {
                    data: Array.from({ length: 1000 }, (_, i) => ({
                        candidate_id: `p${page}-c${String(i).padStart(4, '0')}`,
                        synced_at: `2026-09-09T18:${String(10 + page).padStart(2, '0')}:00.000000+00:00`,
                    })),
                    error: null,
                };
            }
            return defaultHandler(q);
        };

        const result = await fetchDashboardData(ORG);

        // Budget floor is 5,000 rows, so the sixth page trips the abort.
        expect(page).toBe(6);
        expect(mockUpdateCachedData).not.toHaveBeenCalled();
        expect(mockSetCachedData).toHaveBeenCalledTimes(1);
        expect(result.candidates.map(c => c.candidate_id)).toEqual(['c-full']);
    });

    it('falls back to a full fetch when the tombstone table is missing (42P01)', async () => {
        mockGetCachedData.mockResolvedValue(cachedEntry());
        mockQueryHandler = (q) => {
            if (q.table === 'sync_tombstones') {
                return { data: null, error: { code: '42P01', message: 'relation "public.sync_tombstones" does not exist' } };
            }
            return defaultHandler(q);
        };

        const result = await fetchDashboardData(ORG);

        expect(mockUpdateCachedData).not.toHaveBeenCalled();
        expect(mockSetCachedData).toHaveBeenCalledTimes(1);
        expect(result.candidates.map(c => c.candidate_id)).toEqual(['c-full']);
    }, 20000);

    it('falls back to a full fetch when synced_at is missing (42703)', async () => {
        mockGetCachedData.mockResolvedValue(cachedEntry());
        mockQueryHandler = (q) => {
            if (!q.order.some(order => order.column === 'synced_at') && q.table !== 'sync_tombstones') return defaultHandler(q);
            return { data: null, error: { code: '42703', message: 'column "synced_at" does not exist' } };
        };

        await fetchDashboardData(ORG);

        expect(mockUpdateCachedData).not.toHaveBeenCalled();
        expect(mockSetCachedData).toHaveBeenCalledTimes(1);
    }, 20000);
});

describe('fetchDelta', () => {
    it('reports unavailable rather than throwing when a page fails outright', async () => {
        mockQueryHandler = () => ({ data: null, error: { code: 'XX000', message: 'statement timeout' } });
        const client = require('../../../lib/supabase').supabase;

        const delta = await fetchDelta(ORG, OLD_MARK, client, { candidates: 10 });

        expect(delta.unavailable).toBe(true);
        expect(delta.reason).toContain('statement timeout');
        expect(delta.rows.candidates).toEqual([]);
    }, 20000);
});

describe('fetchDashboardData — no cache', () => {
    it('does a full fetch and writes both marks', async () => {
        const before = Date.now();

        const result = await fetchDashboardData(ORG);

        expect(result.candidates.map(c => c.candidate_id)).toEqual(['c-full']);
        expect(mockUpdateCachedData).not.toHaveBeenCalled();
        expect(mockSetCachedData).toHaveBeenCalledTimes(1);
        const [orgArg, rows, meta] = mockSetCachedData.mock.calls[0];
        expect(orgArg).toBe(ORG);
        expect(rows.candidates).toEqual(FULL_ROWS.candidates);
        expect(Date.parse(meta.syncMark)).toBe(Date.parse(SERVER_TIME) - OVERLAP_MS);
        expect(meta.fullSyncAt).toBeGreaterThanOrEqual(before);
    });

    it('uses the fallback mark when the server_time RPC fails', async () => {
        mockRpc.mockResolvedValue({ data: null, error: { message: 'permission denied' } });

        await fetchDashboardData(ORG);

        const meta = mockSetCachedData.mock.calls[0][2];
        const expected = Date.now() - 60_000 - OVERLAP_MS;
        expect(Math.abs(Date.parse(meta.syncMark) - expected)).toBeLessThan(2000);
    });
});

describe('background reconcile', () => {
    it('preserves the requesting organization window when another organization loads', async () => {
        jest.useFakeTimers();
        mockGetCachedData.mockImplementation(async orgId => orgId === ORG ? cachedEntry({ windowDays: 90 }) : null);
        mockIsReconcileDue.mockReturnValue(true);

        await fetchDashboardDataWithMeta(ORG, undefined, { windowDays: 90 });
        await fetchDashboardDataWithMeta('other-org');
        mockSetCachedData.mockClear();
        jest.advanceTimersByTime(15_000);
        const client = require('../../../lib/supabase').supabase;
        await reconcileCacheInBackground(ORG, client, 90);

        expect(mockSetCachedData).toHaveBeenCalledTimes(1);
        expect(mockSetCachedData.mock.calls[0][2].windowDays).toBe(90);
    });

    it('coalesces scheduled reconciles and abandons one invalidated before it starts', async () => {
        jest.useFakeTimers();
        mockGetCachedData.mockResolvedValue(cachedEntry());
        mockIsReconcileDue.mockReturnValue(true);

        await fetchDashboardData(ORG);
        await fetchDashboardData(ORG);
        expect(jest.getTimerCount()).toBe(1);
        invalidateCacheWrites(ORG);
        mockQueries.length = 0;
        jest.advanceTimersByTime(15_000);
        await Promise.resolve();
        await Promise.resolve();

        expect(mockQueries).toHaveLength(0);
        expect(mockSetCachedData).not.toHaveBeenCalled();
    });

    it('does not publish a reconcile that was invalidated while fetching', async () => {
        const listener = jest.fn();
        const unsubscribe = onReconcileComplete(listener);
        mockQueryHandler = query => {
            invalidateCacheWrites(ORG);
            return defaultHandler(query);
        };
        const client = require('../../../lib/supabase').supabase;
        try {
            await reconcileCacheInBackground(ORG, client);
            expect(mockSetCachedData).not.toHaveBeenCalled();
            expect(listener).not.toHaveBeenCalled();
        } finally {
            unsubscribe();
        }
    });

    it('does not cache a full fetch invalidated while fetching', async () => {
        mockQueryHandler = query => {
            invalidateCacheWrites(ORG);
            return defaultHandler(query);
        };

        const result = await fetchDashboardData(ORG);

        expect(result.candidates).toHaveLength(1);
        expect(mockSetCachedData).not.toHaveBeenCalled();
    });

    it('does not cache a delta invalidated while fetching', async () => {
        mockGetCachedData.mockResolvedValue(cachedEntry());
        mockQueryHandler = query => {
            invalidateCacheWrites(ORG);
            if (isFirstDeltaPage(query, 'candidates')) {
                return { data: [{ candidate_id: 'c1', current_stage: 'OFFER', synced_at: T1 }], error: null };
            }
            return defaultHandler(query);
        };

        await fetchDashboardData(ORG);

        expect(mockUpdateCachedData).not.toHaveBeenCalled();
    });

    it('is scheduled when a full pull is due, and never runs twice at once', async () => {
        jest.useFakeTimers();
        mockGetCachedData.mockResolvedValue(cachedEntry());
        mockIsReconcileDue.mockReturnValue(true);

        await fetchDashboardData(ORG);
        expect(mockSetCachedData).not.toHaveBeenCalled();

        jest.advanceTimersByTime(15_000);

        const client = require('../../../lib/supabase').supabase;
        const first = reconcileCacheInBackground(ORG, client);
        const second = reconcileCacheInBackground(ORG, client);
        // The scheduled run is already in flight — both callers join it.
        expect(second).toBe(first);

        await first;

        expect(mockSetCachedData).toHaveBeenCalledTimes(1);
        const [, rows, meta] = mockSetCachedData.mock.calls[0];
        expect(rows.candidates).toEqual(FULL_ROWS.candidates);
        expect(typeof meta.fullSyncAt).toBe('number');
        expect(Date.parse(meta.syncMark)).toBe(Date.parse(SERVER_TIME) - OVERLAP_MS);

        // The in-flight entry is cleared, so a later reconcile is a fresh run.
        const third = reconcileCacheInBackground(ORG, client);
        expect(third).not.toBe(first);
        await third;
    });

    it('is not scheduled while the cache is inside the reconcile window', async () => {
        jest.useFakeTimers();
        mockGetCachedData.mockResolvedValue(cachedEntry());
        mockIsReconcileDue.mockReturnValue(false);

        await fetchDashboardData(ORG);
        jest.advanceTimersByTime(60_000);

        expect(mockSetCachedData).not.toHaveBeenCalled();
    });
});

describe('data window is candidate-scoped', () => {
    const WINDOW = 400;
    const OLD = '2024-01-05T00:00:00+00:00';
    const RECENT = '2026-09-01T00:00:00+00:00';
    const HIST = { event_id: 'e-hist', candidate_id: 'c-full', event_at: OLD, synced_at: T0 };

    /** server_time as before; the history RPC answers with `history`. */
    const rpcWith = (history: QueryResponse) => {
        mockRpc.mockImplementation(async (fn: string) => fn === 'data_window_events' ? history : { data: SERVER_TIME, error: null });
    };

    it('trimToWindow keeps every event of a kept candidate, pre-cutoff ones included, and drops the rest', () => {
        const cutoff = new Date('2025-08-01T00:00:00Z');
        const rows = {
            requisitions: [{ req_id: 'r-open', status: 'Open' }, { req_id: 'r-closed', status: 'Closed' }],
            candidates: [
                { candidate_id: 'kept', req_id: 'r-closed', applied_at: OLD, rejected_at: RECENT },
                { candidate_id: 'on-open', req_id: 'r-open', applied_at: OLD },
                { candidate_id: 'gone', req_id: 'r-closed', applied_at: OLD, rejected_at: '2024-02-01T00:00:00+00:00' },
            ],
            events: [
                { event_id: 'kept-old', candidate_id: 'kept', event_at: OLD },
                { event_id: 'kept-new', candidate_id: 'kept', event_at: RECENT },
                { event_id: 'open-old', candidate_id: 'on-open', event_at: OLD },
                { event_id: 'gone-old', candidate_id: 'gone', event_at: OLD },
                { event_id: 'gone-new', candidate_id: 'gone', event_at: RECENT },
            ],
            users: [],
        };
        const out = trimToWindow(rows, cutoff);
        expect(out.candidates.map(c => c.candidate_id)).toEqual(['kept', 'on-open']);
        expect(out.events.map(e => e.event_id)).toEqual(['kept-old', 'kept-new', 'open-old']);
        expect(trimToWindow(rows, null)).toBe(rows);
    });

    it('a full load reads the pre-window history of candidates who applied before the cutoff', async () => {
        rpcWith({ data: [HIST], error: null });

        const result = await fetchDashboardDataWithMeta(ORG, undefined, { windowDays: WINDOW });

        const call = mockRpc.mock.calls.find(c => c[0] === 'data_window_events')!;
        expect(call[1]).toMatchObject({ p_org: ORG, p_candidate_ids: ['c-full'] });
        expect(Math.abs(Date.parse(call[1].p_before) - (Date.now() - WINDOW * 86400000))).toBeLessThan(5000);
        expect(result.raw.events.map(e => e.event_id)).toEqual(['e-full', 'e-hist']);
        expect(mockSetCachedData.mock.calls[0][1].events).toHaveLength(2);
    });

    it('reads that history from the table by candidate id when the RPC is not deployed', async () => {
        rpcWith({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.data_window_events' } });
        let served = false;
        mockQueryHandler = q => {
            if (q.table === 'events' && q.inFilter.candidate_id) {
                const data = served ? [] : [HIST];
                served = true;
                return { data, error: null };
            }
            return defaultHandler(q);
        };

        const result = await fetchDashboardDataWithMeta(ORG, undefined, { windowDays: WINDOW });

        const fallback = mockQueries.find(q => q.table === 'events' && q.inFilter.candidate_id)!;
        expect(fallback.inFilter.candidate_id).toEqual(['c-full']);
        expect(fallback.lt.event_at).toBeDefined();
        expect(result.raw.events.map(e => e.event_id)).toEqual(['e-full', 'e-hist']);
        // One RPC attempt, no retries, then the table.
        expect(mockRpc.mock.calls.filter(c => c[0] === 'data_window_events')).toHaveLength(1);
    });

    it('a delta that moves a candidate into the window brings their history with them', async () => {
        mockGetCachedData.mockResolvedValue(cachedEntry({
            windowDays: WINDOW,
            candidates: [{ candidate_id: 'c1', req_id: 'r1', applied_at: RECENT, synced_at: T0 }],
            events: [{ event_id: 'e1', candidate_id: 'c1', event_at: RECENT, synced_at: T0 }],
        }));
        const entered = { candidate_id: 'c-new', req_id: 'r1', applied_at: OLD, rejected_at: RECENT, synced_at: T1 };
        const enteredHistory = { event_id: 'e-new-old', candidate_id: 'c-new', event_at: OLD, synced_at: T0 };
        let served = false;
        mockQueryHandler = q => {
            if (q.table === 'candidates' && q.order[0]?.column === 'synced_at' && !served) { served = true; return { data: [entered], error: null }; }
            return defaultHandler(q);
        };
        rpcWith({ data: [enteredHistory], error: null });

        const result = await fetchDashboardDataWithMeta(ORG, undefined, { windowDays: WINDOW });

        const call = mockRpc.mock.calls.find(c => c[0] === 'data_window_events')!;
        expect(call[1].p_candidate_ids).toEqual(['c-new']);
        expect(result.raw.candidates.map(c => c.candidate_id)).toEqual(['c1', 'c-new']);
        expect(result.raw.events.map(e => e.event_id)).toEqual(['e1', 'e-new-old']);
        expect(result.meta.changed).toBe(true);
        expect(mockUpdateCachedData.mock.calls[0][1].events.map((e: any) => e.event_id)).toEqual(['e1', 'e-new-old']);
    });

    it('a delta that re-opens a req loads its older candidates and their history', async () => {
        mockGetCachedData.mockResolvedValue(cachedEntry({
            windowDays: WINDOW,
            requisitions: [{ req_id: 'r1', req_title: 'Engineer', status: 'Closed', synced_at: T0 }],
            candidates: [],
            events: [],
        }));
        const reopened = { req_id: 'r1', req_title: 'Engineer', status: 'Open', synced_at: T1 };
        const older = { candidate_id: 'c-old', req_id: 'r1', applied_at: OLD, rejected_at: '2024-02-01T00:00:00+00:00', synced_at: T0 };
        const served = new Set<string>();
        const once = (key: string, data: any[]): QueryResponse => { const first = !served.has(key); served.add(key); return { data: first ? data : [], error: null }; };
        mockQueryHandler = q => {
            if (q.table === 'requisitions' && q.order[0]?.column === 'synced_at') return once('req-delta', [reopened]);
            if (q.table === 'candidates' && q.inFilter.req_id) return once('older', [older]);
            return defaultHandler(q);
        };
        rpcWith({ data: [{ event_id: 'e-old', candidate_id: 'c-old', event_at: OLD, synced_at: T0 }], error: null });

        const result = await fetchDashboardDataWithMeta(ORG, undefined, { windowDays: WINDOW });

        expect(mockQueries.find(q => q.table === 'candidates' && q.inFilter.req_id)!.inFilter.req_id).toEqual(['r1']);
        expect(result.raw.candidates.map(c => c.candidate_id)).toEqual(['c-old']);
        expect(result.raw.events.map(e => e.event_id)).toEqual(['e-old']);
        expect(result.meta.changed).toBe(true);
    });

    it('does nothing extra without a window', async () => {
        rpcWith({ data: [HIST], error: null });
        await fetchDashboardDataWithMeta(ORG);
        expect(mockRpc.mock.calls.some(c => c[0] === 'data_window_events')).toBe(false);
    });
});
