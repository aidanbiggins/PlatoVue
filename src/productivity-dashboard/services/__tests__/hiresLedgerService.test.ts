// hiresLedger: the complete hire history the Hires chart reads.
//
// The data window loads candidates active inside it or on an open req. A
// hire on a closed req three years ago is neither, so the chart drew about
// one hire in ten before 2025 while its axis reached back to 2021. These
// pin the two things that make the ledger trustworthy: paging that cannot
// truncate (keyset, ends only on an empty page, rejects a stalled cursor)
// and a merge that never double counts a hire the window already loaded.

import { fetchHiresLedger, mergeHiresLedger, enrichHiresLedger, resetHiresLedgerCache, invalidateHiresLedgerForVersion, peekHiresLedger, HIRES_LEDGER_PAGE, HIRES_LEDGER_TTL_MS } from '../hiresLedgerService';
import type { Candidate } from '../../types/entities';
import { transformRawData } from '../rowTransform';
import { normalizeSources } from '../enrichment/sourceNormalizer';
import { runEnrichmentPipeline } from '../enrichment';
import { getCandidateRecruiterId, isEffectiveHire } from '../enrichment/selectors';

interface Recorded { cursor: string | null }

/** A PostgREST-shaped fake: caps every response at `cap` rows regardless of the limit asked for. */
function fakeClient(total: number, cap: number, opts: { stall?: boolean; failFirst?: boolean; staleColumn?: boolean } = {}) {
  const ids = Array.from({ length: total }, (_, i) => `gh-app-${String(i + 1).padStart(6, '0')}`);
  const rows = ids.map(id => ({
    candidate_id: id, req_id: 'gh-job-1', name: null, source: 'LinkedIn', raw_source: 'LinkedIn',
    applied_at: '2022-05-01T00:00:00Z', hired_at: '2022-06-15T00:00:00Z', disposition: 'Hired', is_hire: true,
  }));
  const requests: Recorded[] = [];
  const selects: string[] = [];
  let calls = 0;
  const client = {
    from: () => {
      const q: { cursor: string | null; cols: string } = { cursor: null, cols: '' };
      const builder: any = {
        select: (cols: string) => { q.cols = cols; selects.push(cols); return builder; },
        eq: () => builder, not: () => builder, order: () => builder, limit: () => builder,
        gt: (_col: string, value: string) => { q.cursor = value; return builder; },
        then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) => {
          calls++;
          requests.push({ cursor: q.cursor });
          if (opts.failFirst && calls === 1) return Promise.resolve({ data: null, error: { message: 'statement timeout' } }).then(resolve, reject);
          // The schema is behind the app's column list: every narrow select fails, `*` works.
          if (opts.staleColumn && q.cols !== '*') return Promise.resolve({ data: null, error: { code: '42703', message: 'column candidates.offer_sign_on_bonus_currency does not exist' } }).then(resolve, reject);
          const from = opts.stall || q.cursor === null ? 0 : ids.indexOf(q.cursor) + 1;
          return Promise.resolve({ data: rows.slice(from, from + cap), error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
  };
  return { client: client as any, requests, selects };
}

beforeEach(() => resetHiresLedgerCache());

describe('fetchHiresLedger paging', () => {
  it('returns every row behind a server cap lower than the page it asks for, ending only on an empty page', async () => {
    const { client, requests } = fakeClient(2500, 700);
    const rows = await fetchHiresLedger('org-1', client);
    expect(HIRES_LEDGER_PAGE).toBeGreaterThan(700);
    expect(rows).toHaveLength(2500);
    expect(new Set(rows.map(c => c.candidate_id)).size).toBe(2500);
    // 700 + 700 + 700 + 400, then the empty page that proves the end.
    expect(requests).toHaveLength(5);
    expect(requests[0].cursor).toBeNull();
    expect(requests[4].cursor).toBe('gh-app-002500');
  });

  it('comes back typed and normalised like a normal load', async () => {
    const { client } = fakeClient(3, 1000);
    const [c] = await fetchHiresLedger('org-1', client);
    expect(c.hired_at).toBeInstanceOf(Date);
    expect(c.is_hire).toBe(true);
    expect(c.normalized_source_category).toBeDefined();
  });

  it('refuses a cursor that does not advance rather than looping or truncating', async () => {
    const { client } = fakeClient(50, 10, { stall: true });
    await expect(fetchHiresLedger('org-1', client)).rejects.toThrow(/did not advance/);
  });
});

describe('fetchHiresLedger when the app is ahead of a migration', () => {
  it('widens to select=* on a missing column instead of failing the whole ledger', async () => {
    const { client, selects } = fakeClient(1500, 1000, { staleColumn: true });
    const rows = await fetchHiresLedger('org-1', client);
    expect(rows).toHaveLength(1500);
    // One narrow attempt, then `*` for the rest of the walk.
    expect(selects[0]).not.toBe('*');
    expect(selects.slice(1).every(cols => cols === '*')).toBe(true);
  });
});

describe('fetchHiresLedger cache', () => {
  it('serves one read per organisation inside the TTL and reads again after it', async () => {
    const { client, requests } = fakeClient(5, 1000);
    await fetchHiresLedger('org-1', client, 1_000_000);
    const first = requests.length;
    await fetchHiresLedger('org-1', client, 1_000_000 + HIRES_LEDGER_TTL_MS - 1);
    expect(requests).toHaveLength(first);
    await fetchHiresLedger('org-1', client, 1_000_000 + HIRES_LEDGER_TTL_MS + 1);
    expect(requests.length).toBeGreaterThan(first);
  });

  it('does not cache a failure, so the next caller tries again', async () => {
    const { client, requests } = fakeClient(5, 1000, { failFirst: true });
    await expect(fetchHiresLedger('org-1', client, 1)).rejects.toThrow(/statement timeout/);
    const rows = await fetchHiresLedger('org-1', client, 2);
    expect(rows).toHaveLength(5);
    expect(requests.length).toBeGreaterThanOrEqual(3);
  });
});

describe('fetchHiresLedger and applications deleted in the ATS', () => {
  // A one-page fake: the rows given, then the empty page that ends the walk.
  const clientWith = (rows: Record<string, unknown>[]) => ({
    from: () => {
      let after: string | null = null;
      const builder: any = {
        select: () => builder, eq: () => builder, not: () => builder, order: () => builder, limit: () => builder,
        gt: (_col: string, value: string) => { after = value; return builder; },
        then: (resolve: (v: unknown) => void) => Promise.resolve({ data: after === null ? rows : [], error: null }).then(resolve),
      };
      return builder;
    },
  }) as any;
  const hire = (id: string, removed: string | null) => ({
    candidate_id: id, req_id: 'gh-job-1', source: 'LinkedIn', raw_source: 'LinkedIn', disposition: 'Hired', is_hire: true,
    applied_at: '2026-08-01T00:00:00Z', hired_at: '2026-09-01T00:00:00Z', removed_in_ats_at: removed,
  });

  it('leaves out a hire whose application was deleted in Greenhouse', async () => {
    const rows = await fetchHiresLedger('org-1', clientWith([hire('gh-app-1', null), hire('gh-app-900000094004', '2026-10-04T06:00:00Z')]));
    expect(rows.map(c => c.candidate_id)).toEqual(['gh-app-1']);
  });

  it('so the merge cannot bring back a hire the data boundary dropped', async () => {
    const ledger = await fetchHiresLedger('org-2', clientWith([hire('gh-app-1', null), hire('gh-app-2', '2026-10-04T06:00:00Z')]));
    // The loaded rows, after the boundary: gh-app-2 is already gone.
    const loaded = [{ candidate_id: 'gh-app-1' }] as Candidate[];
    expect(mergeHiresLedger(loaded, ledger).map(c => c.candidate_id)).toEqual(['gh-app-1']);
  });

  it('reads the mark as a date when the column is present, and as nothing when it is not', async () => {
    const [present] = await fetchHiresLedger('org-3', clientWith([hire('gh-app-1', null)]));
    expect(present.removed_in_ats_at).toBeNull();
    const { removed_in_ats_at: _gone, ...older } = hire('gh-app-9', null);
    const [fromOlderSchema] = await fetchHiresLedger('org-4', clientWith([older]));
    expect(fromOlderSchema.candidate_id).toBe('gh-app-9');
  });
});

describe('mergeHiresLedger', () => {
  const loaded = [{ candidate_id: 'a', name: 'Loaded A' }, { candidate_id: 'b', name: 'Loaded B' }] as Candidate[];
  const ledger = [{ candidate_id: 'b', name: 'Ledger B' }, { candidate_id: 'c', name: 'Ledger C' }] as Candidate[];

  it('keeps the loaded record for a hire in both, and adds only the hires the window did not load', () => {
    const merged = mergeHiresLedger(loaded, ledger);
    expect(merged.map(c => c.candidate_id)).toEqual(['a', 'b', 'c']);
    expect(merged.find(c => c.candidate_id === 'b')?.name).toBe('Loaded B');
  });

  it('returns the loaded array itself when the ledger adds nothing', () => {
    expect(mergeHiresLedger(loaded, [])).toBe(loaded);
    expect(mergeHiresLedger(loaded, [loaded[0]])).toBe(loaded);
  });
});

describe('enrichHiresLedger', () => {
  // The same raw row, through the app's enrichment and through the ledger's,
  // must credit and classify the same way: a reporting-window boundary is not
  // a definition boundary.
  const raw = { candidate_id: 'old', req_id: 'R1', organization_id: 'o', disposition: 'Hired', hired_at: '2022-06-01T00:00:00Z', offer_extended_at: '2022-05-20T00:00:00Z', offer_accepted_at: '2022-06-01T00:00:00Z', raw_status: 'hired', raw_source: 'LinkedIn', source: 'LinkedIn', credited_to_id: null, sourced_by_id: null };
  const reqs = [{ req_id: 'R1', recruiter_id: 'rec-new', status: 'Closed' }] as any;
  const users = [{ user_id: 'rec-new', name: 'New Owner', ats_created_at: new Date('2025-01-01T00:00:00Z') }] as any;
  const ledgerRow = (row: Record<string, unknown>) => enrichHiresLedger(normalizeSources(transformRawData([], [row], [], []).candidates).candidates, reqs, users)[0];
  const appRow = (row: Record<string, unknown>) => runEnrichmentPipeline({ requisitions: reqs, candidates: transformRawData([], [row], [], []).candidates, events: [], users }).candidates[0];

  it('leaves a hire unattributed when the req owner joined after it, as the app does', () => {
    expect(getCandidateRecruiterId(appRow(raw), reqs[0])).toBeNull();
    expect(getCandidateRecruiterId(ledgerRow(raw), reqs[0])).toBeNull();
  });

  it('applies status-driven hire classification: a non-hire status with a stale hire date is not a hire', () => {
    const rescinded = { ...raw, raw_status: 'Offer rescinded' };
    expect(isEffectiveHire(appRow(rescinded))).toBe(false);
    expect(isEffectiveHire(ledgerRow(rescinded))).toBe(false);
    expect(isEffectiveHire(ledgerRow(raw))).toBe(true);
  });

  it('is a no-op on an empty ledger', () => {
    const empty: Candidate[] = [];
    expect(enrichHiresLedger(empty, reqs, users)).toBe(empty);
  });
});

describe('one read per data refresh, and the last read kept for pages opened later', () => {
  it('drops the cache once per (organisation, version), however many readers see the new version', async () => {
    const { client, requests } = fakeClient(3, 10);
    await fetchHiresLedger('org-1', client);
    const first = requests.length;
    invalidateHiresLedgerForVersion('org-1', 'v2');
    await fetchHiresLedger('org-1', client);
    const second = requests.length;
    expect(second).toBeGreaterThan(first);
    // A second page seeing the same new version reads the cache, not the server.
    invalidateHiresLedgerForVersion('org-1', 'v2');
    await fetchHiresLedger('org-1', client);
    expect(requests.length).toBe(second);
  });

  it('keeps the last read that landed, and nothing before one', async () => {
    expect(peekHiresLedger('org-1')).toBeNull();
    const { client } = fakeClient(2, 10);
    const rows = await fetchHiresLedger('org-1', client);
    expect(peekHiresLedger('org-1')).toBe(rows);
  });
});
