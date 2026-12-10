/**
 * @jest-environment node
 */
// The row snapshot round trip (docs/mcp-filters-plan-2026-10-09.md section 2):
// prepared rows → chunks → the same rows, Dates included; and the supabase-js
// shaped read and write paths against a fake client.

import type { Candidate, Event, Requisition, User } from '../../productivity-dashboard/types/entities';
import { openReqParityFixture } from '../../productivity-dashboard/services/__tests__/fixtures/openReqParityFixture';
import { prepareOrgRows } from '../prepareOrgRows';
import type { RawOrgRows } from '../orgRowsLoader';
import {
  deserializeSnapshot, encodeDates, loadSnapshot, MAX_CHUNK_PAYLOAD_BYTES, reviveDates, serializeSnapshot, writeSnapshot,
  type SnapshotChunk, type SnapshotClient,
} from '../rowSnapshot';

/** Typed fixture rows as the database hands them to a loader (same helper as orgRowsParity.test.ts). */
function wireRows(fixture: { requisitions: Requisition[]; candidates: Candidate[]; events: Event[]; users: User[] }): RawOrgRows {
  const wire = <T,>(row: T) => JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
  return {
    requisitions: fixture.requisitions.map(wire),
    candidates: fixture.candidates.map(c => {
      const { offer_declined_at, name: _name, ...rest } = wire(c);
      return { ...rest, offer_rejected_at: offer_declined_at ?? null };
    }),
    events: fixture.events.map(e => {
      const { metadata_json, ...rest } = e as unknown as Record<string, unknown>;
      return { ...wire(rest), metadata: metadata_json ? JSON.parse(metadata_json as string) : null };
    }),
    users: fixture.users.map(wire),
  };
}

const ORG = '10000000-0000-0000-0000-00000000000a';
const fixture = openReqParityFixture();
const prepared = prepareOrgRows(wireRows(fixture), { requisitionPurposes: fixture.config.requisitionPurposes, dataWindowDays: 400 });
const asOf = new Date('2026-10-09T03:00:00.000Z');

describe('encodeDates / reviveDates', () => {
  it('round-trips Dates anywhere in a row, leaves nulls and strings alone', () => {
    const row = { a: new Date('2026-01-02T03:04:05.000Z'), b: null, c: '2026-01-02T03:04:05.000Z', d: [new Date(0), { e: new Date(86400000) }], f: { $date: 'not a marker', g: 1 } };
    const back = reviveDates(encodeDates(row)) as typeof row;
    expect(back.a).toBeInstanceOf(Date);
    expect(back.a.getTime()).toBe(row.a.getTime());
    expect(back.b).toBeNull();
    expect(back.c).toBe(row.c);
    expect((back.d[1] as { e: Date }).e.getTime()).toBe(86400000);
    expect(back.f).toEqual(row.f);
  });
});

describe('serializeSnapshot / deserializeSnapshot', () => {
  const serialized = serializeSnapshot(prepared, { asOf, builderVersion: 'test/1', timezone: 'America/Los_Angeles', snapshotId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', builtAt: asOf });

  it('writes one stream per table plus the config, with counts in the head', () => {
    expect(Object.keys(serialized.head.tables).sort()).toEqual(['candidates', 'config', 'events', 'requisitions', 'users']);
    expect(serialized.head.tables.candidates.rows).toBe(prepared.candidates.length);
    expect(serialized.head.tables.events.rows).toBe(prepared.events.length);
    expect(serialized.head.tables.config.rows).toBe(1);
    expect(serialized.head.as_of).toBe(asOf.toISOString());
    expect(serialized.head.timezone).toBe('America/Los_Angeles');
    for (const chunk of serialized.chunks) expect(chunk.payload.length).toBeLessThanOrEqual(MAX_CHUNK_PAYLOAD_BYTES);
    const total = serialized.chunks.reduce((n, c) => n + c.rows, 0);
    expect(total).toBe(prepared.requisitions.length + prepared.candidates.length + prepared.events.length + prepared.users.length + 1);
  });

  it('reads back rows identical to the prepared ones, Date instances included', () => {
    const back = deserializeSnapshot(serialized.head, serialized.chunks);
    expect(back.requisitions).toEqual(prepared.requisitions);
    expect(back.candidates).toEqual(prepared.candidates);
    expect(back.events).toEqual(prepared.events);
    expect(back.users).toEqual(prepared.users);
    expect(back.config).toEqual(prepared.config);
    const dated = back.candidates.find(c => c.applied_at instanceof Date);
    expect(dated).toBeDefined();
    expect(back.events[0].event_at).toBeInstanceOf(Date);
  });

  it('refuses a snapshot with a missing chunk instead of returning fewer rows', () => {
    const missing = serialized.chunks.filter(c => !(c.table_name === 'events' && c.chunk_no === 0));
    expect(() => deserializeSnapshot(serialized.head, missing)).toThrow(/events has/);
  });

  it('a payload ceiling splits big tables into several chunks, each under the ceiling', () => {
    const big = { ...prepared, events: Array.from({ length: 12 }, () => prepared.events).flat() };
    const out = serializeSnapshot(big, { asOf, builderVersion: 't', timezone: 'UTC', snapshotId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
    expect(out.head.tables.events.chunks).toBeGreaterThan(0);
    for (const chunk of out.chunks) expect(chunk.payload.length).toBeLessThanOrEqual(MAX_CHUNK_PAYLOAD_BYTES);
    expect(deserializeSnapshot(out.head, out.chunks).events.length).toBe(big.events.length);
  });
});

/** A supabase-js-shaped fake over two tables, with RLS-free storage. */
function fakeClient() {
  const db: { heads: Record<string, unknown>[]; chunks: Record<string, unknown>[] } = { heads: [], chunks: [] };
  const calls: string[] = [];
  const tableOf = (name: string) => (name === 'mcp_row_snapshot_heads' ? db.heads : db.chunks);
  const client: SnapshotClient = {
    from(name: string) {
      const store = tableOf(name);
      const filters: Array<[string, string, unknown]> = [];
      const passes = (row: Record<string, unknown>, [kind, col, val]: [string, string, unknown]) => {
        if (kind === 'eq') return row[col] === val;
        if (kind === 'neq') return row[col] !== val;
        return !(val as unknown[]).includes(row[col]); // 'notin'
      };
      const matching = () => store.filter(row => filters.every(f => passes(row, f)));
      const notIn = (val: unknown) => String(val).replace(/^\(|\)$/g, '').split(',').map(v => v.trim());
      const q = {
        eq(col: string, val: unknown) { filters.push(['eq', col, val]); return q; },
        neq(col: string, val: unknown) { filters.push(['neq', col, val]); return q; },
        not(col: string, _op: string, val: unknown) { filters.push(['notin', col, notIn(val)]); return q; },
        async maybeSingle() { calls.push(`select ${name}`); return { data: matching()[0] ?? null, error: null }; },
        then<R>(onfulfilled: (value: { data: Record<string, unknown>[]; error: null }) => R) {
          calls.push(`select ${name}`);
          return Promise.resolve(onfulfilled({ data: matching(), error: null }));
        },
      };
      return {
        select: () => q,
        async insert(rows: Record<string, unknown>[]) { calls.push(`insert ${name}`); store.push(...rows); return { data: null, error: null }; },
        async upsert(rows: Record<string, unknown>[], options: { onConflict: string }) {
          calls.push(`upsert ${name}`);
          for (const row of rows) {
            const index = store.findIndex(r => r[options.onConflict] === row[options.onConflict]);
            if (index >= 0) store[index] = row; else store.push(row);
          }
          return { data: null, error: null };
        },
        delete() {
          const deleting = {
            eq(col: string, val: unknown) { filters.push(['eq', col, val]); return deleting; },
            neq(col: string, val: unknown) { filters.push(['neq', col, val]); return deleting; },
            not(col: string, _op: string, val: unknown) { filters.push(['notin', col, notIn(val)]); return deleting; },
            async maybeSingle() { return { data: null, error: null }; },
            then<R>(onfulfilled: (value: { data: unknown[]; error: null }) => R) {
              calls.push(`delete ${name}`);
              const gone = matching();
              for (const row of gone) store.splice(store.indexOf(row), 1);
              return Promise.resolve(onfulfilled({ data: gone, error: null }));
            },
          };
          return deleting;
        },
      };
    },
  };
  return { client, db, calls };
}

describe('writeSnapshot / loadSnapshot', () => {
  it('writes chunks under the new id, points the head at it, keeps the previous generation, drops older ones, and reads back the same rows', async () => {
    const { client, db } = fakeClient();
    const first = serializeSnapshot(prepared, { asOf, builderVersion: 't', timezone: 'UTC', snapshotId: '11111111-1111-4111-8111-111111111111' });
    await writeSnapshot(client, ORG, first);
    expect(db.heads).toHaveLength(1);
    expect(db.chunks.every(c => c.snapshot_id === first.head.snapshot_id)).toBe(true);

    const later = new Date('2026-10-09T05:00:00.000Z');
    const second = serializeSnapshot({ ...prepared, users: prepared.users.slice(0, 3) }, { asOf: later, builderVersion: 't', timezone: 'UTC', snapshotId: '22222222-2222-4222-8222-222222222222' });
    await writeSnapshot(client, ORG, second);
    expect(db.heads).toHaveLength(1);
    expect(db.heads[0].snapshot_id).toBe(second.head.snapshot_id);
    // The previous generation stays for readers that already hold the old head.
    const ids = new Set(db.chunks.map(c => c.snapshot_id));
    expect(ids).toEqual(new Set([first.head.snapshot_id, second.head.snapshot_id]));

    const third = serializeSnapshot(prepared, { asOf: later, builderVersion: 't', timezone: 'UTC', snapshotId: '33333333-3333-4333-8333-333333333334' });
    await writeSnapshot(client, ORG, third);
    expect(new Set(db.chunks.map(c => c.snapshot_id))).toEqual(new Set([second.head.snapshot_id, third.head.snapshot_id]));
    // Later reads use the newest head.
    await writeSnapshot(client, ORG, second);

    const loaded = await loadSnapshot(client, ORG);
    expect(loaded).not.toBeNull();
    expect(loaded!.head.as_of).toBe(later.toISOString());
    expect(loaded!.rows.users).toHaveLength(3);
    expect(loaded!.rows.candidates).toEqual(prepared.candidates);
  });

  it('returns null for an organization without a snapshot and fails loudly on a missing chunk', async () => {
    const { client, db } = fakeClient();
    expect(await loadSnapshot(client, ORG)).toBeNull();
    const snap = serializeSnapshot(prepared, { asOf, builderVersion: 't', timezone: 'UTC', snapshotId: '33333333-3333-4333-8333-333333333333' });
    await writeSnapshot(client, ORG, snap);
    const victim = db.chunks.find(c => c.table_name === 'users') as unknown as SnapshotChunk;
    db.chunks.splice(db.chunks.indexOf(victim as unknown as Record<string, unknown>), 1);
    await expect(loadSnapshot(client, ORG)).rejects.toThrow(/users\/0: missing/);
  });

  it('a reader that raced the builder re-reads the head once and succeeds', async () => {
    const { client, db } = fakeClient();
    const stale = serializeSnapshot(prepared, { asOf, builderVersion: 't', timezone: 'UTC', snapshotId: '44444444-4444-4444-8444-444444444444' });
    const fresh = serializeSnapshot(prepared, { asOf, builderVersion: 't', timezone: 'UTC', snapshotId: '55555555-5555-4555-8555-555555555555' });
    await writeSnapshot(client, ORG, fresh);
    // First head read returns a head whose chunks no longer exist; the second returns the live one.
    let headReads = 0;
    const racing: SnapshotClient = {
      from(name: string) {
        const real = client.from(name);
        if (name !== 'mcp_row_snapshot_heads') return real;
        return {
          ...real,
          select: () => {
            const q = real.select('*');
            const original = q.maybeSingle.bind(q);
            return Object.assign(q, {
              async maybeSingle() {
                headReads += 1;
                if (headReads === 1) return { data: { organization_id: ORG, ...stale.head }, error: null };
                return original();
              },
            });
          },
        };
      },
    };
    const loaded = await loadSnapshot(racing, ORG);
    expect(headReads).toBe(2);
    expect(loaded!.head.snapshot_id).toBe(fresh.head.snapshot_id);
    expect(db.chunks.some(c => c.snapshot_id === stale.head.snapshot_id)).toBe(false);
  });
});
