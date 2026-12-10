/**
 * fetchAllRows — cold-load transport tests.
 *
 * These cover the paging contract that a full org load depends on:
 *   - a page shorter than requested must never be read as "lane finished"
 *     unless it is shorter than the size the server actually serves
 *     (otherwise a lowered PostgREST `max_rows` silently truncates the load),
 *   - precomputed lane boundaries are used when fresh and skipped when not,
 *   - the candidates select never carries the unread `raw_data` blob, and
 *     drifts back to `*` if the server rejects a column.
 *
 * The supabase client is replaced with a scripted in-memory PostgREST: it
 * applies the same filters/order/limit the real server would, records every
 * request, and can simulate a row cap or an error.
 */

import { fetchAllRows, FETCH_PAGE_SIZE } from '../dbService';
import { CANDIDATE_COLUMNS, selectFor } from '../tableColumns';

jest.mock('../../../lib/supabase', () => {
    const stub = { from: jest.fn() };
    return {
        __esModule: true,
        default: stub,
        supabase: stub,
        getSupabaseClient: () => stub,
        isLocalhost: false,
        ALLOW_SERVICE_ROLE: false,
    };
});

const ORG = 'org-1';

// ---------------------------------------------------------------- harness

type Filter =
    | { op: 'eq' | 'gt' | 'gte' | 'lt'; col: string; value: string }
    | { op: 'in'; col: string; value: string[] };

interface Request {
    table: string;
    select: string;
    count?: string;
    filters: Filter[];
    order?: { col: string; ascending: boolean };
    orders?: Array<{ col: string; ascending: boolean }>;
    range?: [number, number];
    limit?: number;
    single?: boolean;
}

interface HarnessOptions {
    /** Simulated PostgREST `max_rows`. */
    maxRows?: number;
    /** Value returned for `count: 'planned'`, per table. */
    plannedCount?: Record<string, number>;
    /** Return an error for a request instead of rows. */
    errorFor?: (req: Request) => { message: string; code?: string } | null;
}

function makeHarness(store: Record<string, any[]>, options: HarnessOptions = {}) {
    const log: Request[] = [];

    const resolve = (req: Request) => {
        const forced = options.errorFor?.(req);
        if (forced) return { data: null, error: forced, count: null };

        let rows = (store[req.table] ?? []).slice();
        for (const f of req.filters) {
            if (f.op === 'eq') rows = rows.filter(r => r[f.col] === f.value);
            else if (f.op === 'gt') rows = rows.filter(r => r[f.col] > f.value);
            else if (f.op === 'gte') rows = rows.filter(r => r[f.col] >= f.value);
            else if (f.op === 'lt') rows = rows.filter(r => r[f.col] < f.value);
            else if (f.op === 'in') rows = rows.filter(r => f.value.includes(r[f.col]));
        }
        for (const { col, ascending } of [...(req.orders ?? [])].reverse()) {
            rows.sort((first, second) => (first[col] < second[col] ? -1 : first[col] > second[col] ? 1 : 0) * (ascending ? 1 : -1));
        }
        const matched = rows.length;
        if (req.range) rows = rows.slice(req.range[0], req.range[1] + 1);
        if (req.limit != null) rows = rows.slice(0, req.limit);
        // The server never returns more than max_rows, whatever was asked for.
        if (options.maxRows != null && rows.length > options.maxRows) rows = rows.slice(0, options.maxRows);

        if (req.select !== '*') {
            const cols = req.select.split(',').map(c => c.trim()).filter(Boolean);
            rows = rows.map(r => {
                const out: Record<string, any> = {};
                for (const c of cols) if (c in r) out[c] = r[c];
                return out;
            });
        }

        const count = req.count === 'planned'
            ? (options.plannedCount?.[req.table] ?? matched)
            : null;
        if (req.single) return { data: rows[0] ?? null, error: null, count };
        return { data: rows, error: null, count };
    };

    const builder = (table: string) => {
        const req: Request = { table, select: '*', filters: [] };
        const self: any = {
            select(cols: string, opts?: { count?: string }) {
                req.select = cols;
                if (opts?.count) req.count = opts.count;
                return self;
            },
            eq(col: string, value: string) { req.filters.push({ op: 'eq', col, value }); return self; },
            gt(col: string, value: string) { req.filters.push({ op: 'gt', col, value }); return self; },
            gte(col: string, value: string) { req.filters.push({ op: 'gte', col, value }); return self; },
            lt(col: string, value: string) { req.filters.push({ op: 'lt', col, value }); return self; },
            in(col: string, value: string[]) { req.filters.push({ op: 'in', col, value }); return self; },
            order(col: string, opts?: { ascending?: boolean }) {
                req.order = { col, ascending: opts?.ascending !== false };
                (req.orders ??= []).push(req.order);
                return self;
            },
            range(from: number, to: number) { req.range = [from, to]; return self; },
            limit(n: number) { req.limit = n; return self; },
            maybeSingle() { req.single = true; return self; },
            then(onFulfilled: any, onRejected: any) {
                return Promise.resolve()
                    .then(() => {
                        log.push({ ...req, filters: [...req.filters] });
                        return resolve(req);
                    })
                    .then(onFulfilled, onRejected);
            },
        };
        return self;
    };

    return { client: { from: (table: string) => builder(table) } as any, log };
}

// ---------------------------------------------------------------- fixtures

const key = (n: number) => `c${String(n).padStart(6, '0')}`;

function candidateRows(n: number): any[] {
    const rows: any[] = [];
    for (let i = 1; i <= n; i++) {
        rows.push({
            candidate_id: key(i),
            organization_id: ORG,
            req_id: `r${i % 7}`,
            source: 'Inbound',
            raw_data: { blob: 'large-untouched-ats-payload' },
        });
    }
    return rows;
}

function boundaryRow(boundaries: string[], ageDays: number, rowEstimate: number) {
    return {
        organization_id: ORG,
        table_name: 'candidates',
        boundaries,
        row_estimate: rowEstimate,
        computed_at: new Date(Date.now() - ageDays * 24 * 60 * 60 * 1000).toISOString(),
    };
}

const ids = (rows: any[]) => rows.map(r => r.candidate_id);
const probeRequests = (log: Request[]) =>
    log.filter(r => r.table === 'candidates' && r.select === 'candidate_id' && r.range && r.range[0] === r.range[1]);
const laneStartRequests = (log: Request[]) =>
    log.filter(r => r.table === 'candidates' && r.filters.some(f => f.op === 'gte'));

let logSpy: jest.SpyInstance;
let warnSpy: jest.SpyInstance;

beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    logSpy.mockRestore();
    warnSpy.mockRestore();
});

// ---------------------------------------------------------------- tests

describe('fetchAllRows lane boundaries', () => {
    it('uses the precomputed boundaries row and issues no probes', async () => {
        const rows = candidateRows(25000);
        const { client, log } = makeHarness(
            {
                candidates: rows,
                // A boundary inside the first page sorts below its last key and must be dropped.
                org_key_boundaries: [boundaryRow([key(Math.floor(FETCH_PAGE_SIZE / 2)), key(12500), key(18750)], 1, 25000)],
            },
            { plannedCount: { candidates: 25000 } }
        );

        const out = await fetchAllRows('candidates', ORG, client);

        expect(out).toHaveLength(25000);
        expect(probeRequests(log)).toHaveLength(0);
        expect(log.filter(r => r.table === 'org_key_boundaries')).toHaveLength(1);
        // One lane per surviving boundary, plus lane 0 continuing the first page.
        const laneStarts = laneStartRequests(log);
        expect(laneStarts).toHaveLength(2);
        const startKeys = laneStarts.map(r => (r.filters.find(f => f.op === 'gte') as any).value);
        expect(startKeys.sort()).toEqual([key(12500), key(18750)]);
    });

    it('returns every row exactly once, in key order', async () => {
        const rows = candidateRows(25000);
        const { client } = makeHarness(
            {
                candidates: rows,
                org_key_boundaries: [boundaryRow([key(12500), key(18750)], 1, 25000)],
            },
            { plannedCount: { candidates: 25000 } }
        );

        const out = await fetchAllRows('candidates', ORG, client);
        const outIds = ids(out);

        expect(new Set(outIds).size).toBe(25000);
        expect(outIds).toEqual(ids(rows));
    });

    it('halves the page size after a statement timeout and still fetches every row', async () => {
        jest.useRealTimers();
        const rows = candidateRows(25000);
        // Every 10k-row lane page times out; anything smaller succeeds.
        let timeouts = 0;
        const { client, log } = makeHarness(
            { candidates: rows, org_key_boundaries: [] },
            {
                plannedCount: { candidates: 25000 },
                errorFor: req => {
                    if (req.table !== 'candidates' || req.range || req.limit == null) return null;
                    if (req.limit >= FETCH_PAGE_SIZE) { timeouts++; return { message: 'canceling statement due to statement timeout', code: '57014' }; }
                    return null;
                },
            }
        );

        const out = await fetchAllRows('candidates', ORG, client);

        expect(out).toHaveLength(25000);
        expect(new Set(out.map(r => r.candidate_id)).size).toBe(25000);
        expect(timeouts).toBeGreaterThan(0);
        const laneLimits = log.filter(r => r.table === 'candidates' && !r.range && r.limit != null).map(r => r.limit as number);
        expect(laneLimits).toContain(Math.floor(FETCH_PAGE_SIZE / 2));
        expect(Math.min(...laneLimits)).toBeGreaterThanOrEqual(500);
    }, 20000);

    it('falls back to probing when no boundaries row exists', async () => {
        const rows = candidateRows(25000);
        const { client, log } = makeHarness(
            { candidates: rows, org_key_boundaries: [] },
            { plannedCount: { candidates: 25000 } }
        );

        const out = await fetchAllRows('candidates', ORG, client);

        expect(out).toHaveLength(25000);
        expect(probeRequests(log).length).toBeGreaterThan(0);
    });

    it('falls back to probing when the boundaries row is older than 7 days', async () => {
        const rows = candidateRows(25000);
        const { client, log } = makeHarness(
            {
                candidates: rows,
                org_key_boundaries: [boundaryRow([key(12500), key(18750)], 8, 25000)],
            },
            { plannedCount: { candidates: 25000 } }
        );

        const out = await fetchAllRows('candidates', ORG, client);

        expect(out).toHaveLength(25000);
        expect(probeRequests(log).length).toBeGreaterThan(0);
    });

    it('falls back to probing when the stored row estimate is more than 2x off', async () => {
        const rows = candidateRows(25000);
        const { client, log } = makeHarness(
            {
                candidates: rows,
                org_key_boundaries: [boundaryRow([key(12500), key(18750)], 1, 300000)],
            },
            { plannedCount: { candidates: 25000 } }
        );

        const out = await fetchAllRows('candidates', ORG, client);

        expect(out).toHaveLength(25000);
        expect(probeRequests(log).length).toBeGreaterThan(0);
    });

    it('falls back silently to probing when the boundaries table errors', async () => {
        const rows = candidateRows(25000);
        const { client, log } = makeHarness(
            { candidates: rows },
            {
                plannedCount: { candidates: 25000 },
                errorFor: req => (req.table === 'org_key_boundaries'
                    ? { message: 'permission denied for table org_key_boundaries', code: '42501' }
                    : null),
            }
        );

        const out = await fetchAllRows('candidates', ORG, client);

        expect(out).toHaveLength(25000);
        expect(probeRequests(log).length).toBeGreaterThan(0);
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('org_key_boundaries'));
    });
});

describe('fetchAllRows page-size cap guard', () => {
    it('does not confuse an underestimated planned count with proof of completion', async () => {
        const rows = candidateRows(2500);
        const { client } = makeHarness({ candidates: rows }, { maxRows: 1000, plannedCount: { candidates: 800 } });
        expect(ids(await fetchAllRows('candidates', ORG, client))).toEqual(ids(rows));
    });

    it('rejects a malformed page rather than silently dropping rows after its missing cursor', async () => {
        const { client } = makeHarness({ candidates: [{ organization_id: ORG, raw_status: 'Missing identifier' }] }, { plannedCount: { candidates: 5000 } });
        await expect(fetchAllRows('candidates', ORG, client)).rejects.toThrow(/candidate_id/);
    });

    it('fetches every row when the server caps pages far below the requested size', async () => {
        const rows = candidateRows(25000);
        const { client, log } = makeHarness(
            {
                candidates: rows,
                org_key_boundaries: [boundaryRow([key(12500), key(18750)], 1, 25000)],
            },
            { maxRows: 1000, plannedCount: { candidates: 25000 } }
        );

        const out = await fetchAllRows('candidates', ORG, client);

        // Every page came back at 1,000 rows — far short of the 10,000 asked
        // for — yet the walk kept going instead of stopping at page one.
        const dataPages = log.filter(r => r.table === 'candidates' && r.select !== 'candidate_id');
        expect(dataPages.length).toBeGreaterThan(20);
        expect(new Set(ids(out)).size).toBe(25000);
        expect(ids(out)).toEqual(ids(rows));
    });

    it('confirms a short first page even when the estimated count agrees', async () => {
        const rows = candidateRows(300);
        const { client, log } = makeHarness(
            { candidates: rows, org_key_boundaries: [] },
            { plannedCount: { candidates: 300 } }
        );

        const out = await fetchAllRows('candidates', ORG, client);

        expect(out).toHaveLength(300);
        expect(log).toHaveLength(2);
        expect(log[0].range).toEqual([0, FETCH_PAGE_SIZE - 1]);
    });

    it('keeps walking a short first page when the planned count says there is more', async () => {
        const rows = candidateRows(2500);
        const { client } = makeHarness(
            { candidates: rows, org_key_boundaries: [] },
            { maxRows: 1000, plannedCount: { candidates: 2500 } }
        );

        const out = await fetchAllRows('candidates', ORG, client);

        expect(ids(out)).toEqual(ids(rows));
    });

    it('reports running row totals through onPage', async () => {
        const rows = candidateRows(2500);
        const { client } = makeHarness(
            { candidates: rows, org_key_boundaries: [] },
            { maxRows: 1000, plannedCount: { candidates: 2500 } }
        );

        const seen: number[] = [];
        await fetchAllRows('candidates', ORG, client, n => seen.push(n));

        expect(seen[0]).toBe(1000);
        expect(seen[seen.length - 1]).toBe(2500);
        expect([...seen].sort((a, b) => a - b)).toEqual(seen);
    });
});

describe('fetchAllRows column selection', () => {
    it('uses a timestamp-first event cursor and exhausts capped timestamp ties', async () => {
        const events = Array.from({ length: 7 }, (_, index) => ({ event_id: `event-${index}`, event_at: index < 5 ? '2026-09-01T00:00:00Z' : '2026-09-02T00:00:00Z', organization_id: ORG }));
        events.push({ event_id: 'event-old', event_at: '2025-01-01T00:00:00Z', organization_id: ORG });
        const { client, log } = makeHarness({ events }, { maxRows: 2 });
        const rows = await fetchAllRows('events', ORG, client, undefined, query => query.gte('event_at', '2026-09-01T00:00:00Z'));
        expect(rows.map(row => row.event_id)).toEqual(events.slice(0, 7).map(row => row.event_id));
        expect(log.every(request => request.table === 'events' && !request.range && request.orders?.[0].col === 'event_at')).toBe(true);
        expect(log.some(request => request.filters.some(filter => filter.op === 'eq' && filter.col === 'event_at'))).toBe(true);
    });
    it('does not present a users permission failure as a successful empty roster', async () => {
        const failure = { message: 'permission denied', code: '42501' };
        const { client, log } = makeHarness({}, { errorFor: () => failure });
        await expect(fetchAllRows('users', ORG, client)).rejects.toEqual(failure);
        expect(log).toHaveLength(1);
    }, 10000);

    it('rejects a failed later users page instead of returning a partial roster', async () => {
        const users = candidateRows(2500).map(row => ({ organization_id: ORG, user_id: row.candidate_id }));
        const failure = { message: 'permission denied after membership changed', code: '42501' };
        const { client } = makeHarness({ users }, { maxRows: 1000, errorFor: request => request.range ? null : failure });
        await expect(fetchAllRows('users', ORG, client)).rejects.toEqual(failure);
    });

    it('never asks the server for candidates.raw_data', async () => {
        const rows = candidateRows(300);
        const { client, log } = makeHarness(
            { candidates: rows },
            { plannedCount: { candidates: 300 } }
        );

        const out = await fetchAllRows('candidates', ORG, client);

        for (const req of log.filter(r => r.table === 'candidates')) {
            expect(req.select).not.toContain('raw_data');
        }
        expect(log[0].select).toBe(CANDIDATE_COLUMNS.join(','));
        expect(out[0]).not.toHaveProperty('raw_data');
        expect(out[0]).toHaveProperty('candidate_id');
    });

    it('retries with select=* when the server reports an undefined column', async () => {
        const rows = candidateRows(300);
        let narrowAttempts = 0;
        const { client, log } = makeHarness(
            { candidates: rows },
            {
                plannedCount: { candidates: 300 },
                errorFor: req => {
                    if (req.table !== 'candidates' || req.select === '*') return null;
                    narrowAttempts++;
                    return { message: 'column candidates.hire_type does not exist', code: '42703' };
                },
            }
        );

        const out = await fetchAllRows('candidates', ORG, client);

        // Schema errors are not transient: one narrow attempt, then widen.
        expect(narrowAttempts).toBe(1);
        expect(log.some(r => r.table === 'candidates' && r.select === '*')).toBe(true);
        expect(out).toHaveLength(300);
        expect(out[0]).toHaveProperty('raw_data');
    });

    it('leaves non-candidate tables on select=*', async () => {
        const { client, log } = makeHarness(
            { events: [{ event_id: 'e1', event_at: '2026-09-01T00:00:00Z', organization_id: ORG }] },
            { plannedCount: { events: 1 } }
        );

        const out = await fetchAllRows('events', ORG, client);

        expect(out).toHaveLength(1);
        expect(log[0].select).toBe('*');
        expect(selectFor('events')).toBe('*');
    });

    it('returns [] when the users table is missing instead of throwing', async () => {
        const { client } = makeHarness(
            {},
            { errorFor: req => (req.table === 'users' ? { message: 'relation "users" does not exist', code: '42P01' } : null) }
        );

        await expect(fetchAllRows('users', ORG, client)).resolves.toEqual([]);
    });
});

describe('CANDIDATE_COLUMNS covers every field the client reads', () => {
    it('includes every column transformRawData touches, plus the identity fields', () => {
        // Read explicitly by transformRawData when building a Candidate.
        const readByTransform = [
            'raw_status', 'applied_at', 'first_contacted_at', 'current_stage_entered_at',
            'hired_at', 'offer_extended_at', 'offer_accepted_at', 'offer_rejected_at',
            'rejected_at', 'withdrawn_at', 'offer_base_salary',
        ];
        // Spread through from the row and read across the app.
        const identity = [
            'candidate_id', 'req_id', 'organization_id', 'current_stage',
            'disposition', 'source', 'source_type', 'credited_to_id', 'ats_candidate_id', 'synced_at',
        ];
        for (const col of [...readByTransform, ...identity]) {
            expect(CANDIDATE_COLUMNS).toContain(col);
        }
    });

    it('never selects a name, email or phone column', () => {
        // `candidates.name` left the table (migration 081): a candidate's name
        // lives only in the protected name store and reaches the browser
        // through the candidate-names function, never through a bulk read.
        // Listing the column here again would be the regression.
        for (const col of ['name', 'candidate_name', 'email', 'phone']) {
            expect(CANDIDATE_COLUMNS).not.toContain(col);
        }
        expect(selectFor('candidates').split(',')).not.toContain('name');
    });

    it('excludes raw_data and has no duplicates', () => {
        expect(CANDIDATE_COLUMNS).not.toContain('raw_data');
        expect(new Set(CANDIDATE_COLUMNS).size).toBe(CANDIDATE_COLUMNS.length);
    });
});
