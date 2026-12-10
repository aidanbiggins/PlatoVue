/**
 * applyDelta — the pure merge behind the cache's delta refresh.
 *
 * The cache is never discarded, so every wrong merge here is permanent until
 * the daily reconcile: a missed upsert shows stale stages forever, a missed
 * tombstone keeps counting a candidate that was deleted in the ATS.
 */

import { applyDelta, formatDeltaCounts, DELTA_TABLES, DELTA_TABLE_KEY } from '../cacheDelta';

const T0 = '2026-09-09T10:00:00.000000+00:00';
const T1 = '2026-09-09T11:00:00.000000+00:00';
const T2 = '2026-09-09T12:00:00.000000+00:00';

const cand = (id: string, stage: string, synced = T0) => ({
    candidate_id: id,
    current_stage: stage,
    synced_at: synced,
});

const emptyDelta = () => ({ requisitions: [], candidates: [], events: [], users: [] });

describe('applyDelta', () => {
    it('keeps cached rows untouched when the delta is empty', () => {
        const cached = { ...emptyDelta(), candidates: [cand('c1', 'SCREEN'), cand('c2', 'ONSITE')] };
        const { rows, counts } = applyDelta(cached, emptyDelta(), []);

        expect(rows.candidates).toEqual(cached.candidates);
        expect(counts.candidates).toEqual({ added: 0, updated: 0, deleted: 0 });
    });

    it('updates a cached row in place and appends a new one', () => {
        const cached = { ...emptyDelta(), candidates: [cand('c1', 'SCREEN'), cand('c2', 'ONSITE')] };
        const delta = { ...emptyDelta(), candidates: [cand('c1', 'OFFER', T1), cand('c3', 'APPLIED', T1)] };

        const { rows, counts } = applyDelta(cached, delta, []);

        expect(rows.candidates.map(r => r.candidate_id)).toEqual(['c1', 'c2', 'c3']);
        expect(rows.candidates[0].current_stage).toBe('OFFER');
        expect(counts.candidates).toEqual({ added: 1, updated: 1, deleted: 0 });
    });

    it('lets the last copy of a key in the delta win and counts it once', () => {
        const cached = { ...emptyDelta(), candidates: [cand('c1', 'SCREEN')] };
        const delta = { ...emptyDelta(), candidates: [cand('c1', 'ONSITE', T1), cand('c1', 'OFFER', T2)] };

        const { rows, counts } = applyDelta(cached, delta, []);

        expect(rows.candidates).toHaveLength(1);
        expect(rows.candidates[0].current_stage).toBe('OFFER');
        expect(counts.candidates).toEqual({ added: 0, updated: 1, deleted: 0 });
    });

    it('drops a tombstoned cached row', () => {
        const cached = { ...emptyDelta(), candidates: [cand('c1', 'SCREEN'), cand('c2', 'ONSITE')] };
        const tombstones = [{ table_name: 'candidates', row_id: 'c2', deleted_at: T1 }];

        const { rows, counts } = applyDelta(cached, emptyDelta(), tombstones);

        expect(rows.candidates.map(r => r.candidate_id)).toEqual(['c1']);
        expect(counts.candidates).toEqual({ added: 0, updated: 0, deleted: 1 });
    });

    it('ignores a tombstone for a row that is not cached', () => {
        const cached = { ...emptyDelta(), candidates: [cand('c1', 'SCREEN')] };
        const tombstones = [{ table_name: 'candidates', row_id: 'gone', deleted_at: T1 }];

        const { counts } = applyDelta(cached, emptyDelta(), tombstones);

        expect(counts.candidates.deleted).toBe(0);
    });

    it('routes tombstones by table_name only', () => {
        const cached = {
            ...emptyDelta(),
            candidates: [cand('shared-id', 'SCREEN')],
            requisitions: [{ req_id: 'shared-id', req_title: 'Engineer', synced_at: T0 }],
        };
        const tombstones = [{ table_name: 'requisitions', row_id: 'shared-id', deleted_at: T1 }];

        const { rows, counts } = applyDelta(cached, emptyDelta(), tombstones);

        expect(rows.requisitions).toHaveLength(0);
        expect(rows.candidates).toHaveLength(1);
        expect(counts.requisitions.deleted).toBe(1);
        expect(counts.candidates.deleted).toBe(0);
    });

    describe('tombstone vs update ordering', () => {
        it('preserves microsecond ordering when a delete follows an update within one millisecond', () => {
            const cached = { ...emptyDelta(), candidates: [cand('c1', 'SCREEN', '2026-09-09T18:00:00.123100Z')] };
            const tombstones = [{ table_name: 'candidates', row_id: 'c1', deleted_at: '2026-09-09T18:00:00.123900Z' }];
            expect(applyDelta(cached, emptyDelta(), tombstones).rows.candidates).toHaveLength(0);
        });

        it('counts the final change when an overlap page first repeats the cached row', () => {
            const cached = { ...emptyDelta(), candidates: [cand('c1', 'SCREEN', T0)] };
            const delta = { ...emptyDelta(), candidates: [cand('c1', 'SCREEN', T0), cand('c1', 'OFFER', T1)] };
            const merged = applyDelta(cached, delta);
            expect(merged.rows.candidates[0].current_stage).toBe('OFFER');
            expect(merged.counts.candidates.updated).toBe(1);
        });

        it('drops a row deleted after it was updated', () => {
            const cached = { ...emptyDelta(), candidates: [cand('c1', 'SCREEN')] };
            const delta = { ...emptyDelta(), candidates: [cand('c1', 'OFFER', T1)] };
            const tombstones = [{ table_name: 'candidates', row_id: 'c1', deleted_at: T2 }];

            const { rows, counts } = applyDelta(cached, delta, tombstones);

            expect(rows.candidates).toHaveLength(0);
            expect(counts.candidates).toEqual({ added: 0, updated: 1, deleted: 1 });
        });

        it('keeps a row re-created after the delete', () => {
            const cached = { ...emptyDelta(), candidates: [cand('c1', 'SCREEN')] };
            const delta = { ...emptyDelta(), candidates: [cand('c1', 'APPLIED', T2)] };
            const tombstones = [{ table_name: 'candidates', row_id: 'c1', deleted_at: T1 }];

            const { rows } = applyDelta(cached, delta, tombstones);

            expect(rows.candidates).toHaveLength(1);
            expect(rows.candidates[0].current_stage).toBe('APPLIED');
        });

        it('drops the row when either timestamp is missing or unparseable', () => {
            const cached = {
                ...emptyDelta(),
                candidates: [
                    { candidate_id: 'no-synced', current_stage: 'SCREEN' },
                    cand('bad-tombstone', 'SCREEN'),
                ],
            };
            const tombstones = [
                { table_name: 'candidates', row_id: 'no-synced', deleted_at: T1 },
                { table_name: 'candidates', row_id: 'bad-tombstone', deleted_at: 'not-a-date' },
            ];

            const { rows, counts } = applyDelta(cached, emptyDelta(), tombstones);

            expect(rows.candidates).toHaveLength(0);
            expect(counts.candidates.deleted).toBe(2);
        });
    });

    it('never mutates the inputs', () => {
        const cachedRows = [cand('c1', 'SCREEN'), cand('c2', 'ONSITE')];
        const deltaRows = [cand('c1', 'OFFER', T1), cand('c3', 'APPLIED', T1)];
        const tombstones = [{ table_name: 'candidates', row_id: 'c2', deleted_at: T1 }];
        const cachedSnapshot = JSON.parse(JSON.stringify(cachedRows));
        const deltaSnapshot = JSON.parse(JSON.stringify(deltaRows));

        const { rows } = applyDelta(
            { ...emptyDelta(), candidates: cachedRows },
            { ...emptyDelta(), candidates: deltaRows },
            tombstones
        );

        expect(cachedRows).toEqual(cachedSnapshot);
        expect(cachedRows).toHaveLength(2);
        expect(deltaRows).toEqual(deltaSnapshot);
        expect(rows.candidates).not.toBe(cachedRows);
    });

    it('carries through rows that have no primary key instead of dropping them', () => {
        const cached = { ...emptyDelta(), candidates: [{ name: 'no id', synced_at: T0 }] };
        const { rows, counts } = applyDelta(cached, emptyDelta(), []);

        expect(rows.candidates).toHaveLength(1);
        expect(counts.candidates).toEqual({ added: 0, updated: 0, deleted: 0 });
    });

    it('merges every table on its own primary key', () => {
        const cached = {
            requisitions: [{ req_id: 'r1', synced_at: T0 }],
            candidates: [{ candidate_id: 'c1', synced_at: T0 }],
            events: [{ event_id: 'e1', synced_at: T0 }],
            users: [{ user_id: 'u1', synced_at: T0 }],
        };
        const delta = {
            requisitions: [{ req_id: 'r2', synced_at: T1 }],
            candidates: [{ candidate_id: 'c2', synced_at: T1 }],
            events: [{ event_id: 'e2', synced_at: T1 }],
            users: [{ user_id: 'u2', synced_at: T1 }],
        };

        const { rows, counts } = applyDelta(cached, delta, []);

        for (const table of DELTA_TABLES) {
            expect(rows[table]).toHaveLength(2);
            expect(counts[table]).toEqual({ added: 1, updated: 0, deleted: 0 });
            expect(rows[table].every(r => r[DELTA_TABLE_KEY[table]] != null)).toBe(true);
        }
    });

    it('handles a partially populated cache (missing table arrays)', () => {
        const { rows, counts } = applyDelta({}, { candidates: [cand('c1', 'SCREEN')] }, []);

        expect(rows.candidates).toHaveLength(1);
        expect(rows.events).toEqual([]);
        expect(counts.candidates.added).toBe(1);
    });
});

describe('formatDeltaCounts', () => {
    it('renders added/updated/deleted', () => {
        expect(formatDeltaCounts({ added: 3, updated: 12, deleted: 1 })).toBe('+3/~12/−1');
    });

    it('does not count a re-delivered identical row as an update', () => {
        const cached = { candidates: [{ candidate_id: 'c1', current_stage: 'SCREEN', synced_at: '2026-09-09T18:00:00+00:00' }] };
        const delta = { candidates: [{ candidate_id: 'c1', current_stage: 'SCREEN', synced_at: '2026-09-09T18:00:00+00:00' }] };
        const result = applyDelta(cached as any, delta as any, []);
        expect(result.counts.candidates).toEqual({ added: 0, updated: 0, deleted: 0 });
        expect(result.rows.candidates).toHaveLength(1);
    });
});
