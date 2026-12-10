// Control-flow tests for api/benchmark-snapshot.js (the Vercel copy of the
// nightly benchmark job) against a fake Supabase client: no network.
// Run with: node --test scripts/test-benchmark-vercel-function.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { createHandler } = require(path.resolve(__dirname, '../api/benchmark-snapshot.js'));

const ORG = '10000000-0000-0000-0000-000000000001';
const SECRET = 'cron-secret-for-tests';
const CANARY = 'Zelda Fixture-Private';
const MEASURES = ['ttf_days', 'offer_accept_rate', 'days_to_first_screen', 'scorecard_latency_hours'].flatMap(metric_key =>
  ['trailing_90d', 'trailing_365d'].map(period => ({ metric_key, period, value: metric_key === 'ttf_days' ? 41.5 : null, sample_size: metric_key === 'ttf_days' ? 7 : 0 })));

function fakeAdmin(db, options = {}) {
  const calls = { upserts: [], rpcs: [], tables: [] };
  function builder(table) {
    calls.tables.push(table);
    const state = { op: 'select', filters: [], order: null, limit: null };
    const run = () => {
      if (state.op === 'upsert') {
        calls.upserts.push({ table, rows: state.rows, opts: state.opts });
        if (options.failUpsert) return { data: null, error: { message: `write boom ${CANARY} ${'x'.repeat(300)}` } };
        const keys = state.opts.onConflict.split(',');
        for (const row of state.rows) {
          const i = (db[table] ||= []).findIndex(r => keys.every(k => r[k] === row[k]));
          if (i >= 0) db[table][i] = { ...db[table][i], ...row }; else db[table].push({ ...row });
        }
        return { data: null, error: null };
      }
      let rows = [...(db[table] || [])];
      for (const [kind, col, val] of state.filters) {
        if (kind === 'eq') rows = rows.filter(r => r[col] === val);
        else if (kind === 'in') rows = rows.filter(r => val.includes(r[col]));
        else if (kind === 'gt') rows = rows.filter(r => String(r[col]) > String(val));
        else if (kind === 'is') rows = rows.filter(r => (val === null ? r[col] == null : r[col] === val));
        else if (kind === 'not') rows = rows.filter(r => r[col] != null);
      }
      if (state.order) rows.sort((a, b) => String(a[state.order]).localeCompare(String(b[state.order])));
      if (state.limit != null) rows = rows.slice(0, state.limit);
      return state.single ? { data: rows[0] ?? null, error: null } : { data: rows, error: null };
    };
    const q = {
      select: () => q,
      upsert: (rows, opts) => { state.op = 'upsert'; state.rows = Array.isArray(rows) ? rows : [rows]; state.opts = opts; return q; },
      eq: (c, v) => { state.filters.push(['eq', c, v]); return q; },
      in: (c, v) => { state.filters.push(['in', c, v]); return q; },
      gt: (c, v) => { state.filters.push(['gt', c, v]); return q; },
      gte: () => q,
      or: () => q,
      is: (c, v) => { state.filters.push(['is', c, v]); return q; },
      not: (c) => { state.filters.push(['not', c]); return q; },
      order: (c) => { state.order = c; return q; },
      limit: (n) => { state.limit = n; return q; },
      maybeSingle: () => { state.single = true; return Promise.resolve(run()); },
      then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
    };
    return q;
  }
  return {
    calls,
    from: builder,
    rpc: async (name, args) => {
      calls.rpcs.push({ name, args });
      return options.rpc?.[name] ? options.rpc[name](args) : { data: null, error: null };
    },
  };
}

const baseDb = () => ({
  organizations: [{ id: ORG, deleted_at: null }],
  organization_settings: [{ organization_id: ORG, config: { stageMapping: { mappings: [] } } }],
  requisitions: [{ organization_id: ORG, req_id: 'r1', status: 'Open', req_title: 'Secret Title' }, { organization_id: ORG, req_id: 'r2', status: 'Closed' }],
  candidates: [{ organization_id: ORG, candidate_id: 'c1', req_id: 'r1' }, { organization_id: ORG, candidate_id: 'c2', req_id: 'r2' }, { organization_id: ORG, candidate_id: 'c3', req_id: 'r2', removed_in_ats_at: '2026-01-01' }],
  events: [{ organization_id: ORG, event_id: 'e1', req_id: 'r1', candidate_id: 'c1' }, { organization_id: ORG, event_id: 'e2', req_id: 'r2', candidate_id: 'c3' }],
  users: [{ organization_id: ORG, user_id: 'u1' }],
  benchmark_snapshots: [],
  benchmark_runs: [],
  candidate_names: [{ organization_id: ORG, candidate_id: 'c1', full_name: CANARY }],
});
const nextOrg = id => ({ benchmark_next_org: async () => ({ data: id, error: null }) });

// A stand-in for the bundle's loadOrgRows: the organization's rows from the fake
// client, with no window rules. The real loader is proven in
// src/shared/__tests__/orgRowsLoader.test.ts; these tests are about the handler.
function fakeBundle(seen, compute) {
  return {
    loadOrgRows: async (client, options) => {
      seen.loadOptions = options;
      const { data: settings } = await client.from('organization_settings').select('config').eq('organization_id', options.organizationId).maybeSingle();
      const read = async table => (await client.from(table).select('*').eq('organization_id', options.organizationId)).data;
      const raw = { requisitions: await read('requisitions'), candidates: await read('candidates'), events: await read('events'), users: await read('users') };
      return { raw, config: settings?.config ?? null, window: { days: null, cutoff: null }, counts: { requisitions: raw.requisitions.length, candidates: raw.candidates.length, olderOnOpenReqs: 0, events: raw.events.length, historyEvents: 0, users: raw.users.length, removed: 0 } };
    },
    measuresFromRawRows: (raw, config, now) => { seen.raw = raw; seen.config = config; return compute(raw, config, now); },
  };
}

function setup({ db = baseDb(), env = {}, adminOptions = {}, compute = () => MEASURES } = {}) {
  const admin = fakeAdmin(db, adminOptions);
  const seen = { raw: null, config: null, loadOptions: null };
  const handler = createHandler({
    env: { GH_CRON_SECRET: SECRET, SUPABASE_URL: 'https://x.test', SUPABASE_SERVICE_ROLE_KEY: 'svc', ...env },
    createClient: () => admin,
    loadBundle: async () => fakeBundle(seen, compute),
  });
  const call = async ({ method = 'POST', headers = { 'x-gh-cron-secret': SECRET }, body = { scheduled: true } } = {}) => {
    const out = {};
    const res = { status: code => { out.status = code; return res; }, json: payload => { out.body = payload; return res; } };
    await handler({ method, headers, body }, res);
    return out;
  };
  return { admin, call, seen, db };
}

test('POST only; a missing or wrong secret is a fixed 403 and leases nothing', async () => {
  const { admin, call } = setup({ adminOptions: { rpc: nextOrg(ORG) } });
  assert.equal((await call({ method: 'GET' })).status, 405);
  for (const headers of [{}, { 'x-gh-cron-secret': 'nope' }, { 'x-gh-cron-secret': '' }, { authorization: 'Bearer anything' }]) {
    const out = await call({ headers });
    assert.equal(out.status, 403);
    assert.deepEqual(out.body, { error: 'forbidden' });
  }
  assert.equal(admin.calls.rpcs.length, 0);
});

test('every call is refused when the secret is not configured', async () => {
  const { call } = setup({ env: { GH_CRON_SECRET: '' } });
  assert.equal((await call({ headers: { 'x-gh-cron-secret': '' } })).status, 403);
});

test('BENCHMARKS_DISABLED=1 answers skipped and leases nothing', async () => {
  const { admin, call } = setup({ env: { BENCHMARKS_DISABLED: '1' }, adminOptions: { rpc: nextOrg(ORG) } });
  const out = await call();
  assert.equal(out.status, 200);
  assert.deepEqual(out.body, { skipped: 'disabled' });
  assert.equal(admin.calls.rpcs.length, 0);
});

test('nothing due: skipped, no finish, no rows', async () => {
  const { admin, call } = setup({ adminOptions: { rpc: nextOrg(null) } });
  const out = await call();
  assert.deepEqual(out.body, { skipped: 'nothing_due' });
  assert.deepEqual(admin.calls.rpcs.map(r => r.name), ['benchmark_next_org']);
  assert.equal(admin.calls.upserts.length, 0);
});

test('a run reads the leased organization through the shared loader for the benchmark purpose, writes today\'s aggregate rows, finishes clean, never reads names', async () => {
  const { admin, call, seen } = setup({ adminOptions: { rpc: nextOrg(ORG) } });
  const out = await call();
  assert.equal(out.status, 200);
  assert.equal(out.body.organization_id, ORG);
  assert.equal(out.body.rows, 8);
  assert.equal(typeof out.body.ms, 'number');
  assert.equal(seen.loadOptions.organizationId, ORG);
  assert.equal(seen.loadOptions.purpose, 'benchmark');
  assert.equal(seen.loadOptions.windowDays, undefined, 'the organization\'s own data window applies');
  assert.ok(seen.loadOptions.now instanceof Date);
  assert.ok(seen.loadOptions.signal instanceof AbortSignal);
  assert.equal(seen.raw.candidates.map(c => c.candidate_id).sort().join(), 'c1,c2,c3');
  assert.equal(JSON.stringify(seen.config), JSON.stringify({ stageMapping: { mappings: [] } }));
  const { table, rows, opts } = admin.calls.upserts[0];
  assert.equal(table, 'benchmark_snapshots');
  assert.equal(opts.onConflict, 'organization_id,metric_key,period,computed_on');
  const today = new Date().toISOString().slice(0, 10);
  for (const row of rows) {
    assert.deepEqual(Object.keys(row).sort(), ['computed_at', 'computed_on', 'metric_key', 'organization_id', 'period', 'sample_size', 'value']);
    assert.equal(row.computed_on, today);
  }
  assert.equal(JSON.stringify(admin.calls.rpcs.find(r => r.name === 'benchmark_finish').args), JSON.stringify({ p_org: ORG, p_error: null }));
  assert.ok(!admin.calls.tables.includes('candidate_names'));
  assert.ok(!JSON.stringify(rows).includes('Secret Title'));
});

test('an error finishes the lease with the message and answers a fixed 500', async () => {
  const { admin, call, db } = setup({ adminOptions: { rpc: nextOrg(ORG) }, compute: () => { throw new Error('metric blew up'); } });
  const out = await call();
  assert.equal(out.status, 500);
  assert.deepEqual(out.body, { error: 'benchmark_failed' });
  const finish = admin.calls.rpcs.find(r => r.name === 'benchmark_finish');
  assert.equal(finish.args.p_org, ORG);
  assert.equal(finish.args.p_error, 'metric blew up');
  assert.equal(db.benchmark_snapshots.length, 0);
});

test('a failed write finishes with a message of at most 200 characters; the name canary never appears in the response', async () => {
  const { admin, call } = setup({ adminOptions: { rpc: nextOrg(ORG), failUpsert: true } });
  const out = await call();
  assert.equal(out.status, 500);
  assert.equal(JSON.stringify(out.body).includes(CANARY), false);
  const finish = admin.calls.rpcs.find(r => r.name === 'benchmark_finish');
  assert.match(finish.args.p_error, /^snapshot write failed:/);
  assert.ok(finish.args.p_error.length <= 200);
  assert.ok(!admin.calls.tables.includes('candidate_names'));
});

test('a named organization is leased by id, and a held lease is skipped', async () => {
  const { admin, call, db } = setup();
  const ok = await call({ body: { organization_id: ORG } });
  assert.equal(ok.body.organization_id, ORG);
  assert.ok(!admin.calls.rpcs.some(r => r.name === 'benchmark_next_org'));
  db.benchmark_runs = [{ organization_id: ORG, lease_until: new Date(Date.now() + 600000).toISOString() }];
  assert.deepEqual((await call({ body: { organization_id: ORG } })).body, { skipped: 'unavailable' });
  assert.equal((await call({ body: { organization_id: 'not-a-uuid' } })).status, 400);
});
