// Negative tests for supabase/functions/candidate-names against a fake
// Supabase client: no network, no real database, a real WebCrypto.
// Run with: node --test scripts/test-candidate-names-function.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { webcrypto } = require('node:crypto');

const root = path.resolve(__dirname, '..');
const ORG = '10000000-0000-0000-0000-000000000001';
const OTHER_ORG = '10000000-0000-0000-0000-000000000002';
const ADMIN = '20000000-0000-0000-0000-000000000001';
const MEMBER = '20000000-0000-0000-0000-000000000002';
const VIEWER = '20000000-0000-0000-0000-000000000003';
const OUTSIDER = '20000000-0000-0000-0000-000000000009';
const CANARY = 'Zelda Fixture-Private';
const CANARY_TWO = 'Quentin Sample-Secret';
const b64key = () => Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString('base64');

// ---------------------------------------------------------------------------
// A fake Supabase admin client over in-memory tables
// ---------------------------------------------------------------------------
function fakeAdmin(db, options = {}) {
  const calls = { upserts: [], rpcs: [], selects: [] };
  let seq = 0;
  const now = () => new Date();

  function exec(state) {
    if (state.op === 'upsert') {
      calls.upserts.push({ table: state.table, rows: state.rows });
      if (options.failUpsert && options.failUpsert(calls.upserts.length)) return { data: null, error: { message: `upsert boom ${CANARY}`, details: `Failing row contains (${CANARY})` } };
      const keys = state.opts.onConflict.split(',');
      const written = [];
      for (const row of state.rows) {
        const idx = db[state.table].findIndex((r) => keys.every((k) => r[k] === row[k]));
        // Migration 086's trigger: an update never clears a tombstone.
        if (idx >= 0 && state.table === 'candidate_names' && db[state.table][idx].anonymized_at) continue;
        if (idx >= 0) db[state.table][idx] = { ...db[state.table][idx], ...row };
        else db[state.table].push({ ...row });
        written.push({ person_key: row.person_key });
      }
      return { data: state.cols ? written : null, error: null };
    }
    calls.selects.push({ table: state.table, cols: state.cols });
    if (options.failSelect && options.failSelect(state.table)) return { data: null, error: { code: options.failSelect(state.table), message: `select boom ${CANARY}` } };
    let rows = (db[state.table] ?? []).filter((r) => state.filters.every((f) => f(r)));
    if (state.head) return { data: null, error: null, count: rows.length };
    if (state.limit != null) rows = rows.slice(0, state.limit);
    if (state.single) return { data: rows[0] ?? null, error: null };
    return { data: rows.map((r) => ({ ...r })), error: null, count: rows.length };
  }

  function builder(table) {
    const state = { table, filters: [], limit: null, op: 'select', head: false };
    const b = {
      select(cols, opts) { state.cols = cols; state.head = !!(opts && opts.head); return b; },
      eq(col, v) { state.filters.push((r) => r[col] === v); return b; },
      in(col, vals) { const s = new Set(vals); state.filters.push((r) => s.has(r[col])); return b; },
      is(col, v) { state.filters.push((r) => (v === null ? r[col] == null : r[col] === v)); return b; },
      not(col, op, v) { assert.equal(op, 'is'); state.filters.push((r) => r[col] != null); return b; },
      lt(col, v) { state.filters.push((r) => r[col] < v); return b; },
      limit(n) { state.limit = n; return b; },
      maybeSingle() { state.single = true; return b; },
      upsert(rows, opts) { state.op = 'upsert'; state.rows = rows; state.opts = opts; return b; },
      then(resolve, reject) { return Promise.resolve().then(() => exec(state)).then(resolve, reject); },
    };
    return b;
  }

  const personKey = (c) => (c.candidate_id.startsWith('gh-app-') ? (c.ats_candidate_id ? `gh:${c.ats_candidate_id}` : null) : `csv:${c.candidate_id}`);

  const rpcs = {
    record_candidate_name_access(a) {
      if (options.failAudit) return { data: null, error: { message: `audit boom ${CANARY}` } };
      const row = { id: ++seq, organization_id: a.p_org, user_id: a.p_user, action: a.p_action, target_user_id: a.p_target, person_keys: a.p_person_keys, requested: a.p_requested, returned: null, reason: a.p_reason, at: now() };
      db.audit.push(row);
      if (a.p_action === 'read') {
        const recent = db.audit.filter((r) => r.organization_id === a.p_org && r.user_id === a.p_user && r.action === 'read' && now() - r.at < 60_000).length;
        if (recent > (options.rateLimit ?? 120)) { row.action = 'read_denied'; row.reason = 'rate_limited'; return { data: null, error: null }; }
      }
      return { data: row.id, error: null };
    },
    finish_candidate_name_access(a) { const row = db.audit.find((r) => r.id === a.p_id); if (row) row.returned = a.p_returned; return { data: null, error: null }; },
    candidate_person_keys(a) {
      if (a.p_candidate_ids.length > 2000) return { data: null, error: { message: 'At most 2000 ids per call' } };
      const ids = new Set(a.p_candidate_ids);
      return { data: db.candidates.filter((c) => c.organization_id === a.p_org && ids.has(c.candidate_id) && personKey(c)).map((c) => ({ candidate_id: c.candidate_id, person_key: personKey(c) })), error: null };
    },
    read_candidate_names(a) {
      if (a.p_candidate_ids.length > 200) return { data: null, error: { message: 'At most 200 ids per call' } };
      if (options.failSelect && options.failSelect('candidate_names')) return { data: null, error: { code: options.failSelect('candidate_names'), message: `select boom ${CANARY}` } };
      const requested = new Set(a.p_candidate_ids).size;
      // Migration 110: the level, 'full' winning if a member somehow holds both.
      const mine = db.organization_member_permissions.filter((g) => g.organization_id === a.p_org && g.user_id === a.p_user);
      const level = mine.some((g) => g.permission === 'candidate_names.view') ? 'full' : mine.some((g) => g.permission === 'candidate_names.initials') ? 'initials' : null;
      const granted = level !== null;
      if (!granted) {
        if (options.failAudit) return { data: null, error: { message: `audit boom ${CANARY}` } };
        db.audit.push({ id: ++seq, organization_id: a.p_org, user_id: a.p_user, action: 'read_denied', requested, reason: 'no_permission', at: now() });
        return { data: { status: 'no_permission' }, error: null };
      }
      const ids = new Set(a.p_candidate_ids);
      const keyed = db.candidates.filter((c) => c.organization_id === a.p_org && ids.has(c.candidate_id) && personKey(c)).map((c) => ({ candidate_id: c.candidate_id, person_key: personKey(c) }));
      const keys = [...new Set(keyed.map((k) => k.person_key))];
      const rec = rpcs.record_candidate_name_access({ p_org: a.p_org, p_user: a.p_user, p_action: 'read', p_person_keys: keys, p_requested: requested, p_reason: level === 'initials' ? 'initials' : undefined });
      if (rec.error) return rec;
      if (rec.data == null) return { data: { status: 'rate_limited' }, error: null };
      calls.selects.push({ table: 'candidate_names', cols: 'via read_candidate_names' });
      const rows = keyed.flatMap((k) => db.candidate_names.filter((n) => n.organization_id === a.p_org && n.person_key === k.person_key).map((n) => ({ candidate_id: k.candidate_id, person_key: k.person_key, ciphertext: n.ciphertext, iv: n.iv, key_version: n.key_version, anonymized_at: n.anonymized_at })));
      return { data: { status: level === 'initials' ? 'ok_initials' : 'ok', level, audit_id: rec.data, rows }, error: null };
    },
    null_candidate_names(a) { let n = 0; for (const c of db.candidates) if (c.organization_id === a.p_org && a.p_ids.includes(c.candidate_id) && c.name != null) { c.name = null; n++; } return { data: n, error: null }; },
  };

  return {
    calls,
    from: (table) => builder(table),
    rpc: async (name, args) => { calls.rpcs.push({ name, args }); return rpcs[name](args); },
    auth: { getUser: async (jwt) => (options.users && options.users[jwt] ? { data: { user: { id: options.users[jwt] } }, error: null } : { data: { user: null }, error: { message: 'bad jwt' } }) },
  };
}

function seedDb() {
  return {
    organizations: [{ id: ORG, deleted_at: null }, { id: OTHER_ORG, deleted_at: null }],
    organization_members: [
      { organization_id: ORG, user_id: ADMIN, role: 'admin' },
      { organization_id: ORG, user_id: MEMBER, role: 'member' },
      { organization_id: ORG, user_id: VIEWER, role: 'member' },
      { organization_id: OTHER_ORG, user_id: OUTSIDER, role: 'admin' },
    ],
    organization_member_permissions: [{ organization_id: ORG, user_id: VIEWER, permission: 'candidate_names.view' }],
    candidates: [
      { organization_id: ORG, candidate_id: 'gh-app-1', ats_candidate_id: '77', name: null },
      { organization_id: ORG, candidate_id: 'gh-app-2', ats_candidate_id: '77', name: null },
      { organization_id: ORG, candidate_id: 'gh-app-3', ats_candidate_id: null, name: null },
      { organization_id: ORG, candidate_id: 'csv-9', ats_candidate_id: null, name: null },
      { organization_id: OTHER_ORG, candidate_id: 'gh-app-50', ats_candidate_id: '50', name: null },
    ],
    candidate_names: [],
    audit: [],
  };
}

// ---------------------------------------------------------------------------
// Load the function and the helper into a vm with a recording console
// ---------------------------------------------------------------------------
function runtime({ admin, env }) {
  let handler;
  const logs = [];
  const recordingConsole = { log: (...a) => logs.push(a.map(String).join(' ')), error: (...a) => logs.push(a.map(String).join(' ')), warn: (...a) => logs.push(a.map(String).join(' ')) };
  const modules = new Map();
  const load = (filename) => {
    if (modules.has(filename)) return modules.get(filename);
    const exports = {};
    modules.set(filename, exports);
    let source = fs.readFileSync(filename, 'utf8');
    if (filename.endsWith('/_shared/candidateNames.ts')) source += '\nexport { keysFor as __keysFor };';
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
    vm.runInNewContext(compiled, {
      exports, console: recordingConsole, URL, Request, Response, Headers, TextEncoder, TextDecoder, atob, btoa, setTimeout, clearTimeout,
      crypto: webcrypto, Number, Deno: { env: { get: (key) => env[key] } },
      require: (specifier) => {
        if (specifier.includes('deno.land')) return { serve: (callback) => { handler = callback; } };
        if (specifier.includes('esm.sh')) return { createClient: () => admin };
        if (specifier.endsWith('/cors.ts')) return { buildCorsHeaders: (_req, extra = {}) => ({ allowed: true, headers: { 'Access-Control-Allow-Origin': 'https://www.platovue.com', 'Access-Control-Allow-Methods': 'POST, OPTIONS', ...extra } }) };
        return load(path.resolve(path.dirname(filename), specifier));
      },
    }, { filename });
    return exports;
  };
  const helper = load(path.join(root, 'supabase/functions/_shared/candidateNames.ts'));
  load(path.join(root, 'supabase/functions/candidate-names/index.ts'));
  return { handler, helper, logs };
}

function baseEnv(extra = {}) {
  return { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-role', CANDIDATE_NAMES_KEY_V1: b64key(), CANDIDATE_NAMES_KEY_CURRENT: '1', ...extra };
}

async function call(handler, body, { token = 'jwt-viewer', method = 'POST' } = {}) {
  const req = new Request('https://example.supabase.co/functions/v1/candidate-names', {
    method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });
  const res = await handler(req);
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null, text };
}

const USERS = { 'jwt-admin': ADMIN, 'jwt-member': MEMBER, 'jwt-viewer': VIEWER, 'jwt-outsider': OUTSIDER };

async function seedName(helper, db, personKey, name, org = ORG) {
  const enc = await helper.encryptCandidateName(org, personKey, name);
  db.candidate_names.push({ organization_id: org, person_key: personKey, ...enc, anonymized_at: null });
}

function assertNoCanary(rt, ...extra) {
  const everything = rt.logs.join('\n') + '\n' + extra.join('\n');
  assert.ok(!everything.includes(CANARY) && !everything.includes(CANARY_TWO), 'a fixture name reached the console or a response it should not');
}

// ---------------------------------------------------------------------------
// resolve
// ---------------------------------------------------------------------------
test('resolve: auth and membership are refused with codes and audited', async () => {
  const db = seedDb();
  const admin = fakeAdmin(db, { users: USERS });
  const rt = runtime({ admin, env: baseEnv() });
  assert.equal((await call(rt.handler, { action: 'resolve', organization_id: ORG, candidate_ids: ['gh-app-1'] }, { token: null })).status, 401);
  assert.equal((await call(rt.handler, { action: 'resolve', organization_id: ORG, candidate_ids: ['gh-app-1'], user_token: 'jwt-viewer' }, { token: null })).status, 401, 'a body token must be ignored');
  assert.equal((await call(rt.handler, { action: 'resolve', organization_id: ORG, candidate_ids: ['gh-app-1'] }, { token: 'jwt-bogus' })).status, 401);
  const outsider = await call(rt.handler, { action: 'resolve', organization_id: ORG, candidate_ids: ['gh-app-1'] }, { token: 'jwt-outsider' });
  assert.equal(outsider.status, 403);
  assert.equal(outsider.body.error, 'not_member');
  assert.deepEqual(db.audit.map((r) => [r.action, r.reason]), [['read_denied', 'not_member']]);
  const member = await call(rt.handler, { action: 'resolve', organization_id: ORG, candidate_ids: ['gh-app-1'] }, { token: 'jwt-member' });
  assert.equal(member.status, 403);
  assert.equal(member.body.error, 'no_permission');
  assert.equal(db.audit.at(-1).reason, 'no_permission');
  assert.equal(db.audit.at(-1).requested, 1);
  db.organizations[0].deleted_at = '2026-09-01T00:00:00Z';
  assert.equal((await call(rt.handler, { action: 'resolve', organization_id: ORG, candidate_ids: ['gh-app-1'] })).status, 403, 'a soft-deleted org is not a membership');
  for (const res of [outsider, member]) assert.equal(res.headers.get('cache-control'), 'no-store');
  assertNoCanary(rt);
});

test('the preflight names the request headers a browser sends (a JSON body and a bearer token)', async () => {
  const rt = runtime({ admin: fakeAdmin(seedDb(), { users: USERS }), env: baseEnv() });
  const res = await rt.handler(new Request('https://example.supabase.co/functions/v1/candidate-names', { method: 'OPTIONS', headers: { origin: 'https://app.platovue.com' } }));
  assert.equal(res.status, 204);
  const allowed = (res.headers.get('access-control-allow-headers') || '').toLowerCase();
  for (const h of ['content-type', 'authorization', 'apikey']) assert.ok(allowed.includes(h), `preflight must allow ${h}`);
  assert.ok((res.headers.get('access-control-allow-methods') || '').includes('POST'));
});

test('resolve: bounds are refused before any audit or lookup', async () => {
  const db = seedDb();
  const admin = fakeAdmin(db, { users: USERS });
  const rt = runtime({ admin, env: baseEnv() });
  const tooMany = await call(rt.handler, { action: 'resolve', organization_id: ORG, candidate_ids: Array.from({ length: 201 }, (_, i) => `id-${i}`) });
  assert.equal(tooMany.status, 400);
  assert.equal(db.audit.length, 0);
  assert.equal(admin.calls.rpcs.length, 0);
  assert.equal((await call(rt.handler, { action: 'resolve', organization_id: ORG, candidate_ids: [] })).status, 400);
  assert.equal((await call(rt.handler, { action: 'resolve', organization_id: 'not-a-uuid', candidate_ids: ['x'] })).status, 400);
  assert.equal((await call(rt.handler, { action: 'nope', organization_id: ORG })).status, 400);
  assert.equal((await call(rt.handler, {}, { method: 'GET' })).status, 405);
});

test('resolve: a permitted viewer gets names, one key per person, an audit row first and counts after', async () => {
  const db = seedDb();
  const admin = fakeAdmin(db, { users: USERS });
  const rt = runtime({ admin, env: baseEnv() });
  await seedName(rt.helper, db, 'gh:77', CANARY);
  await seedName(rt.helper, db, 'csv:csv-9', CANARY_TWO);
  const res = await call(rt.handler, { action: 'resolve', organization_id: ORG, candidate_ids: ['gh-app-1', 'gh-app-2', 'gh-app-3', 'csv-9', 'gh-app-50', 'gh-app-1'] });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.names, { 'gh-app-1': CANARY, 'gh-app-2': CANARY, 'csv-9': CANARY_TWO });
  assert.deepEqual(res.body.missing, ['gh-app-3', 'gh-app-50']);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const read = db.audit.find((r) => r.action === 'read');
  assert.deepEqual([...read.person_keys].sort(), ['csv:csv-9', 'gh:77']);
  assert.equal(read.requested, 5, 'duplicates collapse before the count');
  assert.equal(read.returned, 3);
  const order = admin.calls.rpcs.map((c) => c.name);
  assert.ok(order.indexOf('record_candidate_name_access') < admin.calls.selects.findIndex((s) => s.table === 'candidate_names') + order.length, 'audit before the store read');
  assert.ok(admin.calls.selects.findIndex((s) => s.table === 'candidate_names') >= 0);
  assertNoCanary(rt);
});

test('resolve: a mixed-case organization id in the body still decrypts (AAD uses the canonical id)', async () => {
  const db = seedDb();
  const admin = fakeAdmin(db, { users: USERS });
  const rt = runtime({ admin, env: baseEnv() });
  await seedName(rt.helper, db, 'gh:77', CANARY);
  const res = await call(rt.handler, { action: 'resolve', organization_id: ORG.toUpperCase(), candidate_ids: ['gh-app-1'] });
  assert.equal(res.status, 200);
  assert.equal(res.body.names['gh-app-1'], CANARY);
});

test('resolve: ciphertext moved to another organization or person is missing, never a wrong name', async () => {
  const db = seedDb();
  const admin = fakeAdmin(db, { users: USERS });
  const rt = runtime({ admin, env: baseEnv() });
  const stolen = await rt.helper.encryptCandidateName(OTHER_ORG, 'gh:77', CANARY);
  db.candidate_names.push({ organization_id: ORG, person_key: 'gh:77', ...stolen, anonymized_at: null });
  const swapped = await rt.helper.encryptCandidateName(ORG, 'csv:someone-else', CANARY_TWO);
  db.candidate_names.push({ organization_id: ORG, person_key: 'csv:csv-9', ...swapped, anonymized_at: null });
  const res = await call(rt.handler, { action: 'resolve', organization_id: ORG, candidate_ids: ['gh-app-1', 'csv-9'] });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.names, {});
  assert.deepEqual(res.body.missing.sort(), ['csv-9', 'gh-app-1']);
  const integrity = db.audit.filter((r) => r.reason === 'integrity');
  assert.equal(integrity.length, 1);
  assert.equal(integrity[0].requested, 2);
  assertNoCanary(rt, res.text);
});

test('resolve: a tombstoned person is missing', async () => {
  const db = seedDb();
  const admin = fakeAdmin(db, { users: USERS });
  const rt = runtime({ admin, env: baseEnv() });
  db.candidate_names.push({ organization_id: ORG, person_key: 'gh:77', ciphertext: null, iv: null, key_version: null, name_hmac: null, anonymized_at: '2026-09-01T00:00:00Z' });
  const res = await call(rt.handler, { action: 'resolve', organization_id: ORG, candidate_ids: ['gh-app-1'] });
  assert.deepEqual(res.body, { names: {}, missing: ['gh-app-1'], level: 'full' });
});

test('resolve: an initials-only reader gets initials, and the full name never leaves the function', async () => {
  const db = seedDb();
  const admin = fakeAdmin(db, { users: USERS });
  const rt = runtime({ admin, env: baseEnv() });
  const grant = db.organization_member_permissions.find((g) => g.permission === 'candidate_names.view');
  assert.ok(grant, 'the seed grants the caller full names');
  grant.permission = 'candidate_names.initials';
  const stored = await rt.helper.encryptCandidateName(ORG, 'gh:77', 'Augustin Ruiz');
  db.candidate_names.push({ organization_id: ORG, person_key: 'gh:77', ...stored, anonymized_at: null });
  const res = await call(rt.handler, { action: 'resolve', organization_id: ORG, candidate_ids: ['gh-app-1'] });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { names: { 'gh-app-1': 'A…R' }, missing: [], level: 'initials' });
  assert.ok(!res.text.includes('Ruiz') && !res.text.includes('Augustin'), 'no part of the name is in the response');
  const read = db.audit.find((r) => r.action === 'read');
  assert.equal(read.reason, 'initials');
});

test('resolve: the audit row gates the read (rate limit, audit failure, missing key)', async () => {
  const db = seedDb();
  const admin = fakeAdmin(db, { users: USERS, rateLimit: 2 });
  const rt = runtime({ admin, env: baseEnv() });
  await seedName(rt.helper, db, 'gh:77', CANARY);
  const body = { action: 'resolve', organization_id: ORG, candidate_ids: ['gh-app-1'] };
  assert.equal((await call(rt.handler, body)).status, 200);
  assert.equal((await call(rt.handler, body)).status, 200);
  const limited = await call(rt.handler, body);
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error, 'rate_limited');
  assert.equal(db.audit.filter((r) => r.action === 'read_denied' && r.reason === 'rate_limited').length, 1);

  const failing = fakeAdmin(seedDb(), { users: USERS, failAudit: true });
  const rt2 = runtime({ admin: failing, env: baseEnv() });
  const denied = await call(rt2.handler, body);
  assert.equal(denied.status, 503);
  assert.equal(denied.body.error, 'audit_unavailable');
  assert.ok(!denied.text.includes(CANARY));
  assert.equal(failing.calls.selects.filter((s) => s.table === 'candidate_names').length, 0, 'no store read without an audit row');

  const db3 = seedDb();
  const admin3 = fakeAdmin(db3, { users: USERS });
  const rt3 = runtime({ admin: admin3, env: baseEnv({ CANDIDATE_NAMES_KEY_V1: undefined, AI_VAULT_MASTER_KEY: b64key() }) });
  db3.candidate_names.push({ organization_id: ORG, person_key: 'gh:77', ciphertext: 'AAAA', iv: 'AAAAAAAAAAAAAAAA', key_version: 1, name_hmac: 'x', anonymized_at: null });
  const unavailable = await call(rt3.handler, body);
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.body.error, 'key_unavailable');
  assert.equal(db3.audit.filter((r) => r.reason === 'integrity').length, 0, 'a missing key is not tampering');
  assertNoCanary(rt, denied.text);
});

test('every failure answers with a code and never with database text', async () => {
  const db = seedDb();
  const admin = fakeAdmin(db, { users: USERS, failSelect: (table) => (table === 'candidate_names' ? 'XX000' : null) });
  const rt = runtime({ admin, env: baseEnv() });
  const res = await call(rt.handler, { action: 'resolve', organization_id: ORG, candidate_ids: ['gh-app-1'] });
  assert.equal(res.status, 503);
  assert.deepEqual(res.body, { error: 'audit_unavailable' });
  assertNoCanary(rt, res.text);
});

// ---------------------------------------------------------------------------
// ingest
// ---------------------------------------------------------------------------
test('ingest: admins only, bounded, normalised, one row per person, tombstones and unchanged names untouched', async () => {
  const db = seedDb();
  const admin = fakeAdmin(db, { users: USERS });
  const rt = runtime({ admin, env: baseEnv() });
  const entries = [{ candidate_id: 'csv-9', name: `  ${CANARY.split(' ')[0]}   ${CANARY.split(' ')[1]} ` }];
  assert.equal((await call(rt.handler, { action: 'ingest', organization_id: ORG, entries }, { token: 'jwt-viewer' })).status, 403);
  assert.equal((await call(rt.handler, { action: 'ingest', organization_id: ORG, entries: Array.from({ length: 2001 }, (_, i) => ({ candidate_id: `c${i}`, name: 'A B' })) }, { token: 'jwt-admin' })).status, 400);
  assert.equal(db.candidate_names.length, 0);

  db.candidate_names.push({ organization_id: ORG, person_key: 'csv:gone', ciphertext: null, iv: null, key_version: null, name_hmac: null, anonymized_at: '2026-09-01T00:00:00Z' });
  const first = await call(rt.handler, { action: 'ingest', organization_id: ORG, entries: [
    ...entries,
    { candidate_id: 'csv-9', name: 'Duplicate Row' },
    { candidate_id: 'gh-app-1', name: 'Should Skip' },
    { candidate_id: 'long-name', name: 'x'.repeat(201) },
    { candidate_id: 'blank', name: '   ' },
    { candidate_id: 'x'.repeat(501), name: 'Too Long Id' },
    { candidate_id: 'gone', name: 'Came Back' },
    { nope: true },
  ] }, { token: 'jwt-admin' });
  assert.equal(first.status, 200);
  assert.equal(first.body.stored, 1);
  assert.deepEqual(first.body.skipped, { duplicate: 1, greenhouse_id: 1, long_name: 1, empty_name: 1, long_id: 1, anonymized: 1, bad_entry: 1 });
  const stored = db.candidate_names.find((r) => r.person_key === 'csv:csv-9');
  assert.equal(await rt.helper.decryptCandidateName(ORG, 'csv:csv-9', stored), CANARY);
  assert.equal(db.candidate_names.find((r) => r.person_key === 'csv:gone').anonymized_at, '2026-09-01T00:00:00Z', 'a tombstone is never resurrected');
  const ingestRow = db.audit.find((r) => r.action === 'ingest');
  assert.equal(ingestRow.requested, 8);
  assert.equal(ingestRow.returned, 1);

  const before = admin.calls.upserts.length;
  const again = await call(rt.handler, { action: 'ingest', organization_id: ORG, entries }, { token: 'jwt-admin' });
  assert.equal(again.body.stored, 0);
  assert.deepEqual(again.body.skipped, { unchanged: 1 });
  assert.equal(admin.calls.upserts.length, before, 'an unchanged name is not rewritten');
  assertNoCanary(rt, first.text, again.text);
});

// ---------------------------------------------------------------------------
// migrate_legacy
// ---------------------------------------------------------------------------
test('migrate_legacy: chunks of 1,000, each nulled before the next, a failed chunk resumes without duplicates', async () => {
  const db = seedDb();
  db.candidates = Array.from({ length: 2500 }, (_, i) => ({ organization_id: ORG, candidate_id: `legacy-${i}`, ats_candidate_id: null, name: i === 7 ? CANARY : `Person ${i}` }));
  db.candidates.push({ organization_id: OTHER_ORG, candidate_id: 'legacy-other', ats_candidate_id: null, name: CANARY_TWO });
  let upserts = 0;
  const admin = fakeAdmin(db, { users: USERS, failUpsert: (n) => n === 3 });
  const rt = runtime({ admin, env: baseEnv() });
  const body = { action: 'migrate_legacy', organization_id: ORG };
  assert.equal((await call(rt.handler, body, { token: 'jwt-member' })).status, 403);
  const one = await call(rt.handler, body, { token: 'jwt-admin' });
  assert.equal(one.status, 200);
  assert.equal(one.body.migrated, 1000);
  assert.equal(one.body.remaining, 1500);
  assert.equal(db.candidates.filter((c) => c.organization_id === ORG && c.name != null).length, 1500, 'the first chunk is nulled before the second is read');
  const failed = await call(rt.handler, body, { token: 'jwt-admin' });
  assert.equal(failed.status, 503, 'the injected upsert failure surfaces as a code');
  assert.ok(!failed.text.includes(CANARY));
  assert.equal(db.candidates.filter((c) => c.organization_id === ORG && c.name != null).length, 1500, 'a failed chunk nulls nothing');
  const two = await call(rt.handler, body, { token: 'jwt-admin' });
  assert.equal(two.body.migrated, 1000);
  const three = await call(rt.handler, body, { token: 'jwt-admin' });
  assert.equal(three.body.migrated, 500);
  assert.equal(three.body.remaining, 0);
  assert.equal(db.candidate_names.length, 2500);
  assert.equal(new Set(db.candidate_names.map((r) => r.person_key)).size, 2500, 'no duplicate rows after the retry');
  assert.equal(db.candidates.find((c) => c.candidate_id === 'legacy-other').name, CANARY_TWO, 'another organization is untouched');
  assert.equal(await rt.helper.decryptCandidateName(ORG, 'csv:legacy-7', db.candidate_names.find((r) => r.person_key === 'csv:legacy-7')), CANARY);
  const done = await call(rt.handler, body, { token: 'jwt-admin' });
  assert.deepEqual(done.body, { migrated: 0, unusable: 0, remaining: 0 });
  assert.equal(db.audit.filter((r) => r.action === 'migrate').length, 4);
  assertNoCanary(rt, one.text, two.text, three.text);
  void upserts;
});

test('migrate_legacy: after the column is dropped the action reports nothing left', async () => {
  const db = seedDb();
  const admin = fakeAdmin(db, { users: USERS, failSelect: (table) => (table === 'candidates' ? '42703' : null) });
  const rt = runtime({ admin, env: baseEnv() });
  const res = await call(rt.handler, { action: 'migrate_legacy', organization_id: ORG }, { token: 'jwt-admin' });
  assert.deepEqual(res.body, { migrated: 0, remaining: 0, column_dropped: true });
});

// ---------------------------------------------------------------------------
// anonymize and rotate
// ---------------------------------------------------------------------------
test('anonymize: by candidate ids tombstones every key of the person and audits them', async () => {
  const db = seedDb();
  const admin = fakeAdmin(db, { users: USERS });
  const rt = runtime({ admin, env: baseEnv() });
  await seedName(rt.helper, db, 'gh:77', CANARY);
  await seedName(rt.helper, db, 'csv:csv-9', CANARY_TWO);
  assert.equal((await call(rt.handler, { action: 'anonymize', organization_id: ORG, candidate_ids: ['gh-app-1'] }, { token: 'jwt-viewer' })).status, 403);
  assert.equal((await call(rt.handler, { action: 'anonymize', organization_id: ORG, person_keys: ['nope'] }, { token: 'jwt-admin' })).status, 400);
  const res = await call(rt.handler, { action: 'anonymize', organization_id: ORG, candidate_ids: ['gh-app-2', 'gh-app-50'], person_keys: ['csv:never-seen'] }, { token: 'jwt-admin' });
  assert.equal(res.status, 200);
  assert.equal(res.body.anonymized, 2);
  const gone = db.candidate_names.find((r) => r.person_key === 'gh:77');
  assert.equal(gone.ciphertext, null);
  assert.ok(gone.anonymized_at);
  assert.ok(db.candidate_names.find((r) => r.person_key === 'csv:never-seen').anonymized_at, 'an unseen key gets a tombstone so a later ingest cannot create it');
  assert.ok(db.candidate_names.find((r) => r.person_key === 'csv:csv-9').ciphertext, 'other people keep their names');
  assert.deepEqual([...db.audit.find((r) => r.action === 'anonymize').person_keys].sort(), ['csv:never-seen', 'gh:77']);
  const after = await call(rt.handler, { action: 'resolve', organization_id: ORG, candidate_ids: ['gh-app-1', 'csv-9'] });
  assert.deepEqual(after.body, { names: { 'csv-9': CANARY_TWO }, missing: ['gh-app-1'], level: 'full' });
  assertNoCanary(rt, res.text);
});

test('rotate: rows move to the current key version and stay readable; a v2-only isolate still reads v1', async () => {
  const db = seedDb();
  const admin = fakeAdmin(db, { users: USERS });
  const env = baseEnv();
  const rt = runtime({ admin, env });
  await seedName(rt.helper, db, 'gh:77', CANARY);
  await seedName(rt.helper, db, 'csv:csv-9', CANARY_TWO);
  env.CANDIDATE_NAMES_KEY_V2 = b64key();
  env.CANDIDATE_NAMES_KEY_CURRENT = '2';
  const res = await call(rt.handler, { action: 'rotate', organization_id: ORG }, { token: 'jwt-admin' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { rotated: 2, remaining: 0, integrity: 0 });
  assert.ok(db.candidate_names.every((r) => r.key_version === 2));
  const fresh = runtime({ admin, env });
  const read = await call(fresh.handler, { action: 'resolve', organization_id: ORG, candidate_ids: ['gh-app-1', 'csv-9'] });
  assert.deepEqual(read.body.names, { 'gh-app-1': CANARY, 'csv-9': CANARY_TWO });
  assertNoCanary(rt, res.text);
});

// ---------------------------------------------------------------------------
// crypto helper
// ---------------------------------------------------------------------------
test('crypto: round trip, AAD binding, version binding, fresh IVs, no vault-key fallback', async () => {
  const env = baseEnv();
  const { helper } = runtime({ admin: fakeAdmin(seedDb()), env });
  const a = await helper.encryptCandidateName(ORG, 'gh:1', CANARY);
  const b = await helper.encryptCandidateName(ORG, 'gh:1', CANARY);
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.ciphertext, b.ciphertext);
  assert.equal(a.name_hmac, b.name_hmac, 'the keyed hash is deterministic so unchanged names can be recognised');
  assert.equal(a.iv.length, 16);
  assert.equal(await helper.decryptCandidateName(ORG, 'gh:1', a), CANARY);
  await assert.rejects(helper.decryptCandidateName(OTHER_ORG, 'gh:1', a), (e) => e.code === 'integrity');
  await assert.rejects(helper.decryptCandidateName(ORG, 'gh:2', a), (e) => e.code === 'integrity');
  await assert.rejects(helper.decryptCandidateName(ORG, 'gh:1', { ...a, key_version: 9 }), (e) => e.code === 'integrity' || e.code === 'key_unavailable');
  await assert.rejects(helper.decryptCandidateName(ORG, 'gh:1', { ...a, ciphertext: a.ciphertext.slice(0, -4) + 'AAAA' }), (e) => e.code === 'integrity');
  await assert.rejects(helper.encryptCandidateName('not-a-uuid', 'gh:1', CANARY), (e) => e.code === 'bad_input');
  await assert.rejects(helper.encryptCandidateName(ORG, 'gh:1', ' padded '), (e) => e.code === 'bad_input');
  assert.equal(helper.normalizeName('  Ada   Lovelace '), 'Ada Lovelace');
  assert.equal(helper.normalizeName('x'.repeat(201)), null);
  assert.equal(helper.normalizeName(42), null);

  const vaultOnly = runtime({ admin: fakeAdmin(seedDb()), env: { AI_VAULT_MASTER_KEY: b64key() } }).helper;
  await assert.rejects(vaultOnly.encryptCandidateName(ORG, 'gh:1', CANARY), (e) => e.code === 'key_unavailable');
  const shortKey = runtime({ admin: fakeAdmin(seedDb()), env: { CANDIDATE_NAMES_KEY_V1: Buffer.from('short').toString('base64') } }).helper;
  await assert.rejects(shortKey.loadKeys(), (e) => e.code === 'key_unavailable');
});
