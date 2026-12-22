// The PlatoVue MCP contract (docs/connect-claude.md). Connected clients cache
// the tool list until the user reconnects, so a tool, an input, an enum value,
// a default or an answer key that disappears breaks people silently. This test
// records the live surface in scripts/mcp-contract/baseline.json and fails on
// any breaking change against it; additions pass.
//
//   node --test scripts/test-mcp-contract.js               check (part of qa:security)
//   node scripts/test-mcp-contract.js --update-baseline    rewrite the baseline on purpose
//
// What is recorded per tool: name, title, a hash of the description, the input
// schema as tools/list serves it (less its prose), annotations, and the top-level keys of one
// successful fixture answer (the real server bundle over a small neutral
// organization, through a fake Supabase client: no network, no database).
//
// Breaking (fails): a tool removed; an input property removed; an enum value
// removed; a new required property; a narrowed type (a type no longer
// accepted, or a new enum on a property that had none); additionalProperties
// closed; a default changed or removed; a top-level answer key removed.
// Everything else (new tools, inputs, enum values, keys, defaults where there
// were none, a new title or description) passes and is listed.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const BASELINE = path.resolve(__dirname, 'mcp-contract/baseline.json');
const UPDATE = process.argv.includes('--update-baseline');

// ---------------------------------------------------------------------------
// The comparison (pure)

const typesOf = schema => {
  if (!schema || schema.type === undefined) return null; // any type
  return Array.isArray(schema.type) ? schema.type : [schema.type];
};

/** Breaking changes between two property (or items) schemas, as plain sentences. */
function compareSchema(where, before, after, out) {
  const was = typesOf(before);
  const now = typesOf(after);
  if (was && now) {
    for (const t of was) {
      // integer still accepted by number
      if (!now.includes(t) && !(t === 'integer' && now.includes('number'))) out.breaking.push(`${where} no longer accepts type "${t}" (now ${now.join('|')})`);
    }
  } else if (!was && now) {
    out.breaking.push(`${where} narrowed from any type to ${now.join('|')}`);
  }
  if (Array.isArray(before?.enum)) {
    const nowEnum = Array.isArray(after?.enum) ? after.enum : null;
    if (nowEnum) {
      for (const v of before.enum) if (!nowEnum.some(x => JSON.stringify(x) === JSON.stringify(v))) out.breaking.push(`${where} lost enum value ${JSON.stringify(v)}`);
      for (const v of nowEnum) if (!before.enum.some(x => JSON.stringify(x) === JSON.stringify(v))) out.additions.push(`${where} gained enum value ${JSON.stringify(v)}`);
    }
  } else if (Array.isArray(after?.enum)) {
    out.breaking.push(`${where} is now limited to ${JSON.stringify(after.enum)}`);
  }
  if (before && 'default' in before) {
    if (!after || !('default' in after)) out.breaking.push(`${where} lost its default ${JSON.stringify(before.default)}`);
    else if (JSON.stringify(before.default) !== JSON.stringify(after.default)) out.breaking.push(`${where} default changed from ${JSON.stringify(before.default)} to ${JSON.stringify(after.default)}`);
  } else if (after && 'default' in after) {
    out.additions.push(`${where} gained default ${JSON.stringify(after.default)}`);
  }
  if (before?.items || after?.items) compareSchema(`${where} items`, before?.items, after?.items, out);
  if (before?.properties) compareObject(where, before, after || {}, out);
}

function compareObject(where, before, after, out) {
  const props = before.properties || {};
  const nowProps = after.properties || {};
  for (const [key, schema] of Object.entries(props)) {
    if (!(key in nowProps)) { out.breaking.push(`${where}: input "${key}" was removed`); continue; }
    compareSchema(`${where}: input "${key}"`, schema, nowProps[key], out);
  }
  for (const key of Object.keys(nowProps)) if (!(key in props)) out.additions.push(`${where}: new input "${key}"`);
  const wasRequired = new Set(before.required || []);
  for (const key of after.required || []) {
    if (!wasRequired.has(key)) out.breaking.push(`${where}: input "${key}" is now required`);
  }
  if (before.additionalProperties !== false && after.additionalProperties === false) {
    out.breaking.push(`${where}: no longer accepts extra inputs (additionalProperties false)`);
  }
}

/** Compare a recorded contract with the current one. */
function compareContract(baseline, current) {
  const out = { breaking: [], additions: [], notes: [] };
  for (const [name, was] of Object.entries(baseline.tools)) {
    const now = current.tools[name];
    if (!now) { out.breaking.push(`${name}: tool was removed`); continue; }
    compareObject(name, was.input_schema || {}, now.input_schema || {}, out);
    const keys = new Set(now.output_keys || []);
    for (const key of was.output_keys || []) if (!keys.has(key)) out.breaking.push(`${name}: answer key "${key}" was removed`);
    for (const key of now.output_keys || []) if (!(was.output_keys || []).includes(key)) out.additions.push(`${name}: new answer key "${key}"`);
    if (was.title !== now.title) out.notes.push(`${name}: title changed`);
    if (was.description_sha256 !== now.description_sha256) out.notes.push(`${name}: description changed`);
    if (JSON.stringify(was.annotations ?? null) !== JSON.stringify(now.annotations ?? null)) out.notes.push(`${name}: annotations changed`);
  }
  for (const name of Object.keys(current.tools)) if (!baseline.tools[name]) out.additions.push(`${name}: new tool`);
  return out;
}

// ---------------------------------------------------------------------------
// The live surface: tools/list plus one fixture answer per tool

const ORG = '10000000-0000-0000-0000-00000000000c';
const USER = '20000000-0000-0000-0000-000000000009';
const SUPABASE_URL = 'https://proj.supabase.co';
const env = { SUPABASE_URL, REACT_APP_SUPABASE_ANON_KEY: 'anon', MCP_SERVER_URL: 'https://app.platovue.com/api/mcp', APP_ORIGIN: 'https://app.platovue.com' };
const AS_OF = new Date('2026-10-13T06:00:00.000Z');

/** A small neutral organization: two managers, two recruiters, three roles, a hire, offers and exits. */
function rawRows() {
  const at = '2025-01-01T00:00:00Z';
  const users = [
    { user_id: 'gh-hm-1', organization_id: ORG, role: 'HiringManager', name: 'Avery Lane', email: 'avery@example.test', recruiter_status: null, ats_created_at: at },
    { user_id: 'gh-hm-2', organization_id: ORG, role: 'HiringManager', name: 'Vance Moss', email: 'vance@example.test', recruiter_status: null, ats_created_at: at },
    { user_id: 'gh-recruiter-1', organization_id: ORG, role: 'Recruiter', name: 'Casey Rivera', email: 'casey@example.test', recruiter_status: 'active', ats_created_at: at },
    { user_id: 'gh-recruiter-2', organization_id: ORG, role: 'Recruiter', name: 'Drew Park', email: 'drew@example.test', recruiter_status: 'active', ats_created_at: at },
  ];
  const req = (id, n, title, fn, hm, rec, opened) => ({ req_id: id, organization_id: ORG, req_number: n, req_title: title, function: fn, cost_center: `CC-${fn}`, hiring_manager_id: hm, recruiter_id: rec, status: 'Open', opened_at: opened, closed_at: null, location_city: 'Lakeside', location_region: 'AMER', location_type: 'Hybrid', raw_data: { gh_job_id: Number(id.replace(/\D/g, '')) } });
  const requisitions = [
    req('gh-job-201', 'JR-201', 'Data Engineer', 'Engineering', 'gh-hm-1', 'gh-recruiter-1', '2026-07-01T12:00:00Z'),
    req('gh-job-202', 'JR-202', 'Account Executive', 'Sales', 'gh-hm-2', 'gh-recruiter-2', '2026-05-01T12:00:00Z'),
    req('gh-job-203', 'JR-203', 'Platform Engineer', 'Engineering', 'gh-hm-1', 'gh-recruiter-1', '2026-08-15T12:00:00Z'),
  ];
  const cand = (id, r, over = {}) => ({ candidate_id: id, organization_id: ORG, req_id: r, applied_at: '2026-09-01T12:00:00Z', current_stage: 'SCREEN', current_stage_entered_at: '2026-09-29T12:00:00Z', disposition: 'Active', source: 'LinkedIn', source_type: 'Prospecting', raw_source: 'LinkedIn', ...over });
  const candidates = [
    cand('k1', 'gh-job-201'),
    cand('k2', 'gh-job-201', { current_stage: 'ONSITE', current_stage_entered_at: '2026-10-07T12:00:00Z' }),
    cand('k3', 'gh-job-202', { current_stage: 'OFFER', offer_extended_at: '2026-10-06T12:00:00Z' }),
    cand('k4', 'gh-job-202', { current_stage: 'HIRED', disposition: 'Hired', hired_at: '2026-09-25T12:00:00Z', offer_extended_at: '2026-09-20T12:00:00Z', offer_accepted_at: '2026-09-25T12:00:00Z', planned_start_at: '2026-10-05T00:00:00Z' }),
    cand('k5', 'gh-job-203', { current_stage: 'SCREEN', disposition: 'Rejected', rejected_at: '2026-10-03T12:00:00Z', rejection_reason: null }),
    cand('k6', 'gh-job-203', { current_stage: 'SCREEN', disposition: 'Withdrawn', withdrawn_at: '2026-10-04T12:00:00Z' }),
  ];
  let n = 0;
  const ev = (cid, r, to, eventAt, type = 'STAGE_CHANGE') => ({ event_id: `x${++n}`, organization_id: ORG, candidate_id: cid, req_id: r, event_type: type, from_stage: null, to_stage: to, actor_user_id: 'gh-recruiter-1', event_at: eventAt, metadata: null });
  const events = [
    ev('k1', 'gh-job-201', 'SCREEN', '2026-09-29T12:00:00Z'),
    ev('k2', 'gh-job-201', 'SCREEN', '2026-09-30T12:00:00Z'),
    ev('k2', 'gh-job-201', 'HM_SCREEN', '2026-10-02T12:00:00Z'),
    ev('k2', 'gh-job-201', 'ONSITE', '2026-10-07T12:00:00Z'),
    ev('k3', 'gh-job-202', 'SCREEN', '2026-09-22T12:00:00Z'),
    ev('k3', 'gh-job-202', 'OFFER', '2026-10-06T12:00:00Z'),
    ev('k4', 'gh-job-202', 'SCREEN', '2026-09-10T12:00:00Z'),
    ev('k4', 'gh-job-202', 'OFFER', '2026-09-20T12:00:00Z'),
    ev('k4', 'gh-job-202', 'HIRED', '2026-09-25T12:00:00Z'),
    ev('k5', 'gh-job-203', 'SCREEN', '2026-09-30T12:00:00Z'),
    ev('k5', 'gh-job-203', 'REJECTED', '2026-10-03T12:00:00Z', 'REJECTION_SENT'),
    ev('k6', 'gh-job-203', 'SCREEN', '2026-09-29T12:00:00Z'),
    ev('k6', 'gh-job-203', 'WITHDREW', '2026-10-04T12:00:00Z', 'CANDIDATE_WITHDREW'),
  ];
  return { requisitions, candidates, events, users };
}

function fixtureDb(bundle) {
  const raw = rawRows();
  const payLines = bundle.splitPay(raw);
  const rows = bundle.prepareOrgRows(raw, { timezone: 'UTC' });
  const { head, chunks } = bundle.serializeSnapshot(rows, { asOf: AS_OF, builderVersion: 'contract/1', timezone: 'UTC', pay: payLines });
  // The cached pack the unfiltered tools read: the bundle's own pack over the default scope.
  const anonLabels = bundle.anonLabelsFrom(bundle.buildAnonymizationMaps(rows.users, rows.requisitions));
  const resolved = bundle.resolveScope({}, { users: rows.users, requisitions: rows.requisitions, orgStructure: null, showPeopleNames: false, timezone: 'UTC', now: AS_OF, anonLabels });
  if (!resolved.ok) throw new Error(`fixture scope: ${resolved.error}`);
  const { pack } = bundle.filteredPack(rows, resolved.scope, { orgId: ORG, orgName: 'Example Co', now: AS_OF });
  return {
    organizations: [{ id: ORG, name: 'Example Co', mcp_show_people_names: false }],
    mcp_row_snapshot_heads: [{ ...head, organization_id: ORG }],
    mcp_row_snapshot_chunks: chunks.map(c => ({ ...c, organization_id: ORG, snapshot_id: head.snapshot_id })),
    mcp_pack_cache: ['last_90d', 'last_365d'].map(scope => ({ organization_id: ORG, scope_key: scope, pack, as_of: AS_OF.toISOString(), built_at: AS_OF.toISOString(), timezone: 'UTC' })),
    benchmark_snapshots: [{ organization_id: ORG, metric_key: 'ttf_days', period: 'trailing_90d', value: 40, sample_size: 12, computed_at: AS_OF.toISOString() }],
  };
}

function fakeSupabase(db) {
  return {
    async rpc(name, args) {
      if (name === 'mcp_user_organizations') return { data: [{ organization_id: ORG, name: 'Example Co', role: 'admin' }], error: null };
      if (name === 'mcp_record_call') return { data: 'ok', error: null };
      if (name === 'mcp_record_outcome' || name === 'mcp_pack_request') return { data: null, error: null };
      if (name === 'read_org_structure') return { data: null, error: null };
      if (name === 'benchmark_cohort') return { data: { metric_key: args.p_metric, period: args.p_period, organizations: 2, median: null, suppressed: true, reason: 'too_few_organizations' }, error: null };
      if (name === 'merge_user_preferences') {
        const row = (db.user_preferences ||= [])[0] || (db.user_preferences.push({ user_id: USER, preferences: {} }), db.user_preferences[0]);
        row.preferences = { ...(row.preferences || {}), ...(args.p_patch || {}) };
        return { data: row.preferences, error: null };
      }
      return { data: null, error: { message: `unknown rpc ${name}` } };
    },
    from(table) {
      const filters = [];
      const rows = () => {
        let out = [...(db[table] || [])];
        for (const [kind, col, val] of filters) {
          if (kind === 'eq') out = out.filter(r => r[col] === val);
          if (kind === 'in') out = out.filter(r => val.includes(r[col]));
        }
        return out;
      };
      const q = {
        select() { return q; }, eq(c, v) { filters.push(['eq', c, v]); return q; }, in(c, v) { filters.push(['in', c, v]); return q; },
        order() { return q; }, range() { return q; },
        maybeSingle: async () => ({ data: rows()[0] || null, error: null }),
        then(resolve) { return resolve({ data: rows(), error: null }); },
        insert: async (list) => { (db[table] ||= []).push(...list); return { data: null, error: null }; },
      };
      return q;
    },
  };
}

/** One deterministic successful call per tool, in order (the view tools share one account). */
const FIXTURE_CALLS = [
  ['list_organizations', {}],
  ['get_overview', {}],
  ['get_pipeline', {}],
  ['get_people', {}],
  ['get_actions', {}],
  ['get_outreach', {}],
  ['ask', { question: 'what is on fire' }],
  ['get_funnel_weekly', {}],
  ['get_reqs', {}],
  ['get_offers', {}],
  ['get_dispositions', {}],
  ['get_source_performance', {}],
  ['get_conversion', {}],
  ['get_blueprint', { function: 'Sales' }],
  ['save_view', { name: 'team-west', departments: ['Engineering'] }],
  ['list_views', {}],
  ['delete_view', { name: 'team-west' }],
  ['create_leader_link', { departments: ['Engineering'], hiring_managers: ['gh-hm-1'] }],
  ['glossary', {}],
  ['get_benchmarks', {}],
];

let jose; let keys; let serverModule; let snapshotModule; let bundle;

async function loadModules() {
  jose = await import('jose');
  const pair = await jose.generateKeyPair('ES256');
  const jwk = await jose.exportJWK(pair.publicKey); jwk.kid = 'k'; jwk.alg = 'ES256';
  keys = { privateKey: pair.privateKey, jwks: jose.createLocalJWKSet({ keys: [jwk] }) };
  serverModule = await import(path.resolve(__dirname, '../api/mcp.mjs'));
  snapshotModule = await import(path.resolve(__dirname, '../server/mcpSnapshot.mjs'));
  bundle = await import(path.resolve(__dirname, '../server/assistant.bundle.mjs'));
}

async function rpc(db, method, params) {
  snapshotModule.resetWarmSnapshots();
  const token = await new jose.SignJWT({ role: 'authenticated', client_id: 'contract-test' }).setProtectedHeader({ alg: 'ES256', kid: 'k' })
    .setIssuer(`${SUPABASE_URL}/auth/v1`).setSubject(USER).setAudience('authenticated').setIssuedAt().setExpirationTime('1h').sign(keys.privateKey);
  const handler = serverModule.createHandler({
    env, jwks: keys.jwks, createClient: async () => fakeSupabase(db), loadBundle: async () => bundle, log: () => {},
    fetch: async () => new Response('{}'),
  });
  const response = await handler(new Request('https://app.platovue.com/api/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }));
  const body = await response.text();
  return JSON.parse((body.split('\n').find(l => l.startsWith('data: ')) || body).replace(/^data: /, ''));
}

/** A schema without its prose: wording is not contract, and the hash above covers the tool's own description. */
function withoutDescriptions(value) {
  if (Array.isArray(value)) return value.map(withoutDescriptions);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([key, inner]) => !(key === 'description' && typeof inner === 'string')).map(([key, inner]) => [key, withoutDescriptions(inner)]));
  }
  return value;
}

/** The contract as served now. Throws when a fixture call does not succeed (an error shape must never be recorded). */
async function currentContract() {
  const db = fixtureDb(bundle);
  const listed = await rpc(db, 'tools/list', {});
  const tools = {};
  for (const tool of listed.result.tools) {
    tools[tool.name] = {
      title: tool.title ?? null,
      description_sha256: crypto.createHash('sha256').update(tool.description || '').digest('hex'),
      input_schema: withoutDescriptions(tool.inputSchema),
      annotations: tool.annotations ?? null,
      output_keys: null,
    };
  }
  for (const [name, args] of FIXTURE_CALLS) {
    const reply = await rpc(db, 'tools/call', { name, arguments: args });
    const text = reply.result?.content?.[0]?.text;
    let payload = null;
    try { payload = JSON.parse(text); } catch { /* not JSON */ }
    if (!payload || reply.result.isError || payload.error) {
      throw new Error(`The contract fixture call ${name} did not succeed: ${String(text ?? JSON.stringify(reply)).slice(0, 300)}`);
    }
    if (!tools[name]) throw new Error(`Fixture call ${name} names a tool that tools/list does not list`);
    tools[name].output_keys = Object.keys(payload).sort();
  }
  const missing = Object.keys(tools).filter(name => !tools[name].output_keys);
  if (missing.length) throw new Error(`No fixture call for: ${missing.join(', ')}. Add one to FIXTURE_CALLS.`);
  return { tools: Object.fromEntries(Object.entries(tools).sort(([a], [b]) => a.localeCompare(b))) };
}

// ---------------------------------------------------------------------------

if (UPDATE) {
  (async () => {
    await loadModules();
    const current = await currentContract();
    if (fs.existsSync(BASELINE)) {
      const diff = compareContract(JSON.parse(fs.readFileSync(BASELINE, 'utf8')), current);
      for (const line of diff.breaking) console.log(`BREAKING  ${line}`);
      for (const line of diff.additions) console.log(`added     ${line}`);
      for (const line of diff.notes) console.log(`changed   ${line}`);
    }
    fs.mkdirSync(path.dirname(BASELINE), { recursive: true });
    fs.writeFileSync(BASELINE, `${JSON.stringify(current, null, 2)}\n`);
    console.log(`Wrote ${path.relative(process.cwd(), BASELINE)} (${Object.keys(current.tools).length} tools).`);
  })().catch(error => { console.error(error); process.exit(1); });
} else {
  before(loadModules);

  test('the live tool surface has no breaking change against the baseline', async () => {
    assert.ok(fs.existsSync(BASELINE), 'No baseline: run node scripts/test-mcp-contract.js --update-baseline');
    const baseline = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
    const current = await currentContract();
    const diff = compareContract(baseline, current);
    for (const line of [...diff.additions, ...diff.notes]) console.log(`# contract: ${line}`);
    assert.deepEqual(diff.breaking, [], `Breaking MCP contract changes:\n  ${diff.breaking.join('\n  ')}\nOld clients cache the tool list, so these break them. Keep the old shape; add beside it. Only if the break is intended and the owner agreed: node scripts/test-mcp-contract.js --update-baseline`);
  });

  // Self-tests: the checker catches each kind of break and lets additions through.
  const sample = () => ({
    tools: {
      get_reqs: {
        title: 'Requisitions', description_sha256: 'a', annotations: null, output_keys: ['count', 'reqs'],
        input_schema: { type: 'object', additionalProperties: false, properties: {
          status: { type: 'string', enum: ['open', 'closed', 'all'], default: 'open' },
          req_ids: { type: 'array', items: { type: 'string' } },
          weeks: { type: 'integer' },
        } },
      },
      glossary: { title: 'Glossary', description_sha256: 'b', annotations: null, output_keys: ['glossary'], input_schema: { type: 'object', properties: {} } },
    },
  });
  const clone = value => JSON.parse(JSON.stringify(value));
  const breaks = (mutate) => { const after = clone(sample()); mutate(after); return compareContract(sample(), after).breaking; };

  test('self-test: a removed enum value fails, naming the tool and field', () => {
    const found = breaks(c => { c.tools.get_reqs.input_schema.properties.status.enum = ['open', 'all']; });
    assert.deepEqual(found, ['get_reqs: input "status" lost enum value "closed"']);
  });

  test('self-test: a removed input fails, naming the tool and field', () => {
    const found = breaks(c => { delete c.tools.get_reqs.input_schema.properties.req_ids; });
    assert.deepEqual(found, ['get_reqs: input "req_ids" was removed']);
  });

  test('self-test: a removed tool fails, naming it', () => {
    assert.deepEqual(breaks(c => { delete c.tools.glossary; }), ['glossary: tool was removed']);
  });

  test('self-test: a new required input, a narrowed type, a changed default, a removed answer key and closed extras each fail', () => {
    assert.deepEqual(breaks(c => { c.tools.get_reqs.input_schema.required = ['status']; }), ['get_reqs: input "status" is now required']);
    assert.deepEqual(breaks(c => { c.tools.get_reqs.input_schema.properties.req_ids.items.type = 'integer'; }), ['get_reqs: input "req_ids" items no longer accepts type "string" (now integer)']);
    assert.deepEqual(breaks(c => { c.tools.get_reqs.input_schema.properties.status.default = 'all'; }), ['get_reqs: input "status" default changed from "open" to "all"']);
    assert.deepEqual(breaks(c => { c.tools.get_reqs.output_keys = ['reqs']; }), ['get_reqs: answer key "count" was removed']);
    assert.deepEqual(breaks(c => { c.tools.glossary.input_schema.additionalProperties = false; }), ['glossary: no longer accepts extra inputs (additionalProperties false)']);
    assert.deepEqual(breaks(c => { c.tools.get_reqs.input_schema.properties.weeks.enum = [1, 2]; }), ['get_reqs: input "weeks" is now limited to [1,2]']);
  });

  test('self-test: additions and wording changes pass', () => {
    const after = clone(sample());
    after.tools.get_reqs.input_schema.properties.status.enum.push('draft');
    after.tools.get_reqs.input_schema.properties.cursor = { type: 'string' };
    after.tools.get_reqs.input_schema.properties.weeks.type = ['integer', 'string'];
    after.tools.get_reqs.input_schema.properties.weeks.default = 6;
    after.tools.get_reqs.output_keys.push('has_more');
    after.tools.get_reqs.description_sha256 = 'changed';
    after.tools.get_reqs.annotations = { readOnlyHint: true };
    after.tools.new_tool = { title: 'New', description_sha256: 'c', annotations: null, output_keys: [], input_schema: { type: 'object', properties: {} } };
    const diff = compareContract(sample(), after);
    assert.deepEqual(diff.breaking, []);
    assert.equal(diff.additions.length, 5);
    assert.deepEqual(diff.notes, ['get_reqs: description changed', 'get_reqs: annotations changed']);
  });
}
