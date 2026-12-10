/**
 * Pure merge of a cached row set with a server delta.
 *
 * The browser cache holds the raw Supabase rows for an org. On every load we
 * ask the server only for rows whose `synced_at` moved since the cached mark,
 * plus the tombstones of rows deleted since then, and fold them into the
 * cached set here. No network, no dates rehydrated, no fields invented —
 * whatever the DB returned is what goes back into the cache.
 */

export type DeltaTable = 'requisitions' | 'candidates' | 'events' | 'users';

export const DELTA_TABLES: readonly DeltaTable[] = ['requisitions', 'candidates', 'events', 'users'] as const;

/** Primary key per table — the same keys `transformRawData` dedupes on. */
export const DELTA_TABLE_KEY: Record<DeltaTable, string> = {
    requisitions: 'req_id',
    candidates: 'candidate_id',
    events: 'event_id',
    users: 'user_id',
};

export interface TombstoneRow {
    table_name: string;
    row_id: string;
    deleted_at?: string | null;
}

export interface DeltaCounts {
    /** Delta rows whose key was not in the cache. */
    added: number;
    /** Delta rows that replaced a cached row. */
    updated: number;
    /** Cached rows removed by a tombstone. */
    deleted: number;
}

export type DeltaRowSets = Record<DeltaTable, any[]>;

export interface ApplyDeltaResult {
    rows: DeltaRowSets;
    counts: Record<DeltaTable, DeltaCounts>;
}

/**
 * Preserve Postgres microseconds when ordering writes and tombstones.
 * Date.parse supplies the timezone-aware milliseconds; the remaining
 * fractional digits distinguish operations within that same millisecond.
 * Unparseable timestamps remain unknown.
 */
function toMicroseconds(value: unknown): number | null {
    if (value == null) return null;
    const text = String(value);
    const parsed = Date.parse(text);
    if (!Number.isFinite(parsed)) return null;
    const fraction = text.match(/[T ]\d{2}:\d{2}:\d{2}\.(\d+)/)?.[1] ?? '';
    return parsed * 1000 + Number(fraction.padEnd(6, '0').slice(3, 6));
}

/** Structural equality of two raw rows (plain JSON from PostgREST). */
function sameRow(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    try {
        return JSON.stringify(a) === JSON.stringify(b);
    } catch {
        return false;
    }
}

/**
 * Merge `delta` rows and `tombstones` into `cached`.
 *
 * Rules:
 * - Upsert by primary key, last write wins (the delta pages arrive ordered by
 *   `synced_at`, so the last copy of a key is the freshest).
 * - Then drop tombstoned ids. A row that was both updated and deleted inside
 *   the same delta window survives only when the delete happened before the
 *   write (`deleted_at <= synced_at`) — i.e. it was re-created. When either
 *   timestamp is missing or unparseable the row is dropped, because a
 *   tombstone is positive evidence of a delete and a stale row would keep
 *   inflating counts on every later load.
 *
 * Neither input array nor any row object is mutated.
 */
export function applyDelta(
    cached: Partial<DeltaRowSets>,
    delta: Partial<DeltaRowSets>,
    tombstones: TombstoneRow[] = []
): ApplyDeltaResult {
    const tombstonesByTable = new Map<string, TombstoneRow[]>();
    for (const tombstone of tombstones ?? []) {
        if (!tombstone || tombstone.row_id == null) continue;
        const list = tombstonesByTable.get(tombstone.table_name);
        if (list) list.push(tombstone);
        else tombstonesByTable.set(tombstone.table_name, [tombstone]);
    }

    const rows = {} as DeltaRowSets;
    const counts = {} as Record<DeltaTable, DeltaCounts>;

    for (const table of DELTA_TABLES) {
        const key = DELTA_TABLE_KEY[table];
        const merged = new Map<string, any>();
        // Rows without a primary key cannot be merged; they are carried through
        // untouched so a delta never silently drops data.
        const unkeyed: any[] = [];

        for (const row of cached[table] ?? []) {
            const id = row?.[key];
            if (id == null) { unkeyed.push(row); continue; }
            merged.set(String(id), row);
        }

        let added = 0;
        let updated = 0;
        const originals = new Map<string, any>();
        for (const row of delta[table] ?? []) {
            const id = row?.[key];
            if (id == null) { unkeyed.push(row); continue; }
            const id_ = String(id);
            if (!originals.has(id_)) originals.set(id_, merged.get(id_));
            merged.set(id_, row);
        }
        for (const [id, original] of originals) {
            if (original === undefined) added++;
            else if (!sameRow(original, merged.get(id))) updated++;
        }

        let deleted = 0;
        for (const tombstone of tombstonesByTable.get(table) ?? []) {
            const id = String(tombstone.row_id);
            const row = merged.get(id);
            if (row === undefined) continue;
            const deletedAt = toMicroseconds(tombstone.deleted_at);
            const syncedAt = toMicroseconds(row?.synced_at);
            const rewrittenAfterDelete = deletedAt !== null && syncedAt !== null && deletedAt <= syncedAt;
            if (rewrittenAfterDelete) continue;
            merged.delete(id);
            deleted++;
        }

        rows[table] = unkeyed.length === 0 ? Array.from(merged.values()) : [...merged.values(), ...unkeyed];
        counts[table] = { added, updated, deleted };
    }

    return { rows, counts };
}

/** `+a/~u/−d` — the shape used in the one-line delta log. */
export function formatDeltaCounts(counts: DeltaCounts): string {
    return `+${counts.added}/~${counts.updated}/−${counts.deleted}`;
}
