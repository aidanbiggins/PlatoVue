// Control-flow tests for supabase/functions/benchmark-snapshot against a fake
// Supabase client: no network, no real database. The math is proven in
// src/shared/__tests__/benchmarkMetrics.parity.test.ts; the compiled bundle the
// function imports is checked here for freshness and a clean empty run.
// Run with: node --test scripts/test-benchmark-snapshot-function.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const ORG = '10000000-0000-0000-0000-000000000001';
const OTHER_ORG = '10000000-0000-0000-0000-000000000002';
const SUPER = '20000000-0000-0000-0000-000000000001';
const MEMBER = '20000000-0000-0000-0000-000000000002';
const SECRET = 'cron-secret-for-tests';
const CANARY = 'Zelda Fixture-Private';

const MEASURES = ['ttf_days', 'offer_accept_rate', 'days_to_first_screen', 'scorecard_latency_hours'].flatMap(metric_key =>
  ['trailing_90d', 'trailing_365d'].map(period => ({ metric_key, period, value: metric_key === 'ttf_days' ? 41.5 : null, sample_size: metric_key === 'ttf_days' ? 7 : 0 })));

// A fake admin client over in-memory tables.
function fakeAdmin(db, options = {}) {
  const calls = { upserts: [], rpcs: [], tables: [] };
  function builder(table) {
    calls.tables.push(table);
    const state = { table, filters: [], op: 'select', rows: null, opts: null, limit: null, order: null };
    const run = () => {
      if (state.op === 'upsert') {
        calls.upserts.push({ table, rows: state.rows, opts: state.opts });
        if (options.failUpsert) return { data: null, error: { message: `write boom ${CANARY}` } };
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
      if (state.single) return { data: rows[0] ?? null, error: null };
      return { data: rows, error: null };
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
    auth: { getUser: async jwt => (jwt === 'super-jwt' ? { data: { user: { id: SUPER } }, error: null } : jwt === 'member-jwt' ? { data: { user: { id: MEMBER } }, error: null } : { data: null, error: { message: 'bad jwt' } }) },
    rpc: async (name, args) => {
      calls.rpcs.push({ name, args });
      if (options.rpc?.[name]) return options.rpc[name](args);
      return { data: null, error: null };
    },
  };
}

// A stand-in for the bundle's loadOrgRows: the organization's rows from the fake
// client, with no window rules. The real loader is proven in
// src/shared/__tests__/orgRowsLoader.test.ts; these tests are about the function.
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

function runtime(admin, env = {}, compute = () => MEASURES) {
  let handler;
  const seen = { raw: null, config: null, loadOptions: null };
  const modules = new Map();
  const load = filename => {
    if (modules.has(filename)) return modules.get(filename);
    const exports = {};
    modules.set(filename, exports);
    const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
    vm.runInNewContext(compiled, {
      exports, console: { log() {}, error() {} }, URL, Request, Response, Headers, AbortController, setTimeout, clearTimeout, fetch: async () => { throw new Error('no network'); },
      Deno: { env: { get: key => env[key] } },
      require: specifier => {
        if (specifier.includes('deno.land')) return { serve: callback => { handler = callback; } };
        if (specifier.includes('esm.sh')) return { createClient: () => admin };
        if (specifier.endsWith('/cors.ts')) return { buildCorsHeaders: () => ({ allowed: true, headers: {} }) };
        if (specifier.endsWith('metrics.bundle.mjs')) return fakeBundle(seen, compute);
        if (specifier.endsWith('/delegatedToken.ts')) return { isDelegatedToken: jwt => { try { return !!JSON.parse(Buffer.from(String(jwt || '').replace(/^Bearer\s+/i, '').split('.')[1], 'base64url').toString()).client_id; } catch { return false; } } };
        throw new Error(`unexpected import ${specifier}`);
      },
    }, { filename });
    return exports;
  };
  load(path.join(root, 'supabase/functions/benchmark-snapshot/index.ts'));
  return { call: (init = {}) => handler(new Request('https://example.test/benchmark-snapshot', { method: 'POST', ...init })), seen };
}

const cron = (body = { scheduled: true }) => ({ headers: { 'x-gh-cron-secret': SECRET, 'content-type': 'application/json' }, body: JSON.stringify(body) });
const baseDb = () => ({
  super_admins: [{ user_id: SUPER }],
  organizations: [{ id: ORG, deleted_at: null }],
  organization_settings: [{ organization_id: ORG, config: { stageMapping: { mappings: [] } } }],
  requisitions: [{ organization_id: ORG, req_id: 'r1', status: 'Open', req_title: 'Secret Title' }, { organization_id: ORG, req_id: 'r2', status: 'Closed' }],
  candidates: [{ organization_id: ORG, candidate_id: 'c1', req_id: 'r1' }, { organization_id: ORG, candidate_id: 'c2', req_id: 'r2' }, { organization_id: OTHER_ORG, candidate_id: 'cx', req_id: 'rx' }],
  events: [{ organization_id: ORG, event_id: 'e1', req_id: 'r1', candidate_id: 'c1' }],
  users: [{ organization_id: ORG, user_id: 'u1' }],
  benchmark_snapshots: [],
  benchmark_runs: [],
  candidate_names: [{ organization_id: ORG, candidate_id: 'c1', full_name: CANARY }],
});
const env = (extra = {}) => ({ GH_CRON_SECRET: SECRET, SUPABASE_URL: 'https://x.test', SUPABASE_SERVICE_ROLE_KEY: 'svc', ...extra });
const nextOrg = id => ({ benchmark_next_org: async () => ({ data: id, error: null }) });

test('refuses a call with no credential, a wrong secret, and a signed-in member who is not a super admin', async () => {
  const admin = fakeAdmin(baseDb(), { rpc: nextOrg(ORG) });
  const { call } = runtime(admin, env());
  assert.equal((await call({ body: '{}' })).status, 403);
  assert.equal((await call({ headers: { 'x-gh-cron-secret': 'nope' }, body: '{}' })).status, 403);
  assert.equal((await call({ headers: { authorization: 'Bearer member-jwt' }, body: '{}' })).status, 403);
  assert.equal((await call({ headers: { authorization: 'Bearer garbage' }, body: '{}' })).status, 403);
  assert.equal(admin.calls.rpcs.length, 0, 'nothing leased');
});

test('refuses every call when the secret is not configured', async () => {
  const admin = fakeAdmin(baseDb(), { rpc: nextOrg(ORG) });
  const { call } = runtime(admin, env({ GH_CRON_SECRET: '' }));
  assert.equal((await call({ headers: { 'x-gh-cron-secret': '' }, body: '{}' })).status, 403);
});

test('BENCHMARKS_DISABLED=1 answers skipped and leases nothing', async () => {
  const admin = fakeAdmin(baseDb(), { rpc: nextOrg(ORG) });
  const response = await runtime(admin, env({ BENCHMARKS_DISABLED: '1' })).call(cron());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { skipped: 'disabled' });
  assert.equal(admin.calls.rpcs.length, 0);
});

test('nothing due: skipped, no lease finished, no rows written', async () => {
  const admin = fakeAdmin(baseDb(), { rpc: nextOrg(null) });
  const response = await runtime(admin, env()).call(cron());
  assert.deepEqual(await response.json(), { skipped: 'nothing_due' });
  assert.deepEqual(admin.calls.rpcs.map(r => r.name), ['benchmark_next_org']);
  assert.equal(admin.calls.upserts.length, 0);
});

test('a run reads only that organization, writes aggregate rows for today, and finishes the lease clean', async () => {
  const db = baseDb();
  const admin = fakeAdmin(db, { rpc: nextOrg(ORG) });
  const rt = runtime(admin, env());
  const response = await rt.call(cron());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, organization_id: ORG });
  // The shared loader was asked for this organization, for the benchmark purpose, under its own data window and the run's deadline.
  assert.equal(rt.seen.loadOptions.organizationId, ORG);
  assert.equal(rt.seen.loadOptions.purpose, 'benchmark');
  assert.equal(rt.seen.loadOptions.windowDays, undefined);
  assert.ok(rt.seen.loadOptions.signal instanceof AbortSignal);
  // The compute step saw this organization's rows only.
  assert.deepEqual([...rt.seen.raw.candidates.map(c => c.candidate_id)].sort().join(), 'c1,c2');
  assert.equal(rt.seen.raw.requisitions.length, 2);
  assert.equal(JSON.stringify(rt.seen.config), JSON.stringify({ stageMapping: { mappings: [] } }));
  // Eight aggregate rows, upserted on the table's key, today's date, nothing identifying.
  assert.equal(admin.calls.upserts.length, 1);
  const { table, rows, opts } = admin.calls.upserts[0];
  assert.equal(table, 'benchmark_snapshots');
  assert.equal(opts.onConflict, 'organization_id,metric_key,period,computed_on');
  assert.equal(rows.length, 8);
  const today = new Date().toISOString().slice(0, 10);
  for (const row of rows) {
    assert.deepEqual(Object.keys(row).sort(), ['computed_at', 'computed_on', 'metric_key', 'organization_id', 'period', 'sample_size', 'value']);
    assert.equal(row.organization_id, ORG);
    assert.equal(row.computed_on, today);
    assert.ok(row.value === null || typeof row.value === 'number');
  }
  assert.ok(rows.some(r => r.metric_key === 'ttf_days' && r.value === 41.5 && r.sample_size === 7));
  assert.ok(rows.some(r => r.metric_key === 'offer_accept_rate' && r.value === null && r.sample_size === 0), 'a null value keeps its true sample size');
  // The lease is finished with no error.
  const finish = admin.calls.rpcs.find(r => r.name === 'benchmark_finish');
  assert.equal(JSON.stringify(finish.args), JSON.stringify({ p_org: ORG, p_error: null }));
  // Names are never read, and nothing about roles is written.
  assert.ok(!admin.calls.tables.includes('candidate_names'));
  assert.ok(!JSON.stringify(rows).includes('Secret Title'));
});

test('a rerun the same day updates the same rows instead of adding more', async () => {
  const db = baseDb();
  const admin = fakeAdmin(db, { rpc: nextOrg(ORG) });
  const rt = runtime(admin, env());
  await rt.call(cron());
  await rt.call(cron());
  assert.equal(db.benchmark_snapshots.length, 8);
});

test('an error finishes the lease with the message, answers a fixed 500, and writes no rows', async () => {
  const db = baseDb();
  const admin = fakeAdmin(db, { rpc: nextOrg(ORG) });
  const rt = runtime(admin, env(), () => { throw new Error('metric blew up'); });
  const response = await rt.call(cron());
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: 'benchmark_failed' });
  const finish = admin.calls.rpcs.find(r => r.name === 'benchmark_finish');
  assert.equal(finish.args.p_org, ORG);
  assert.equal(finish.args.p_error, 'metric blew up');
  assert.equal(db.benchmark_snapshots.length, 0);
});

test('a failed write finishes the lease with a bounded message that carries no row contents', async () => {
  const admin = fakeAdmin(baseDb(), { rpc: nextOrg(ORG), failUpsert: true });
  const response = await runtime(admin, env()).call(cron());
  assert.equal(response.status, 500);
  assert.equal(JSON.stringify(await response.json()).includes(CANARY), false);
  const finish = admin.calls.rpcs.find(r => r.name === 'benchmark_finish');
  assert.match(finish.args.p_error, /^snapshot write failed:/);
  assert.ok(finish.args.p_error.length <= 200);
});

test('a super admin can run one organization now; a held lease is skipped', async () => {
  const db = baseDb();
  const admin = fakeAdmin(db);
  const rt = runtime(admin, env());
  const ok = await rt.call({ headers: { authorization: 'Bearer super-jwt' }, body: JSON.stringify({ organization_id: ORG }) });
  assert.deepEqual(await ok.json(), { ok: true, organization_id: ORG });
  assert.ok(!admin.calls.rpcs.some(r => r.name === 'benchmark_next_org'));
  assert.equal(admin.calls.rpcs.find(r => r.name === 'benchmark_finish').args.p_org, ORG);
  // A lease still running for that organization is not taken over.
  db.benchmark_runs = [{ organization_id: ORG, lease_until: new Date(Date.now() + 600000).toISOString() }];
  const held = await rt.call({ headers: { authorization: 'Bearer super-jwt' }, body: JSON.stringify({ organization_id: ORG }) });
  assert.deepEqual(await held.json(), { skipped: 'unavailable' });
  // A deleted or unknown organization is not run.
  const unknown = await rt.call({ headers: { authorization: 'Bearer super-jwt' }, body: JSON.stringify({ organization_id: OTHER_ORG }) });
  assert.deepEqual(await unknown.json(), { skipped: 'unavailable' });
  const bad = await rt.call({ headers: { authorization: 'Bearer super-jwt' }, body: JSON.stringify({ organization_id: 'not-a-uuid' }) });
  assert.equal(bad.status, 400);
});

test('the compiled bundle is current and returns null values with zero samples on an empty organization', async () => {
  execFileSync('node', [path.join(root, 'scripts/build-benchmark-bundle.js'), '--check'], { stdio: 'pipe' });
  const bundle = await import(path.join(root, 'supabase/functions/benchmark-snapshot/metrics.bundle.mjs'));
  const measures = bundle.measuresFromRawRows({ requisitions: [], candidates: [], events: [], users: [] }, null, new Date('2026-10-08T12:00:00Z'));
  assert.equal(measures.length, 8);
  for (const m of measures) { assert.equal(m.value, null); assert.equal(m.sample_size, 0); }
  assert.ok(bundle.selectFor('candidates').split(',').length > 20);
  assert.ok(!bundle.selectFor('candidates').split(',').includes('name'));
  // The server projection the loader uses: staff rows without the person.
  assert.ok(!/name|email/.test(bundle.serverSelectFor('users', 'benchmark')));
  assert.ok(!bundle.serverSelectFor('requisitions', 'benchmark').split(',').includes('req_title'));
  assert.equal(typeof bundle.loadOrgRows, 'function');
  // Measured on the organization's dates: an instant late on Nov 1 in Los Angeles is Nov 2 in UTC.
  assert.equal(bundle.orgTimezone({ timezone: 'America/Los_Angeles' }), 'America/Los_Angeles');
  assert.equal(bundle.orgTimezone(null), 'UTC');
  assert.equal(bundle.withTimezone('America/Los_Angeles', () => new Date('2026-11-02T03:00:00Z').getDate()), 1);
  assert.equal(bundle.withTimezone('UTC', () => new Date('2026-11-02T03:00:00Z').getDate()), 2);
});

test('the compiled bundle starts weeks on Monday, like the app entry and the Jest setup', async () => {
  const bundle = await import(path.join(root, 'supabase/functions/benchmark-snapshot/metrics.bundle.mjs'));
  const wednesday = new Date(2026, 9, 7, 12); // 2026-10-07, local noon
  const start = bundle.weekStartOf(wednesday);
  assert.equal(start.getDay(), 1, 'Monday');
  assert.equal(start.getDate(), 5);
});
