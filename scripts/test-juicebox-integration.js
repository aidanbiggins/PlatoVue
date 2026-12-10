// The juicebox-integration Edge Function, end to end, against a fake Juicebox
// and an in-memory database: who may start a sign-in, the PKCE round trip,
// that only the admin who started it can finish it (so approving someone
// else's sign-in link connects nothing), single-use states, tokens stored
// only encrypted, what a sync asks Juicebox for (aggregates only) and
// writes, the week ledger (every week read, quiet or capped), one sync at a
// time, refresh and re-sign-in, and disconnect. A week's rows and ledger row
// are replaced in one transaction (migration 093): a failure at any point
// leaves each week as one sync wrote it, never a mix. Older weeks with
// people still in sequences are re-read.
//
// Runs the real function file and the real shared modules (transpiled with
// TypeScript into a sandbox, the way test-report-share-privacy.js runs
// report-share). Run: node --test scripts/test-juicebox-integration.js

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { webcrypto, createHash, randomBytes } = require('node:crypto');

const root = path.resolve(__dirname, '..');
const ORG = 'org-1';
const OTHER_ORG = 'org-2';
const ADMIN_JWT = 'jwt-admin';
const ADMIN2_JWT = 'jwt-admin-2';
const OTHER_ADMIN_JWT = 'jwt-other-admin';
const MEMBER_JWT = 'jwt-member';
const CRON = 'cron-secret-value';
const APP = 'https://www.platovue.com';
const SUPABASE_URL = 'https://ref.supabase.co';

// ---- In-memory database -----------------------------------------------------

function makeDb() {
  const tables = {
    organization_members: [
      { user_id: 'u-admin', organization_id: ORG, role: 'admin' },
      { user_id: 'u-admin-2', organization_id: ORG, role: 'admin' },
      { user_id: 'u-member', organization_id: ORG, role: 'member' },
      { user_id: 'u-other-admin', organization_id: OTHER_ORG, role: 'admin' },
    ],
    super_admins: [],
    juicebox_oauth_clients: [],
    juicebox_oauth_states: [],
    juicebox_integrations: [],
    sourcing_activity_weekly: [],
    sourcing_activity_weeks: [],
    sourcing_outreach_company_weekly: [],
    sourcing_outreach_company_weeks: [],
  };
  const users = {
    [ADMIN_JWT]: { id: 'u-admin', email: 'admin@example.test' }, [ADMIN2_JWT]: { id: 'u-admin-2', email: 'admin2@example.test' },
    [MEMBER_JWT]: { id: 'u-member', email: 'member@example.test' }, [OTHER_ADMIN_JWT]: { id: 'u-other-admin', email: 'other@example.test' },
  };
  const failures = {};
  // Tables a test takes away, as before their migration is applied.
  const missing = new Set();
  function from(table) {
    if (!tables[table]) throw new Error(`unexpected table ${table}`);
    const filters = [];
    let op = 'select';
    let payload = null;
    let conflict = null;
    let limit = Infinity;
    const matches = row => filters.every(f => f(row));
    const compare = (row, field, operator, value) => (operator === 'is' ? (value === 'null' ? row[field] == null : row[field] === value) : operator === 'lt' ? row[field] != null && row[field] < value : row[field] === value);
    const q = {
      select() { return q; },
      eq(field, value) { filters.push(row => row[field] === value); return q; },
      lt(field, value) { filters.push(row => row[field] != null && row[field] < value); return q; },
      gt(field, value) { filters.push(row => row[field] != null && row[field] > value); return q; },
      gte(field, value) { filters.push(row => row[field] >= value); return q; },
      limit(n) { limit = n; return q; },
      is(field, value) { filters.push(row => (value === null ? row[field] == null : row[field] === value)); return q; },
      // PostgREST's or=(a.op.v,b.op."v"), enough for the lease claim.
      or(expr) {
        const parts = expr.split(/,(?=[a-z_]+\.)/).map(p => { const m = p.match(/^([a-z_]+)\.([a-z]+)\.(.*)$/); return [m[1], m[2], m[3].replace(/^"|"$/g, '')]; });
        filters.push(row => parts.some(([f, o, v]) => compare(row, f, o, v)));
        return q;
      },
      order() { return q; },
      insert(rows) { op = 'insert'; payload = Array.isArray(rows) ? rows : [rows]; return q; },
      upsert(rows, opts) { op = 'upsert'; payload = Array.isArray(rows) ? rows : [rows]; conflict = opts?.onConflict?.split(',') ?? null; return q; },
      update(values) { op = 'update'; payload = values; return q; },
      delete() { op = 'delete'; return q; },
      maybeSingle() { return run().then(r => ({ data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error })); },
      then(resolve, reject) { return run().then(resolve, reject); },
    };
    const key = { juicebox_oauth_clients: ['redirect_uri'], juicebox_integrations: ['organization_id'], juicebox_oauth_states: ['state'] }[table];
    // Column defaults from migration 089.
    const defaults = table === 'juicebox_integrations' ? { status: 'connected', sync_enabled: true } : {};
    async function run() {
      if (missing.has(table)) return { data: null, error: { code: '42P01', message: `relation "${table}" does not exist` } };
      // A test can make the next write of a kind to a table fail.
      const failure = failures[`${table}:${op}`];
      if (failure) { delete failures[`${table}:${op}`]; return { data: null, error: { message: failure } }; }
      const rows = tables[table];
      if (op === 'select') return { data: rows.filter(matches).slice(0, limit).map(r => ({ ...r })), error: null };
      if (op === 'insert') { for (const r of payload) rows.push({ created_at: new Date().toISOString(), ...defaults, ...r }); return { data: null, error: null }; }
      if (op === 'upsert') {
        const fields = conflict ?? key;
        for (const p of payload) {
          const i = rows.findIndex(r => fields.every(f => r[f] === p[f]));
          if (i >= 0) rows[i] = { ...rows[i], ...p }; else rows.push({ created_at: new Date().toISOString(), ...defaults, ...p });
        }
        return { data: null, error: null };
      }
      if (op === 'update') { const hit = rows.filter(matches); for (const r of hit) Object.assign(r, payload); return { data: hit.map(r => ({ ...r })), error: null }; }
      if (op === 'delete') { const hit = rows.filter(matches); tables[table] = rows.filter(r => !matches(r)); return { data: hit, error: null }; }
      throw new Error(op);
    }
    return q;
  }
  // replace_sourcing_activity_week (migration 093): the week's rows and its
  // ledger row, all or nothing. `hooks.beforeCommit` runs inside the
  // "transaction", where another reader still sees the week as it was.
  const hooks = {};
  async function rpc(name, args) {
    if (hooks.onCall) await hooks.onCall(name, args);
    if (missing.has(name)) return { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${name}` } };
    // replace_sourcing_company_week (migration 124): a company week and its ledger row, together.
    if (name === 'replace_sourcing_company_week') {
      const { p_organization_id: org, p_source: source, p_week_start: week, p_synced_at: syncedAt, p_truncated: truncated, p_rows: rows } = args;
      const inWeek = r => r.organization_id === org && r.source === source && r.week_start === week;
      tables.sourcing_outreach_company_weekly = [...tables.sourcing_outreach_company_weekly.filter(r => !inWeek(r)), ...rows.map(r => ({ ...r, organization_id: org, source, week_start: week, synced_at: syncedAt }))];
      tables.sourcing_outreach_company_weeks = [...tables.sourcing_outreach_company_weeks.filter(r => !inWeek(r)), { organization_id: org, source, week_start: week, synced_at: syncedAt, truncated: !!truncated }];
      return { data: rows.length, error: null };
    }
    if (name !== 'replace_sourcing_activity_week') throw new Error(`unexpected rpc ${name}`);
    const failure = failures[`rpc:${name}`];
    if (failure) { delete failures[`rpc:${name}`]; return { data: null, error: { message: failure } }; }
    const { p_organization_id: org, p_source: source, p_week_start: week, p_synced_at: syncedAt, p_truncated: truncated, p_rows: rows } = args;
    const inWeek = r => r.organization_id === org && r.source === source && r.week_start === week;
    const nextWeekly = [
      ...tables.sourcing_activity_weekly.filter(r => !inWeek(r)),
      ...rows.map(r => ({ ...r, organization_id: org, source, week_start: week, synced_at: syncedAt })),
    ];
    const nextLedger = [...tables.sourcing_activity_weeks.filter(r => !inWeek(r)), { organization_id: org, source, week_start: week, synced_at: syncedAt, truncated: !!truncated }];
    if (hooks.beforeCommit) await hooks.beforeCommit(args);
    // A failure inside the transaction (after the delete, after the insert) rolls all of it back.
    const rollback = failures[`rpc:${name}:commit`];
    if (rollback) { delete failures[`rpc:${name}:commit`]; return { data: null, error: { message: rollback } }; }
    tables.sourcing_activity_weekly = nextWeekly;
    tables.sourcing_activity_weeks = nextLedger;
    return { data: rows.length, error: null };
  }
  const client = {
    from,
    rpc,
    auth: {
      getUser: async jwt => (users[jwt] ? { data: { user: users[jwt] }, error: null } : { data: { user: null }, error: new Error('bad jwt') }),
      admin: { getUserById: async id => ({ data: { user: Object.values(users).find(u => u.id === id) ?? null } }) },
    },
  };
  return { tables, client, failures, missing, hooks };
}

// ---- Fake Juicebox ----------------------------------------------------------

function makeJuicebox({ analytics = true } = {}) {
  const state = { registered: 0, calls: [], tools: [], issued: new Map(), codes: new Map(), revoked: [], refuseRefresh: false, expireAccess: false };
  const meta = {
    issuer: 'https://mcp.juicebox.ai', authorization_endpoint: 'https://mcp.juicebox.ai/api/oauth/authorize', token_endpoint: 'https://mcp.juicebox.ai/api/oauth/token',
    registration_endpoint: 'https://mcp.juicebox.ai/api/oauth/register', revocation_endpoint: 'https://mcp.juicebox.ai/api/oauth/revoke',
  };
  const jsonRes = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  const outreachRows = [
    { ownerId: 'agent', approvedBy: null, document_id: 'jb-juno', status: 'active', threadStatus: null, sequenceRunCount: 100 },
    { ownerId: 'agent', approvedBy: null, document_id: 'jb-juno', status: 'finished_reply', threadStatus: 'positive_response', sequenceRunCount: 4 },
    { ownerId: 'jb-silas', approvedBy: null, document_id: 'jb-silas', status: 'finished_no_reply', threadStatus: null, sequenceRunCount: 10 },
  ];
  async function fetch(input, init = {}) {
    const url = typeof input === 'string' ? input : input.url;
    const method = (init.method ?? 'GET').toUpperCase();
    state.calls.push({ url, method });
    if (url.endsWith('/.well-known/oauth-authorization-server')) return jsonRes(200, meta);
    if (url === meta.registration_endpoint) {
      state.registered++;
      const body = JSON.parse(init.body);
      assert.equal(body.token_endpoint_auth_method, 'none');
      assert.equal(body.scope, 'analytics:read');
      return jsonRes(201, { client_id: 'client-platovue', redirect_uris: body.redirect_uris });
    }
    if (url === meta.token_endpoint) {
      const form = new URLSearchParams(init.body);
      assert.equal(form.get('resource'), 'https://mcp.juicebox.ai/v1');
      if (form.get('grant_type') === 'authorization_code') {
        const pending = state.codes.get(form.get('code'));
        if (!pending) return jsonRes(400, { error: 'invalid_grant' });
        const challenge = createHash('sha256').update(form.get('code_verifier')).digest('base64url');
        if (challenge !== pending.challenge || form.get('redirect_uri') !== pending.redirect) return jsonRes(400, { error: 'invalid_grant' });
        state.codes.delete(form.get('code'));
        return jsonRes(200, issue());
      }
      if (form.get('grant_type') === 'refresh_token') {
        state.refreshCalls = (state.refreshCalls ?? 0) + 1;
        if (state.refuseRefresh || !state.issued.has(form.get('refresh_token'))) { state.onRefuse?.(); return jsonRes(400, { error: 'invalid_grant' }); }
        // Refresh tokens rotate: the one just used is spent.
        state.issued.delete(form.get('refresh_token'));
        state.expireAccess = false;
        return jsonRes(200, issue());
      }
      return jsonRes(400, { error: 'unsupported_grant_type' });
    }
    if (url === meta.revocation_endpoint) { state.revoked.push(new URLSearchParams(init.body).get('token')); return new Response(null, { status: 200 }); }
    if (url === 'https://mcp.juicebox.ai/v1') {
      if (method === 'DELETE') return new Response(null, { status: 204 });
      const auth = (init.headers?.Authorization ?? '').replace('Bearer ', '');
      if (!state.issued.has(`access:${auth}`) || state.expireAccess) return new Response('unauthorized', { status: 401 });
      const msg = JSON.parse(init.body);
      if (msg.method === 'initialize') return jsonRes(200, { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', capabilities: {} } }, { 'mcp-session-id': 'sess-1' });
      if (msg.method === 'notifications/initialized') return new Response(null, { status: 202 });
      assert.equal(msg.method, 'tools/call');
      state.tools.push(msg.params.name);
      const payload = toolResult(msg.params.name, msg.params.arguments);
      // Answer as an event stream, the way Streamable HTTP servers may.
      return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify(payload) }] } })}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    throw new Error(`unexpected fetch ${method} ${url}`);
  }
  function issue() {
    const access = randomBytes(12).toString('hex');
    const refresh = randomBytes(12).toString('hex');
    state.issued.set(`access:${access}`, true);
    state.issued.set(refresh, true);
    state.lastAccess = access;
    state.lastRefresh = refresh;
    return { access_token: access, refresh_token: refresh, expires_in: 3600, scope: 'analytics:read', token_type: 'Bearer' };
  }
  function toolResult(name, args) {
    if (name === 'whoami') return { email: 'jb-admin@example.test', plan: 'enterprise_plan', orgConnected: true, analyticsEnabled: analytics, scopes: ['analytics:read'] };
    if (name !== 'get_data') throw new Error(`tool ${name} must never be called`);
    const table = args.from.table;
    if (table === 'users') return { success: true, rows: [{ document_id: 'jb-juno', displayName: 'Juno', email: 'juno@example.test' }, { document_id: 'jb-silas', displayName: 'Silas', email: 'silas@example.test' }], truncated: false };
    // The Monday the query asks about, from its date filter.
    const weekOf = String(args.filters.find(f => f.op === 'between')?.values[0] ?? '').slice(0, 10);
    // A quiet account: nobody did anything, in any week.
    if (state.quiet) return { success: true, rows: [], truncated: false };
    if (table === 'sequence_runs') {
      if (state.failQuery) { state.failQuery = false; return { success: false, error: 'bad field' }; }
      const all = state.outreachRows ?? outreachRows;
      // Outreach by company (124): the week's projects, then one project's people by company.
      if (args.select.includes('sequence_runs.projectId')) {
        state.companyReads = (state.companyReads ?? 0) + 1;
        return { success: true, rows: [{ projectId: 'p1', sequenceRunCount: all.reduce((n, r) => n + r.sequenceRunCount, 0) }], truncated: false };
      }
      if (args.select.includes('shortlisted.candidateCompany')) {
        state.companyReads = (state.companyReads ?? 0) + 1;
        // The profile join drops `noProfile` people from the agent's rows.
        return {
          success: true,
          rows: all.map(r => ({ ...r, candidateCompany: r.ownerId === 'agent' ? 'Soylent' : 'Apple', sequenceRunCount: r.sequenceRunCount - (r.ownerId === 'agent' && r.status === 'active' ? (state.noProfile ?? 0) : 0) })),
          truncated: false,
        };
      }
      return { success: true, rows: all, truncated: false };
    }
    if (table === 'profile_activities') return { success: true, rows: [{ user_id: 'jb-silas', activity_type: 'view', uniqueContactCount: 7 }], truncated: state.cappedWeek === weekOf };
    if (table === 'transactions') return { success: true, rows: [{ userId: 'jb-silas', searchCount: 3 }], truncated: false };
    throw new Error(`unexpected table ${table}`);
  }
  /** Juicebox's sign-in page: the user approves; Juicebox redirects with a code. */
  function approve(authorizeUrl) {
    const u = new URL(authorizeUrl);
    assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(u.searchParams.get('scope'), 'analytics:read');
    const code = randomBytes(8).toString('hex');
    state.codes.set(code, { challenge: u.searchParams.get('code_challenge'), redirect: u.searchParams.get('redirect_uri') });
    const back = new URL(u.searchParams.get('redirect_uri'));
    back.searchParams.set('code', code);
    back.searchParams.set('state', u.searchParams.get('state'));
    return back.toString();
  }
  return { state, fetch, approve };
}

// ---- Loading the function ---------------------------------------------------

function load({ db, juicebox }) {
  let handler;
  const background = [];
  const modules = new Map();
  const env = {
    SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: 'service', GH_CRON_SECRET: CRON, ALLOWED_ORIGINS: `${APP},http://localhost:3000`,
    AI_VAULT_MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
  };
  const sandbox = {
    console, URL, URLSearchParams, Request, Response, Headers, TextEncoder, TextDecoder, crypto: webcrypto, atob, btoa, setTimeout, clearTimeout,
    fetch: juicebox.fetch,
    Deno: { env: { get: key => env[key] } },
    EdgeRuntime: { waitUntil: p => background.push(p) },
  };
  const loadFile = filename => {
    if (modules.has(filename)) return modules.get(filename);
    const exports = {};
    modules.set(filename, exports);
    const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
    vm.runInNewContext(compiled, {
      ...sandbox, exports,
      require: specifier => {
        if (specifier.includes('deno.land')) return { serve: cb => { handler = cb; } };
        if (specifier.includes('esm.sh')) return { createClient: () => db.client };
        if (specifier.endsWith('/cors.ts')) return { buildCorsHeaders: req => ({ allowed: req.headers.get('origin') !== 'https://evil.test', headers: {} }) };
        return loadFile(path.resolve(path.dirname(filename), specifier));
      },
    }, { filename });
    return exports;
  };
  loadFile(path.join(root, 'supabase/functions/juicebox-integration/index.ts'));
  return {
    post: (body, jwt, headers = {}) => handler(new Request(`${SUPABASE_URL}/functions/v1/juicebox-integration`, {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', origin: APP, ...(jwt ? { authorization: `Bearer ${jwt}` } : {}), ...headers },
    })),
    get: url => handler(new Request(url, { method: 'GET' })),
    settle: async () => { while (background.length) await background.shift(); },
  };
}

/** Everyone in the stored weeks has left their sequences: a routine sync reads only the routine weeks. */
function settle(db) {
  for (const row of db.tables.sourcing_activity_weekly) row.still_running = 0;
}

/** Put into outreach in one organization's stored week. */
function weekTotal(db, week, org = ORG) {
  return db.tables.sourcing_activity_weekly.filter(r => r.organization_id === org && r.week_start === week).reduce((n, r) => n + r.contacted, 0);
}

/** The finishing secret the callback hands the browser, from the Location's fragment. */
function secretOf(back) {
  const location = new URL(back.headers.get('location'));
  return new URLSearchParams(location.hash.slice(1)).get('jbf');
}

/** The whole sign-in as the admin: start, Juicebox approves, the callback, then Settings finishes. Returns the outcome. */
async function connect(fn, juicebox) {
  const started = await fn.post({ action: 'start', organization_id: ORG, return_origin: APP }, ADMIN_JWT);
  assert.equal(started.status, 200);
  const { authorize_url } = await started.json();
  const back = await fn.get(juicebox.approve(authorize_url));
  const finished = await fn.post({ action: 'finish', organization_id: ORG, finish: secretOf(back) }, ADMIN_JWT);
  await fn.settle();
  return (await finished.json()).outcome;
}

// ---- Tests --------------------------------------------------------------------

test('only an org admin may start a sign-in, and only back to an app origin', async () => {
  const db = makeDb(); const juicebox = makeJuicebox(); const fn = load({ db, juicebox });
  assert.equal((await fn.post({ action: 'start', organization_id: ORG, return_origin: APP })).status, 401);
  assert.equal((await fn.post({ action: 'start', organization_id: ORG, return_origin: APP }, MEMBER_JWT)).status, 403);
  assert.equal((await fn.post({ action: 'start', organization_id: OTHER_ORG, return_origin: APP }, ADMIN_JWT)).status, 403);
  assert.equal((await fn.post({ action: 'start', organization_id: ORG, return_origin: 'https://evil.test' }, ADMIN_JWT)).status, 400);
  assert.equal((await fn.post({ action: 'start', organization_id: ORG, return_origin: `${APP}/x` }, ADMIN_JWT)).status, 400);
  const res = await fn.post({ action: 'start', organization_id: ORG, return_origin: APP }, ADMIN_JWT);
  assert.equal(res.status, 200);
  const url = new URL((await res.json()).authorize_url);
  assert.equal(url.origin + url.pathname, 'https://mcp.juicebox.ai/api/oauth/authorize');
  assert.equal(url.searchParams.get('redirect_uri'), `${SUPABASE_URL}/functions/v1/juicebox-integration/callback`);
  // The verifier is stored encrypted, never as the plain value.
  const stored = db.tables.juicebox_oauth_states[0];
  assert.ok(stored.encrypted_verifier.ciphertext && stored.encrypted_verifier.iv);
  assert.equal(stored.return_to, `${APP}/settings/integrations/juicebox`);
  // PlatoVue registers itself with Juicebox once, not per sign-in.
  await fn.post({ action: 'start', organization_id: ORG, return_origin: APP }, ADMIN_JWT);
  assert.equal(juicebox.state.registered, 1);
});

test('the callback connects nothing by itself; the starting admin finishes with PKCE, tokens stored only encrypted, and aggregates synced', async () => {
  const db = makeDb(); const juicebox = makeJuicebox(); const fn = load({ db, juicebox });
  const started = await fn.post({ action: 'start', organization_id: ORG, return_origin: APP }, ADMIN_JWT);
  const back = await fn.get(juicebox.approve((await started.json()).authorize_url));
  assert.equal(back.status, 302);
  assert.match(back.headers.get('location'), /^https:\/\/www\.platovue\.com\/settings\/integrations\/juicebox\?juicebox=finish#jbf=[A-Za-z0-9_-]{43}$/);
  assert.equal(db.tables.juicebox_integrations.length, 0, 'the callback alone connects nothing');
  const kept = db.tables.juicebox_oauth_states[0];
  assert.ok(kept.encrypted_code.ciphertext && !JSON.stringify(kept).includes(secretOf(back)), 'the code is kept encrypted and the secret only as a hash');
  const finished = await (await fn.post({ action: 'finish', organization_id: ORG, finish: secretOf(back) }, ADMIN_JWT)).json();
  await fn.settle();
  assert.equal(finished.outcome, 'connected');
  const row = db.tables.juicebox_integrations[0];
  assert.equal(row.status, 'connected');
  assert.equal(row.juicebox_email, 'jb-admin@example.test');
  const stored = JSON.stringify(row);
  assert.ok(!stored.includes(juicebox.state.lastAccess) && !stored.includes(juicebox.state.lastRefresh), 'tokens are never stored in the clear');
  assert.equal(db.tables.juicebox_oauth_states.length, 0, 'the state is spent');
  // Only whoami and aggregate get_data queries; never a tool that reveals candidates or runs agents.
  assert.deepEqual([...new Set(juicebox.state.tools)].sort(), ['get_data', 'whoami']);
  const weeks = [...new Set(db.tables.sourcing_activity_weekly.map(r => r.week_start))];
  assert.equal(weeks.length, 13, 'the first sync reads 13 weeks');
  const juno = db.tables.sourcing_activity_weekly.find(r => r.recruiter_key === 'jb-juno' && r.enrolled_by === 'agent_auto');
  assert.equal(juno.contacted, 104);
  assert.equal(juno.interested, 4);
  assert.equal(juno.recruiter_email, 'juno@example.test');
  for (const r of db.tables.sourcing_activity_weekly) assert.ok(!Object.keys(r).some(k => /name$/.test(k) && k !== 'recruiter_name'), 'no candidate fields');
  assert.ok(db.tables.juicebox_integrations[0].last_synced_at);
  assert.equal(db.tables.juicebox_integrations[0].last_sync_started_at, null, 'the sync lease is freed');
  // Every week read is in the ledger, with the same synced_at as its totals.
  const ledger = db.tables.sourcing_activity_weeks;
  assert.deepEqual(ledger.map(r => r.week_start).sort(), weeks.sort());
  for (const week of ledger) {
    assert.equal(week.organization_id, ORG);
    assert.equal(week.source, 'juicebox');
    assert.equal(week.truncated, false);
    assert.ok(db.tables.sourcing_activity_weekly.filter(r => r.week_start === week.week_start).every(r => r.synced_at === week.synced_at));
  }
});

test('a week with no activity writes its ledger row and no weekly rows, so it reads 0 rather than not synced', async () => {
  const db = makeDb(); const juicebox = makeJuicebox(); const fn = load({ db, juicebox });
  juicebox.state.quiet = true;
  assert.equal(await connect(fn, juicebox), 'connected');
  assert.equal(db.tables.sourcing_activity_weekly.length, 0);
  assert.equal(db.tables.sourcing_activity_weeks.length, 13);
  assert.ok(db.tables.sourcing_activity_weeks.every(r => r.truncated === false && r.synced_at));
  assert.ok(db.tables.juicebox_integrations[0].last_synced_at);
});

test('a week whose read hit Juicebox\'s 100-row cap is marked truncated in the ledger, and only that week', async () => {
  const db = makeDb(); const juicebox = makeJuicebox(); const fn = load({ db, juicebox });
  await connect(fn, juicebox);
  const capped = [...db.tables.sourcing_activity_weeks].sort((a, b) => a.week_start.localeCompare(b.week_start)).at(-2).week_start;
  juicebox.state.cappedWeek = capped;
  db.tables.juicebox_integrations[0].last_sync_started_at = null;
  const synced = await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json();
  assert.equal(synced.ok, true);
  assert.equal(synced.partial, true);
  assert.equal(synced.truncated_weeks, 1);
  const flagged = db.tables.sourcing_activity_weeks.filter(r => r.truncated).map(r => r.week_start);
  assert.deepEqual(flagged, [capped]);
  // The cap is on the week, not the connection: the team list was whole.
  assert.equal(db.tables.juicebox_integrations[0].last_sync_error, null);
});

test('a gap in the ledger re-reads all 13 weeks; before migration 092 the old rule stands', async () => {
  const db = makeDb(); const juicebox = makeJuicebox(); const fn = load({ db, juicebox });
  await connect(fn, juicebox);
  const oldest = [...db.tables.sourcing_activity_weeks].sort((a, b) => a.week_start.localeCompare(b.week_start))[0].week_start;
  db.tables.sourcing_activity_weeks = db.tables.sourcing_activity_weeks.filter(r => r.week_start !== oldest);
  const gap = await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json();
  assert.equal(gap.weeks, 13, 'the missing week is read again');
  assert.equal(db.tables.sourcing_activity_weeks.length, 13);
  // No ledger table yet: syncs still run, and read 5 weeks once one has
  // finished and no older week has people in sequences.
  settle(db);
  db.missing.add('sourcing_activity_weeks');
  const old = await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json();
  assert.equal(old.ok, true, JSON.stringify(old));
  assert.equal(old.weeks, 5);
});

test('approving someone else\'s sign-in link connects nothing: the starter lacks the secret, the approver lacks the session', async () => {
  const db = makeDb(); const juicebox = makeJuicebox(); const fn = load({ db, juicebox });
  // An admin of ORG makes a real Juicebox sign-in link and sends it to someone at another company, who approves it.
  const started = await fn.post({ action: 'start', organization_id: ORG, return_origin: APP }, ADMIN_JWT);
  const back = await fn.get(juicebox.approve((await started.json()).authorize_url));
  // The starter guesses at the secret, or tries without it.
  for (const finish of ['', 'guess', undefined]) {
    assert.equal((await (await fn.post({ action: 'finish', organization_id: ORG, finish }, ADMIN_JWT)).json()).outcome, 'expired');
  }
  // The approver's browser holds the secret; signed in to PlatoVue as someone else, it spends it and connects nothing.
  assert.equal((await (await fn.post({ action: 'finish', organization_id: OTHER_ORG, finish: secretOf(back) }, OTHER_ADMIN_JWT)).json()).outcome, 'wrong_user');
  assert.equal((await (await fn.post({ action: 'finish', organization_id: ORG, finish: secretOf(back) }, ADMIN_JWT)).json()).outcome, 'expired', 'spent');
  await fn.settle();
  assert.equal(db.tables.juicebox_integrations.length, 0);
  assert.equal(juicebox.state.tools.length, 0, 'the code was never exchanged');
  // Another admin of the same org cannot finish a sign-in they did not start; a member may not finish at all.
  const s2 = await fn.post({ action: 'start', organization_id: ORG, return_origin: APP }, ADMIN_JWT);
  const back2 = await fn.get(juicebox.approve((await s2.json()).authorize_url));
  assert.equal((await fn.post({ action: 'finish', organization_id: ORG, finish: secretOf(back2) }, MEMBER_JWT)).status, 403);
  assert.equal((await (await fn.post({ action: 'finish', organization_id: ORG, finish: secretOf(back2) }, ADMIN2_JWT)).json()).outcome, 'wrong_user');
  assert.equal(db.tables.juicebox_integrations.length, 0);
});

test('a state works once, and a stale or unknown state sends the browser back with nothing connected', async () => {
  const db = makeDb(); const juicebox = makeJuicebox(); const fn = load({ db, juicebox });
  const started = await fn.post({ action: 'start', organization_id: ORG, return_origin: APP }, ADMIN_JWT);
  const callback = juicebox.approve((await started.json()).authorize_url);
  assert.match((await fn.get(callback)).headers.get('location'), /juicebox=finish/);
  const replay = await fn.get(callback);
  assert.match(replay.headers.get('location'), /juicebox=expired$/);
  assert.equal(db.tables.juicebox_oauth_states.length, 0, 'a replayed callback spends the state');
  const unknown = await fn.get(`${SUPABASE_URL}/functions/v1/juicebox-integration/callback?code=x&state=nope`);
  assert.match(unknown.headers.get('location'), /^https:\/\/www\.platovue\.com\/settings\/integrations\/juicebox\?juicebox=expired$/);
  // A denied sign-in connects nothing.
  const db2 = makeDb(); const jb2 = makeJuicebox(); const fn2 = load({ db: db2, juicebox: jb2 });
  const s2 = await fn2.post({ action: 'start', organization_id: ORG, return_origin: APP }, ADMIN_JWT);
  const u = new URL(jb2.approve((await s2.json()).authorize_url));
  u.searchParams.delete('code'); u.searchParams.set('error', 'access_denied');
  assert.match((await fn2.get(u.toString())).headers.get('location'), /juicebox=denied/);
  assert.equal(db2.tables.juicebox_integrations.length, 0);
});

test('an account without analytics is stored as such and never synced', async () => {
  const db = makeDb(); const juicebox = makeJuicebox({ analytics: false }); const fn = load({ db, juicebox });
  assert.equal(await connect(fn, juicebox), 'no_analytics');
  assert.equal(db.tables.juicebox_integrations[0].status, 'no_analytics');
  assert.equal(db.tables.sourcing_activity_weekly.length, 0);
});

test('members read status without any token; the scheduler syncs with the cron secret only', async () => {
  const db = makeDb(); const juicebox = makeJuicebox(); const fn = load({ db, juicebox });
  await connect(fn, juicebox);
  const status = await (await fn.post({ action: 'status', organization_id: ORG }, MEMBER_JWT)).json();
  assert.equal(status.connected, true);
  assert.equal(status.connected_by_email, 'admin@example.test');
  assert.ok(!('encrypted_tokens' in status), JSON.stringify(status));
  assert.ok(!JSON.stringify(status).includes(juicebox.state.lastAccess), JSON.stringify(status));
  assert.equal((await fn.post({ action: 'sync', organization_id: ORG }, MEMBER_JWT)).status, 403);
  assert.equal((await fn.post({ action: 'sync', organization_id: ORG }, null, { 'x-gh-cron-secret': 'wrong' })).status, 401);
  db.tables.juicebox_integrations[0].last_sync_started_at = null;
  settle(db);
  const scheduled = await (await fn.post({ action: 'sync', organization_id: ORG, scheduled: true }, null, { 'x-gh-cron-secret': CRON })).json();
  assert.equal(scheduled.ok, true);
  assert.equal(scheduled.weeks, 5, 'after the first sync, with no one still in an older week\'s sequences, five weeks are re-read');
});

test('one sync at a time: two at once do not both redeem the refresh token, and nobody is asked to sign in again', async () => {
  const db = makeDb(); const juicebox = makeJuicebox(); const fn = load({ db, juicebox });
  await connect(fn, juicebox);
  db.tables.juicebox_integrations[0].access_expires_at = new Date(Date.now() - 1000).toISOString();
  juicebox.state.refreshCalls = 0;
  const [a, b] = await Promise.all([
    fn.post({ action: 'sync', organization_id: ORG }, null, { 'x-gh-cron-secret': CRON }).then(r => r.json()),
    fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT).then(r => r.json()),
  ]);
  assert.deepEqual([a.ok || a.skipped, b.ok || b.skipped].sort(), [true, 'in_progress'].sort());
  assert.equal(juicebox.state.refreshCalls, 1);
  assert.equal(db.tables.juicebox_integrations[0].status, 'connected');
  // A refusal because another request rotated the pair first uses the pair it stored instead of asking for a sign-in.
  const row = db.tables.juicebox_integrations[0];
  const spent = row.encrypted_tokens;
  row.access_expires_at = new Date(Date.now() - 1000).toISOString();
  assert.equal((await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json()).ok, true);
  const rotated = row.encrypted_tokens;
  row.encrypted_tokens = spent;
  row.access_expires_at = new Date(Date.now() - 1000).toISOString();
  juicebox.state.onRefuse = () => { row.encrypted_tokens = rotated; juicebox.state.onRefuse = null; };
  const raced = await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json();
  assert.equal(raced.ok, true, JSON.stringify(raced));
  assert.equal(row.status, 'connected');
});

test('a failed sync frees the lease and says why; a failed write leaves the last numbers rather than an empty week', async () => {
  const db = makeDb(); const juicebox = makeJuicebox(); const fn = load({ db, juicebox });
  await connect(fn, juicebox);
  const before = db.tables.sourcing_activity_weekly.length;
  juicebox.state.failQuery = true;
  const failed = await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json();
  assert.equal(failed.ok, false);
  assert.match(db.tables.juicebox_integrations[0].last_sync_error, /bad field/);
  assert.equal(db.tables.juicebox_integrations[0].last_sync_started_at, null);
  // Straight away, Sync now runs rather than reporting a sync in progress.
  db.failures['rpc:replace_sourcing_activity_week'] = 'statement timeout';
  const writeFailed = await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json();
  assert.match(writeFailed.error, /week write failed/);
  assert.equal(db.tables.sourcing_activity_weekly.length, before, 'no week was emptied');
  // Groups that are gone are dropped once a write succeeds.
  settle(db);
  juicebox.state.outreachRows = [{ ownerId: 'jb-silas', approvedBy: null, document_id: 'jb-silas', status: 'finished_no_reply', threadStatus: null, sequenceRunCount: 10 }];
  const ok = await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json();
  assert.equal(ok.ok, true);
  const recent = new Set(db.tables.sourcing_activity_weekly.filter(r => r.recruiter_key === 'jb-juno').map(r => r.week_start));
  assert.equal(recent.size, 8, 'the five re-read weeks no longer hold the agent rows; the eight older, settled weeks keep theirs');
});

test('an expired access token is refreshed once; a refused refresh asks for a fresh sign-in', async () => {
  const db = makeDb(); const juicebox = makeJuicebox(); const fn = load({ db, juicebox });
  await connect(fn, juicebox);
  const firstRefresh = juicebox.state.lastRefresh;
  juicebox.state.expireAccess = true;
  const synced = await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json();
  assert.equal(synced.ok, true);
  assert.notEqual(juicebox.state.lastRefresh, firstRefresh, 'a new token pair was stored');
  juicebox.state.expireAccess = true;
  juicebox.state.refuseRefresh = true;
  const refused = await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json();
  assert.equal(refused.status, 'reauth_required');
  assert.equal(db.tables.juicebox_integrations[0].status, 'reauth_required');
});

test('disconnect revokes at Juicebox and removes the connection, keeping the synced weeks and the ledger', async () => {
  const db = makeDb(); const juicebox = makeJuicebox(); const fn = load({ db, juicebox });
  await connect(fn, juicebox);
  const weekly = db.tables.sourcing_activity_weekly.length;
  const ledger = db.tables.sourcing_activity_weeks.length;
  assert.equal(ledger, 13);
  assert.equal((await fn.post({ action: 'disconnect', organization_id: ORG }, MEMBER_JWT)).status, 403);
  assert.equal((await fn.post({ action: 'disconnect', organization_id: ORG }, ADMIN_JWT)).status, 200);
  assert.ok(juicebox.state.revoked.includes(juicebox.state.lastRefresh));
  assert.equal(db.tables.juicebox_integrations.length, 0);
  assert.equal(db.tables.sourcing_activity_weekly.length, weekly);
  assert.equal(db.tables.sourcing_activity_weeks.length, ledger);
  assert.deepEqual(await (await fn.post({ action: 'status', organization_id: ORG }, MEMBER_JWT)).json(), { connected: false });
});

test('connecting again reads all 13 weeks, so no week keeps the earlier connection\'s rows', async () => {
  const db = makeDb(); const juicebox = makeJuicebox(); const fn = load({ db, juicebox });
  await connect(fn, juicebox);
  assert.equal((await fn.post({ action: 'disconnect', organization_id: ORG }, ADMIN_JWT)).status, 200);
  // A row only the earlier account had, in the oldest week the ledger holds (past the routine 5).
  const oldest = [...db.tables.sourcing_activity_weeks].sort((a, b) => a.week_start.localeCompare(b.week_start))[0].week_start;
  const template = db.tables.sourcing_activity_weekly[0];
  db.tables.sourcing_activity_weekly.push({ ...template, week_start: oldest, recruiter_key: 'jb-earlier-account', recruiter_email: 'earlier@example.test', synced_at: '2026-01-01T00:00:00Z' });
  const before = new Map(db.tables.sourcing_activity_weeks.map(r => [r.week_start, r.synced_at]));
  assert.equal(await connect(fn, juicebox), 'connected');
  assert.equal(db.tables.sourcing_activity_weekly.filter(r => r.recruiter_key === 'jb-earlier-account').length, 0, 'the earlier account\'s row is gone');
  assert.equal(db.tables.sourcing_activity_weeks.length, 13);
  assert.ok(db.tables.sourcing_activity_weeks.every(r => r.synced_at !== before.get(r.week_start)), 'every week was read again');
});

// ---- A week is replaced whole (093) -------------------------------------------

/** Juicebox's new answer for every week: 20 put into outreach by a person, where the stored weeks hold 114 (104 by an agent, 10 by a person). */
const TWENTY = [{ ownerId: 'jb-silas', approvedBy: null, document_id: 'jb-silas', status: 'finished_no_reply', threadStatus: null, sequenceRunCount: 20 }];

/** A connected organization whose 13 stored weeks each hold 114, and the week keys, oldest first. */
async function connectedWith114() {
  const db = makeDb(); const juicebox = makeJuicebox(); const fn = load({ db, juicebox });
  await connect(fn, juicebox);
  const weeks = db.tables.sourcing_activity_weeks.map(r => r.week_start).sort();
  for (const week of weeks) assert.equal(weekTotal(db, week), 114);
  // Every later write gets a later synced_at than the first sync's.
  await new Promise(resolve => setTimeout(resolve, 5));
  return { db, juicebox, fn, weeks };
}

test('a week replacement that fails at any point leaves every week as one sync wrote it: 114 or 20, never 124', async () => {
  // The sync writes newest first; the k-th replacement fails before its
  // transaction starts, or inside it before it commits.
  for (const where of ['rpc:replace_sourcing_activity_week', 'rpc:replace_sourcing_activity_week:commit']) {
    for (let k = 0; k < 13; k++) {
      const { db, juicebox, fn, weeks } = await connectedWith114();
      const ledgerBefore = new Map(db.tables.sourcing_activity_weeks.map(r => [r.week_start, r.synced_at]));
      juicebox.state.outreachRows = TWENTY;
      let calls = 0;
      db.hooks.onCall = () => { if (calls++ === k) db.failures[where] = 'canceling statement due to statement timeout'; };
      const failed = await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json();
      assert.equal(failed.ok, false, `${where} #${k}`);
      assert.match(failed.error, /week write failed/);
      const newest = [...weeks].reverse();
      newest.forEach((week, i) => {
        const total = weekTotal(db, week);
        const ledger = db.tables.sourcing_activity_weeks.find(r => r.week_start === week);
        if (i < k) {
          assert.equal(total, 20, `${where} #${k}: week ${week} was replaced before the failure`);
          assert.ok(db.tables.sourcing_activity_weekly.filter(r => r.week_start === week).every(r => r.synced_at === ledger.synced_at), 'its rows and ledger row are one write');
        } else {
          assert.equal(total, 114, `${where} #${k}: week ${week} is as the last sync left it`);
          assert.equal(ledger.synced_at, ledgerBefore.get(week), 'its ledger row is untouched');
        }
      });
      // The next sync that gets through replaces every week whole.
      db.hooks.onCall = null;
      assert.equal((await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json()).ok, true);
      for (const week of weeks) assert.equal(weekTotal(db, week), 20);
    }
  }
});

test('a reader during a week\'s replacement sees the week as it was; after it, as it is', async () => {
  const { db, juicebox, fn } = await connectedWith114();
  juicebox.state.outreachRows = TWENTY;
  const seen = [];
  db.hooks.beforeCommit = async args => {
    const { data } = await db.client.from('sourcing_activity_weekly').select('contacted').eq('organization_id', ORG).eq('source', 'juicebox').eq('week_start', args.p_week_start);
    seen.push(data.reduce((n, r) => n + r.contacted, 0));
  };
  assert.equal((await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json()).ok, true);
  assert.equal(seen.length, 13);
  assert.ok(seen.every(total => total === 114), JSON.stringify(seen));
  for (const week of new Set(db.tables.sourcing_activity_weekly.map(r => r.week_start))) assert.equal(weekTotal(db, week), 20);
});

test('a week that went quiet is replaced by no rows and a ledger row, so it reads 0; a failure leaves it as it was', async () => {
  const { db, juicebox, fn, weeks } = await connectedWith114();
  juicebox.state.quiet = true;
  let calls = 0;
  db.hooks.onCall = () => { if (calls++ === 2) db.failures['rpc:replace_sourcing_activity_week:commit'] = 'statement timeout'; };
  const failed = await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json();
  assert.equal(failed.ok, false);
  const newest = [...weeks].reverse();
  assert.deepEqual(newest.map(week => weekTotal(db, week)), [0, 0, ...Array(11).fill(114)]);
  // A quiet week holds no rows at all, and the ledger says it was read.
  assert.equal(db.tables.sourcing_activity_weekly.filter(r => r.week_start === newest[0]).length, 0);
  assert.ok(db.tables.sourcing_activity_weeks.some(r => r.week_start === newest[0]));
  db.hooks.onCall = null;
  assert.equal((await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json()).ok, true);
  assert.equal(db.tables.sourcing_activity_weekly.length, 0);
  assert.equal(db.tables.sourcing_activity_weeks.length, 13);
});

test('a week\'s replacement touches only its own organization', async () => {
  const { db, juicebox, fn, weeks } = await connectedWith114();
  // Another organization holds the same weeks, from its own connection.
  const theirs = db.tables.sourcing_activity_weekly.map(r => ({ ...r, organization_id: OTHER_ORG, synced_at: '2026-01-01T00:00:00Z' }));
  const theirLedger = db.tables.sourcing_activity_weeks.map(r => ({ ...r, organization_id: OTHER_ORG, synced_at: '2026-01-01T00:00:00Z' }));
  db.tables.sourcing_activity_weekly.push(...theirs);
  db.tables.sourcing_activity_weeks.push(...theirLedger);
  juicebox.state.outreachRows = TWENTY;
  assert.equal((await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json()).ok, true);
  for (const week of weeks) {
    assert.equal(weekTotal(db, week), 20);
    assert.equal(weekTotal(db, week, OTHER_ORG), 114, 'the other organization keeps its week');
  }
  assert.deepEqual(db.tables.sourcing_activity_weekly.filter(r => r.organization_id === OTHER_ORG), theirs);
  assert.deepEqual(db.tables.sourcing_activity_weeks.filter(r => r.organization_id === OTHER_ORG), theirLedger);
});

test('before migration 093 the three writes stand: a sync still replaces its weeks and writes the ledger', async () => {
  const { db, juicebox, fn, weeks } = await connectedWith114();
  db.missing.add('replace_sourcing_activity_week');
  juicebox.state.outreachRows = TWENTY;
  const ok = await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json();
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.weeks, 13, 'every week still had people in sequences');
  for (const week of weeks) {
    assert.equal(weekTotal(db, week), 20);
    const ledger = db.tables.sourcing_activity_weeks.find(r => r.week_start === week);
    assert.ok(db.tables.sourcing_activity_weekly.filter(r => r.week_start === week).every(r => r.synced_at === ledger.synced_at));
  }
});

// ---- Older weeks keep settling --------------------------------------------------

test('a routine sync re-reads an older week while people in it are still in sequences, each week keeping its own read time', async () => {
  const { db, juicebox, fn, weeks } = await connectedWith114();
  const readAt = () => new Map(db.tables.sourcing_activity_weeks.map(r => [r.week_start, r.synced_at]));
  // Every stored week has 100 still in sequences; Juicebox now says they finished, and 6 more replied.
  juicebox.state.outreachRows = [
    { ownerId: 'agent', approvedBy: null, document_id: 'jb-juno', status: 'finished_no_reply', threadStatus: null, sequenceRunCount: 94 },
    { ownerId: 'agent', approvedBy: null, document_id: 'jb-juno', status: 'finished_reply', threadStatus: 'positive_response', sequenceRunCount: 10 },
    { ownerId: 'jb-silas', approvedBy: null, document_id: 'jb-silas', status: 'finished_no_reply', threadStatus: null, sequenceRunCount: 10 },
  ];
  const first = readAt();
  const settled = await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json();
  assert.equal(settled.ok, true);
  assert.equal(settled.weeks, 13, 'the 5 routine weeks and the 8 older weeks with people still in sequences');
  const oldestRows = db.tables.sourcing_activity_weekly.filter(r => r.week_start === weeks[0]);
  assert.equal(oldestRows.reduce((n, r) => n + r.still_running, 0), 0);
  assert.equal(oldestRows.reduce((n, r) => n + r.replied, 0), 10, 'the late replies landed in the oldest week');
  assert.ok(weeks.every(week => readAt().get(week) > first.get(week)), 'every week was read again, and says when');

  // Settled: the next routine sync reads only the routine five, and the older weeks keep their own read time.
  await new Promise(resolve => setTimeout(resolve, 5));
  const second = readAt();
  const routine = await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json();
  assert.equal(routine.weeks, 5);
  assert.ok(weeks.slice(0, 8).every(week => readAt().get(week) === second.get(week)), 'older settled weeks are not read again');
  assert.ok(weeks.slice(8).every(week => readAt().get(week) > second.get(week)));

  // One older week with someone still in a sequence: it alone joins the routine five.
  await new Promise(resolve => setTimeout(resolve, 5));
  db.tables.sourcing_activity_weekly.find(r => r.week_start === weeks[2] && r.enrolled_by === 'agent_auto').still_running = 3;
  const third = readAt();
  const one = await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json();
  assert.equal(one.weeks, 6);
  assert.ok(readAt().get(weeks[2]) > third.get(weeks[2]));
  assert.ok([0, 1, 3, 4, 5, 6, 7].every(i => readAt().get(weeks[i]) === third.get(weeks[i])));
});

test('after the weekly totals, a sync reads outreach by company into its own table and ledger, keeping people with no profile', async () => {
  const db = makeDb(); const juicebox = makeJuicebox(); const fn = load({ db, juicebox });
  juicebox.state.noProfile = 3;
  // Under 100 people on the project, so each week is one read (this fake answers every day with the whole week).
  juicebox.state.outreachRows = [
    { ownerId: 'agent', approvedBy: null, document_id: 'jb-juno', status: 'active', threadStatus: null, sequenceRunCount: 50 },
    { ownerId: 'agent', approvedBy: null, document_id: 'jb-juno', status: 'finished_reply', threadStatus: 'positive_response', sequenceRunCount: 4 },
    { ownerId: 'jb-silas', approvedBy: null, document_id: 'jb-silas', status: 'finished_no_reply', threadStatus: null, sequenceRunCount: 10 },
  ];
  assert.equal(await connect(fn, juicebox), 'connected');
  await fn.settle();
  const weeks = db.tables.sourcing_outreach_company_weeks;
  assert.equal(weeks.length, 26, 'a first company pass reads 26 weeks');
  const week = weeks[0].week_start;
  const rows = db.tables.sourcing_outreach_company_weekly.filter(r => r.week_start === week);
  const by = company => rows.filter(r => r.company === company).reduce((n, r) => n + r.contacted, 0);
  assert.equal(by('Soylent'), 51);
  assert.equal(by('Apple'), 10);
  assert.equal(by(''), 3, 'people with no shortlist profile stay, under no company');
  // A week's company rows add up to its outreach.
  const weekly = db.tables.sourcing_activity_weekly.filter(r => r.week_start === week).reduce((n, r) => n + r.contacted, 0);
  assert.equal(rows.reduce((n, r) => n + r.contacted, 0), weekly);
  assert.ok(rows.every(r => r.synced_at === weeks.find(w => w.week_start === week).synced_at));
  assert.equal(db.tables.juicebox_integrations[0].last_sync_started_at, null, 'the lease is freed once the company pass ends');
  // Read again within the hour: this week and last week are not read again, and nothing else is due.
  const before = juicebox.state.companyReads;
  await (await fn.post({ action: 'sync', organization_id: ORG }, ADMIN_JWT)).json();
  await fn.settle();
  assert.equal(juicebox.state.companyReads, before);
});

test('before migration 124 the company pass does nothing and the weekly sync stands', async () => {
  const db = makeDb(); const juicebox = makeJuicebox(); const fn = load({ db, juicebox });
  db.missing.add('sourcing_outreach_company_weeks');
  assert.equal(await connect(fn, juicebox), 'connected');
  await fn.settle();
  assert.equal(db.tables.sourcing_outreach_company_weekly.length, 0);
  assert.ok(db.tables.juicebox_integrations[0].last_synced_at);
  assert.equal(db.tables.juicebox_integrations[0].last_sync_started_at, null);
});
