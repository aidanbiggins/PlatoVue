// Control-flow and privacy tests for api/mcp.mjs (the PlatoVue MCP server)
// and api/mcp-build.mjs (the pack builder) against a fake Supabase client, a
// fake app bundle and a locally generated ES256 key: no network.
// Run with: node --test scripts/test-mcp-server-function.js
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ORG_A = '10000000-0000-0000-0000-00000000000a';
const ORG_B = '10000000-0000-0000-0000-00000000000b';
const USER = '20000000-0000-0000-0000-000000000001';
const SUPABASE_URL = 'https://proj.supabase.co';
const CANARY = 'Zelda Fixture-Private';

const env = {
  SUPABASE_URL,
  REACT_APP_SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  GH_CRON_SECRET: 'cron-secret-for-tests',
  MCP_SERVER_URL: 'https://app.platovue.com/api/mcp',
  APP_ORIGIN: 'https://app.platovue.com',
};

let jose;
let keys;
let serverModule;
let buildModule;
let authModule;

before(async () => {
  jose = await import('jose');
  const pair = await jose.generateKeyPair('ES256');
  const publicJwk = await jose.exportJWK(pair.publicKey);
  publicJwk.kid = 'test-key';
  publicJwk.alg = 'ES256';
  keys = { privateKey: pair.privateKey, jwks: jose.createLocalJWKSet({ keys: [publicJwk] }) };
  serverModule = await import(path.resolve(__dirname, '../api/mcp.mjs'));
  buildModule = await import(path.resolve(__dirname, '../api/mcp-build.mjs'));
  authModule = await import(path.resolve(__dirname, '../server/mcpAuth.mjs'));
});

async function token(claims = {}) {
  return new jose.SignJWT({ role: 'authenticated', client_id: 'claude-ai', ...claims })
    .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
    .setIssuer(`${SUPABASE_URL}/auth/v1`)
    .setSubject(USER)
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(keys.privateKey);
}

const samplePack = () => ({
  meta: { generated_at: '2026-10-08T03:00:00.000Z', org_id: ORG_A, org_name: 'Acme', filter_context: { recruiter_ids: [], date_range_start: '2026-07-10', date_range_end: '2026-10-08', date_range_preset: '90', functions: [], business_units: [], regions: [] } },
  control_tower: { kpis: { median_ttf: 41, offer_count: 12, accept_rate: 0.75 } },
  velocity: { hires_by_month: [{ month: '2026-09', hires: 3 }] },
  risks: { top_risks: [{ title: 'Stalled roles', candidate_id: 'should-not-leak', detail: 'x' }] },
  forecast: {}, bottlenecks: {}, capacity: {}, sources: {}, recruiter_performance: { rows: [{ label: 'Recruiter 1', email: 'leak@example.com' }] }, hiring_manager_ownership: {}, actions: { available: false }, explain: {}, glossary: { ttf: 'days from opened to hire' },
});

/** A supabase-js-shaped fake: rpc() and from().select().eq().maybeSingle()/in(). */
function fakeSupabase(db, options = {}) {
  const calls = { rpcs: [], upserts: [] };
  const client = {
    calls,
    async rpc(name, args) {
      calls.rpcs.push({ name, args });
      if (name === 'mcp_user_organizations') return { data: db.orgs.map(o => ({ organization_id: o.id, name: o.name, role: 'admin' })), error: null };
      if (name === 'mcp_record_call') return { data: options.rateLimited ? 'rate_limited' : (db.orgs.some(o => o.id === args.p_org) ? 'ok' : 'denied'), error: null };
      if (name === 'mcp_record_outcome' || name === 'mcp_pack_request') return { data: null, error: null };
      if (name === 'benchmark_cohort') return { data: { metric_key: args.p_metric, period: args.p_period, organizations: 2, median: null, suppressed: true, reason: 'too_few_organizations' }, error: null };
      if (name === 'mcp_pack_next_org') { const next = db.queue.shift() || null; return { data: next, error: null }; }
      if (name === 'mcp_pack_finish') { calls.finished = (calls.finished || []).concat([args]); return { data: null, error: null }; }
      if (name === 'mcp_snapshot_needs_build') return { data: options.snapshotCurrent ? false : true, error: null };
      return { data: null, error: { message: `unknown rpc ${name}` } };
    },
    from(table) {
      const state = { filters: [] };
      const rows = () => {
        let out = [...(db[table] || [])];
        for (const [kind, col, val] of state.filters) {
          if (kind === 'eq') out = out.filter(r => r[col] === val);
          if (kind === 'in') out = out.filter(r => val.includes(r[col]));
        }
        return out;
      };
      const q = {
        select() { return q; },
        eq(col, val) { state.filters.push(['eq', col, val]); return q; },
        in(col, val) { state.filters.push(['in', col, val]); return q; },
        order() { return q; },
        maybeSingle: async () => ({ data: rows()[0] || null, error: null }),
        then(resolve) { return resolve({ data: rows(), error: null }); },
        upsert: async (list, opts) => { calls.upserts.push({ table, list, opts }); (db[table] ||= []).push(...list); return { error: null }; },
      };
      return q;
    },
  };
  return client;
}

const fakeBundle = {
  PACK_SCOPES: ['last_90d', 'last_365d'],
  // ask refuses a bundle without these (server/mcpTools.mjs ASK_BUNDLE_FUNCTIONS).
  withMemberAccess: (pack) => pack,
  isBlueprintQuestion: () => false,
  parseAskScope: () => null,
  isOutreachQuestion: () => false,
  BUILDER_VERSION: 'test/1',
  deepLinkHref: (spec, origin) => `${origin}/${spec.tab}?${new URLSearchParams(spec.params || {})}`,
  answerFromPack: (question, pack, asOf) => ({
    answer_markdown: `Asked "${question}" as of ${asOf.toISOString()}; hires ${pack.velocity.hires_by_month[0].hires}`,
    citations: [{ key_path: 'velocity.hires_by_month', value: 3 }],
    deep_links: [{ label: 'Velocity', tab: 'velocity', params: {} }],
    suggested_questions: ['What is on fire?'],
    confidence: 'high',
  }),
  loadOrgRows: async (_client, options) => ({
    purposeSeen: options?.purpose,
    raw: { requisitions: [{ req_id: 'r1', comp_band_min: 100000 }], candidates: [{ candidate_id: 'c1', offer_base_salary: 150000 }], events: [], users: [] },
    config: { dataWindowDays: 395 },
    window: { days: 395, cutoff: '2025-09-08T00:00:00.000Z' },
    counts: { requisitions: 1, candidates: 0, events: 0, users: 0 },
  }),
  // The real splitPay (src/shared/payRows.ts) is proved in payRows.test.ts; this fake lifts the same keys.
  splitPay: (raw) => {
    const lines = [];
    for (const r of raw.requisitions) { if (r.comp_band_min != null) lines.push({ kind: 'band', req_id: r.req_id, min: r.comp_band_min }); delete r.comp_band_min; }
    for (const c of raw.candidates) { if (c.offer_base_salary != null) lines.push({ kind: 'offer', candidate_id: c.candidate_id, base_salary: c.offer_base_salary }); delete c.offer_base_salary; }
    return lines;
  },
  withTimezone: (tz, fn) => fn(),
  buildAssistantPack: ({ raw, scope, now }) => ({ packSawPay: JSON.stringify(raw).includes('100000') || JSON.stringify(raw).includes('150000'), pack: { ...samplePack(), meta: { ...samplePack().meta, generated_at: now.toISOString(), scope } }, violations: [], bytes: 100 }),
  prepareOrgRows: (raw, storedConfig) => ({ ...raw, config: { stageMapping: {}, ...(storedConfig || {}) } }),
  serializeSnapshot: (prepared, { asOf, builtAt, builderVersion, timezone, pay }) => ({
    payLines: pay,
    sawPayInRows: JSON.stringify(prepared).includes('100000') || JSON.stringify(prepared).includes('150000'),
    head: { snapshot_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', as_of: asOf.toISOString(), built_at: (builtAt || asOf).toISOString(), builder_version: builderVersion, timezone, tables: { requisitions: { chunks: 1, rows: prepared.requisitions.length, bytes: 10 } } },
    chunks: [{ table_name: 'requisitions', chunk_no: 0, payload: 'H4sI', rows: prepared.requisitions.length, bytes: 10 }],
  }),
  writeSnapshot: async (client, organizationId, serialized) => { (client.calls.snapshots ||= []).push({ organizationId, serialized }); },
};

function rpcBody(method, params, id = 1) {
  return JSON.stringify({ jsonrpc: '2.0', id, method, params });
}

function post(body, headers = {}) {
  return new Request('https://app.platovue.com/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body,
  });
}

/** Read the single JSON-RPC result out of a JSON or SSE response. */
async function result(response) {
  const text = await response.text();
  const line = text.split('\n').find(l => l.startsWith('data: ')) || text;
  return JSON.parse(line.replace(/^data: /, ''));
}

function makeServer(db, options = {}) {
  const supabase = fakeSupabase(db, options);
  const handler = serverModule.createHandler({
    env: { ...env, ...(options.env || {}) },
    jwks: keys.jwks,
    createClient: async () => supabase,
    loadBundle: async () => fakeBundle,
    log: () => {},
    fetch: options.fetch,
  });
  return { handler, supabase };
}

const dbWithPack = () => ({
  orgs: [{ id: ORG_A, name: 'Acme' }],
  mcp_pack_cache: [{ organization_id: ORG_A, scope_key: 'last_90d', pack: samplePack(), as_of: '2026-10-08T03:00:00.000Z', built_at: '2026-10-08T03:00:05.000Z', timezone: 'UTC', data_window_days: 395 }],
  benchmark_snapshots: [{ organization_id: ORG_A, metric_key: 'ttf_days', period: 'trailing_90d', value: 41.5, sample_size: 7, computed_at: '2026-10-08T02:20:00Z' }],
});

test('no token: 401 with the protected-resource pointer', async () => {
  const { handler } = makeServer(dbWithPack());
  const response = await handler(post(rpcBody('initialize', {})));
  assert.equal(response.status, 401);
  const header = response.headers.get('www-authenticate');
  assert.match(header, /^Bearer /);
  assert.match(header, /resource_metadata="https:\/\/app\.platovue\.com\/api\/mcp\/oauth-protected-resource"/);
});

test('metadata document names the resource exactly and Supabase as the authorization server', () => {
  const doc = authModule.protectedResourceMetadata(env);
  assert.equal(doc.resource, 'https://app.platovue.com/api/mcp');
  assert.deepEqual(doc.authorization_servers, [`${SUPABASE_URL}/auth/v1`]);
  assert.ok(doc.scopes_supported.includes('openid'));
});

test('a token signed by another key, an expired token, and the anon role are all refused', async () => {
  const { handler } = makeServer(dbWithPack());
  const other = await jose.generateKeyPair('ES256');
  const forged = await new jose.SignJWT({ role: 'authenticated' }).setProtectedHeader({ alg: 'ES256', kid: 'test-key' }).setIssuer(`${SUPABASE_URL}/auth/v1`).setSubject(USER).setExpirationTime('1h').sign(other.privateKey);
  assert.equal((await handler(post(rpcBody('initialize', {}), { authorization: `Bearer ${forged}` }))).status, 401);
  const expired = await new jose.SignJWT({ role: 'authenticated' }).setProtectedHeader({ alg: 'ES256', kid: 'test-key' }).setIssuer(`${SUPABASE_URL}/auth/v1`).setSubject(USER).setIssuedAt(Math.floor(Date.now() / 1000) - 7200).setExpirationTime(Math.floor(Date.now() / 1000) - 3600).sign(keys.privateKey);
  assert.equal((await handler(post(rpcBody('initialize', {}), { authorization: `Bearer ${expired}` }))).status, 401);
  const anon = await token({ role: 'anon' });
  assert.equal((await handler(post(rpcBody('initialize', {}), { authorization: `Bearer ${anon}` }))).status, 401);
  const service = await token({ role: 'service_role' });
  assert.equal((await handler(post(rpcBody('initialize', {}), { authorization: `Bearer ${service}` }))).status, 401);
});

test('GET and DELETE are 405 (stateless), the kill switch is 503', async () => {
  const { handler } = makeServer(dbWithPack());
  assert.equal((await handler(new Request('https://app.platovue.com/api/mcp', { method: 'GET' }))).status, 405);
  assert.equal((await handler(new Request('https://app.platovue.com/api/mcp', { method: 'DELETE' }))).status, 405);
  const off = makeServer(dbWithPack(), { env: { MCP_DISABLED: '1' } });
  assert.equal((await off.handler(post(rpcBody('initialize', {})))).status, 503);
});

test('a signed-in user lists the twenty tools', async () => {
  const { handler } = makeServer(dbWithPack());
  const response = await handler(post(rpcBody('tools/list', {}), { authorization: `Bearer ${await token()}` }));
  assert.equal(response.status, 200);
  const body = await result(response);
  const names = body.result.tools.map(t => t.name).sort();
  // Read tools can run without asking; the three that write must not look read-only.
  const writes = body.result.tools.filter(t => t.annotations?.readOnlyHint !== true).map(t => t.name).sort();
  assert.deepEqual(writes, ['create_leader_link', 'delete_view', 'save_view']);
  assert.equal(body.result.tools.find(t => t.name === 'create_leader_link').annotations.openWorldHint, true);
  // A client that fills in schema defaults must not send these beside a view's dates.
  for (const t of body.result.tools) for (const key of ['period', 'weeks']) assert.ok(!('default' in (t.inputSchema.properties?.[key] ?? {})), `${t.name}.${key}`);
  assert.deepEqual(names, ['ask', 'create_leader_link', 'delete_view', 'get_actions', 'get_benchmarks', 'get_blueprint', 'get_conversion', 'get_dispositions', 'get_funnel_weekly', 'get_offers', 'get_outreach', 'get_overview', 'get_people', 'get_pipeline', 'get_reqs', 'get_source_performance', 'glossary', 'list_organizations', 'list_views', 'save_view']);
});

test('get_overview returns the cached sections, writes an audit row and never leaks forbidden keys', async () => {
  const { handler, supabase } = makeServer(dbWithPack());
  const response = await handler(post(rpcBody('tools/call', { name: 'get_overview', arguments: {} }), { authorization: `Bearer ${await token()}` }));
  const body = await result(response);
  assert.equal(body.result.isError, false);
  const payload = JSON.parse(body.result.content[0].text);
  assert.equal(payload.organization, 'Acme');
  assert.equal(payload.as_of, '2026-10-08T03:00:00.000Z');
  assert.equal(payload.sections.control_tower.kpis.median_ttf, 41);
  assert.equal(payload.sections.risks.top_risks[0].candidate_id, undefined, 'candidate_id must be scrubbed');
  assert.ok(!body.result.content[0].text.includes('should-not-leak'));
  assert.match(payload.deep_links[0].href, /^https:\/\/app\.platovue\.com\/control-tower\?/);
  const audit = supabase.calls.rpcs.find(r => r.name === 'mcp_record_call');
  assert.equal(audit.args.p_org, ORG_A);
  assert.equal(audit.args.p_tool, 'get_overview');
  assert.equal(audit.args.p_client_id, 'claude-ai');
  assert.equal(audit.args.p_as_of, '2026-10-08T03:00:00.000Z');
});

test('get_people drops the email key the scrub guards against', async () => {
  const { handler } = makeServer(dbWithPack());
  const response = await handler(post(rpcBody('tools/call', { name: 'get_people', arguments: { period: 'last_90d' } }), { authorization: `Bearer ${await token()}` }));
  const body = await result(response);
  assert.ok(!body.result.content[0].text.includes('leak@example.com'));
  assert.ok(body.result.content[0].text.includes('Recruiter 1'));
});

test('no cached pack: the tool asks for a build, records no_pack and says so', async () => {
  const db = dbWithPack();
  db.mcp_pack_cache = [];
  let nudged = null;
  const { handler, supabase } = makeServer(db, {
    env: { MCP_BUILD_URL: 'https://app.platovue.com/api/mcp-build' },
    fetch: async (url, init) => { nudged = { url, secret: init.headers['x-gh-cron-secret'], body: JSON.parse(init.body) }; return new Response('{}'); },
  });
  const response = await handler(post(rpcBody('tools/call', { name: 'ask', arguments: { question: 'hires last month' } }), { authorization: `Bearer ${await token()}` }));
  const body = await result(response);
  assert.equal(body.result.isError, true);
  assert.match(body.result.content[0].text, /preparing/);
  assert.ok(supabase.calls.rpcs.some(r => r.name === 'mcp_pack_request' && r.args.p_org === ORG_A));
  assert.ok(supabase.calls.rpcs.some(r => r.name === 'mcp_record_outcome' && r.args.p_status === 'no_pack'));
  assert.ok(!supabase.calls.rpcs.some(r => r.name === 'mcp_record_call'));
  assert.equal(nudged.body.organization_id, ORG_A);
  assert.equal(nudged.secret, env.GH_CRON_SECRET);
});

test('ask answers with the pack clock and translates deep links to app URLs', async () => {
  const { handler } = makeServer(dbWithPack());
  const response = await handler(post(rpcBody('tools/call', { name: 'ask', arguments: { question: 'hires last month' } }), { authorization: `Bearer ${await token()}` }));
  const payload = JSON.parse((await result(response)).result.content[0].text);
  assert.match(payload.answer_markdown, /as of 2026-10-08T03:00:00.000Z/);
  assert.equal(payload.deep_links[0].href, 'https://app.platovue.com/velocity?');
  assert.equal(payload.confidence, 'high');
});

test('rate limited: the call is refused with the limit', async () => {
  const { handler } = makeServer(dbWithPack(), { rateLimited: true });
  const response = await handler(post(rpcBody('tools/call', { name: 'get_overview', arguments: {} }), { authorization: `Bearer ${await token()}` }));
  const body = await result(response);
  assert.equal(body.result.isError, true);
  assert.match(body.result.content[0].text, /120/);
});

test('an organization the account does not belong to is refused by name and recorded as denied by id', async () => {
  const { handler, supabase } = makeServer(dbWithPack());
  const byName = await result(await handler(post(rpcBody('tools/call', { name: 'get_overview', arguments: { organization: 'Hooli' } }), { authorization: `Bearer ${await token()}` })));
  assert.equal(byName.result.isError, true);
  assert.match(byName.result.content[0].text, /No organization named/);
  await handler(post(rpcBody('tools/call', { name: 'get_overview', arguments: { organization: ORG_B } }), { authorization: `Bearer ${await token()}` }));
  assert.ok(supabase.calls.rpcs.some(r => r.name === 'mcp_record_outcome' && r.args.p_status === 'denied' && r.args.p_org === ORG_B));
  assert.ok(!supabase.calls.rpcs.some(r => r.name === 'mcp_record_call' && r.args.p_org === ORG_B));
});

test('two organizations and none named: the tool lists them instead of guessing', async () => {
  const db = dbWithPack();
  db.orgs.push({ id: ORG_B, name: 'Hooli' });
  const { handler } = makeServer(db);
  const body = await result(await handler(post(rpcBody('tools/call', { name: 'get_overview', arguments: {} }), { authorization: `Bearer ${await token()}` })));
  assert.equal(body.result.isError, true);
  assert.match(body.result.content[0].text, /Acme/);
  assert.match(body.result.content[0].text, /Hooli/);
});

test('get_benchmarks returns own rows and the suppressed cohort with its reason', async () => {
  const { handler } = makeServer(dbWithPack());
  const payload = JSON.parse((await result(await handler(post(rpcBody('tools/call', { name: 'get_benchmarks', arguments: {} }), { authorization: `Bearer ${await token()}` })))).result.content[0].text);
  const ttf = payload.metrics.find(m => m.metric_key === 'ttf_days');
  assert.equal(ttf.organization.value, 41.5);
  assert.equal(ttf.cohort.suppressed, true);
  assert.equal(ttf.cohort.reason, 'too_few_organizations');
  const accept = payload.metrics.find(m => m.metric_key === 'offer_accept_rate');
  assert.equal(accept.organization.value, null);
});

test('list_organizations shows pack freshness per organization', async () => {
  const { handler } = makeServer(dbWithPack());
  const payload = JSON.parse((await result(await handler(post(rpcBody('tools/call', { name: 'list_organizations', arguments: {} }), { authorization: `Bearer ${await token()}` })))).result.content[0].text);
  assert.equal(payload.organizations[0].name, 'Acme');
  assert.equal(payload.organizations[0].packs[0].period, 'last_90d');
});

// ---- the builder ---------------------------------------------------------

function buildRequest(body, secret = env.GH_CRON_SECRET) {
  return new Request('https://app.platovue.com/api/mcp-build', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(secret ? { 'x-gh-cron-secret': secret } : {}) },
    body: JSON.stringify(body),
  });
}

test('builder refuses calls without the cron secret and when disabled', async () => {
  const db = { orgs: [], queue: [], organizations: [] };
  const handler = buildModule.createHandler({ env, createClient: async () => fakeSupabase(db), loadBundle: async () => fakeBundle, log: () => {} });
  assert.equal((await handler(buildRequest({}, null))).status, 401);
  assert.equal((await handler(buildRequest({}, 'wrong'))).status, 401);
  const off = buildModule.createHandler({ env: { ...env, MCP_DISABLED: '1' }, createClient: async () => fakeSupabase(db), loadBundle: async () => fakeBundle, log: () => {} });
  assert.equal((await off(buildRequest({}))).status, 503);
});

test('builder leases, builds both periods, writes them with as_of and releases the lease', async () => {
  const db = { orgs: [], queue: [ORG_A], organizations: [{ id: ORG_A, name: 'Acme', deleted_at: null }] };
  const supabase = fakeSupabase(db);
  const now = new Date('2026-10-08T04:05:00.000Z');
  const handler = buildModule.createHandler({ env, createClient: async () => supabase, loadBundle: async () => fakeBundle, log: () => {}, now: () => now });
  const response = await handler(buildRequest({ organization_id: ORG_A }));
  const body = await response.json();
  assert.deepEqual(body.built, [{ organization_id: ORG_A, ok: true }]);
  assert.ok(supabase.calls.rpcs.some(r => r.name === 'mcp_pack_request' && r.args.p_org === ORG_A));
  const upsert = supabase.calls.upserts[0];
  assert.equal(upsert.table, 'mcp_pack_cache');
  assert.equal(upsert.opts.onConflict, 'organization_id,scope_key');
  assert.deepEqual(upsert.list.map(r => r.scope_key), ['last_90d', 'last_365d']);
  assert.equal(upsert.list[0].as_of, now.toISOString());
  assert.equal(upsert.list[0].data_window_days, 395);
  assert.equal(upsert.list[0].timezone, 'UTC');
  assert.deepEqual(supabase.calls.finished, [{ p_org: ORG_A, p_error: null }]);
  // The row snapshot (113): asked for, prepared from the same rows, written with the pack clock and the org timezone.
  assert.ok(supabase.calls.rpcs.some(r => r.name === 'mcp_snapshot_needs_build' && r.args.p_org === ORG_A));
  assert.equal(supabase.calls.snapshots.length, 1);
  assert.equal(supabase.calls.snapshots[0].organizationId, ORG_A);
  assert.equal(supabase.calls.snapshots[0].serialized.head.as_of, now.toISOString());
  assert.equal(supabase.calls.snapshots[0].serialized.head.timezone, 'UTC');
  assert.equal(supabase.calls.snapshots[0].serialized.head.builder_version, 'test/1');
  // Pay (owner decision 2026-10-18): read with the connector projection, lifted off the rows before the packs and the
  // snapshot's other streams see them, and written as the snapshot's own pay stream.
  const written = supabase.calls.snapshots[0].serialized;
  assert.deepEqual(written.payLines, [{ kind: 'band', req_id: 'r1', min: 100000 }, { kind: 'offer', candidate_id: 'c1', base_salary: 150000 }]);
  assert.equal(written.sawPayInRows, false, 'the snapshot rows carry no pay');
  assert.ok(supabase.calls.upserts[0].list.every(r => !JSON.stringify(r.pack).includes('150000')), 'no pack carries pay');
});

test('builder asks for the connector projection, and no pack is built from rows that still hold pay', async () => {
  let purpose = null; let sawPay = null;
  const spy = { ...fakeBundle,
    loadOrgRows: async (client, options) => { purpose = options.purpose; return fakeBundle.loadOrgRows(client, options); },
    buildAssistantPack: (input) => { sawPay = JSON.stringify(input.raw).includes('100000') || JSON.stringify(input.raw).includes('150000'); return fakeBundle.buildAssistantPack(input); } };
  const db = { orgs: [], queue: [ORG_A], organizations: [{ id: ORG_A, name: 'Acme', deleted_at: null }] };
  const handler = buildModule.createHandler({ env, createClient: async () => fakeSupabase(db), loadBundle: async () => spy, log: () => {} });
  const body = await (await handler(buildRequest({ organization_id: ORG_A }))).json();
  assert.equal(body.built[0].ok, true);
  assert.equal(purpose, 'connector');
  assert.equal(sawPay, false);
});

test('builder skips the snapshot when it is current, and uses the org timezone when one is configured', async () => {
  const db = { orgs: [], queue: [ORG_A], organizations: [{ id: ORG_A, name: 'Acme', deleted_at: null }] };
  const current = fakeSupabase(db, { snapshotCurrent: true });
  const handler = buildModule.createHandler({ env, createClient: async () => current, loadBundle: async () => fakeBundle, log: () => {} });
  const body = await (await handler(buildRequest({}))).json();
  assert.equal(body.built[0].ok, true);
  assert.equal(current.calls.snapshots, undefined, 'no snapshot written when current');
  assert.equal(current.calls.upserts.length, 1, 'the packs are still refreshed');

  const zoned = fakeSupabase({ orgs: [], queue: [ORG_A], organizations: [{ id: ORG_A, name: 'Acme', deleted_at: null }] });
  const tzBundle = { ...fakeBundle, loadOrgRows: async () => ({ ...(await fakeBundle.loadOrgRows()), config: { dataWindowDays: 395, timezone: 'America/Los_Angeles' } }) };
  const zonedHandler = buildModule.createHandler({ env, createClient: async () => zoned, loadBundle: async () => tzBundle, log: () => {} });
  await zonedHandler(buildRequest({}));
  assert.equal(zoned.calls.snapshots[0].serialized.head.timezone, 'America/Los_Angeles');
});

test('builder: a snapshot write failure fails the organization and records the error, after the packs were written', async () => {
  const db = { orgs: [], queue: [ORG_A], organizations: [{ id: ORG_A, name: 'Acme', deleted_at: null }] };
  const supabase = fakeSupabase(db);
  const failing = { ...fakeBundle, writeSnapshot: async () => { throw new Error(`snapshot write requisitions/0: disk full ${CANARY}`); } };
  const handler = buildModule.createHandler({ env, createClient: async () => supabase, loadBundle: async () => failing, log: () => {} });
  const body = await (await handler(buildRequest({}))).json();
  assert.equal(body.built[0].ok, false);
  assert.match(body.built[0].error, /snapshot write/);
  assert.equal(supabase.calls.upserts.length, 1);
  assert.match(supabase.calls.finished[0].p_error, /snapshot write/);
});

test('builder never writes a pack that fails the PII gate and records the error on the lease', async () => {
  const db = { orgs: [], queue: [ORG_A], organizations: [{ id: ORG_A, name: 'Acme', deleted_at: null }] };
  const supabase = fakeSupabase(db);
  const leaky = { ...fakeBundle, buildAssistantPack: () => ({ pack: { meta: {}, leak: CANARY }, violations: ['Possible name'], bytes: 10 }) };
  const handler = buildModule.createHandler({ env, createClient: async () => supabase, loadBundle: async () => leaky, log: () => {} });
  const body = await (await handler(buildRequest({}))).json();
  assert.equal(body.built[0].ok, false);
  assert.match(body.built[0].error, /pii_gate/);
  assert.equal(supabase.calls.upserts.length, 0);
  assert.match(supabase.calls.finished[0].p_error, /pii_gate/);
  assert.ok(!JSON.stringify(body).includes(CANARY));
});
