// The shared server loader against a fake PostgREST client: the row set is
// the app's (dbService.fetchWindowedTables), the columns are the server
// projection, paging is by key, and the failure modes narrow or shrink
// rather than widen.

import { serverSelectFor } from '../../productivity-dashboard/services/tableColumns';
import { loadOrgRows, candidateWindowFilter, type OrgRowsClient } from '../orgRowsLoader';

const ORG = 'org-1';
const NOW = new Date('2026-10-08T12:00:00Z');
const DAY = 86400000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();

type Row = Record<string, unknown>;
type Filter = { kind: string; col?: string; value?: unknown; raw?: string };

interface FakeOptions {
  /** Errors to return, in order, for a table; each is consumed once. */
  errors?: Record<string, Array<{ message: string; code?: string }>>;
  rpc?: (name: string, args: Record<string, unknown>) => { data: unknown; error: { message: string; code?: string } | null };
}

function value(row: Row, col: string): unknown { return row[col]; }

/** PostgREST `or` filter syntax, the subset the loader uses: `col.gte.v`, `col.lt.v`, `col.is.null`. */
function matchesOr(row: Row, raw: string): boolean {
  return raw.split(',').some(term => {
    const [col, op, ...rest] = term.split('.');
    const v = rest.join('.');
    const actual = value(row, col);
    if (op === 'is' && v === 'null') return actual == null;
    if (actual == null) return false;
    if (op === 'gte') return String(actual) >= v;
    if (op === 'lt') return String(actual) < v;
    throw new Error(`unsupported or term ${term}`);
  });
}

function fakeClient(db: Record<string, Row[]>, options: FakeOptions = {}) {
  const selects: Record<string, string[]> = {};
  const queries: Array<{ table: string; filters: Filter[]; limit: number | null }> = [];
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const errors = { ...(options.errors ?? {}) };

  function builder(table: string) {
    const state = { select: '*', filters: [] as Filter[], order: [] as string[], limit: null as number | null, single: false };
    const run = () => {
      queries.push({ table, filters: state.filters, limit: state.limit });
      (selects[table] ||= []).push(state.select);
      const queued = errors[table];
      if (queued && queued.length) return { data: null, error: queued.shift()! };
      let rows = [...(db[table] ?? [])];
      for (const f of state.filters) {
        if (f.kind === 'eq') rows = rows.filter(r => value(r, f.col!) === f.value);
        else if (f.kind === 'in') rows = rows.filter(r => (f.value as unknown[]).includes(value(r, f.col!)));
        else if (f.kind === 'gt') rows = rows.filter(r => String(value(r, f.col!)) > String(f.value));
        else if (f.kind === 'gte') rows = rows.filter(r => value(r, f.col!) != null && String(value(r, f.col!)) >= String(f.value));
        else if (f.kind === 'lt') rows = rows.filter(r => value(r, f.col!) != null && String(value(r, f.col!)) < String(f.value));
        else if (f.kind === 'or') rows = rows.filter(r => matchesOr(r, f.raw!));
        else if (f.kind === 'not-is-null') rows = rows.filter(r => value(r, f.col!) != null);
      }
      if (state.order.length) rows.sort((a, b) => {
        for (const col of state.order) {
          const x = String(value(a, col)); const y = String(value(b, col));
          if (x !== y) return x < y ? -1 : 1;
        }
        return 0;
      });
      if (state.limit !== null) rows = rows.slice(0, state.limit);
      const projected = state.select === '*' ? rows : rows.map(r => Object.fromEntries(state.select.split(',').filter(c => c in r).map(c => [c, r[c]])));
      return state.single ? { data: projected[0] ?? null, error: null } : { data: projected, error: null };
    };
    const q: Record<string, unknown> = {
      select: (cols: string) => { state.select = cols; return q; },
      eq: (col: string, v: unknown) => { state.filters.push({ kind: 'eq', col, value: v }); return q; },
      in: (col: string, v: unknown[]) => { state.filters.push({ kind: 'in', col, value: v }); return q; },
      gt: (col: string, v: unknown) => { state.filters.push({ kind: 'gt', col, value: v }); return q; },
      gte: (col: string, v: unknown) => { state.filters.push({ kind: 'gte', col, value: v }); return q; },
      lt: (col: string, v: unknown) => { state.filters.push({ kind: 'lt', col, value: v }); return q; },
      or: (raw: string) => { state.filters.push({ kind: 'or', raw }); return q; },
      not: (col: string, op: string, v: unknown) => { if (op === 'is' && v === null) state.filters.push({ kind: 'not-is-null', col }); return q; },
      order: (col: string) => { state.order.push(col); return q; },
      limit: (n: number) => { state.limit = n; return q; },
      maybeSingle: () => { state.single = true; return Promise.resolve(run()); },
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
    };
    return q;
  }
  const client: OrgRowsClient = {
    from: builder,
    rpc: async (name, args) => {
      rpcCalls.push({ name, args });
      return options.rpc ? options.rpc(name, args) : { data: null, error: { message: 'permission denied for function data_window_events', code: '42501' } };
    },
  };
  return { client, selects, queries, rpcCalls };
}

function baseDb(config: Record<string, unknown> | null = { dataWindowDays: 100 }): Record<string, Row[]> {
  return {
    organization_settings: config ? [{ organization_id: ORG, config }] : [],
    requisitions: [
      { organization_id: ORG, req_id: 'r-open', status: 'Open', req_title: 'Secret Title', raw_data: { openings: [] } },
      { organization_id: ORG, req_id: 'r-hold', status: 'OnHold', req_title: 'Paused Title' },
      { organization_id: ORG, req_id: 'r-closed', status: 'Closed', req_title: 'Closed Title' },
      { organization_id: 'other', req_id: 'r-x', status: 'Open' },
    ],
    candidates: [
      // Active inside the window on a closed role: kept by the window predicate.
      { organization_id: ORG, candidate_id: 'c-recent', req_id: 'r-closed', applied_at: ago(20), rejected_at: ago(5), offer_base_salary: 150000 },
      // Applied long ago, rejected inside the window: kept, and straddles the cutoff.
      { organization_id: ORG, candidate_id: 'c-straddle', req_id: 'r-closed', applied_at: ago(300), rejected_at: ago(10) },
      // Old and silent on a closed role: not loaded.
      { organization_id: ORG, candidate_id: 'c-old-closed', req_id: 'r-closed', applied_at: ago(300), rejected_at: ago(250) },
      // Old and silent on an open role: loaded (the role's pipeline loads whatever its age).
      { organization_id: ORG, candidate_id: 'c-old-open', req_id: 'r-open', applied_at: ago(300) },
      // Undated application on the paused role: loaded.
      { organization_id: ORG, candidate_id: 'c-nodate-hold', req_id: 'r-hold', applied_at: null },
      // Deleted in the ATS, silent and outside the window: its row is not loaded but its in-window event must still go.
      { organization_id: ORG, candidate_id: 'c-removed-out', req_id: 'r-closed', applied_at: ago(300), removed_in_ats_at: ago(1) },
      // Deleted in the ATS, active in the window: dropped with its events.
      { organization_id: ORG, candidate_id: 'c-removed-in', req_id: 'r-closed', applied_at: ago(30), rejected_at: ago(2), removed_in_ats_at: ago(1) },
      { organization_id: 'other', candidate_id: 'c-x', req_id: 'r-x', applied_at: ago(1) },
    ],
    events: [
      { organization_id: ORG, event_id: 'e-recent', candidate_id: 'c-recent', req_id: 'r-closed', event_type: 'STAGE_CHANGE', event_at: ago(20), metadata: { notes: 'free text', interviewer_ids: ['u-1'], interview_name: 'Coding' } },
      { organization_id: ORG, event_id: 'e-straddle-new', candidate_id: 'c-straddle', req_id: 'r-closed', event_type: 'STAGE_CHANGE', event_at: ago(10), metadata: null },
      { organization_id: ORG, event_id: 'e-straddle-old', candidate_id: 'c-straddle', req_id: 'r-closed', event_type: 'STAGE_CHANGE', event_at: ago(290), metadata: null },
      { organization_id: ORG, event_id: 'e-old-open-old', candidate_id: 'c-old-open', req_id: 'r-open', event_type: 'STAGE_CHANGE', event_at: ago(280), metadata: null },
      { organization_id: ORG, event_id: 'e-old-closed', candidate_id: 'c-old-closed', req_id: 'r-closed', event_type: 'STAGE_CHANGE', event_at: ago(260), metadata: null },
      { organization_id: ORG, event_id: 'e-removed-out', candidate_id: 'c-removed-out', req_id: 'r-closed', event_type: 'INTERVIEW_COMPLETED', event_at: ago(3), metadata: null },
      { organization_id: ORG, event_id: 'e-removed-in', candidate_id: 'c-removed-in', req_id: 'r-closed', event_type: 'STAGE_CHANGE', event_at: ago(2), metadata: null },
      { organization_id: 'other', event_id: 'e-x', candidate_id: 'c-x', req_id: 'r-x', event_type: 'STAGE_CHANGE', event_at: ago(1), metadata: null },
    ],
    users: [
      { organization_id: ORG, user_id: 'u-1', name: 'Rec One', email: 'rec@example.com', role: 'Recruiter' },
      { organization_id: 'other', user_id: 'u-x', name: 'Other', role: 'Recruiter' },
    ],
    candidate_names: [{ organization_id: ORG, candidate_id: 'c-recent', full_name: 'Zelda Fixture-Private' }],
  };
}

const ids = (rows: Row[], key: string) => rows.map(r => String(r[key])).sort();

describe('loadOrgRows: the app\'s row set, from a server', () => {
  it('with the organization\'s own data window: window candidates, older ones on live roles, their whole history, every requisition and user', async () => {
    const { client, selects, rpcCalls } = fakeClient(baseDb());
    const loaded = await loadOrgRows(client, { organizationId: ORG, purpose: 'benchmark', now: NOW });

    expect(loaded.window).toEqual({ days: 100, cutoff: new Date(NOW.getTime() - 100 * DAY) });
    expect(ids(loaded.raw.requisitions, 'req_id')).toEqual(['r-closed', 'r-hold', 'r-open']);
    expect(ids(loaded.raw.candidates, 'candidate_id')).toEqual(['c-nodate-hold', 'c-old-open', 'c-recent', 'c-straddle']);
    // In-window events, plus the whole history of every kept candidate who applied before the cutoff
    // (read by table, since the RPC refused the service role). The old silent candidate on the closed role brings nothing: not kept.
    expect(ids(loaded.raw.events, 'event_id')).toEqual(['e-old-open-old', 'e-recent', 'e-straddle-new', 'e-straddle-old']);
    expect(rpcCalls.map(c => c.name)).toEqual(['data_window_events']);
    expect(ids(loaded.raw.users, 'user_id')).toEqual(['u-1']);
    expect(loaded.counts).toMatchObject({ requisitions: 3, candidates: 4, olderOnOpenReqs: 2, events: 4, historyEvents: 2, users: 1, removed: 2 });
    expect(loaded.config).toEqual({ dataWindowDays: 100 });
    // Never the names table.
    expect(Object.keys(selects)).not.toContain('candidate_names');
  });

  it('a candidate on an open role whose history predates the window brings no history unless the app would: only straddling kept candidates are asked for', async () => {
    const { client, rpcCalls } = fakeClient(baseDb());
    await loadOrgRows(client, { organizationId: ORG, purpose: 'benchmark', now: NOW });
    const asked = (rpcCalls[0].args.p_candidate_ids as string[]).sort();
    // c-recent applied inside the window: not asked. The other three kept candidates straddle (old or undated application).
    expect(asked).toEqual(['c-nodate-hold', 'c-old-open', 'c-straddle']);
  });

  it('uses the data_window_events function when the client may call it', async () => {
    const db = baseDb();
    const { client, queries } = fakeClient(db, {
      rpc: (name, args) => ({ data: db.events.filter(e => (args.p_candidate_ids as string[]).includes(String(e.candidate_id)) && String(e.event_at) < String(args.p_before)), error: null }),
    });
    const loaded = await loadOrgRows(client, { organizationId: ORG, purpose: 'benchmark', now: NOW });
    expect(ids(loaded.raw.events, 'event_id')).toEqual(['e-old-open-old', 'e-recent', 'e-straddle-new', 'e-straddle-old']);
    // No table read of events filtered by candidate id happened.
    expect(queries.some(q => q.table === 'events' && q.filters.some(f => f.kind === 'in' && f.col === 'candidate_id'))).toBe(false);
  });

  it('applications removed in the ATS leave with their events, including an event of one the window never loaded', async () => {
    const { client } = fakeClient(baseDb());
    const loaded = await loadOrgRows(client, { organizationId: ORG, purpose: 'benchmark', now: NOW });
    expect(loaded.raw.candidates.some(c => String(c.candidate_id).startsWith('c-removed'))).toBe(false);
    expect(loaded.raw.events.some(e => String(e.candidate_id).startsWith('c-removed'))).toBe(false);
  });

  it('selects the purpose\'s projection on every table, never *, and the benchmark rows carry no name, title, email or offer term', async () => {
    const { client, selects } = fakeClient(baseDb());
    const loaded = await loadOrgRows(client, { organizationId: ORG, purpose: 'benchmark', now: NOW });
    for (const table of ['requisitions', 'candidates', 'events', 'users']) {
      // The one other read of candidates is the removed-application probe, which selects the id alone.
      expect(selects[table].every(s => s === serverSelectFor(table, 'benchmark') || (table === 'candidates' && s === 'candidate_id'))).toBe(true);
      expect(selects[table]).not.toContain('*');
    }
    const text = JSON.stringify(loaded.raw);
    expect(text).not.toMatch(/Secret Title|Paused Title|Rec One|rec@example|150000|free text|Zelda/);
    // Structure stays: interviewer ids and the kit name.
    expect(loaded.raw.events.find(e => e.event_id === 'e-recent')?.metadata).toEqual({ interviewer_ids: ['u-1'], interview_name: 'Coding' });
  });

  it('the assistant purpose keeps staff names and emails and requisition titles, and the metadata as stored', async () => {
    const { client, selects } = fakeClient(baseDb());
    const loaded = await loadOrgRows(client, { organizationId: ORG, purpose: 'assistant', now: NOW });
    expect(selects.users.every(s => s === serverSelectFor('users', 'assistant'))).toBe(true);
    expect(loaded.raw.users[0]).toMatchObject({ name: 'Rec One', email: 'rec@example.com' });
    expect(loaded.raw.requisitions.find(r => r.req_id === 'r-open')).toMatchObject({ req_title: 'Secret Title', raw_data: { openings: [] } });
    expect(loaded.raw.events.find(e => e.event_id === 'e-recent')?.metadata).toMatchObject({ notes: 'free text' });
    expect(JSON.stringify(loaded.raw)).not.toMatch(/150000|Zelda/);
  });

  it('windowDays null loads everything with no date filter and asks for no history', async () => {
    const { client, queries, rpcCalls } = fakeClient(baseDb());
    const loaded = await loadOrgRows(client, { organizationId: ORG, purpose: 'benchmark', windowDays: null, now: NOW });
    expect(loaded.window).toEqual({ days: null, cutoff: null });
    expect(ids(loaded.raw.candidates, 'candidate_id')).toEqual(['c-nodate-hold', 'c-old-closed', 'c-old-open', 'c-recent', 'c-straddle']);
    expect(ids(loaded.raw.events, 'event_id')).toEqual(['e-old-closed', 'e-old-open-old', 'e-recent', 'e-straddle-new', 'e-straddle-old']);
    expect(queries.some(q => q.filters.some(f => f.kind === 'or' || f.kind === 'gte'))).toBe(false);
    expect(rpcCalls).toEqual([]);
  });

  it('an organization without a stored window loads everything; an explicit window overrides the stored one', async () => {
    const none = await loadOrgRows(fakeClient(baseDb(null)).client, { organizationId: ORG, purpose: 'benchmark', now: NOW });
    expect(none.window.days).toBeNull();
    expect(none.config).toBeNull();
    const explicit = await loadOrgRows(fakeClient(baseDb({ dataWindowDays: 100 })).client, { organizationId: ORG, purpose: 'benchmark', windowDays: 15, now: NOW });
    expect(explicit.window.days).toBe(15);
    // 15 days: c-recent (rejected 5d), c-straddle (rejected 10d) by the predicate; the two on live roles by age; c-removed-* dropped.
    expect(ids(explicit.raw.candidates, 'candidate_id')).toEqual(['c-nodate-hold', 'c-old-open', 'c-recent', 'c-straddle']);
  });

  it('the candidate window rule is the app\'s: six timestamps, any at or after the cutoff', () => {
    expect(candidateWindowFilter('2026-07-01T00:00:00.000Z').split(',')).toEqual([
      'applied_at.gte.2026-07-01T00:00:00.000Z', 'hired_at.gte.2026-07-01T00:00:00.000Z', 'current_stage_entered_at.gte.2026-07-01T00:00:00.000Z',
      'rejected_at.gte.2026-07-01T00:00:00.000Z', 'withdrawn_at.gte.2026-07-01T00:00:00.000Z', 'transferred_at.gte.2026-07-01T00:00:00.000Z',
    ]);
  });

  it('a column this database lacks is dropped from the request and the read retried, never widened to *', async () => {
    const log: string[] = [];
    const { client, selects } = fakeClient(baseDb(), { errors: { users: [{ code: '42703', message: 'column users.ats_created_at does not exist' }] } });
    const loaded = await loadOrgRows(client, { organizationId: ORG, purpose: 'benchmark', now: NOW, log: m => log.push(m) });
    expect(selects.users[0]).toContain('ats_created_at');
    expect(selects.users[1]).not.toContain('ats_created_at');
    expect(selects.users[1]).not.toBe('*');
    expect(loaded.raw.users).toHaveLength(1);
    expect(log.some(m => /users: column ats_created_at is not in this database/.test(m))).toBe(true);
  });

  it('a statement timeout halves the page and retries; any other error is surfaced with the table name', async () => {
    const log: string[] = [];
    const { client, queries } = fakeClient(baseDb(), { errors: { requisitions: [{ code: '57014', message: 'canceling statement due to statement timeout' }] } });
    await loadOrgRows(client, { organizationId: ORG, purpose: 'benchmark', now: NOW, log: m => log.push(m) });
    const reqPages = queries.filter(q => q.table === 'requisitions').map(q => q.limit);
    expect(reqPages[0]).toBe(1000);
    expect(reqPages[1]).toBe(500);
    expect(log.some(m => /requisitions: statement timeout; page size now 500/.test(m))).toBe(true);

    const broken = fakeClient(baseDb(), { errors: { events: [{ message: 'relation events is on fire' }] } });
    await expect(loadOrgRows(broken.client, { organizationId: ORG, purpose: 'benchmark', now: NOW })).rejects.toThrow(/events read failed: relation events is on fire/);
  });

  it('an aborted signal stops the read with a fixed message', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(loadOrgRows(fakeClient(baseDb()).client, { organizationId: ORG, purpose: 'benchmark', now: NOW, signal: controller.signal })).rejects.toThrow('timed out reading rows');
  });

  it('missing workspace settings is an error, not a silent default', async () => {
    const { client } = fakeClient(baseDb(), { errors: { organization_settings: [{ message: 'permission denied' }] } });
    await expect(loadOrgRows(client, { organizationId: ORG, purpose: 'benchmark', now: NOW })).rejects.toThrow(/workspace settings unavailable/);
  });
});
