/**
 * @jest-environment node
 */
// Pay for the Claude connector (owner decision 2026-10-18): lifted out of the
// raw rows into its own snapshot stream, joined back only when asked, never
// derived, nulls kept, and never next to a candidate's identity in a row.

import '../../weekStart';
import { payLookup, splitPay } from '../payRows';
import type { RawOrgRows } from '../orgRowsLoader';
import { offersTable } from '../mcpQueriesPhase2';
import { reqTable, type ScopeLike } from '../mcpQueries';
import { deserializeSnapshot, loadSnapshot, loadSnapshotPay, serializeSnapshot, writeSnapshot, type SnapshotClient, type SnapshotHead } from '../rowSnapshot';
import { prepareOrgRows } from '../prepareOrgRows';
import { FIXTURE_NOW, REQ_ENG_OPEN, REQ_SALES_OPEN } from './mcpQueriesFixture';
import { mcpPhase2Fixture } from './mcpQueriesPhase2Fixture';

const DAY = 86400000;
const scope = (): ScopeLike => ({
  filters: { dateRange: { startDate: new Date(FIXTURE_NOW.getTime() - 90 * DAY), endDate: FIXTURE_NOW }, useWeighted: false, normalizeByLoad: false },
  reqIds: null, hiringManagerIds: [], recruiterIds: [], showPeopleNames: false, timezone: 'UTC',
});

function raw(): RawOrgRows {
  return {
    requisitions: [
      { req_id: 'r1', comp_band_min: '120000', comp_band_mid: null, comp_band_max: '180000.50', comp_currency: 'USD', req_title: 'A' },
      { req_id: 'r2', comp_band_min: null, comp_band_mid: null, comp_band_max: null, comp_currency: null, req_title: 'B' },
    ],
    candidates: [
      { candidate_id: 'c1', req_id: 'r1', offer_base_salary: '150000', offer_currency: 'USD', offer_sign_on_bonus: true, offer_sign_on_bonus_amount: '10000', offer_sign_on_bonus_currency: 'USD', offer_equity_amount: null, offer_equity_type: 'No Equity', current_stage: 'OFFER' },
      { candidate_id: 'c2', req_id: 'r1', offer_base_salary: null, offer_currency: null, offer_sign_on_bonus: null, offer_sign_on_bonus_amount: null, offer_sign_on_bonus_currency: null, offer_equity_amount: null, offer_equity_type: null, current_stage: 'SCREEN' },
    ],
    events: [],
    users: [],
  };
}

describe('splitPay', () => {
  it('lifts every pay column off the rows and keeps nulls as nulls', () => {
    const rows = raw();
    const lines = splitPay(rows);
    const text = JSON.stringify([rows.requisitions, rows.candidates]);
    expect(text).not.toMatch(/comp_band|comp_currency|offer_base_salary|offer_currency|sign_on|offer_equity/);
    expect(rows.requisitions[0]).toEqual({ req_id: 'r1', req_title: 'A' });
    const { bands, offers } = payLookup(lines);
    expect(bands.get('r1')).toEqual({ min: 120000, mid: null, max: 180000.5, currency: 'USD' });
    expect(bands.has('r2')).toBe(false); // no band recorded: no line, and the join reads null
    expect(offers.get('c1')).toEqual({ base_salary: 150000, currency: 'USD', sign_on_bonus: true, sign_on_bonus_amount: 10000, sign_on_bonus_currency: 'USD', equity_amount: null, equity_type: 'No Equity' });
    expect(offers.has('c2')).toBe(false);
  });

  it('never derives a midpoint', () => {
    const { bands } = payLookup(splitPay(raw()));
    expect(bands.get('r1')?.mid).toBeNull();
  });
});

describe('the pay stream in the snapshot', () => {
  const asOf = new Date('2026-10-09T03:00:00.000Z');
  const rows = raw();
  const lines = splitPay(rows);
  const prepared = prepareOrgRows(rows, null);

  it('is a stream of its own: the other tables carry none, and old readers still load', () => {
    const out = serializeSnapshot(prepared, { asOf, builderVersion: 't', timezone: 'UTC', snapshotId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', pay: lines });
    expect(out.head.tables.pay.rows).toBe(2);
    const others = out.chunks.filter(c => c.table_name !== 'pay');
    for (const chunk of others) expect(Buffer.from(chunk.payload, 'base64').length).toBeGreaterThan(0);
    const back = deserializeSnapshot(out.head, out.chunks);
    // rowTransform leaves the pay keys on every row as null; no value of them survives the split.
    const payKeys = /comp_band|comp_currency|offer_base_salary|offer_currency|sign_on|offer_equity/;
    const values = [...back.requisitions, ...back.candidates].flatMap(row => Object.entries(row).filter(([key]) => payKeys.test(key)).map(([, value]) => value));
    expect(values.length).toBeGreaterThan(0);
    expect(values.every(value => value === null || value === undefined)).toBe(true);
    expect(JSON.stringify(back)).not.toMatch(/120000|150000|180000|10000/);
  });

  it('no pay option, no pay stream', () => {
    const out = serializeSnapshot(prepared, { asOf, builderVersion: 't', timezone: 'UTC' });
    expect(out.head.tables.pay).toBeUndefined();
    expect(out.chunks.some(c => c.table_name === 'pay')).toBe(false);
  });

  function clientOver(chunks: Array<Record<string, unknown>>, head: Record<string, unknown>, hidePay: boolean): SnapshotClient {
    return {
      from(name: string) {
        const filters: Array<[string, unknown]> = [];
        const q = {
          eq(col: string, val: unknown) { filters.push([col, val]); return q; },
          async maybeSingle() {
            if (name === 'mcp_row_snapshot_heads') return { data: head, error: null };
            const found = chunks.find(c => filters.every(([col, val]) => c[col] === val) && !(hidePay && c.table_name === 'pay'));
            return { data: found ?? null, error: null };
          },
        };
        return { select: () => q } as unknown as ReturnType<SnapshotClient['from']>;
      },
    } as SnapshotClient;
  }

  it('a reader that cannot see the pay chunks still loads the snapshot; the pay read says hidden', async () => {
    const out = serializeSnapshot(prepared, { asOf, builderVersion: 't', timezone: 'UTC', snapshotId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', pay: lines });
    const head = { ...out.head, organization_id: 'o' };
    const stored = out.chunks.map(c => ({ ...c, organization_id: 'o', snapshot_id: out.head.snapshot_id }));
    const hiddenClient = clientOver(stored, head, true);
    expect(await loadSnapshot(hiddenClient, 'o')).not.toBeNull();
    expect(await loadSnapshotPay(hiddenClient, 'o', out.head)).toEqual({ status: 'hidden' });
    const allowed = await loadSnapshotPay(clientOver(stored, head, false), 'o', out.head);
    expect(allowed.status).toBe('ok');
    if (allowed.status === 'ok') expect(allowed.lines).toEqual(lines);
  });

  it('a snapshot built before pay joined it reports absent, not empty', async () => {
    const out = serializeSnapshot(prepared, { asOf, builderVersion: 't', timezone: 'UTC', snapshotId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' });
    expect(await loadSnapshotPay(clientOver([], {}, false), 'o', out.head as SnapshotHead)).toEqual({ status: 'absent' });
  });

  it('writeSnapshot keeps the pay chunks with their generation', async () => {
    const inserted: Array<Record<string, unknown>> = [];
    const client = {
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
        insert: async (list: Array<Record<string, unknown>>) => { inserted.push(...list); return { data: null, error: null }; },
        upsert: async () => ({ data: null, error: null }),
        delete: () => ({ eq: () => ({ not: async () => ({ data: null, error: null }) }) }),
      }),
    } as unknown as SnapshotClient;
    const out = serializeSnapshot(prepared, { asOf, builderVersion: 't', timezone: 'UTC', snapshotId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', pay: lines });
    await writeSnapshot(client, 'o', out);
    expect(inserted.filter(r => r.table_name === 'pay')).toHaveLength(out.head.tables.pay.chunks);
  });
});

describe('joining pay into the tool rows', () => {
  const fixture = mcpPhase2Fixture();
  const accepted = fixture.candidates.find(c => c.candidate_id === 'c4')!;

  it('offer rows carry pay only when it is passed in, joined by an id that never appears in the row', () => {
    const without = offersTable(fixture, scope(), { now: FIXTURE_NOW });
    expect(without.every(r => !('pay' in r))).toBe(true);
    const pay = payLookup([{ kind: 'offer', candidate_id: accepted.candidate_id, base_salary: 200000, currency: 'USD', sign_on_bonus: true, sign_on_bonus_amount: 15000, sign_on_bonus_currency: 'USD', equity_amount: 4000, equity_type: 'New Hire' }]);
    const withPay = offersTable(fixture, scope(), { now: FIXTURE_NOW, pay });
    const row = withPay.find(r => r.req_id === REQ_ENG_OPEN && r.offer_date === '2026-10-07')!;
    expect(row.pay).toEqual({ base_salary: 200000, currency: 'USD', sign_on_bonus: true, sign_on_bonus_amount: 15000, sign_on_bonus_currency: 'USD', equity_amount: 4000, equity_type: 'New Hire' });
    // An offer with nothing recorded is null, not zero.
    expect(withPay.filter(r => r !== row).every(r => r.pay === null)).toBe(true);
    expect(JSON.stringify(withPay)).not.toContain(accepted.candidate_id);
    expect(JSON.stringify(withPay)).not.toMatch(/candidate_id|"name"|email/);
  });

  it('req rows carry pay_band only when it is passed in; a req with no band is null', () => {
    const without = reqTable(fixture, scope(), { status: 'all', now: FIXTURE_NOW });
    expect(without.every(r => !('pay_band' in r))).toBe(true);
    const pay = payLookup([{ kind: 'band', req_id: REQ_SALES_OPEN, min: 90000, mid: null, max: 130000, currency: 'USD' }]);
    const rows = reqTable(fixture, scope(), { status: 'all', now: FIXTURE_NOW, pay });
    expect(rows.find(r => r.req_id === REQ_SALES_OPEN)!.pay_band).toEqual({ min: 90000, mid: null, max: 130000, currency: 'USD' });
    expect(rows.filter(r => r.req_id !== REQ_SALES_OPEN).every(r => r.pay_band === null)).toBe(true);
  });
});
