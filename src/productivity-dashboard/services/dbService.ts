import { supabase, getSupabaseClient } from '../../lib/supabase';
import { getReconcileStatus, setReconcileStatus } from './reconcileStatus';
import { readTimestampPages } from '../../shared/readTimestampPages';
import { dataWindowCutoff } from './dataWindowService';
import { Requisition, Candidate, Event, User, CanonicalStage, CandidateDisposition, RequisitionStatus } from '../types';
import {
    createSnapshot,
    insertSnapshotCandidates,
    insertSnapshotRequisitions,
    updateSnapshotStatus,
    generateContentHash,
    isDuplicateImport,
    getSnapshotCount
} from './snapshotService';
import { processDiff } from './snapshotDiffService';
import { SnapshotCandidateInput, SnapshotRequisitionInput, SNAPSHOT_LIMITS } from '../types/snapshotTypes';
import { getCachedData, setCachedData, updateCachedData, invalidateCache, isReconcileDue } from './dataCache';
import { captureCacheGeneration, invalidateCacheWrites } from './cacheGeneration';
import { boundedQuery } from './boundedQuery';
import {
    applyDelta,
    formatDeltaCounts,
    DELTA_TABLES,
    DELTA_TABLE_KEY,
    type DeltaTable,
    type DeltaRowSets,
    type TombstoneRow,
} from './cacheDelta';
import { selectFor } from './tableColumns';
import { transformRawData, type RawRowSet } from './rowTransform';

export { transformRawData };
export type { RawRowSet };

// Simple stage normalization for snapshots (without requiring full config)
function simpleNormalizeStage(stage: string | null | undefined): CanonicalStage | null {
    if (!stage) return null;
    const lower = stage.toLowerCase().trim();

    // Direct matches
    if (lower === 'lead' || lower.includes('prospect') || lower === 'sourced') return CanonicalStage.LEAD;
    if (lower === 'applied' || lower.includes('application') || lower === 'new' || lower === 'submitted') return CanonicalStage.APPLIED;
    if (lower.includes('phone screen') || lower.includes('recruiter screen') || lower === 'screen' || lower.includes('ta screen')) return CanonicalStage.SCREEN;
    if (lower.includes('hm screen') || lower.includes('hiring manager') || lower.includes('tech screen')) return CanonicalStage.HM_SCREEN;
    if (lower.includes('onsite') || lower.includes('panel') || lower.includes('interview loop') || lower.includes('full loop')) return CanonicalStage.ONSITE;
    if (lower === 'final' || lower.includes('final round') || lower.includes('exec interview') || lower.includes('debrief')) return CanonicalStage.FINAL;
    if (lower === 'offer' || lower.includes('offer extended') || lower.includes('offer pending')) return CanonicalStage.OFFER;
    if (lower === 'hired' || lower.includes('offer accepted') || lower.includes('accepted')) return CanonicalStage.HIRED;
    if (lower.includes('reject') || lower.includes('declined by company') || lower.includes('not selected')) return CanonicalStage.REJECTED;
    // Note: "candidate declined" here means withdrew (declined to continue), not declined an offer
    // Offer declines are tracked via EventType.OFFER_DECLINED, not stage names
    if (lower.includes('withdrew') || lower.includes('withdrawn') || lower.includes('candidate declined') || lower.includes('declined to proceed')) return CanonicalStage.WITHDREW;

    return null;
}

// Helper to sanitize dates for JSON/DB (undefined -> null, Date -> ISO string)
const toDbDate = (date: Date | null | undefined): string | null => {
    if (!date) return null;
    return date.toISOString();
};

// Helper for DATE columns (no time component) — outputs YYYY-MM-DD for clean round-trip
const toDbDateOnly = (date: Date | null | undefined): string | null => {
    if (!date) return null;
    return date.toISOString().slice(0, 10);
};

// Bulk table reads.
//
// PostgREST caps a response at `max_rows` (10,000 on this project). Pages are
// fetched by keyset (`key > last`), never by OFFSET: OFFSET is quadratic on
// the server and page 150 of 200 hit the 8s statement timeout under RLS.
// A handful of boundary keys split a table into lanes, and lanes are walked
// in parallel batches.
// Page size is a memory decision on the database, not a round-trip one:
// every page is built as one JSON document before it is sent, and on the
// production tier four 10,000-row pages in flight (40 MB of JSON) pushed
// every request past a 20 s statement timeout while twelve 1,000-row pages
// never did. 2,000 rows keeps ~2 MB per request.
export const FETCH_PAGE_SIZE = 2_000;
// Candidates and events load side by side, so this is half the requests in
// flight. Four per table (eight in flight, ~16 MB of JSON) matches the
// footprint of the proven 1,000-row × 6-lane configuration.
const PARALLEL_FETCH_BATCH = 4; // concurrent lanes per batch
/** Smallest page a lane shrinks to after statement timeouts. */
const MIN_PAGE_SIZE = 500;

// A page read can fail transiently (statement timeout while the ATS sync is
// writing the same table, a dropped connection). Retry a few times before
// giving up on the whole load; the caller treats a thrown error as fatal.
const FETCH_RETRIES = 4;
// Postgres "undefined column": schema drift, not a transient fault. Retrying
// it just burns the backoff, so bail out and let the caller widen the select.
const UNDEFINED_COLUMN = '42703';
/** Postgres 42P01: relation does not exist. */
const UNDEFINED_TABLE = '42P01';

type QueryError = { message: string; code?: string } | null;

async function withRetry<T extends { error: QueryError }>(
    run: () => PromiseLike<T>,
    label: string,
    onRetry?: (error: NonNullable<QueryError>) => void
): Promise<T> {
    let last: T | null = null;
    for (let attempt = 0; attempt < FETCH_RETRIES; attempt++) {
        const res = await boundedQuery(run(), label);
        if (!res.error) return res;
        last = res;
        if (res.error.code === UNDEFINED_COLUMN || res.error.code === UNDEFINED_TABLE || res.error.code === '42501' || isMissingFunctionError(res.error)) return res;
        console.warn(`[DB] ${label} failed (attempt ${attempt + 1}/${FETCH_RETRIES}): ${res.error.message}`);
        if (attempt + 1 < FETCH_RETRIES) {
            onRetry?.(res.error);
            await new Promise(resolve => setTimeout(resolve, 400 * 2 ** attempt));
        }
    }
    return last as T;
}

/** Postgres 57014: the statement ran past the role's statement timeout. */
function isStatementTimeout(error: NonNullable<QueryError>): boolean {
    return error.code === '57014' || /statement timeout/i.test(error.message ?? '');
}

// Stable sort key per table. Without ORDER BY, PostgREST pages are not
// stable while the ATS sync is upserting the same table: rows shift between
// pages and the client ends up with duplicates and gaps (which then inflate
// counts like hires-per-week).
const TABLE_ORDER_KEY: Record<string, string> = {
    requisitions: 'req_id',
    candidates: 'candidate_id',
    events: 'event_id',
    users: 'user_id',
};

const LANE_ROWS = 20000;          // below this, a single keyset walk is fine
// Lane boundaries precomputed server-side and refreshed nightly. One row per
// (org, table) once that org holds ~20k rows in the table.
const BOUNDARY_TABLE = 'org_key_boundaries';
const BOUNDARY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// A stored row_estimate this far from the planned count means the table has
// been reshaped since the boundaries were computed; probe instead.
// The planned count under RLS has been seen at half the true size; only a
// stale row after a bulk clear or reload should fail this gate.
const BOUNDARY_ESTIMATE_FACTOR = 4;
// Fallback boundary probes, used only when the precomputed row is missing or
// stale. Offsets from each end of a key range, shallow enough to stay under
// the 8s statement timeout under RLS (deep probes time out).
const SIDE_OFFSETS = [10000, 20000, 30000];

/** How the lane boundaries for a table read were obtained. */
type LaneSource = 'boundaries' | 'probes' | 'single';

/**
 * Load every row of a table for one org.
 *
 * Rows come back ordered by the table's stable key within each lane; the
 * caller dedupes by id as a second guard against concurrent upserts.
 *
 * `onPage` is invoked after every page with the running row total, so a
 * caller can report "Loading candidates - 120k rows".
 */
/** Narrows every page of a fetch — the data window, applied at the source. */
export type RowPredicate = <Q extends { gte: any; or: any; in: any; lt: any }>(q: Q) => Q;

// ── Data window ───────────────────────────────────────────────────────────
//
// An org admin can bound how far back the client loads (config.dataWindowDays).
// Applied here, at the source, so a phone never downloads what it will not
// hold: events by event_at; candidates by any activity inside the window or
// by sitting on an open requisition, whatever their age. Requisitions and
// users always load in full. Null = everything, the default.

const requestedWindows = new Map<string, number | null>();

function captureDataWindow(orgId: string, windowDays: number | null): () => boolean {
    if (requestedWindows.has(orgId) && requestedWindows.get(orgId) !== windowDays) {
        invalidateCacheWrites(orgId);
    }
    requestedWindows.set(orgId, windowDays);
    return captureCacheGeneration(orgId);
}

const ISO = (d: Date) => d.toISOString();

/** Predicates for a window; empty when there is no window. */
export function windowPredicates(cutoff: Date | null): { events?: RowPredicate; candidates?: RowPredicate } {
    if (!cutoff) return {};
    const iso = ISO(cutoff);
    return {
        events: q => q.gte('event_at', iso),
        candidates: q => q.or(
            `applied_at.gte.${iso},hired_at.gte.${iso},current_stage_entered_at.gte.${iso},rejected_at.gte.${iso},withdrawn_at.gte.${iso},transferred_at.gte.${iso}`
        ),
    };
}

/**
 * Raw requisition rows whose pipeline the app still renders. On-hold is
 * included: Open Req Status lists paused roles, so their applications must
 * load whatever their age, exactly as an open role's do.
 */
function openReqIdsOf(reqs: any[]): string[] {
    return reqs.filter(r => r?.status === 'Open' || r?.status === 'OnHold').map(r => String(r.req_id));
}

/**
 * Candidates on open reqs whose activity predates the window — the window
 * predicate above cannot see them. Fetched by req id in chunks so no URL
 * carries hundreds of ids.
 */
async function fetchOldCandidatesOnOpenReqs(
    orgId: string,
    client: NonNullable<typeof supabase>,
    cutoff: Date,
    openReqIds: string[],
    haveIds: Set<string>
): Promise<any[]> {
    const iso = ISO(cutoff);
    const out: any[] = [];
    for (let i = 0; i < openReqIds.length; i += 150) {
        const chunk = openReqIds.slice(i, i + 150);
        const rows = await fetchAllRows('candidates', orgId, client, undefined,
            q => q.in('req_id', chunk).or(`applied_at.lt.${iso},applied_at.is.null`));
        for (const r of rows) if (!haveIds.has(r.candidate_id)) { haveIds.add(r.candidate_id); out.push(r); }
    }
    return out;
}

/**
 * The window's candidate rule, in one place: active inside the window (any
 * terminal or stage timestamp at or after the cutoff) or on a req the ATS
 * still calls open. The server-side predicates above are this same rule.
 */
function windowKeepsCandidate(c: any, cutoffMs: number, openReqIds: Set<string>): boolean {
    const after = (v: unknown) => typeof v === 'string' && Date.parse(v) >= cutoffMs;
    return openReqIds.has(String(c?.req_id)) ||
        after(c?.applied_at) || after(c?.hired_at) || after(c?.current_stage_entered_at) || after(c?.rejected_at) || after(c?.withdrawn_at) || after(c?.transferred_at);
}

/** A kept candidate whose application predates the cutoff: some of their events do too. */
function straddlesCutoff(c: any, cutoffMs: number): boolean {
    const applied = c?.applied_at;
    return typeof applied !== 'string' || !(Date.parse(applied) >= cutoffMs);
}

/**
 * Keep the window's candidates and EVERY event of theirs. A delta cannot
 * widen the window, only keep it current — but it must not cut a kept
 * candidate's history either: events are scoped by candidate, never by
 * date, so a refresh leaves the loaded history exactly as a full load would.
 */
export function trimToWindow(
    rows: { requisitions: any[]; candidates: any[]; events: any[]; users: any[] },
    cutoff: Date | null
): { requisitions: any[]; candidates: any[]; events: any[]; users: any[] } {
    if (!cutoff) return rows;
    const t = cutoff.getTime();
    const open = new Set(openReqIdsOf(rows.requisitions));
    const candidates = rows.candidates.filter(c => windowKeepsCandidate(c, t, open));
    const kept = new Set<string>(candidates.map(c => String(c?.candidate_id)));
    return {
        requisitions: rows.requisitions,
        users: rows.users,
        events: rows.events.filter(e => kept.has(String(e?.candidate_id))),
        candidates,
    };
}

/** Ids per `data_window_events` call: a POST body, so no URL limit; ~1 ms per id server-side. */
const HISTORY_RPC_CHUNK = 2000;
/** Ids per fallback `in()` query when the RPC is not deployed: these ride in the URL. */
const HISTORY_QUERY_CHUNK = 150;
const HISTORY_LANES = 4;

/** A function PostgREST cannot find, i.e. migration 060 was never applied here. */
function isMissingFunctionError(err: any): boolean {
    const code = String(err?.code ?? '');
    if (code === '42883' || code === 'PGRST202') return true;
    return /could not find the function|function .* does not exist/i.test(String(err?.message ?? ''));
}

/**
 * The events before the cutoff for candidates the window keeps. Chunks run
 * a few at a time; the RPC (060) takes ids in the body, the fallback asks
 * the table directly in smaller URL-sized chunks.
 */
async function fetchPreCutoffEvents(
    orgId: string,
    client: NonNullable<typeof supabase>,
    cutoff: Date,
    candidateIds: string[]
): Promise<any[]> {
    if (candidateIds.length === 0) return [];
    const iso = ISO(cutoff);
    const out: any[] = [];
    let useRpc = true;

    const viaRpc = async (chunk: string[]): Promise<any[] | null> => {
        const res = await withRetry(
            () => client.rpc('data_window_events', { p_org: orgId, p_candidate_ids: chunk, p_before: iso }),
            'window history page'
        );
        if (res.error) {
            if (isMissingFunctionError(res.error)) return null;
            throw res.error;
        }
        return (res.data as any[]) ?? [];
    };
    const viaTable = async (chunk: string[]): Promise<any[]> => {
        const rows: any[] = [];
        for (let i = 0; i < chunk.length; i += HISTORY_QUERY_CHUNK) {
            const ids = chunk.slice(i, i + HISTORY_QUERY_CHUNK);
            rows.push(...await fetchAllRows('events', orgId, client, undefined, q => q.in('candidate_id', ids).lt('event_at', iso)));
        }
        return rows;
    };

    const chunks: string[][] = [];
    for (let i = 0; i < candidateIds.length; i += HISTORY_RPC_CHUNK) chunks.push(candidateIds.slice(i, i + HISTORY_RPC_CHUNK));
    let next = 0;
    const lane = async () => {
        while (next < chunks.length) {
            const chunk = chunks[next++];
            let rows = useRpc ? await viaRpc(chunk) : null;
            if (rows === null) {
                if (useRpc) console.warn('[DB] data_window_events is not deployed; reading history by candidate id instead');
                useRpc = false;
                rows = await viaTable(chunk);
            }
            out.push(...rows);
        }
    };
    await Promise.all(Array.from({ length: Math.min(HISTORY_LANES, chunks.length) }, lane));
    return out;
}

/**
 * After a delta merge: candidates that just entered the window — new to the
 * cache, or on a req the delta re-opened — arrive with only the events the
 * delta carried. Read the rest of their history so the loaded set is what a
 * full load would produce. Mutates `rows`; returns what it added.
 */
async function completeWindowAfterDelta(
    orgId: string,
    client: NonNullable<typeof supabase>,
    cutoff: Date,
    rows: { requisitions: any[]; candidates: any[]; events: any[]; users: any[] },
    cachedCandidateIds: Set<string>,
    cachedReqStatus: Map<string, string>
): Promise<{ candidates: number; events: number }> {
    const t = cutoff.getTime();
    // Reqs that became open in this delta: their older candidates were never loaded.
    const reopened = rows.requisitions
        .filter(r => r?.status === 'Open' && cachedReqStatus.get(String(r?.req_id)) !== 'Open')
        .map(r => String(r.req_id));
    const have = new Set<string>(rows.candidates.map(c => String(c?.candidate_id)));
    const older = reopened.length > 0 ? await fetchOldCandidatesOnOpenReqs(orgId, client, cutoff, reopened, have) : [];
    if (older.length > 0) rows.candidates.push(...older);

    const entered = rows.candidates
        .filter(c => !cachedCandidateIds.has(String(c?.candidate_id)) && straddlesCutoff(c, t))
        .map(c => String(c.candidate_id));
    const history = await fetchPreCutoffEvents(orgId, client, cutoff, entered);
    let added = 0;
    if (history.length > 0) {
        const haveEvents = new Set<string>(rows.events.map(e => String(e?.event_id)));
        for (const e of history) {
            const id = String(e?.event_id);
            if (haveEvents.has(id)) continue;
            haveEvents.add(id);
            rows.events.push(e);
            added++;
        }
    }
    if (older.length > 0 || added > 0) console.log(`[DB] Delta completed the window: ${older.length} candidates on re-opened reqs, ${added} history events for ${entered.length} candidates`);
    return { candidates: older.length, events: added };
}

/** Fetch every table for the window: requisitions first, since the candidate set depends on which are open. */
async function fetchWindowedTables(
    orgId: string,
    client: NonNullable<typeof supabase>,
    cutoff: Date | null,
    fetch: (table: string, where?: RowPredicate) => Promise<any[]>
): Promise<{ requisitions: any[]; candidates: any[]; events: any[]; users: any[] }> {
    const preds = windowPredicates(cutoff);
    const requisitions = await fetch('requisitions');
    const [candidates, events, users] = await Promise.all([
        fetch('candidates', preds.candidates),
        fetch('events', preds.events),
        fetch('users'),
    ]);
    if (cutoff) {
        const have = new Set<string>(candidates.map(c => c.candidate_id));
        const older = await fetchOldCandidatesOnOpenReqs(orgId, client, cutoff, openReqIdsOf(requisitions), have);
        if (older.length > 0) candidates.push(...older);
        // Candidates who applied before the cutoff have events before it too.
        // The window keeps a candidate's whole history, so those are read now.
        const t = cutoff.getTime();
        const straddling = candidates.filter(c => straddlesCutoff(c, t)).map(c => String(c.candidate_id));
        const history = await fetchPreCutoffEvents(orgId, client, cutoff, straddling);
        if (history.length > 0) events.push(...history);
        console.log(`[DB] Data window ${ISO(cutoff).slice(0, 10)} →: ${events.length} events (${history.length} pre-window history for ${straddling.length} candidates), ${candidates.length} candidates (${older.length} older, on open reqs)`);
    }
    return { requisitions, candidates, events, users };
}

export async function fetchAllRows(
    table: string,
    orgId: string,
    client: NonNullable<typeof supabase>,
    onPage?: (rowsSoFar: number, estimate?: number | null) => void,
    where?: RowPredicate
): Promise<any[]> {
    const startedAt = Date.now();
    const orderKey = TABLE_ORDER_KEY[table] ?? 'id';
    let pageCount = 0;
    let rowsSoFar = 0;

    if (table === 'events') {
        let pageSize = FETCH_PAGE_SIZE;
        const rows = await readTimestampPages(async cursor => {
            const response = await withRetry(() => {
                let query = client.from(table).select(selectFor(table)).eq('organization_id', orgId);
                if (where) query = where(query);
                if (cursor?.tie) query = query.eq('event_at', cursor.at).gt('event_id', cursor.id);
                else if (cursor) query = query.gt('event_at', cursor.at);
                return query.order('event_at', { ascending: true }).order('event_id', { ascending: true }).limit(pageSize);
            }, 'events timestamp page', error => {
                if (isStatementTimeout(error)) pageSize = Math.max(MIN_PAGE_SIZE, Math.floor(pageSize / 2));
            });
            if (response.error) throw response.error;
            return (response.data ?? []) as unknown as Array<{ event_at: string; event_id: string }>;
        }, count => onPage?.(count));
        return rows;
    }

    const finish = (rows: any[], lanes: number, source: LaneSource): any[] => {
        console.log(
            `[DB] Fetched ${rows.length} rows from ${table} ` +
            `(${lanes} lanes, ${source}, ${pageCount} pages, ${Date.now() - startedAt} ms)`
        );
        return rows;
    };

    // Narrowed select (candidates drop the unread `raw_data` jsonb blob).
    // If the server reports an undefined column the schema has drifted ahead
    // of tableColumns.ts; widen to `*` once and carry on with a warning.
    let selectCols = selectFor(table);
    let widenedLogged = false;
    const runSelect = async <T extends { error: QueryError }>(
        build: (cols: string) => PromiseLike<T>,
        label: string,
        onRetry?: (error: NonNullable<QueryError>) => void
    ): Promise<T> => {
        const res = await withRetry(() => build(selectCols), label, onRetry);
        if (res.error && res.error.code === UNDEFINED_COLUMN && selectCols !== '*') {
            if (!widenedLogged) {
                console.warn(`[DB] ${table} column list is stale (${res.error.message}) - retrying with select=*`);
                widenedLogged = true;
            }
            selectCols = '*';
            return withRetry(() => build(selectCols), label, onRetry);
        }
        return res;
    };

    // First request: planned count (an exact count over ~200k rows under RLS
    // exceeds the 8s statement timeout; the total only sizes the lanes).
    const { data: firstPage, error: firstError, count } = await runSelect(
        cols => {
            const base = client.from(table).select(cols, { count: 'planned' }).eq('organization_id', orgId);
            return (where ? where(base) : base).order(orderKey, { ascending: true }).range(0, FETCH_PAGE_SIZE - 1);
        },
        `${table} first page`
    );
    pageCount++;

    if (firstError) {
        if (table === 'users' && firstError.code === UNDEFINED_TABLE) {
            console.warn(`[DB] ${table} query failed (table may not exist):`, firstError.message);
            return [];
        }
        throw firstError;
    }

    if (!firstPage || firstPage.length === 0) return finish([], 0, 'single');

    const allRows: any[] = [...firstPage];
    rowsSoFar = allRows.length;
    // The planner's row estimate sizes the lanes; the loading screen uses it
    // for "about N rows". An estimate, never shown as a count.
    const plannedRows: number | null = typeof count === 'number' && count > 0 ? count : null;
    onPage?.(rowsSoFar, plannedRows);

    const firstLastKey: string = (firstPage as any[])[firstPage.length - 1][orderKey];
    if (firstLastKey == null) throw new Error(`${table} returned a page without ${orderKey}; loading stopped to avoid incomplete data.`);

    // Walk one key range with keyset pages. `upper` is exclusive; null = open.
    const walkLane = async (startKey: string, startInclusive: boolean, upper: string | null): Promise<any[]> => {
        const rows: any[] = [];
        let cursor = startKey;
        let inclusive = startInclusive;
        // Page size adapts to the database: a statement timeout halves it for
        // the rest of this lane (down to MIN_PAGE_SIZE) before the retry.
        const lane = { pageSize: FETCH_PAGE_SIZE };
        const shrinkOnTimeout = (error: NonNullable<QueryError>) => {
            if (!isStatementTimeout(error) || lane.pageSize <= MIN_PAGE_SIZE) return;
            lane.pageSize = Math.max(MIN_PAGE_SIZE, Math.floor(lane.pageSize / 2));
            console.warn(`[DB] ${table} lane from ${startKey}: page size reduced to ${lane.pageSize} after a statement timeout`);
        };
        for (let guard = 0; guard < 10000; guard++) {
            const from = cursor;
            const fromInclusive = inclusive;
            const res = await runSelect(
                cols => {
                    const base = client.from(table).select(cols).eq('organization_id', orgId);
                    let q = where ? where(base) : base;
                    q = fromInclusive ? q.gte(orderKey, from) : q.gt(orderKey, from);
                    if (upper) q = q.lt(orderKey, upper);
                    return q.order(orderKey, { ascending: true }).limit(lane.pageSize);
                },
                `${table} page after ${from}`,
                shrinkOnTimeout
            );
            pageCount++;
            if (res.error) {
                throw res.error;
            }
            const data = (res.data ?? []) as any[];
            if (data.length === 0) return rows;
            const nextCursor = data[data.length - 1][orderKey];
            if (nextCursor == null || (!inclusive && nextCursor === cursor)) {
                throw new Error(`${table} pagination did not advance ${orderKey}; loading stopped to avoid incomplete data.`);
            }
            for (const r of data) rows.push(r);
            rowsSoFar += data.length;
            onPage?.(rowsSoFar, plannedRows);
            cursor = nextCursor;
            inclusive = false;
            // A short page is not the end: the server caps rows per request on
            // its own terms and this lane's page size may have just shrunk.
            // Only an empty page ends the walk.
        }
        throw new Error(`${table} exceeded the pagination safety limit; loading stopped to avoid incomplete data.`);
    };

    const estimated = Math.max(count ?? 0, firstPage.length + 1);

    // Preferred lane split: the nightly precomputed boundaries. One indexed
    // read, versus ~24 offset probes that each cost seconds.
    const readBoundaries = async (): Promise<string[]> => {
        type BoundaryRow = { boundaries?: string[] | null; row_estimate?: number | null; computed_at?: string | null };
        let row: BoundaryRow | null = null;
        try {
            const res = await boundedQuery(client
                .from(BOUNDARY_TABLE)
                .select('boundaries, row_estimate, computed_at')
                .eq('organization_id', orgId)
                .eq('table_name', table)
                .maybeSingle(), 'Pagination boundary lookup', 5000);
            if (res.error) {
                console.warn(`[DB] ${BOUNDARY_TABLE} lookup for ${table} failed, falling back to probes: ${res.error.message}`);
                return [];
            }
            row = (res.data ?? null) as BoundaryRow | null;
        } catch (e) {
            console.warn(`[DB] ${BOUNDARY_TABLE} lookup for ${table} threw, falling back to probes:`, e);
            return [];
        }
        if (!row || !Array.isArray(row.boundaries) || row.boundaries.length === 0) return [];
        const computedAt = row.computed_at ? Date.parse(row.computed_at) : NaN;
        if (!Number.isFinite(computedAt) || Date.now() - computedAt > BOUNDARY_MAX_AGE_MS) return [];
        // Only compare against a count we actually have; `planned` counts are
        // estimates themselves, so the check is deliberately loose.
        if (count != null && count > 0) {
            const stored = row.row_estimate ?? 0;
            if (stored <= 0) return [];
            const ratio = stored > count ? stored / count : count / stored;
            if (ratio > BOUNDARY_ESTIMATE_FACTOR) return [];
        }
        // The first page already covers everything up to firstLastKey. This
        // comparison is JS collation, not Postgres collation, so it is only an
        // optimisation: keeping a boundary that sorts lower server-side just
        // re-reads rows the first page already has (the caller dedupes), and
        // dropping one that sorts higher only merges two lanes. Coverage of
        // the key space is complete either way. Keep the stored order.
        return row.boundaries.filter(b => typeof b === 'string' && b > firstLastKey);
    };

    // Fallback split. Deep offsets are slow under RLS and the planned count
    // can be half the real size, so boundaries are sampled at shallow offsets
    // from BOTH ends of a key range (a range-bounded offset only scans that
    // range). Postgres orders the sampled keys itself; a failed or empty
    // lookup just means one fewer lane.
    const sampleKeys = async (lower: string | null, upper: string | null): Promise<string[]> => {
        const jobs: Array<Promise<string | null>> = [];
        for (const fromEnd of [false, true]) {
            for (const offset of SIDE_OFFSETS) {
                jobs.push((async () => {
                    let q = client.from(table).select(orderKey).eq('organization_id', orgId);
                    if (lower) q = q.gt(orderKey, lower);
                    if (upper) q = q.lt(orderKey, upper);
                    const res = await withRetry(
                        () => q.order(orderKey, { ascending: !fromEnd }).range(offset, offset),
                        `${table} boundary ${fromEnd ? 'end' : 'start'}+${offset}`
                    ).catch(() => ({ data: null, error: { message: 'boundary lookup failed' } }));
                    if (res.error || !res.data || res.data.length === 0) return null;
                    return (res.data[0] as unknown as Record<string, string>)[orderKey] ?? null;
                })());
            }
        }
        return (await Promise.all(jobs)).filter((k): k is string => !!k);
    };
    const sortKeys = async (keys: Set<string>): Promise<string[]> => {
        if (keys.size === 0) return [];
        const { data: ordered } = await boundedQuery(client
            .from(table)
            .select(orderKey)
            .eq('organization_id', orgId)
            .in(orderKey, [...keys])
            .order(orderKey, { ascending: true }), 'Pagination boundary ordering', 5000);
        return ((ordered ?? []) as unknown as Array<Record<string, string>>).map(r => r[orderKey]);
    };
    const probeBoundaries = async (): Promise<string[]> => {
        const level1 = new Set(await sampleKeys(null, null));
        level1.add(firstLastKey);
        let sorted = await sortKeys(level1);
        // The widest gap is between the deepest start-side key and the deepest
        // end-side key; sample inside it once more.
        const startSide = SIDE_OFFSETS.length;
        if (sorted.length > startSide + 1) {
            const lo = sorted[startSide];          // deepest key sampled from the start (after firstLastKey)
            const hi = sorted[startSide + 1];      // shallowest key sampled from the end
            const level2 = await sampleKeys(lo, hi);
            if (level2.length > 0) sorted = await sortKeys(new Set([...sorted, ...level2]));
        }
        const at = sorted.indexOf(firstLastKey);
        return at >= 0 ? sorted.slice(at + 1) : sorted;
    };

    let boundaries: string[] = [];
    let laneSource: LaneSource = 'single';
    if (estimated > LANE_ROWS) {
        boundaries = await readBoundaries();
        if (boundaries.length > 0) {
            laneSource = 'boundaries';
        } else {
            boundaries = await probeBoundaries();
            laneSource = boundaries.length > 0 ? 'probes' : 'single';
        }
    }

    // Lane 0 continues from the first page; later lanes start at their boundary.
    const laneStarts: Array<{ key: string; inclusive: boolean; upper: string | null }> = [];
    laneStarts.push({ key: firstLastKey, inclusive: false, upper: boundaries[0] ?? null });
    for (let i = 0; i < boundaries.length; i++) {
        laneStarts.push({ key: boundaries[i], inclusive: true, upper: boundaries[i + 1] ?? null });
    }

    for (let i = 0; i < laneStarts.length; i += PARALLEL_FETCH_BATCH) {
        const batch = laneStarts.slice(i, i + PARALLEL_FETCH_BATCH);
        const results = await Promise.all(batch.map(l => walkLane(l.key, l.inclusive, l.upper)));
        // No spread: a lane can hold 100k+ rows and `push(...rows)` overflows the call stack.
        for (const rows of results) for (const r of rows) allRows.push(r);
    }

    return finish(allRows, laneStarts.length, laneSource);
}

/** Progress callback for data fetch operations */
/**
 * `loaded`/`total` count tables; `rowsSoFar`, when present, is the running
 * row count for `table` while it is still being fetched (a page just landed).
 */
/**
 * Load progress. While a table is in flight `rowsSoFar` is its running count
 * and `estimate` the planner's guess at its size (null when unknown); when it
 * finishes, `finalRows` is its exact count.
 */
/** `savedCounts`: with table 'cache', the rows per table read from this browser's saved copy. */
export type FetchProgressCallback = (table: string, loaded: number, total: number, rowsSoFar?: number, estimate?: number | null, finalRows?: number, savedCounts?: Record<string, number>) => void;

/**
 * Fetch dashboard data for a specific organization.
 * Checks IndexedDB cache first; falls back to Supabase on cache miss.
 * If orgId is null, returns empty data (user needs to select/create an org).
 * RLS enforces that users can only see their org's data.
 */

// ── Delta refresh ─────────────────────────────────────────────────────────
// The Greenhouse sync runs every 10 minutes and writes a small batch of rows a pass, so a
// cache discarded whenever the sync touched anything is discarded on almost
// every visit — and a cold load of a large org takes minutes while only
// a few hundred candidates change a day. So the cache is never discarded for age:
// each load fetches only rows whose `synced_at` moved past the cached mark
// (migration 049) plus the tombstones of rows deleted since, and merges them.

/**
 * Rewind every mark by this much before storing it. The `synced_at` trigger
 * stamps `now()` — the transaction's start time — so a long transaction that
 * began before our read can commit after it. Re-reading five minutes of
 * changes on every load costs a few hundred rows, and the merge is idempotent.
 */
const SYNC_MARK_OVERLAP_MS = 5 * 60_000;

/** A delta larger than this share of a table is a rebuild, not an update. */
const DELTA_FULL_REFETCH_RATIO = 0.35;
/** Floor for the ratio above, so small tables still get a usable budget. */
const DELTA_MIN_ROWS = 5_000;
/** More deletions than this means the org was cleared or re-imported. */
const DELTA_MAX_TOMBSTONES = 20_000;
/** Delay before a due reconcile starts, so it never competes with first paint. */
const RECONCILE_DELAY_MS = 15_000;

const TOMBSTONE_TABLE = 'sync_tombstones';

/**
 * The database clock. Marks must come from the server: a browser clock running
 * fast would skip changes, one running slow would re-read the world. On any
 * failure fall back to a minute ago on the local clock — the five-minute
 * overlap absorbs ordinary drift, and the next successful call puts the mark
 * back on server time.
 */
export async function getServerTime(client: NonNullable<typeof supabase>): Promise<string> {
    try {
        const { data, error } = await boundedQuery(client.rpc('server_time'), 'Server clock lookup', 5000);
        if (error) throw new Error(error.message);
        if (data == null) throw new Error('server_time returned no value');
        return String(data);
    } catch (err: any) {
        console.warn(`[DB] server_time RPC unavailable (${err?.message ?? err}) — falling back to the local clock`);
        return new Date(Date.now() - 60_000).toISOString();
    }
}

/**
 * The mark to store after a successful fetch: server time minus the overlap.
 * This is the only place a server timestamp goes through `Date` — the
 * microseconds it drops are irrelevant next to the five minutes subtracted.
 * Cursor values inside a delta walk are never converted; they are handed back
 * as the raw strings PostgREST returned.
 */
function markFrom(serverTime: string): string {
    const parsed = Date.parse(serverTime);
    const base = Number.isFinite(parsed) ? parsed : Date.now();
    return new Date(base - SYNC_MARK_OVERLAP_MS).toISOString();
}

/** Shared stop signal across the parallel delta lanes. */
interface DeltaAbort {
    unavailable: boolean;
    tooLarge: boolean;
    reason: string | null;
}

export interface DeltaResult {
    rows: DeltaRowSets;
    tombstones: TombstoneRow[];
    /** The delta is big enough that a full fetch is cheaper and safer. */
    tooLarge: boolean;
    /** This tenant has no `synced_at` / `sync_tombstones` — fall back to a full fetch. */
    unavailable: boolean;
    reason: string | null;
}

/** A missing column/table/relation, i.e. migration 049 was never applied here. */
function isSchemaMissingError(err: any): boolean {
    const code = String(err?.code ?? '');
    if (code === '42703' || code === '42P01' || code === 'PGRST204' || code === 'PGRST205') return true;
    const message = `${err?.message ?? ''} ${err?.details ?? ''} ${err?.hint ?? ''}`.toLowerCase();
    if (!message.includes('synced_at') && !message.includes(TOMBSTONE_TABLE)) return false;
    return message.includes('does not exist') || message.includes('could not find') || message.includes('unknown');
}

const emptyDeltaRows = (): DeltaRowSets => ({ requisitions: [], candidates: [], events: [], users: [] });

/** Rows in a delta above which a full fetch of that table is cheaper. */
function deltaBudget(cachedRowCount: number): number {
    return Math.max(DELTA_MIN_ROWS, Math.floor(DELTA_FULL_REFETCH_RATIO * cachedRowCount));
}

/**
 * Walk one table's changes since `since` with a compound keyset over
 * `(synced_at, key)`. A bulk statement stamps every row it touched with the
 * same `synced_at`, so the key has to be part of the cursor or a page boundary
 * inside such a batch would skip the rest of it.
 *
 * The cursor is expressed as two separate reads rather than one OR, because
 * the OR that says the same thing cannot be an index condition. PostgREST
 * turns `or(synced_at.gt.T,and(synced_at.eq.T,key.gt.K))` into a Filter, so
 * Postgres walks the org's rows from the START of its `synced_at` range on
 * every page and throws away everything before the cursor. On a 230k-event
 * tenant that is ~200k discarded rows per page and the read times out, which
 * drops the whole delta and forces a cold full load of the org. Split in two,
 * each read matches `(organization_id, synced_at, key)` head-on: first drain
 * the rest of the batch sharing the cursor's timestamp, then move past it.
 */
async function fetchDeltaRows(
    table: DeltaTable,
    orgId: string,
    since: string,
    budget: number,
    client: NonNullable<typeof supabase>,
    abort: DeltaAbort
): Promise<any[]> {
    const key = DELTA_TABLE_KEY[table];
    const rows: any[] = [];
    let cursorTs: string | null = null;
    let cursorKey: string | null = null;
    /** Rows sharing the cursor's timestamp may still be unread. */
    let drainingBatch = false;

    for (let guard = 0; guard < 10000; guard++) {
        if (abort.unavailable || abort.tooLarge) return rows;
        const ts: string | null = cursorTs;
        const lastKey: string | null = cursorKey;
        const draining = drainingBatch;
        const res = await withRetry(
            () => {
                const q = client.from(table).select(selectFor(table)).eq('organization_id', orgId);
                if (ts !== null && draining) {
                    return q
                        .eq('synced_at', ts)
                        .gt(key, lastKey ?? '')
                        .order(key, { ascending: true })
                        .limit(FETCH_PAGE_SIZE);
                }
                return q
                    .gt('synced_at', ts === null ? since : ts)
                    .order('synced_at', { ascending: true })
                    .order(key, { ascending: true })
                    .limit(FETCH_PAGE_SIZE);
            },
            `${table} delta page`
        );

        if (res.error) {
            if (isSchemaMissingError(res.error)) {
                abort.unavailable = true;
                abort.reason = abort.reason ?? `${table}: ${res.error.message}`;
                return rows;
            }
            throw res.error;
        }

        const data = res.data ?? [];
        for (const r of data) rows.push(r);
        if (rows.length > budget) {
            abort.tooLarge = true;
            abort.reason = abort.reason ?? `${table} delta exceeded ${budget} rows`;
            return rows;
        }
        // A page shorter than requested is not proof of the end: the server
        // caps rows per request independently of what we ask for. Only an
        // empty page ends a leg of the walk.
        if (data.length === 0) {
            // The batch at the cursor's timestamp is exhausted; the next read
            // steps past it. An empty page outside a drain means there is
            // nothing newer at all.
            if (draining) { drainingBatch = false; continue; }
            return rows;
        }

        const last: any = data[data.length - 1];
        const nextTs: string | null = last?.synced_at ?? null;
        const nextKey: string | null = last?.[key] ?? null;
        if (nextTs === null || nextKey === null) {
            abort.unavailable = true;
            abort.reason = abort.reason ?? `${table}: page returned a row without synced_at/${key}`;
            return rows;
        }
        if (nextTs === ts && nextKey === lastKey) {
            abort.unavailable = true;
            abort.reason = abort.reason ?? `${table}: delta cursor did not advance`;
            return rows;
        }
        cursorTs = nextTs;
        cursorKey = nextKey;
        drainingBatch = true;
    }
    abort.unavailable = true;
    abort.reason = abort.reason ?? `${table}: delta pagination limit exceeded`;
    return rows;
}

/** Deletions since `since`, keyset-paged on the tombstone table's bigserial id. */
async function fetchDeltaTombstones(
    orgId: string,
    since: string,
    client: NonNullable<typeof supabase>,
    abort: DeltaAbort
): Promise<TombstoneRow[]> {
    const rows: TombstoneRow[] = [];
    let cursorId: number | null = null;

    for (let guard = 0; guard < 10000; guard++) {
        if (abort.unavailable || abort.tooLarge) return rows;
        const afterId: number | null = cursorId;
        const res = await withRetry(
            () => {
                let q = client
                    .from(TOMBSTONE_TABLE)
                    .select('id, table_name, row_id, deleted_at')
                    .eq('organization_id', orgId)
                    .gt('deleted_at', since);
                if (afterId !== null) q = q.gt('id', afterId);
                return q.order('id', { ascending: true }).limit(FETCH_PAGE_SIZE);
            },
            'tombstone delta page'
        );

        if (res.error) {
            if (isSchemaMissingError(res.error)) {
                abort.unavailable = true;
                abort.reason = abort.reason ?? `tombstones: ${res.error.message}`;
                return rows;
            }
            throw res.error;
        }

        const data = (res.data ?? []) as Array<TombstoneRow & { id: number }>;
        for (const r of data) rows.push(r);
        if (rows.length > DELTA_MAX_TOMBSTONES) {
            abort.tooLarge = true;
            abort.reason = abort.reason ?? `tombstones exceeded ${DELTA_MAX_TOMBSTONES} rows`;
            return rows;
        }
        // A page shorter than requested is not proof of the end: the server
        // caps rows per request independently of what we ask for. Only an
        // empty page ends the walk (one extra request per table).
        if (data.length === 0) return rows;
        cursorId = data[data.length - 1]?.id ?? null;
        if (cursorId === null || cursorId === afterId) {
            abort.unavailable = true;
            abort.reason = abort.reason ?? 'tombstones: missing or stalled cursor';
            return rows;
        }
    }
    abort.unavailable = true;
    abort.reason = abort.reason ?? 'tombstones: pagination limit exceeded';
    return rows;
}

/**
 * Every change to this org since `sinceMark`. Returns `unavailable` when the
 * delta cannot be trusted (missing schema, or any unexpected read failure) and
 * `tooLarge` when re-reading the whole table would be cheaper — the caller
 * falls back to a full fetch in both cases.
 */
export async function fetchDelta(
    orgId: string,
    sinceMark: string,
    client: NonNullable<typeof supabase>,
    cachedCounts: Partial<Record<DeltaTable, number>>
): Promise<DeltaResult> {
    const abort: DeltaAbort = { unavailable: false, tooLarge: false, reason: null };
    try {
        const [tableRows, tombstones] = await Promise.all([
            Promise.all(DELTA_TABLES.map(table =>
                fetchDeltaRows(table, orgId, sinceMark, deltaBudget(cachedCounts[table] ?? 0), client, abort)
            )),
            fetchDeltaTombstones(orgId, sinceMark, client, abort),
        ]);
        const rows = emptyDeltaRows();
        DELTA_TABLES.forEach((table, i) => { rows[table] = tableRows[i]; });
        return { rows, tombstones, tooLarge: abort.tooLarge, unavailable: abort.unavailable, reason: abort.reason };
    } catch (err: any) {
        abort.unavailable = true;
        // Any other read failure (timeout, RLS, network) — the delta is
        // unusable, so say so and let the caller pull everything.
        return {
            rows: emptyDeltaRows(),
            tombstones: [],
            tooLarge: false,
            unavailable: true,
            reason: err?.message ?? String(err),
        };
    }
}

/** Full pulls already running, keyed by organization and guarded against invalidation. */
const reconcileInFlight = new Map<string, { promise: Promise<void>; windowDays: number | null; isCurrent: () => boolean; token: symbol }>();
const scheduledReconciles = new Map<string, ReturnType<typeof setTimeout>>();

/** Listeners woken when a background reconcile rewrote an org's cache. */
const reconcileListeners = new Set<(orgId: string) => void>();

/**
 * Subscribe to background reconciles. A reconcile can remove rows the
 * tombstone triggers never saw, so the screen has to be rebuilt from the
 * rewritten cache rather than left on the merged rows.
 */
export function onReconcileComplete(listener: (orgId: string) => void): () => void {
    reconcileListeners.add(listener);
    return () => { reconcileListeners.delete(listener); };
}

/**
 * Re-pull every row for an org and rewrite the cache. Deltas can only carry
 * changes the triggers saw; a daily full pull is the backstop against anything
 * they missed. The live screen is not swapped — the fresh rows land on the
 * next load.
 */
export function reconcileCacheInBackground(
    orgId: string,
    client: NonNullable<typeof supabase>,
    windowDays: number | null = null
): Promise<void> {
    const running = reconcileInFlight.get(orgId);
    if (running?.windowDays === windowDays && running.isCurrent()) return running.promise;
    let isCurrent = captureDataWindow(orgId, windowDays);
    const token = Symbol('reconcile');
    setReconcileStatus(orgId, 'checking');

    const run = (async () => {
        try {
            const mark = markFrom(await getServerTime(client));
            if (!isCurrent()) return;
            const { requisitions: reqsData, candidates: candsData, events: eventsData, users: usersData } = await fetchWindowedTables(
                orgId, client, dataWindowCutoff(windowDays),
                (table, where) => fetchAllRows(table, orgId, client, undefined, where)
            );
            if (!isCurrent()) return;
            invalidateCacheWrites(orgId);
            isCurrent = captureDataWindow(orgId, windowDays);
            await setCachedData(
                orgId,
                { requisitions: reqsData, candidates: candsData, events: eventsData, users: usersData },
                { syncMark: mark, fullSyncAt: Date.now(), windowDays }
            );
            if (!isCurrent()) return;
            console.log(`[DB] Background reconcile complete — ${reqsData.length} reqs, ${candsData.length} cands, ${eventsData.length} events`);
            setReconcileStatus(orgId, null);
            reconcileListeners.forEach(listener => {
                try { listener(orgId); } catch (err) { console.warn('[DB] Reconcile listener threw:', err); }
            });
        } catch (err: any) {
            console.warn(`[DB] Background reconcile failed: ${err?.message ?? err}`);
            if (isCurrent()) setReconcileStatus(orgId, 'error');
        } finally {
            if (!isCurrent() && reconcileInFlight.get(orgId)?.token === token) setReconcileStatus(orgId, null);
            if (reconcileInFlight.get(orgId)?.token === token) reconcileInFlight.delete(orgId);
        }
    })();

    reconcileInFlight.set(orgId, { promise: run, windowDays, isCurrent: () => isCurrent(), token });
    return run;
}

/** Where a row set came from, and whether anything about it moved. */
export interface FetchMeta {
    source: 'cache' | 'cache+delta' | 'full';
    /** The mark the next delta fetches from. Store it with the rows. */
    syncMark: string;
    /**
     * The mark the cached rows were at before this read. `null` on a full
     * fetch. A caller comparing it against the version of what is on screen
     * can tell whether the screen is actually built on these rows.
     */
    priorSyncMark: string | null;
    /**
     * A full fetch, or a delta that carried at least one row or tombstone.
     * Deliberately optimistic: the 5-minute mark overlap can re-deliver a row
     * that did not really change, and an unnecessary silent recompute costs
     * the user nothing, while a missed one shows stale numbers.
     */
    changed: boolean;
    counts: { requisitions: number; candidates: number; events: number; users: number };
}

export interface FetchResult {
    /** Raw rows. `transformRawData` (or the ingest Worker) turns them into entities. */
    raw: RawRowSet;
    meta: FetchMeta;
}

const EMPTY_RAW: RawRowSet = { requisitions: [], candidates: [], events: [], users: [] };

function rawCounts(raw: RawRowSet): FetchMeta['counts'] {
    return {
        requisitions: raw.requisitions.length,
        candidates: raw.candidates.length,
        events: raw.events.length,
        users: raw.users.length,
    };
}

/**
 * Fetch an org's rows and say where they came from and whether anything moved.
 *
 * Returns RAW rows: the caller decides where to pay for date rehydration and
 * enrichment (the ingest Worker, off the main thread, for the dashboard).
 */
// `existingDemo`: the organization already holds example data, by the
// server's flag (migration 133) or this browser's record (exampleDataFlag.ts).
// Its rows may then be replaced; a Greenhouse connection still refuses.
export async function assertDemoImportSafe(orgId: string, existingDemo: boolean): Promise<void> {
    if (!supabase || !orgId) throw new Error('Cannot verify this organization is safe for demo data. Please try again.');
    const integration = await boundedQuery(supabase.from('gh_integrations').select('id').eq('organization_id', orgId).limit(1), 'ATS connection check');
    if ((integration.error && integration.error.code !== UNDEFINED_TABLE) || (!integration.error && !Array.isArray(integration.data))) {
        throw new Error('Cannot check the ATS connection. Demo import was stopped without changing any data.');
    }
    if (integration.data?.length) {
        throw new Error('Demo data cannot be loaded into an organization connected to Greenhouse. Use a separate demo organization.');
    }
    if (!existingDemo) {
        const existing = await boundedQuery(supabase.from('requisitions').select('req_id').eq('organization_id', orgId).limit(1), 'Existing data check');
        if (existing.error || !Array.isArray(existing.data)) {
            throw new Error('Cannot verify whether this organization already has data. Demo import was stopped without changing any data.');
        }
        if (existing.data.length) {
            throw new Error('This organization already has data. Use a separate empty organization for the demo, or explicitly clear its data first.');
        }
    }
}

export const fetchDashboardDataWithMeta = async (
    orgId?: string | null,
    onProgress?: FetchProgressCallback,
    options?: { windowDays?: number | null }
): Promise<FetchResult> => {
    const windowDays = options?.windowDays ?? null;
    const cutoff = dataWindowCutoff(windowDays);
    const emptyResult: FetchResult = {
        raw: EMPTY_RAW,
        meta: { source: 'full', syncMark: '', priorSyncMark: null, changed: false, counts: rawCounts(EMPTY_RAW) },
    };

    if (!supabase) return emptyResult;

    // Require org_id to prevent accidental cross-org data leakage.
    // RLS is the last line of defense, but we should never rely on it alone.
    if (!orgId) {
        console.warn('[DB] fetchDashboardData called without orgId — returning empty data');
        return emptyResult;
    }

    // Check IndexedDB cache first. A cache built under a different window is a
    // different dataset: rows outside the new window cannot be trimmed back
    // in by a delta, so it is discarded and the full pull runs.
    const isCurrent = captureDataWindow(orgId, windowDays);
    let cached = await getCachedData(orgId);
    if (cached && (cached.windowDays ?? null) !== windowDays) {
        console.log(`[DB] Cache was built under window ${cached.windowDays ?? 'everything'}; wanted ${windowDays ?? 'everything'} — refetching`);
        cached = null;
    }

    // Captured before any read (full or delta) so nothing that commits during
    // the read can fall on the wrong side of the next mark.
    const markCandidate = markFrom(await getServerTime(supabase!));

    if (getReconcileStatus(orgId) === 'error') cached = null;

    if (cached) {
        console.log(`[DB] Cache hit for org ${orgId} — ${cached.requisitions.length} reqs, ${cached.candidates.length} cands, ${cached.events.length} events`);
        onProgress?.('cache', 1, 1, undefined, undefined, undefined, {
            requisitions: cached.requisitions.length,
            candidates: cached.candidates.length,
            events: cached.events.length,
            users: cached.users.length,
        });
        // Label the wait, not the result: the delta read is what the user
        // is looking at now.
        onProgress?.('delta', 1, 1);

        const delta = await fetchDelta(orgId, cached.syncMark, supabase!, {
            requisitions: cached.requisitions.length,
            candidates: cached.candidates.length,
            events: cached.events.length,
            users: cached.users.length,
        });

        if (delta.unavailable) {
            console.log(`[DB] Delta unavailable for org ${orgId} (${delta.reason}) — full fetch`);
        } else if (delta.tooLarge) {
            console.log(`[DB] Delta too large for org ${orgId} (${delta.reason}) — full fetch`);
        } else {
            const merged = applyDelta(
                {
                    requisitions: cached.requisitions,
                    candidates: cached.candidates,
                    events: cached.events,
                    users: cached.users,
                },
                delta.rows,
                delta.tombstones
            );
            // Rows a delta brought in from outside the window are dropped here; a
            // delta cannot widen the window, only keep it current. Candidates
            // the delta moved INTO the window get the history a full load
            // would have given them.
            merged.rows = trimToWindow(merged.rows, cutoff);
            if (cutoff) {
                const cachedIds = new Set<string>(cached.candidates.map((c: any) => String(c?.candidate_id)));
                const cachedReqStatus = new Map<string, string>(cached.requisitions.map((r: any) => [String(r?.req_id), String(r?.status)]));
                const completed = await completeWindowAfterDelta(orgId, supabase!, cutoff, merged.rows, cachedIds, cachedReqStatus);
                if (completed.candidates > 0 || completed.events > 0) {
                    merged.counts.candidates = { ...merged.counts.candidates, added: (merged.counts.candidates?.added ?? 0) + completed.candidates };
                    merged.counts.events = { ...merged.counts.events, added: (merged.counts.events?.added ?? 0) + completed.events };
                }
            }

            const touched = DELTA_TABLES.some(t => {
                const c = merged.counts[t];
                return (c?.added ?? 0) > 0 || (c?.updated ?? 0) > 0 || (c?.deleted ?? 0) > 0;
            });

            // The mark moves only when content moved. Advancing it on a
            // no-change load would leave the painted snapshot (keyed by the
            // old mark) looking stale on the next visit and force a needless
            // recompute; re-reading the overlap window is cheap and idempotent.
            if (touched && isCurrent()) {
                updateCachedData(orgId, { ...merged.rows, syncMark: markCandidate })
                    .catch(err => console.warn('[DB] Failed to write merged cache:', err));
            }

            console.log(
                `[DB] Cache + delta: ${formatDeltaCounts(merged.counts.requisitions)} reqs, `
                + `${formatDeltaCounts(merged.counts.candidates)} cands, `
                + `${formatDeltaCounts(merged.counts.events)} events, `
                + `${formatDeltaCounts(merged.counts.users)} users (since ${cached.syncMark})`
            );

            if (isCurrent() && isReconcileDue(cached)) {
                console.log(`[DB] Full reconcile due for org ${orgId} — scheduled in ${RECONCILE_DELAY_MS / 1000}s`);
                const scheduled = scheduledReconciles.get(orgId);
                if (scheduled !== undefined) clearTimeout(scheduled);
                scheduledReconciles.set(orgId, setTimeout(() => {
                    scheduledReconciles.delete(orgId);
                    if (isCurrent()) void reconcileCacheInBackground(orgId, supabase!, windowDays);
                }, RECONCILE_DELAY_MS));
            }

            return {
                raw: merged.rows,
                meta: {
                    source: touched ? 'cache+delta' : 'cache',
                    syncMark: touched ? markCandidate : cached.syncMark,
                    priorSyncMark: cached.syncMark,
                    changed: touched,
                    counts: rawCounts(merged.rows),
                },
            };
        }
    } else {
        console.log(`[DB] Cache miss for org ${orgId} — fetching from Supabase`);
    }

    // Fetch tables in parallel, reporting progress per table as each completes
    const tables = ['requisitions', 'candidates', 'events', 'users'] as const;
    const totalTables = tables.length;
    let completedTables = 0;

    const fetchWithProgress = async (table: string, where?: RowPredicate) => {
        // Report the running count at most every 5,000 rows so the loading
        // screen can show movement without re-rendering per page.
        let lastReported = -1;
        // Events are read by timestamp, so no first page carries the planner's
        // estimate. When a loading screen is listening, ask for it alongside (a
        // planned count is a catalog lookup, not a scan). Never awaited.
        let sideEstimate: number | null = null;
        if (onProgress && table === 'events') {
            void (async () => {
                try {
                    let estimateQuery: any = supabase!.from('events').select('event_id', { count: 'planned', head: true }).eq('organization_id', orgId);
                    if (where) estimateQuery = where(estimateQuery);
                    const { count } = await estimateQuery;
                    if (typeof count === 'number' && count > 0) sideEstimate = count;
                } catch { /* progress detail only */ }
            })();
        }
        const rows = await fetchAllRows(table, orgId, supabase!, (rowsSoFar, estimate) => {
            if (lastReported < 0 || rowsSoFar - lastReported >= 2_500) {
                lastReported = rowsSoFar;
                onProgress?.(table, completedTables, totalTables, rowsSoFar, estimate ?? sideEstimate);
            }
        }, where);
        completedTables++;
        onProgress?.(table, completedTables, totalTables, undefined, undefined, rows.length);
        return rows;
    };

    const { requisitions: reqsData, candidates: candsData, events: eventsData, users: usersData } =
        await fetchWindowedTables(orgId, supabase!, cutoff, fetchWithProgress);
    if (isCurrent()) setReconcileStatus(orgId, null);

    // Write raw rows to IndexedDB cache (async, don't block return)
    if (isCurrent()) setCachedData(orgId, {
        requisitions: reqsData,
        candidates: candsData,
        events: eventsData,
        users: usersData,
    }, { syncMark: markCandidate, fullSyncAt: Date.now(), windowDays }).then(() => {
        console.log(`[DB] Cached data for org ${orgId} (mark ${markCandidate})`);
    }).catch(err => {
        console.warn('[DB] Failed to cache data:', err);
    });

    const raw: RawRowSet = {
        requisitions: reqsData,
        candidates: candsData,
        events: eventsData,
        users: usersData,
    };
    return {
        raw,
        meta: {
            source: 'full',
            syncMark: markCandidate,
            priorSyncMark: cached?.syncMark ?? null,
            // A full pull replaces everything on screen; treat it as a change.
            changed: true,
            counts: rawCounts(raw),
        },
    };
};

/**
 * Typed rows for callers that just want the data (event generation, the V1
 * paths, tests). A thin wrapper over `fetchDashboardDataWithMeta`.
 */
export const fetchDashboardData = async (
    orgId?: string | null,
    onProgress?: FetchProgressCallback
) => {
    const { raw } = await fetchDashboardDataWithMeta(orgId, onProgress);
    return transformRawData(raw.requisitions, raw.candidates, raw.events, raw.users);
};

// Progress callback for import/persist operations
export interface ImportProgress {
    phase: 'parsing' | 'persisting' | 'synthesis';
    step: number;
    totalSteps: number;
    table: string;
    rowsProcessed: number;
    totalRows: number;
    status: 'processing' | 'complete';
}

export type ImportProgressCallback = (progress: ImportProgress) => void;

// Timeout for database upsert operations (per chunk)
const UPSERT_TIMEOUT_MS = 30000; // 30 seconds per chunk

// Concurrency: how many chunks to send in parallel.
// Supabase PostgREST handles concurrent requests well; 3 balances
// throughput vs connection pool pressure.
const UPSERT_CONCURRENCY = 3;

// Helper: upsert a single chunk with timeout
async function upsertChunk(
    table: string,
    chunk: any[],
    chunkNum: number,
    totalChunks: number
): Promise<void> {
    const client = getSupabaseClient();
    if (!client) throw new Error("Supabase client not configured");

    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const upsertPromise = new Promise<{ error: { message: string; hint?: string; code?: string; details?: string } | null }>((resolve, reject) => {
        const request = client.from(table).upsert(chunk);
        if (typeof request.abortSignal === 'function') request.abortSignal(controller.signal);
        request.then(resolve, reject);
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
            reject(new Error(
                `Database operation timed out after ${UPSERT_TIMEOUT_MS/1000}s: upsert to ${table} chunk ${chunkNum}/${totalChunks}. ` +
                'Check your connection and retry. Some records may already have been saved.'
            ));
            controller.abort();
        }, UPSERT_TIMEOUT_MS);
    });

    try {
        const result = await Promise.race([upsertPromise, timeoutPromise]);
        if (result.error) {
            // Log and rethrow the code and message only: PostgREST's details and
            // hint can quote the failing row, and a row is data, not a log line.
            console.error(`[DB] Error upserting to ${table} (chunk ${chunkNum}):`, result.error.code, result.error.message);
            throw Object.assign(new Error(`Failed to upsert to ${table}: ${result.error.message}`), { code: result.error.code });
        }
    } finally {
        if (timeoutId !== undefined) clearTimeout(timeoutId);
    }
}

// Helper for chunked upserts with progress logging.
// Sends UPSERT_CONCURRENCY chunks in parallel to reduce wall-clock time.
async function chunkedUpsert(
    table: string,
    data: any[],
    chunkSize: number = 2000,
    onProgress?: (rowsUpserted: number, totalRows: number) => void
) {
    if (data.length === 0) {
        console.log(`[DB] Skipping ${table} - no data`);
        onProgress?.(0, 0);
        return;
    }

    // Build all chunks up front
    const chunks: any[][] = [];
    for (let i = 0; i < data.length; i += chunkSize) {
        chunks.push(data.slice(i, i + chunkSize));
    }

    console.log(`[DB] Upserting ${data.length} rows to ${table} in ${chunks.length} chunks (concurrency=${UPSERT_CONCURRENCY})...`);
    const startTime = Date.now();
    let rowsUpserted = 0;

    // Process chunks in parallel batches of UPSERT_CONCURRENCY
    for (let batchStart = 0; batchStart < chunks.length; batchStart += UPSERT_CONCURRENCY) {
        const batch = chunks.slice(batchStart, batchStart + UPSERT_CONCURRENCY);
        const batchPromises = batch.map((chunk, idx) => {
            const chunkNum = batchStart + idx + 1;
            return upsertChunk(table, chunk, chunkNum, chunks.length)
                .then(() => chunk.length);
        });

        const results = await Promise.allSettled(batchPromises);
        const failure = results.find(result => result.status === 'rejected');
        if (failure?.status === 'rejected') throw failure.reason;
        for (const result of results) {
            if (result.status === 'fulfilled') rowsUpserted += result.value;
        }
        onProgress?.(rowsUpserted, data.length);
    }

    console.log(`[DB] ${table} complete in ${Date.now() - startTime}ms`);
}

// Columns a migration added that a tenant may not have applied yet. When the
// upsert fails because PostgREST cannot find one (PGRST204), the column is
// dropped from every row and the upsert retried, so the import degrades to
// missing that one field instead of aborting the whole load.
const OPTIONAL_DB_COLUMNS: Record<string, string[]> = {
    requisitions: ['target_start_date', 'comp_band_min', 'comp_band_mid', 'comp_band_max', 'comp_currency'],
    candidates: ['raw_status', 'rejected_at', 'withdrawn_at', 'offer_rejected_at', 'rejection_reason',
        'offer_base_salary', 'offer_currency', 'sourced_by_id', 'transferred_at', 'is_prospect',
        'offer_equity_type', 'offer_equity_amount', 'offer_sign_on_bonus', 'offer_sign_on_bonus_amount', 'offer_sign_on_bonus_currency'],
};

/**
 * The optional column an upsert error names, or null. Longest name first so
 * "Could not find the 'offer_rejected_at' column" is not read as 'rejected_at'.
 */
function missingOptionalColumn(table: string, err: any, alreadyStripped: string[]): string | null {
    if (err?.code !== 'PGRST204' && err?.code !== '42703') return null;
    const message = [err?.message, err?.details, err?.hint].filter(Boolean).join(' ');
    if (!message) return null;
    const candidates = (OPTIONAL_DB_COLUMNS[table] ?? [])
        .filter(col => !alreadyStripped.includes(col) && message.includes(col))
        .sort((a, b) => b.length - a.length);
    return candidates[0] ?? null;
}

/**
 * chunkedUpsert, retried without any optional column the schema is missing.
 * Rethrows anything that is not a missing-optional-column failure.
 */
async function upsertWithMissingColumnFallback(
    table: string,
    data: any[],
    chunkSize: number,
    onProgress?: (rowsUpserted: number, totalRows: number) => void
): Promise<void> {
    let rows = data;
    const stripped: string[] = [];

    // Bounded by the optional-column list: each pass removes one column.
    for (; ;) {
        try {
            await chunkedUpsert(table, rows, chunkSize, onProgress);
            return;
        } catch (err: any) {
            const missing = missingOptionalColumn(table, err, stripped);
            if (!missing) throw err;
            console.warn(`[DB] ${table}.${missing} column not found — retrying without it. Apply the pending migration to fix.`);
            stripped.push(missing);
            rows = rows.map(({ [missing]: _dropped, ...rest }: any) => rest);
        }
    }
}

/**
 * Whether the organization holds Greenhouse-synced requisitions. A CSV import
 * never replaces those: clearing the organization would delete what the sync
 * wrote. A failed probe answers true.
 */
export const orgHasGreenhouseRows = async (organizationId: string): Promise<boolean> => {
    const client = getSupabaseClient();
    if (!client) return true;
    const { data, error } = await client
        .from('requisitions')
        .select('req_id')
        .eq('organization_id', organizationId)
        .like('req_id', 'gh-%')
        .limit(1);
    if (error) return true;
    return (data ?? []).length > 0;
};

/**
 * Whether the organization holds imported requisitions whose ids carry no
 * organization namespace (CSV imports before 2026-10-25). Greenhouse rows
 * (gh- ids) do not count: their ids are the ATS's own and never collide with
 * a CSV's. A failed probe answers true, so a doubtful org keeps bare ids and
 * an import never duplicates its earlier rows.
 */
export const orgHasBareImportIds = async (organizationId: string): Promise<boolean> => {
    const client = getSupabaseClient();
    if (!client) return true;
    const { data, error } = await client
        .from('requisitions')
        .select('req_id')
        .eq('organization_id', organizationId)
        .not('req_id', 'like', 'gh-%')
        .not('req_id', 'like', `${organizationId}:%`)
        .limit(1);
    if (error) return true;
    return (data ?? []).length > 0;
};

/**
 * Persist dashboard data to the database.
 * All data will be tagged with the organization ID.
 *
 * Set localStorage.setItem('skip-db-persist', 'true') to skip persistence for testing.
 */
export const persistDashboardData = async (
    requisitions: Requisition[],
    candidates: Candidate[],
    events: Event[],
    users: User[],
    organizationId: string,
    onProgress?: ImportProgressCallback
) => {
    // Invalidate cache so next load fetches fresh data
    await invalidateCache(organizationId);

    // Check for skip flag (useful for testing large files)
    const skipPersist = localStorage.getItem('skip-db-persist') === 'true';
    if (skipPersist) {
        console.warn('[DB] SKIPPING database persist (skip-db-persist flag is set)');
        console.log(`[DB] Would have persisted: ${requisitions.length} reqs, ${candidates.length} candidates, ${events.length} events, ${users.length} users`);
        return;
    }

    const client = getSupabaseClient();
    if (!client) throw new Error("Supabase execution skipped: Client not configured");
    if (!organizationId) throw new Error("Organization ID is required for data import");

    console.log(`[DB] Starting persist: ${requisitions.length} reqs, ${candidates.length} candidates, ${events.length} events, ${users.length} users`);

    // Build set of valid req_ids from requisitions being imported
    const validReqIds = new Set(requisitions.map(r => r.req_id));

    // Filter candidates to only those referencing valid requisitions (resilient import)
    const validCandidates = candidates.filter(c => validReqIds.has(c.req_id));
    const orphanedCandidates = candidates.length - validCandidates.length;

    if (orphanedCandidates > 0) {
        console.warn(`[DB] Filtering ${orphanedCandidates} orphaned candidates (req_id not in requisitions file)`);
        // Log some examples
        const orphanExamples = candidates
            .filter(c => !validReqIds.has(c.req_id))
            .slice(0, 5)
            .map(c => c.req_id);
        console.warn(`[DB] Example orphaned req_ids: ${orphanExamples.join(', ')}`);
    }

    // Similarly filter events
    const validEvents = events.filter(e => validReqIds.has(e.req_id));
    const orphanedEvents = events.length - validEvents.length;
    if (orphanedEvents > 0) {
        console.warn(`[DB] Filtering ${orphanedEvents} orphaned events (req_id not in requisitions file)`);
    }

    // Transform for DB - ONLY include columns that exist in the DB schema
    const dbReqs = requisitions.map(r => ({
        req_id: r.req_id,
        ...(r.req_number ? { req_number: r.req_number } : {}),
        req_title: r.req_title,
        recruiter_id: r.recruiter_id,
        hiring_manager_id: r.hiring_manager_id,
        status: r.status,
        level: r.level,
        function: r.function,
        job_family: r.job_family,
        business_unit: r.business_unit,
        location_region: r.location_region,
        location_type: r.location_type,
        opened_at: toDbDate(r.opened_at),
        closed_at: toDbDate(r.closed_at),
        target_start_date: toDbDateOnly(r.target_start_date),
        // Comp band (migration 039) — read back by transformRawData, so it has
        // to be written or every reload drops it.
        comp_band_min: r.comp_band_min ?? null,
        comp_band_mid: r.comp_band_mid ?? null,
        comp_band_max: r.comp_band_max ?? null,
        comp_currency: r.comp_currency ?? null,
        // requisitions has no headcount column: an imported file's new /
        // backfill answer rides in raw_data so a reload still has it
        // (headcountKind reads it back).
        // Openings still to fill, when the file said (runway demand), ride there too.
        raw_data: r.headcount_type || typeof r.raw_data?.open_openings === 'number'
            ? {
                ...(r.headcount_type ? { headcount_type: r.headcount_type } : {}),
                ...(typeof r.raw_data?.open_openings === 'number' ? { open_openings: r.raw_data.open_openings } : {}),
            }
            : null,
        organization_id: organizationId
    }));

    const dbCands = validCandidates.map(c => ({
        candidate_id: c.candidate_id,
        req_id: c.req_id,
        source: c.source,
        current_stage: c.current_stage,
        current_stage_entered_at: toDbDate(c.current_stage_entered_at),
        applied_at: toDbDate(c.applied_at),
        first_contacted_at: toDbDate(c.first_contacted_at),
        hired_at: toDbDate(c.hired_at),
        rejected_at: toDbDate(c.rejected_at),
        withdrawn_at: toDbDate(c.withdrawn_at),
        offer_extended_at: toDbDate(c.offer_extended_at),
        offer_accepted_at: toDbDate(c.offer_accepted_at),
        // The DB column for a candidate declining an offer is offer_rejected_at.
        offer_rejected_at: toDbDate(c.offer_declined_at),
        offer_base_salary: c.offer_base_salary ?? null,
        offer_currency: c.offer_currency ?? null,
        offer_equity_type: c.offer_equity_type ?? null,
        offer_equity_amount: c.offer_equity_amount ?? null,
        offer_sign_on_bonus: c.offer_sign_on_bonus ?? null,
        offer_sign_on_bonus_amount: c.offer_sign_on_bonus_amount ?? null,
        offer_sign_on_bonus_currency: c.offer_sign_on_bonus_currency ?? null,
        rejection_reason: c.rejection_reason ?? null,
        // The ATS status string the parsers preserve. hireClassifier reads it to
        // decide is_recruited_hire / hire_type; leaving it unwritten meant every
        // reload from the DB reclassified those hires as unknown.
        raw_status: c.raw_status ?? null,
        // Parsed from the file and read by Sourcers, the prospect split and
        // Starts; left unwritten, a reload had none of them.
        sourced_by_id: c.sourced_by_id ?? null,
        is_prospect: c.is_prospect ?? null,
        raw_source: c.raw_source ?? null,
        planned_start_at: toDbDate(c.planned_start_at),
        disposition: c.disposition,
        raw_data: null,
        organization_id: organizationId
    }));

    // event_id is the events PK. Without it the DB default mints a fresh uuid
    // on every import, so the upsert has no key to match and re-importing the
    // same file duplicates the whole event stream.
    //
    // events_pkey is global, not per organization, and parser ids are derived
    // from ATS candidate ids that two tenants can share — so the id is prefixed
    // with the organization, otherwise one org's upsert would target another
    // org's row and RLS would fail the whole chunk. The id stays deterministic
    // across re-imports (no array index: a reordered file must not mint new
    // ids), and a single upsert cannot carry the same PK twice (ON CONFLICT
    // would touch a row twice), so duplicates are collapsed — last copy wins.
    const dbEventsById = new Map<string, any>();
    validEvents.forEach(e => {
        const naturalKey = e.event_id
            || `${e.candidate_id}|${e.event_type}|${toDbDate(e.event_at) ?? ''}|${e.to_stage ?? ''}`;
        const eventId = `${organizationId}:${naturalKey}`;
        dbEventsById.set(eventId, {
            event_id: eventId,
            candidate_id: e.candidate_id,
            req_id: e.req_id,
            event_type: e.event_type,
            from_stage: e.from_stage,
            to_stage: e.to_stage,
            actor_user_id: e.actor_user_id,
            event_at: toDbDate(e.event_at),
            metadata: e.metadata_json ? JSON.parse(e.metadata_json) : null,
            organization_id: organizationId
        });
    });
    const dbEvents = Array.from(dbEventsById.values());
    if (dbEvents.length < validEvents.length) {
        console.warn(`[DB] Collapsed ${validEvents.length - dbEvents.length} events sharing an event_id`);
    }

    const dbUsers = users.map(u => ({
        ...u,
        organization_id: organizationId
    }));

    // Tables to persist in order
    let reqData = dbReqs;
    const tables = [
        { name: 'users', data: dbUsers, label: 'Users' },
        { name: 'requisitions', data: reqData, label: 'Requisitions' },
        { name: 'candidates', data: dbCands, label: 'Candidates' },
        { name: 'events', data: dbEvents, label: 'Events' }
    ];

    // Chunk inserts to avoid payload limits
    for (let i = 0; i < tables.length; i++) {
        const { name, label } = tables[i];
        let { data } = tables[i];
        const step = i + 1;

        // Report starting this table
        onProgress?.({
            phase: 'persisting',
            step,
            totalSteps: 4,
            table: label,
            rowsProcessed: 0,
            totalRows: data.length,
            status: 'processing'
        });

        // Retries without any column this tenant's schema is missing (an
        // unapplied migration), so a stale schema costs one field, not the import.
        await upsertWithMissingColumnFallback(name, data, 2000, (rowsUpserted, totalRows) => {
            onProgress?.({
                phase: 'persisting',
                step,
                totalSteps: 4,
                table: label,
                rowsProcessed: rowsUpserted,
                totalRows,
                status: 'processing'
            });
        });

        // Report table complete
        onProgress?.({
            phase: 'persisting',
            step,
            totalSteps: 4,
            table: label,
            rowsProcessed: data.length,
            totalRows: data.length,
            status: 'complete'
        });
    }
};

// Progress callback for clear operations
export interface ClearProgress {
    step: number;
    totalSteps: number;
    table: string;
    rowsDeleted: number;
    status: 'counting' | 'deleting' | 'complete';
}

export type ClearProgressCallback = (progress: ClearProgress) => void;

/**
 * Timeout wrapper for Supabase queries to prevent hanging indefinitely.
 * Creates a race between the query and a timeout, throwing if timeout wins.
 */
function createTimeoutRace(timeoutMs: number, operationName: string): {
    promise: Promise<never>;
    clear: () => void;
} {
    let timeoutId: ReturnType<typeof setTimeout>;
    const promise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
            reject(new Error(`${operationName} timeout after ${timeoutMs}ms`));
        }, timeoutMs);
    });
    return {
        promise,
        clear: () => clearTimeout(timeoutId)
    };
}

/** Primary key column per table — data tables use domain-specific PKs, not "id" */
const TABLE_PK: Record<string, string> = {
    events: 'event_id',
    candidates: 'candidate_id',
    requisitions: 'req_id',
    users: 'user_id',
    enrichment_metadata: 'id',
};

/**
 * Batched delete — deletes rows in chunks to avoid statement timeouts on large tables.
 * Selects a batch of PKs, deletes in sub-batches of 200 to stay under PostgREST URL
 * length limits (.in() encodes IDs in the query string).
 */
async function batchedDelete(
    client: ReturnType<typeof getSupabaseClient>,
    table: string,
    orgId: string,
    selectBatchSize: number = 2000,
    deleteBatchSize: number = 100,
    onBatchProgress?: (rowsDeleted: number) => void
): Promise<number> {
    if (!client) return 0;
    let totalDeleted = 0;
    let consecutiveErrors = 0;
    const MAX_CONSECUTIVE_ERRORS = 5;
    const pk = TABLE_PK[table] || 'id';

    // eslint-disable-next-line no-constant-condition
    while (true) {
        // Fetch a batch of PKs
        const { data: rows, error: selectErr } = await client
            .from(table)
            .select(pk)
            .eq('organization_id', orgId)
            .limit(selectBatchSize);

        if (selectErr) throw new Error(`Failed to query ${table}: ${selectErr.message}`);
        if (!rows || rows.length === 0) break;

        const allIds = rows.map((r: any) => r[pk]);

        // Delete in sub-batches — small enough to avoid statement timeouts
        for (let i = 0; i < allIds.length; i += deleteBatchSize) {
            const chunk = allIds.slice(i, i + deleteBatchSize);
            // Scope by org as well as pk: ids like "gh-app-<n>" are not unique
            // across orgs, and RLS should not be the only guard on a delete.
            const { error: delErr } = await client
                .from(table)
                .delete()
                .eq('organization_id', orgId)
                .in(pk, chunk);

            if (delErr) {
                consecutiveErrors++;
                console.warn(`[DB Clear] ${table} chunk delete failed (${consecutiveErrors}/${MAX_CONSECUTIVE_ERRORS}): ${delErr.message}`);
                if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
                    throw new Error(`Failed to clear ${table} after ${MAX_CONSECUTIVE_ERRORS} consecutive errors: ${delErr.message}`);
                }
                // Brief pause before retry to let DB recover
                await new Promise(r => setTimeout(r, 500));
            } else {
                consecutiveErrors = 0;
                totalDeleted += chunk.length;
                onBatchProgress?.(totalDeleted);
            }
        }
        console.log(`[DB Clear] ${table}: deleted batch (${totalDeleted} total)`);

        // If we got fewer than selectBatchSize, we're done
        if (rows.length < selectBatchSize) break;
    }

    // Verify: count remaining rows for this org. If any remain, the delete
    // silently failed (RLS blocking writes, or PostgREST returning success
    // without actually deleting).
    const { count: remaining, error: countErr } = await client
        .from(table)
        .select(pk, { count: 'exact', head: true })
        .eq('organization_id', orgId);

    if (countErr) {
        console.error(`[DB Clear] ${table}: verification query failed — cannot confirm deletion: ${countErr.message}`);
        throw new Error(
            `Clear verification failed for ${table}: ${countErr.message}. ` +
            'Cannot confirm rows were deleted.'
        );
    }

    if (remaining && remaining > 0) {
        console.error(`[DB Clear] ${table}: ${remaining} rows remain after delete — RLS may be blocking writes`);
        throw new Error(
            `Clear failed: ${remaining} rows remain in ${table} after delete. ` +
            'This usually means RLS policies are blocking DELETE operations. ' +
            'Run migration 015 in Supabase SQL Editor to fix permissions.'
        );
    }

    return totalDeleted;
}

/**
 * Public batched clear for a single table — used by pre-import source-switch clear.
 */
export async function batchedClearTable(table: string, orgId: string): Promise<number> {
    const client = getSupabaseClient();
    if (!client) return 0;
    return batchedDelete(client, table, orgId);
}

/**
 * Clear all data for a specific organization.
 *
 * Strategy:
 * 1. Chunked Edge Function — calls the function once per batch per table.
 *    Each call deletes ~5K rows and returns { deleted, remaining }.
 *    Client loops until remaining === 0, then moves to the next table.
 *    Each call takes 2-5s — no timeout risk, real progress, scales to any size.
 *
 * 2. Batched REST DELETE (fallback) — if Edge Function is unavailable
 *    (auth failure, deploy issue, CORS), falls back to client-side batched
 *    delete via PostgREST with small chunk sizes.
 *
 * FK-safe table order: events → candidates → requisitions → users
 */
export const clearAllData = async (
    orgId?: string | null,
    onProgress?: ClearProgressCallback
) => {
    const client = getSupabaseClient();
    if (!client) throw new Error("Supabase execution skipped: Client not configured");

    if (!orgId) {
        throw new Error('[DB Clear] orgId is required — refusing to clear without org scope');
    }

    // Clear IndexedDB cache FIRST — before any delete attempt
    await invalidateCache(orgId);

    console.log(`[DB Clear] Starting clear for org: ${orgId}`);
    const startTime = Date.now();

    const tables = ['events', 'candidates', 'requisitions', 'users'];

    // ── Strategy 1: Chunked Edge Function ──
    const edgeFnSuccess = await clearViaChunkedEdgeFunction(orgId, tables, client, onProgress);
    if (edgeFnSuccess) {
        console.log(`[DB Clear] Completed via Edge Function in ${Date.now() - startTime}ms`);
        return;
    }

    // ── Strategy 2: Batched REST DELETE (fallback) ──
    console.warn('[DB Clear] Edge Function unavailable, falling back to batched REST delete');
    for (let i = 0; i < tables.length; i++) {
        const table = tables[i];
        const step = i + 1;
        onProgress?.({ step, totalSteps: 4, table, rowsDeleted: 0, status: 'deleting' });

        console.log(`[DB Clear] Step ${step}/4: Deleting ${table}...`);
        try {
            await batchedDelete(client, table, orgId, 2000, 100, (rowsDeleted) => {
                onProgress?.({ step, totalSteps: 4, table, rowsDeleted, status: 'deleting' });
            });
        } catch (batchErr: any) {
            console.error(`[DB Clear] ${table} batched delete failed: ${batchErr.message}`);
            throw batchErr;
        }

        console.log(`[DB Clear] ${table}: done (${Date.now() - startTime}ms elapsed)`);
        onProgress?.({ step, totalSteps: 4, table, rowsDeleted: 0, status: 'complete' });
    }

    console.log(`[DB Clear] Completed via batched REST in ${Date.now() - startTime}ms`);
};

/**
 * Chunked Edge Function clear — calls the function in a loop per table.
 * Each call deletes one batch (~5K rows) and returns { deleted, remaining }.
 * Returns true if it completed all tables, false if the function is unavailable.
 */
async function clearViaChunkedEdgeFunction(
    orgId: string,
    tables: string[],
    client: NonNullable<typeof supabase>,
    onProgress?: ClearProgressCallback
): Promise<boolean> {
    const supabaseUrl = process.env.REACT_APP_SUPABASE_URL;
    if (!supabaseUrl) return false;

    // Supabase Edge Functions require TWO auth headers:
    // - apikey: the anon key (for the gateway to route the request)
    // - Authorization: Bearer <JWT> (for the function code to verify the caller)
    // Without apikey, the gateway tries to validate the bearer as an API key → 401.
    const anonKey = process.env.REACT_APP_SUPABASE_ANON_KEY;
    if (!anonKey) return false;

    let token: string | undefined;
    try {
        // Refresh session first to ensure a valid JWT — getSession() returns
        // the cached token which may be expired.
        const { data: { session } } = await client.auth.refreshSession();
        token = session?.access_token;
        if (!token) {
            const cached = await client.auth.getSession();
            token = cached.data.session?.access_token;
        }
    } catch { /* no session */ }
    if (!token) return false;

    const fnUrl = `${supabaseUrl}/functions/v1/clear-org-data`;

    // Supabase Edge Function gateway validates the Authorization bearer JWT.
    // Use the anon key as bearer (always valid with the gateway) and pass
    // the user's access token in the request body for the function to verify.
    const authHeaders = {
        'Content-Type': 'application/json',
        'apikey': anonKey,
        'Authorization': `Bearer ${anonKey}`,
    };

    // Probe: check if the Edge Function is reachable with a tiny request
    try {
        const probe = await fetchWithTimeout(fnUrl, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ org_id: orgId, table: 'users', batch_size: 0, user_token: token }),
        }, 10_000);
        // 4xx/5xx from the function itself is OK (means it's reachable)
        // Network errors or CORS blocks would throw, caught below
        if (!probe.ok) {
            const body = await probe.text().catch(() => '');
            // Auth/permission errors mean the function works but we can't use it
            if (probe.status === 401 || probe.status === 403) {
                console.warn(`[DB Clear] Edge Function auth failed: ${probe.status} ${body}`);
                return false;
            }
            // Other errors (400 for batch_size=0 is expected) — function is reachable
        }
    } catch (probeErr: any) {
        console.warn(`[DB Clear] Edge Function unreachable: ${probeErr.message}`);
        return false;
    }

    console.log('[DB Clear] Edge Function reachable, starting chunked clear');

    for (let i = 0; i < tables.length; i++) {
        const table = tables[i];
        const step = i + 1;
        let totalDeleted = 0;

        onProgress?.({ step, totalSteps: 4, table, rowsDeleted: 0, status: 'deleting' });

        // Loop: delete batches until remaining === 0
        // eslint-disable-next-line no-constant-condition
        while (true) {
            let resp: Response;
            try {
                resp = await fetchWithTimeout(fnUrl, {
                    method: 'POST',
                    headers: authHeaders,
                    body: JSON.stringify({ org_id: orgId, table, user_token: token }),
                }, 30_000);
            } catch (fetchErr: any) {
                // Network error mid-clear — throw so the caller can show an error
                throw new Error(`[DB Clear] Edge Function network error on ${table}: ${fetchErr.message}`);
            }

            if (!resp.ok) {
                const errBody = await resp.text().catch(() => '');
                throw new Error(`[DB Clear] Edge Function error on ${table}: ${resp.status} ${errBody}`);
            }

            const result = await resp.json();
            totalDeleted += result.deleted ?? 0;

            onProgress?.({ step, totalSteps: 4, table, rowsDeleted: totalDeleted, status: 'deleting' });

            console.log(`[DB Clear] ${table}: batch deleted ${result.deleted}, remaining ${result.remaining}`);

            if ((result.remaining ?? 0) === 0) break;
        }

        onProgress?.({ step, totalSteps: 4, table, rowsDeleted: totalDeleted, status: 'complete' });
        console.log(`[DB Clear] ${table}: complete (${totalDeleted} rows)`);
    }

    return true;
}

/** Fetch with a timeout — throws on timeout or network error. */
async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...init, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Delete ALL data for a specific organization across all org-scoped tables.
 * Used by the "Delete Organization" feature to wipe everything before soft-deleting the org.
 * Does NOT delete organization_members — the admin needs their membership to remain
 * valid during deletion so RLS doesn't block them mid-operation.
 * The soft-delete on the org itself causes getUserMemberships to filter it out.
 */
export const deleteAllOrgData = async (
    orgId: string,
    onProgress?: ClearProgressCallback
) => {
    const client = getSupabaseClient();
    if (!client) throw new Error("Supabase execution skipped: Client not configured");
    if (!orgId) throw new Error('[DB DeleteOrg] orgId is required');

    // Invalidate cache so next load fetches fresh data
    await invalidateCache(orgId);

    console.log(`[DB DeleteOrg] Starting full data deletion for org: ${orgId}`);
    const startTime = Date.now();

    // FK-safe deletion order (children before parents)
    const tables = [
        { name: 'snapshot_events', idColumn: 'id', label: 'Snapshot Events' },
        { name: 'snapshot_candidates', idColumn: 'id', label: 'Snapshot Candidates' },
        { name: 'snapshot_requisitions', idColumn: 'id', label: 'Snapshot Requisitions' },
        { name: 'data_snapshots', idColumn: 'id', label: 'Data Snapshots' },
        { name: 'events', idColumn: 'event_id', label: 'Events' },
        { name: 'candidates', idColumn: 'candidate_id', label: 'Candidates' },
        { name: 'requisitions', idColumn: 'req_id', label: 'Requisitions' },
        { name: 'users', idColumn: 'user_id', label: 'Users' },
        { name: 'org_ai_keys', idColumn: 'id', label: 'AI Keys' },
        { name: 'organization_settings', idColumn: 'id', label: 'Organization Settings' },
        { name: 'organization_invites', idColumn: 'id', label: 'Organization Invites' },
    ];

    try {
        for (let i = 0; i < tables.length; i++) {
            const { name, idColumn, label } = tables[i];
            const step = i + 1;

            console.log(`[DB DeleteOrg] Step ${step}/${tables.length}: Deleting ${name}...`);

            onProgress?.({
                step,
                totalSteps: tables.length,
                table: label,
                rowsDeleted: 0,
                status: 'deleting'
            });

            // Use chunkedDelete but only for the specific orgId (no NULL cleanup)
            const deleted = await chunkedDeleteOrgOnly(
                name,
                idColumn,
                orgId,
                50,
                (rowsDeleted) => {
                    onProgress?.({
                        step,
                        totalSteps: tables.length,
                        table: label,
                        rowsDeleted,
                        status: 'deleting'
                    });
                }
            );

            onProgress?.({
                step,
                totalSteps: tables.length,
                table: label,
                rowsDeleted: deleted,
                status: 'complete'
            });
        }

        console.log(`[DB DeleteOrg] Successfully deleted all org data in ${Date.now() - startTime}ms`);
    } catch (error) {
        console.error('[DB DeleteOrg] Error during deletion:', error);
        throw error;
    }
};

/**
 * Like chunkedDelete but only deletes rows matching the specific orgId.
 * No NULL-org cleanup phase.
 */
async function chunkedDeleteOrgOnly(
    table: string,
    idColumn: string,
    orgId: string,
    chunkSize: number = 200,
    onProgress?: (rowsDeleted: number) => void
): Promise<number> {
    const client = getSupabaseClient();
    if (!client) return 0;

    const startTime = Date.now();
    let totalDeleted = 0;
    const QUERY_TIMEOUT = 30000;

    let hasMore = true;
    while (hasMore) {
        const timeout1 = createTimeoutRace(QUERY_TIMEOUT, `SELECT from ${table}`);
        try {
            const selectResult = await Promise.race([
                client
                    .from(table)
                    .select(idColumn)
                    .eq('organization_id', orgId)
                    .limit(chunkSize),
                timeout1.promise
            ]);
            timeout1.clear();

            const { data, error: selectError } = selectResult;
            if (selectError) {
                console.error(`[DB DeleteOrg] Error selecting from ${table}:`, selectError);
                throw selectError;
            }

            if (!data || data.length === 0) {
                hasMore = false;
                break;
            }

            const ids = data.map((row: any) => row[idColumn]);
            const timeout2 = createTimeoutRace(QUERY_TIMEOUT, `DELETE from ${table}`);
            try {
                const deleteResult = await Promise.race([
                    client
                        .from(table)
                        .delete()
                        .eq('organization_id', orgId)
                        .in(idColumn, ids),
                    timeout2.promise
                ]);
                timeout2.clear();

                const { error: deleteError } = deleteResult;
                if (deleteError) {
                    console.error(`[DB DeleteOrg] Error deleting from ${table}:`, deleteError);
                    throw deleteError;
                }
            } catch (err) {
                timeout2.clear();
                throw err;
            }

            totalDeleted += ids.length;
            onProgress?.(totalDeleted);

            await new Promise(resolve => setTimeout(resolve, 20));

            if (data.length < chunkSize) hasMore = false;
        } catch (err) {
            timeout1.clear();
            throw err;
        }
    }

    console.log(`[DB DeleteOrg] Deleted ${totalDeleted} rows from ${table} in ${Date.now() - startTime}ms`);
    return totalDeleted;
}

// ============================================
// SNAPSHOT CREATION ON IMPORT
// ============================================

export interface SnapshotImportResult {
    snapshotId: string;
    snapshotSeq: number;
    candidateCount: number;
    reqCount: number;
    eventsGenerated: number;
    isDuplicate: boolean;
}

/**
 * Create a snapshot from imported data and run the diff algorithm.
 * This is called after persistDashboardData to capture the snapshot state.
 */
export async function createSnapshotFromImport(
    requisitions: Requisition[],
    candidates: Candidate[],
    organizationId: string,
    options: {
        snapshotDate?: Date;
        sourceFilename?: string;
        csvContent?: string;
        userId?: string;
    } = {}
): Promise<SnapshotImportResult> {
    const {
        snapshotDate = new Date(),
        sourceFilename,
        csvContent,
        userId
    } = options;

    if (!organizationId) {
        throw new Error('[Snapshot] organizationId is required — refusing to create snapshot without org scope');
    }

    console.log(`[Snapshot] Creating snapshot for org ${organizationId}...`);

    // Generate content hash for deduplication
    let sourceHash: string | undefined;
    if (csvContent) {
        sourceHash = await generateContentHash(csvContent);

        // Check for duplicate import
        const duplicate = await isDuplicateImport(organizationId, sourceHash);
        if (duplicate) {
            console.log('[Snapshot] Duplicate import detected, skipping snapshot creation');
            return {
                snapshotId: '',
                snapshotSeq: 0,
                candidateCount: candidates.length,
                reqCount: requisitions.length,
                eventsGenerated: 0,
                isDuplicate: true
            };
        }
    }

    // Check snapshot limit
    const currentCount = await getSnapshotCount(organizationId);
    if (currentCount >= SNAPSHOT_LIMITS.MAX_SNAPSHOTS_PER_ORG) {
        console.warn(`[Snapshot] Org ${organizationId} has reached max snapshots (${SNAPSHOT_LIMITS.MAX_SNAPSHOTS_PER_ORG})`);
        // Could implement snapshot rotation here in the future
    }

    // Create the snapshot record
    const snapshot = await createSnapshot({
        organization_id: organizationId,
        snapshot_date: snapshotDate,
        source_filename: sourceFilename,
        source_hash: sourceHash,
        imported_by: userId
    });

    console.log(`[Snapshot] Created snapshot ${snapshot.id} (seq ${snapshot.snapshot_seq})`);

    try {
        // Convert candidates to snapshot format
        const snapshotCandidates: SnapshotCandidateInput[] = candidates.map((c, index) => ({
            snapshot_id: snapshot.id,
            organization_id: organizationId,
            candidate_id: c.candidate_id,
            req_id: c.req_id,
            current_stage: c.current_stage,
            canonical_stage: simpleNormalizeStage(c.current_stage),
            disposition: c.disposition as CandidateDisposition | null,
            applied_at: c.applied_at,
            current_stage_entered_at: c.current_stage_entered_at,
            hired_at: c.hired_at,
            rejected_at: null, // Not available in Candidate type
            withdrawn_at: null, // Not available in Candidate type
            offer_extended_at: c.offer_extended_at,
            source_row_number: index + 1
        }));

        // Convert requisitions to snapshot format
        const snapshotRequisitions: SnapshotRequisitionInput[] = requisitions.map((r, index) => ({
            snapshot_id: snapshot.id,
            organization_id: organizationId,
            req_id: r.req_id,
            status: r.status as RequisitionStatus | null,
            recruiter_id: r.recruiter_id,
            hiring_manager_id: r.hiring_manager_id,
            opened_at: r.opened_at,
            closed_at: r.closed_at,
            source_row_number: index + 1
        }));

        // Insert snapshot data
        console.log(`[Snapshot] Inserting ${snapshotCandidates.length} candidates and ${snapshotRequisitions.length} reqs...`);
        await insertSnapshotCandidates(snapshotCandidates);
        await insertSnapshotRequisitions(snapshotRequisitions);

        // Update snapshot with counts
        await updateSnapshotStatus(snapshot.id, 'pending', {
            candidate_count: candidates.length,
            req_count: requisitions.length
        });

        // Run diff algorithm
        console.log(`[Snapshot] Running diff for snapshot ${snapshot.id}...`);
        const diffResult = await processDiff(organizationId, snapshot.id);

        console.log(`[Snapshot] Snapshot complete: ${diffResult.eventsGenerated} events generated`);

        return {
            snapshotId: snapshot.id,
            snapshotSeq: snapshot.snapshot_seq,
            candidateCount: candidates.length,
            reqCount: requisitions.length,
            eventsGenerated: diffResult.eventsGenerated,
            isDuplicate: false
        };
    } catch (error) {
        console.error('[Snapshot] Error creating snapshot:', error);
        await updateSnapshotStatus(snapshot.id, 'failed', {
            error_message: error instanceof Error ? error.message : 'Unknown error'
        });
        throw error;
    }
}
