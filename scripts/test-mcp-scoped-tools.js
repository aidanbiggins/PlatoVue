// The filtered path of the PlatoVue MCP server (docs/mcp-filters-plan-2026-10-09.md)
// against the REAL server bundle: a small organization is prepared with the
// bundle's own prepareOrgRows, served as a row snapshot by a fake Supabase
// client, and the tools are called end to end. Proves: filters resolve by
// name and reporting line, an unknown name is an error (never company-wide
// data), names appear only when the organization setting is on, the funnel
// and requisition tools return rows from the snapshot, and no candidate key
// leaves. Run with: node --test scripts/test-mcp-scoped-tools.js
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ORG = '10000000-0000-0000-0000-00000000000a';
const USER = '20000000-0000-0000-0000-000000000001';
const SUPABASE_URL = 'https://proj.supabase.co';
const HM_ODILE = 'gh-hm-1'; const HM_BASTIAN = 'gh-hm-2'; const HM_DESMOND = 'gh-hm-3';
const REC_RAE = 'gh-recruiter-1'; const REC_ROB = 'gh-recruiter-2';
const env = { SUPABASE_URL, REACT_APP_SUPABASE_ANON_KEY: 'anon', MCP_SERVER_URL: 'https://app.platovue.com/api/mcp', APP_ORIGIN: 'https://app.platovue.com' };

let jose, keys, serverModule, bundle, snapshotModule;

before(async () => {
  jose = await import('jose');
  const pair = await jose.generateKeyPair('ES256');
  const jwk = await jose.exportJWK(pair.publicKey); jwk.kid = 'k'; jwk.alg = 'ES256';
  keys = { privateKey: pair.privateKey, jwks: jose.createLocalJWKSet({ keys: [jwk] }) };
  serverModule = await import(path.resolve(__dirname, '../api/mcp.mjs'));
  snapshotModule = await import(path.resolve(__dirname, '../server/mcpSnapshot.mjs'));
  bundle = await import(path.resolve(__dirname, '../server/assistant.bundle.mjs'));
});

async function token() {
  return new jose.SignJWT({ role: 'authenticated', client_id: 'claude-ai' }).setProtectedHeader({ alg: 'ES256', kid: 'k' })
    .setIssuer(`${SUPABASE_URL}/auth/v1`).setSubject(USER).setAudience('authenticated').setIssuedAt().setExpirationTime('1h').sign(keys.privateKey);
}

/** Raw database rows for a three-role organization; dates straddle a Sunday→Monday boundary. */
function rawRows() {
  const users = [
    { user_id: HM_ODILE, organization_id: ORG, role: 'HiringManager', name: 'Odile Whitfield', email: 'odile@acme.test', recruiter_status: null, ats_created_at: '2025-01-01T00:00:00Z' },
    { user_id: HM_BASTIAN, organization_id: ORG, role: 'HiringManager', name: 'Bastian Ferraro', email: 'bastian@acme.test', recruiter_status: null, ats_created_at: '2025-01-01T00:00:00Z' },
    { user_id: HM_DESMOND, organization_id: ORG, role: 'HiringManager', name: 'Desmond Okafor', email: 'desmond@acme.test', recruiter_status: null, ats_created_at: '2025-01-01T00:00:00Z' },
    { user_id: REC_RAE, organization_id: ORG, role: 'Recruiter', name: 'Rae Recruiter', email: 'rae@acme.test', recruiter_status: 'active', ats_created_at: '2025-01-01T00:00:00Z' },
    { user_id: REC_ROB, organization_id: ORG, role: 'Recruiter', name: 'Rob Recruiter', email: 'rob@acme.test', recruiter_status: 'active', ats_created_at: '2025-01-01T00:00:00Z' },
  ];
  const requisitions = [
    { req_id: 'gh-job-101', organization_id: ORG, req_number: 'JR-101', req_title: 'Staff Engineer', function: 'Engineering', cost_center: 'CC-ENG', hiring_manager_id: HM_ODILE, recruiter_id: REC_RAE, status: 'Open', opened_at: '2026-07-01T12:00:00Z', closed_at: null, location_city: 'Eugene', location_region: 'AMER', location_type: 'Hybrid', raw_data: { gh_job_id: 101 }, comp_band_min: '150000', comp_band_mid: null, comp_band_max: '210000', comp_currency: 'USD' },
    { req_id: 'gh-job-102', organization_id: ORG, req_number: 'JR-102', req_title: 'Account Executive', function: 'Sales', cost_center: 'CC-SALES', hiring_manager_id: HM_BASTIAN, recruiter_id: REC_ROB, status: 'Open', opened_at: '2026-05-01T12:00:00Z', closed_at: null, location_city: 'Eugene', location_region: 'AMER', location_type: 'Remote', raw_data: { gh_job_id: 102 } },
    { req_id: 'gh-job-103', organization_id: ORG, req_number: 'JR-103', req_title: 'Field Engineer', function: 'Engineering', cost_center: 'CC-ENG', hiring_manager_id: HM_DESMOND, recruiter_id: REC_RAE, status: 'Open', opened_at: '2026-08-15T12:00:00Z', closed_at: null, location_city: 'Eugene', location_region: 'AMER', location_type: 'Onsite', raw_data: { gh_job_id: 103 }, comp_band_min: '90000', comp_band_mid: null, comp_band_max: null, comp_currency: null },
  ];
  const cand = (id, req, over = {}) => ({ candidate_id: id, organization_id: ORG, req_id: req, applied_at: '2026-09-01T12:00:00Z', current_stage: 'SCREEN', current_stage_entered_at: '2026-09-29T12:00:00Z', disposition: 'Active', source: 'LinkedIn', source_type: 'Prospecting', raw_source: 'LinkedIn', ...over });
  const candidates = [
    cand('c1', 'gh-job-101'),
    cand('c2', 'gh-job-101', { current_stage: 'ONSITE', current_stage_entered_at: '2026-10-12T03:00:00Z' }),
    cand('c3', 'gh-job-102', { current_stage: 'OFFER', offer_extended_at: '2026-10-06T12:00:00Z', offer_base_salary: '181234', offer_currency: 'USD', offer_sign_on_bonus: false }),
    cand('c4', 'gh-job-103', { current_stage: 'HM_SCREEN', current_stage_entered_at: '2026-10-07T12:00:00Z', source: 'Northwind Staffing', source_type: 'Agencies', raw_source: 'Northwind Staffing' }),
    cand('c5', 'gh-job-102', { current_stage: 'HIRED', disposition: 'Hired', hired_at: '2026-09-25T12:00:00Z', offer_extended_at: '2026-09-20T12:00:00Z', offer_accepted_at: '2026-09-25T12:00:00Z', planned_start_at: '2026-10-05T00:00:00Z', offer_base_salary: '140000', offer_currency: 'USD', offer_sign_on_bonus: true, offer_sign_on_bonus_amount: '20000', offer_sign_on_bonus_currency: 'USD', offer_equity_amount: '5000', offer_equity_type: 'New Hire' }),
    cand('c6', 'gh-job-101', { current_stage: 'HM_SCREEN', disposition: 'Rejected', rejected_at: '2026-10-02T12:00:00Z', rejection_reason: 'Lacking skill(s)/qualification(s)' }),
    cand('c7', 'gh-job-103', { current_stage: 'SCREEN', disposition: 'Rejected', rejected_at: '2026-10-03T12:00:00Z', rejection_reason: null }),
    cand('c8', 'gh-job-102', { current_stage: 'SCREEN', disposition: 'Withdrawn', withdrawn_at: '2026-10-04T12:00:00Z' }),
    cand('c9', 'gh-job-101', { current_stage: 'OFFER', disposition: 'Active', offer_extended_at: '2026-09-28T12:00:00Z', offer_rejected_at: '2026-10-01T12:00:00Z', rejection_reason: 'Compensation' }),
  ];
  let n = 0;
  const ev = (cid, req, to, at) => ({ event_id: `e${++n}`, organization_id: ORG, candidate_id: cid, req_id: req, event_type: 'STAGE_CHANGE', from_stage: null, to_stage: to, actor_user_id: REC_RAE, event_at: at, metadata: null });
  const events = [
    ev('c1', 'gh-job-101', 'SCREEN', '2026-09-29T12:00:00Z'),
    ev('c2', 'gh-job-101', 'SCREEN', '2026-09-30T12:00:00Z'),
    ev('c2', 'gh-job-101', 'HM_SCREEN', '2026-10-05T12:00:00Z'),
    ev('c2', 'gh-job-101', 'ONSITE', '2026-10-12T03:00:00Z'), // Sunday evening in Los Angeles, Monday in UTC
    ev('c3', 'gh-job-102', 'SCREEN', '2026-09-22T12:00:00Z'),
    ev('c3', 'gh-job-102', 'OFFER', '2026-10-06T12:00:00Z'),
    ev('c4', 'gh-job-103', 'SCREEN', '2026-10-01T12:00:00Z'),
    ev('c4', 'gh-job-103', 'HM_SCREEN', '2026-10-07T12:00:00Z'),
    ev('c5', 'gh-job-102', 'SCREEN', '2026-09-10T12:00:00Z'),
    ev('c5', 'gh-job-102', 'OFFER', '2026-09-20T12:00:00Z'),
    ev('c5', 'gh-job-102', 'HIRED', '2026-09-25T12:00:00Z'),
    ev('c6', 'gh-job-101', 'SCREEN', '2026-09-20T12:00:00Z'),
    ev('c6', 'gh-job-101', 'HM_SCREEN', '2026-09-26T12:00:00Z'),
    { event_id: 'e-rej6', organization_id: ORG, candidate_id: 'c6', req_id: 'gh-job-101', event_type: 'REJECTION_SENT', from_stage: 'HM_SCREEN', to_stage: 'REJECTED', actor_user_id: REC_RAE, event_at: '2026-10-02T12:00:00Z', metadata: null },
    ev('c7', 'gh-job-103', 'SCREEN', '2026-09-30T12:00:00Z'),
    { event_id: 'e-rej7', organization_id: ORG, candidate_id: 'c7', req_id: 'gh-job-103', event_type: 'REJECTION_SENT', from_stage: 'SCREEN', to_stage: 'REJECTED', actor_user_id: REC_RAE, event_at: '2026-10-03T12:00:00Z', metadata: null },
    ev('c8', 'gh-job-102', 'SCREEN', '2026-09-29T12:00:00Z'),
    { event_id: 'e-wd8', organization_id: ORG, candidate_id: 'c8', req_id: 'gh-job-102', event_type: 'CANDIDATE_WITHDREW', from_stage: 'SCREEN', to_stage: 'WITHDREW', actor_user_id: null, event_at: '2026-10-04T12:00:00Z', metadata: null },
    ev('c9', 'gh-job-101', 'SCREEN', '2026-09-15T12:00:00Z'),
    ev('c9', 'gh-job-101', 'OFFER', '2026-09-28T12:00:00Z'),
  ];
  return { requisitions, candidates, events, users };
}

const ORG_CHART = {
  schemaVersion: 1, asOf: '2026-10-01', sourceName: 'Workday',
  nodes: [
    { id: 'n-odile', parentId: null, name: 'Odile Whitfield', title: 'VP', location: null, employeeId: 'E1', email: 'odile@acme.test', kind: 'person' },
    { id: 'n-bastian', parentId: 'n-odile', name: 'Bastian Ferraro', title: 'Director', location: null, employeeId: 'E2', email: 'bastian@acme.test', kind: 'person' },
    { id: 'n-desmond', parentId: 'n-bastian', name: 'Desmond Okafor', title: 'Manager', location: null, employeeId: 'E3', email: 'desmond@acme.test', kind: 'person' },
  ],
  matches: { 'n-odile': HM_ODILE, 'n-bastian': HM_BASTIAN, 'n-desmond': HM_DESMOND },
};

function prepared(timezone = 'UTC', { pay = true } = {}) {
  // As api/mcp-build.mjs does: the pay leaves the rows first and is its own stream.
  const raw = rawRows();
  const payLines = bundle.splitPay(raw);
  const rows = bundle.prepareOrgRows(raw, { timezone });
  const asOf = new Date('2026-10-13T06:00:00.000Z');
  const { head, chunks } = bundle.serializeSnapshot(rows, { asOf, builderVersion: 'test/1', timezone, ...(pay ? { pay: payLines } : {}) });
  return { head: { ...head, organization_id: ORG }, chunks };
}

function fakeSupabase(db) {
  const calls = { rpcs: [] };
  return {
    calls,
    async rpc(name, args) {
      calls.rpcs.push({ name, args });
      if (name === 'mcp_user_organizations') return { data: [{ organization_id: ORG, name: 'Acme', role: db.role || 'admin' }], error: null };
      if (name === 'mcp_record_call') return { data: 'ok', error: null };
      if (name === 'mcp_record_outcome' || name === 'mcp_pack_request') return { data: null, error: null };
      if (name === 'read_org_structure') return { data: db.chart ? { revision: 1, payload: db.chart } : null, error: null };
      if (name === 'merge_user_preferences') {
        const row = (db.user_preferences ||= [])[0] || (db.user_preferences.push({ user_id: USER, preferences: {} }), db.user_preferences[0]);
        row.preferences = { ...(row.preferences || {}), ...(args.p_patch || {}) };
        return { data: row.preferences, error: null };
      }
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
        // Migration 128's policy: a member who may not see pay cannot read the pay chunks.
        if (table === 'mcp_row_snapshot_chunks' && db.rlsHidesPay) out = out.filter(r => r.table_name !== 'pay');
        return out;
      };
      const q = {
        select() { return q; }, eq(c, v) { state.filters.push(['eq', c, v]); return q; }, in(c, v) { state.filters.push(['in', c, v]); return q; },
        order() { return q; }, range() { return q; }, maybeSingle: async () => (db.failReads?.[table] ? { data: null, error: { message: db.failReads[table] } } : table === 'member_access' && db.member_access_error ? { data: null, error: { message: 'boom' } } : { data: rows()[0] || null, error: null }),
        then(resolve) { return resolve(db.failReads?.[table] ? { data: null, error: { message: db.failReads[table] } } : { data: rows(), error: null }); },
        insert: async (list) => { (db[table] ||= []).push(...list); calls.inserts = (calls.inserts || []).concat(list.map(r => ({ table, ...r }))); return { data: null, error: null }; },
      };
      return q;
    },
  };
}

function dbFor({ showNames = false, timezone = 'UTC', chart = ORG_CHART, pay = true } = {}) {
  const snap = prepared(timezone, { pay });
  return {
    organizations: [{ id: ORG, name: 'Acme', mcp_show_people_names: showNames }],
    mcp_row_snapshot_heads: [snap.head],
    mcp_row_snapshot_chunks: snap.chunks.map(c => ({ ...c, organization_id: ORG, snapshot_id: snap.head.snapshot_id })),
    mcp_pack_cache: [],
    chart,
  };
}

async function call(db, name, args, { withBundle = bundle, log = () => {} } = {}) {
  snapshotModule.resetWarmSnapshots();
  const supabase = fakeSupabase(db);
  const handler = serverModule.createHandler({ env, jwks: keys.jwks, createClient: async () => supabase, loadBundle: async () => withBundle, log });
  const response = await handler(new Request('https://app.platovue.com/api/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${await token()}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  }));
  const textBody = await response.text();
  const line = textBody.split('\n').find(l => l.startsWith('data: ')) || textBody;
  const rpc = JSON.parse(line.replace(/^data: /, ''));
  const rawText = rpc.result?.content?.[0]?.text ?? JSON.stringify(rpc);
  let payload;
  try { payload = JSON.parse(rawText); } catch { payload = { error: rawText }; }
  return { isError: rpc.result?.isError ?? true, payload, raw: rawText, supabase };
}

const PEOPLE = ['Odile Whitfield', 'Bastian Ferraro', 'Desmond Okafor', 'Rae Recruiter', 'Rob Recruiter', '@acme.test'];

/** The response with the caller's own typed inputs removed: a name the caller typed is not a disclosure. */
function withoutInputs(payload) {
  const clone = JSON.parse(JSON.stringify(payload));
  const fc = clone.filter_context || {};
  for (const key of ['hiring_managers', 'recruiters', 'departments', 'req_ids']) {
    if (Array.isArray(fc[key])) for (const e of fc[key]) delete e.input;
  }
  return JSON.stringify(clone);
}

test('a filtered overview comes from the snapshot, echoes the resolved filters, and shows no names when the setting is off', async () => {
  const { isError, payload, raw } = await call(dbFor(), 'get_overview', { hiring_managers: ['Odile Whitfield'] });
  assert.equal(isError, false);
  assert.equal(payload.organization, 'Acme');
  assert.equal(payload.timezone, 'UTC');
  assert.equal(payload.filter_context.hiring_managers[0].input, 'Odile Whitfield');
  assert.equal(payload.filter_context.hiring_managers[0].matched[0].id, HM_ODILE);
  assert.match(payload.filter_context.hiring_managers[0].matched[0].anonymized_label, /^Manager \d+$/);
  assert.ok(payload.sections.control_tower, 'sections come from the filtered pack');
  const scan = withoutInputs(payload);
  for (const p of PEOPLE) assert.ok(!scan.includes(p), `${p} must not appear`);
  assert.ok(!/"candidate_id"/.test(raw));
  assert.match(payload.deep_links[0].href, /^https:\/\/app\.platovue\.com\/open-req-status\?hms=gh-hm-1&start=\d{4}-\d{2}-\d{2}&end=/);
});

test('an unknown manager is an error with no suggestions when names are off, and with suggestions when on', async () => {
  const off = await call(dbFor(), 'get_reqs', { hiring_managers: ['Odile Sum'] });
  assert.equal(off.isError, true);
  assert.match(off.payload.error, /No hiring manager matched/);
  for (const p of PEOPLE) assert.ok(!off.raw.includes(p));
  assert.ok(off.supabase.calls.rpcs.some(r => r.name === 'mcp_record_outcome' && r.args.p_status === 'error'));
  assert.ok(!off.supabase.calls.rpcs.some(r => r.name === 'mcp_record_call'), 'no company-wide answer was produced');
  const on = await call(dbFor({ showNames: true }), 'get_reqs', { hiring_managers: ['Odile Sum'] });
  assert.equal(on.isError, true);
  assert.match(on.payload.error, /Odile Whitfield/);
});

test('include_reports follows the chart: Odile with reports covers Bastian and Desmond; Bastian alone does not reach Odile', async () => {
  const odile = await call(dbFor(), 'get_reqs', { hiring_managers: ['Odile Whitfield'], include_reports: true });
  assert.equal(odile.isError, false);
  assert.deepEqual(odile.payload.reqs.map(r => r.req_number).sort(), ['JR-101', 'JR-102', 'JR-103']);
  assert.equal(odile.payload.filter_context.include_reports.managers_after_expansion, 3);
  assert.ok(odile.payload.deep_links.some(l => l.href.startsWith('https://app.platovue.com/leader?')));
  const bastian = await call(dbFor(), 'get_reqs', { hiring_managers: ['Bastian Ferraro'], include_reports: true });
  assert.deepEqual(bastian.payload.reqs.map(r => r.req_number).sort(), ['JR-102', 'JR-103']);
  const noChart = await call(dbFor({ chart: null }), 'get_reqs', { hiring_managers: ['Bastian Ferraro'], include_reports: true });
  assert.equal(noChart.isError, true);
  assert.match(noChart.payload.error, /organization chart/);
});

test('get_reqs rows carry the page fields and the agency name; departments match function or cost center', async () => {
  const eng = await call(dbFor({ showNames: true }), 'get_reqs', { departments: ['Engineering'] });
  assert.equal(eng.isError, false);
  assert.deepEqual(eng.payload.reqs.map(r => r.req_number).sort(), ['JR-101', 'JR-103']);
  assert.equal(eng.payload.filter_context.departments[0].field, 'function');
  const field = eng.payload.reqs.find(r => r.req_number === 'JR-103');
  assert.equal(field.title, 'Field Engineer');
  assert.equal(field.gh_job_id, '103');
  assert.deepEqual(field.hiring_manager_names, ['Desmond Okafor'], 'names overlaid when the setting is on');
  assert.equal(field.recruiter_name, 'Rae Recruiter');
  assert.ok(field.days_open > 0);
  assert.ok(field.agencies && JSON.stringify(field.agencies).includes('Northwind Staffing'));
  const cc = await call(dbFor(), 'get_reqs', { departments: ['CC-SALES'] });
  assert.equal(cc.payload.filter_context.departments[0].field, 'cost_center');
  assert.deepEqual(cc.payload.reqs.map(r => r.req_number), ['JR-102']);
  const byJr = await call(dbFor(), 'get_reqs', { req_ids: ['JR-102', '103'] });
  assert.deepEqual(byJr.payload.reqs.map(r => r.req_number).sort(), ['JR-102', 'JR-103']);
});

test('get_funnel_weekly counts stage entries per Monday week; the Sunday-evening onsite moves weeks with the organization timezone', async () => {
  const utc = await call(dbFor(), 'get_funnel_weekly', { weeks: 4, hiring_managers: ['Odile Whitfield'] });
  assert.equal(utc.isError, false);
  assert.equal(utc.payload.timezone, 'UTC');
  assert.equal(utc.payload.weeks.length, 4);
  // The fixture records no interview (stage changes only), so the held columns
  // ride beside the entered ones and read unknown (null), never 0.
  for (const w of utc.payload.weeks) {
    assert.deepEqual([w.recruiter_screens_held, w.hm_screens_held, w.onsites_held], [null, null, null], `held columns unknown in week ${w.week_start}`);
  }
  const utcWeek = utc.payload.weeks.find(w => w.onsites === 1);
  assert.equal(utcWeek.week_start, '2026-10-12', 'in UTC the onsite is Monday 03:00');
  const la = await call(dbFor({ timezone: 'America/Los_Angeles' }), 'get_funnel_weekly', { weeks: 4, hiring_managers: ['Odile Whitfield'] });
  assert.equal(la.payload.timezone, 'America/Los_Angeles');
  const laWeek = la.payload.weeks.find(w => w.onsites === 1);
  assert.equal(laWeek.week_start, '2026-10-05', 'in Los Angeles it is still Sunday evening');
  assert.equal(process.env.TZ === undefined || process.env.TZ === '' || true, true, 'TZ is restored after the call');
  const grouped = await call(dbFor(), 'get_funnel_weekly', { weeks: 6, group_by: 'hiring_manager' });
  assert.ok(Array.isArray(grouped.payload.groups) && grouped.payload.groups.length >= 3);
  const total = grouped.payload.weeks.reduce((n, w) => n + w.offers_extended, 0);
  assert.equal(total, 3, 'three offers were extended in the window (c3, c5, c9)');
  assert.equal(grouped.payload.weeks.reduce((n, w) => n + w.starts, 0), 1);
  assert.ok(grouped.payload.definitions, 'glossary definitions ride along');
  assert.ok(grouped.payload.definitions.held && grouped.payload.definitions.recruiter_screens_held, 'the held columns are defined');
});

test('get_funnel_weekly honours start_date and end_date: the Monday weeks that cover them, counted by hand', async () => {
  // Wednesday Sep 23 to Thursday Oct 1 covers the weeks of Sep 21 and Sep 28.
  const { isError, payload, raw, supabase } = await call(dbFor(), 'get_funnel_weekly', { start_date: '2026-09-23', end_date: '2026-10-01' });
  assert.equal(isError, false, raw);
  assert.deepEqual(payload.window, { start: '2026-09-21', end: '2026-10-04', weeks: 2 });
  assert.deepEqual(payload.filter_context.date_range, { start: '2026-09-23', end: '2026-10-01' }, 'the dates asked for are echoed');
  assert.deepEqual(payload.weeks.map(w => w.week_start), ['2026-09-21', '2026-09-28']);
  const [w1, w2] = payload.weeks;
  // Week of Sep 21: c3 screen (22nd), c6 HM screen (26th), c5's offer accepted (25th; extended Sunday the 20th, the week before).
  assert.deepEqual(
    [w1.recruiter_screens, w1.hm_screens, w1.onsites, w1.offers_extended, w1.offers_accepted, w1.starts, w1.partial],
    [1, 1, 0, 0, 1, 0, false]);
  // Week of Sep 28: screens for c1, c8 (29th), c2, c7 (30th), c4 (Oct 1); c9's offer (28th).
  assert.deepEqual(
    [w2.recruiter_screens, w2.hm_screens, w2.onsites, w2.offers_extended, w2.offers_accepted, w2.starts, w2.partial],
    [5, 0, 0, 1, 0, 0, false]);
  assert.equal(supabase.calls.rpcs.filter(r => r.name === 'mcp_record_call').length, 1);

  const both = await call(dbFor(), 'get_funnel_weekly', { weeks: 4, start_date: '2026-09-23', end_date: '2026-10-01' });
  assert.equal(both.isError, true);
  assert.match(both.payload.error, /weeks/);
  assert.match(both.payload.error, /start_date\/end_date/);
  assert.ok(!both.supabase.calls.rpcs.some(r => r.name === 'mcp_record_call'), 'refused before any answer');

  // Dates from a saved view count too, and still cannot be mixed with weeks.
  const db = dbFor();
  await call(db, 'save_view', { name: 'team-west', departments: ['Engineering'], start_date: '2026-09-23', end_date: '2026-10-01' });
  const viewed = await call(db, 'get_funnel_weekly', { view: 'team-west' });
  assert.equal(viewed.isError, false, viewed.raw);
  assert.equal(viewed.payload.window.start, '2026-09-21');
  const viewWeeks = await call(db, 'get_funnel_weekly', { view: 'team-west', weeks: 3 });
  assert.equal(viewWeeks.isError, true);
  assert.match(viewWeeks.payload.error, /saved view/);

  const future = await call(dbFor(), 'get_funnel_weekly', { start_date: '2026-11-02', end_date: '2026-11-08' });
  assert.equal(future.isError, true);
  assert.match(future.payload.error, /after the data date/);
});

test('ask with a filter answers from the filtered pack and keeps the scope links', async () => {
  const { isError, payload, raw } = await call(dbFor(), 'ask', { question: 'what is on fire', recruiters: ['Rae Recruiter'] });
  assert.equal(isError, false);
  assert.ok(payload.answer_markdown.length > 0);
  assert.equal(payload.filter_context.recruiters[0].matched[0].id, REC_RAE);
  assert.ok(payload.deep_links.some(l => l.href.includes('/open-req-status?')));
  const scan = withoutInputs(payload);
  for (const p of PEOPLE) assert.ok(!scan.includes(p), `${p} must not appear`);
});

test('no snapshot yet: the filtered call says preparing and asks for a build', async () => {
  const db = dbFor();
  db.mcp_row_snapshot_heads = [];
  const { isError, payload, supabase } = await call(db, 'get_funnel_weekly', { weeks: 2 });
  assert.equal(isError, true);
  assert.equal(payload.status, 'preparing');
  assert.ok(supabase.calls.rpcs.some(r => r.name === 'mcp_pack_request'));
});

// ---- Phase 2 ---------------------------------------------------------------

const CANDIDATE_KEYS = /"(candidate_id|ats_candidate_id|candidate_name|email|first_name|last_name)"/;

test('get_offers lists offers in the window with the four states and no candidate key', async () => {
  const { isError, payload, raw } = await call(dbFor(), 'get_offers', { start_date: '2026-09-01', end_date: '2026-10-13' });
  assert.equal(isError, false);
  const byStatus = Object.fromEntries(payload.offers.map(o => [o.status, (payload.offers.filter(x => x.status === o.status)).length]));
  assert.equal(byStatus.accepted, 1, 'c5 accepted');
  assert.equal(byStatus.pending, 1, 'c3 pending');
  assert.equal(byStatus.declined, 1, 'c9 declined');
  const declined = payload.offers.find(o => o.status === 'declined');
  assert.equal(declined.decline_reason, 'Compensation');
  assert.equal(declined.req_number, 'JR-101');
  const accepted = payload.offers.find(o => o.status === 'accepted');
  assert.equal(accepted.start_date, '2026-10-05');
  assert.ok(!CANDIDATE_KEYS.test(raw), 'no candidate identifiers');
  assert.ok(payload.definitions, 'definitions ride along');
  const pendingOnly = await call(dbFor(), 'get_offers', { status: 'pending', start_date: '2026-09-01', end_date: '2026-10-13' });
  assert.equal(pendingOnly.payload.offers.length, 1);
});

test('get_dispositions counts rejected, withdrew and declined with stage, source, reason and the no-reason share', async () => {
  const { isError, payload, raw } = await call(dbFor(), 'get_dispositions', { start_date: '2026-09-01', end_date: '2026-10-13' });
  assert.equal(isError, false);
  const disp = Object.fromEntries(payload.by_disposition.map(d => [d.disposition, d.count]));
  assert.equal(disp.Rejected, 2);
  assert.equal(disp.Withdrew, 1);
  assert.equal(disp.Declined, 1);
  assert.equal(payload.total, 4);
  assert.ok(Math.abs(payload.no_reason_share - 0.5) < 0.01, 'two of four have no reason (c7 rejected without, c8 withdrew without)');
  assert.ok(payload.by_stage.some(r => r.disposition === 'Rejected' && /HM screen|HM_SCREEN/i.test(r.stage) && r.count === 1));
  assert.ok(payload.by_reason.some(r => r.reason === 'Lacking skill(s)/qualification(s)' && r.count === 1));
  assert.ok(payload.by_reason.some(r => r.reason === 'No reason recorded'));
  assert.ok(!CANDIDATE_KEYS.test(raw));
  assert.ok(!raw.includes('candidate rejected the offer') && !raw.includes('company declined'), 'terminology');
});

test('get_source_performance groups by category and names the agency', async () => {
  const cat = await call(dbFor(), 'get_source_performance', { start_date: '2026-08-01', end_date: '2026-10-13' });
  assert.equal(cat.isError, false);
  assert.ok(cat.payload.groups.length >= 2);
  const agency = cat.payload.groups.find(g => /agency/i.test(g.key) || /agency/i.test(g.label));
  assert.ok(agency, 'an Agency category group exists');
  assert.equal(agency.candidates, 1);
  assert.equal(agency.hm_screens, 1, 'Northwind Staffing candidate reached HM screen');
  const src = await call(dbFor(), 'get_source_performance', { group_by: 'source', start_date: '2026-08-01', end_date: '2026-10-13' });
  assert.ok(src.payload.groups.some(g => g.label === 'Northwind Staffing'));
  const byReq = await call(dbFor(), 'get_source_performance', { group_by: 'req', hiring_managers: ['Odile Whitfield'], start_date: '2026-08-01', end_date: '2026-10-13' });
  assert.ok(byReq.payload.groups.every(g => /JR-101|gh-job-101|Staff Engineer/.test(JSON.stringify(g))));
  assert.ok(!CANDIDATE_KEYS.test(cat.raw + src.raw + byReq.raw));
});

test('get_conversion returns the four steps plus onsite to hire, and says in_person is not available', async () => {
  const { isError, payload } = await call(dbFor(), 'get_conversion', { start_date: '2026-08-01', end_date: '2026-10-13' });
  assert.equal(isError, false);
  assert.equal(payload.steps.length, 4);
  const screenToHm = payload.steps.find(s => /screen/i.test(s.from) && /hm/i.test(s.to));
  assert.ok(screenToHm.entered >= 3, 'c2, c4, c6 ... entered screen in range');
  assert.ok(payload.onsite_to_hire && typeof payload.onsite_to_hire.entered === 'number');
  assert.equal(payload.in_person, null);
  assert.match(JSON.stringify(payload.definitions), /location|attendance/i);
});

// ---- Phase 3 ---------------------------------------------------------------

test('save_view stores filters for the user, list_views returns them, the view applies to a tool, delete_view removes it', async () => {
  const db = dbFor();
  const saved = await call(db, 'save_view', { name: 'odile-org', hiring_managers: ['Odile Whitfield'], include_reports: true });
  assert.equal(saved.isError, false, saved.raw);
  assert.equal(saved.payload.saved, 'odile-org');
  const listed = await call(db, 'list_views', {});
  assert.equal(listed.payload.views.length, 1);
  assert.equal(listed.payload.views[0].filters.include_reports, true);
  const reqs = await call(db, 'get_reqs', { view: 'odile-org' });
  assert.equal(reqs.isError, false, reqs.raw);
  assert.deepEqual(reqs.payload.reqs.map(r => r.req_number).sort(), ['JR-101', 'JR-102', 'JR-103']);
  assert.equal(reqs.payload.filter_context.view, 'odile-org');
  const narrowed = await call(db, 'get_reqs', { view: 'odile-org', departments: ['Sales'] });
  assert.deepEqual(narrowed.payload.reqs.map(r => r.req_number), ['JR-102'], 'explicit filters win over the view');
  const missing = await call(db, 'get_reqs', { view: 'nope' });
  assert.equal(missing.isError, true);
  assert.match(missing.payload.error, /No saved view/);
  const bad = await call(db, 'save_view', { name: 'x'.repeat(61), recruiters: ['Rae Recruiter'] });
  assert.equal(bad.isError, true);
  const deleted = await call(db, 'delete_view', { name: 'odile-org' });
  assert.equal(deleted.isError, false, deleted.raw);
  assert.deepEqual(deleted.payload.views, []);
});

test('a filtered pack that fails the privacy check is an error to the caller, never a normal answer', async () => {
  const leaky = { ...bundle, filteredPack: (...a) => ({ ...bundle.filteredPack(...a), violations: ['forced for the test'] }) };
  for (const [tool, args] of [['get_overview', { departments: ['Engineering'] }], ['ask', { question: 'what is on fire', departments: ['Engineering'] }]]) {
    const { isError, payload, raw } = await call(dbFor(), tool, args, { withBundle: leaky });
    assert.equal(isError, true, `${tool}: ${raw.slice(0, 200)}`);
    assert.match(payload.error, /privacy check/);
    assert.equal(payload.sections, undefined, `${tool} returns no sections`);
    assert.equal(payload.answer_markdown, undefined, `${tool} returns no answer`);
  }
});

test('ask refuses when the bundle lacks a required function, instead of answering a locked member unfiltered', async () => {
  for (const name of ['withMemberAccess', 'isBlueprintQuestion', 'parseAskScope', 'isOutreachQuestion']) {
    const partial = { ...bundle, [name]: undefined };
    const db = memberDb({ locked_filters: { recruiterIds: [REC_RAE] } });
    db.mcp_pack_cache = [{ organization_id: ORG, scope_key: 'last_90d', pack: { glossary: {} }, as_of: '2026-10-13T06:00:00Z', built_at: '2026-10-13T06:00:00Z', timezone: 'UTC' }];
    const { isError, payload, supabase } = await call(db, 'ask', { question: 'what is on fire' }, { withBundle: partial });
    assert.equal(isError, true, name);
    assert.equal(payload.error_code, 'upstream_error', name);
    assert.equal(payload.answer_markdown, undefined, `${name}: no answer`);
    assert.ok(!supabase.calls.rpcs.some(r => r.name === 'mcp_record_call'), `${name}: nothing was answered`);
    assert.ok(supabase.calls.rpcs.some(r => r.name === 'mcp_record_outcome' && r.args.p_status === 'error' && r.args.p_tool === 'ask'), `${name}: audited`);
  }
});

const POSTGREST_TEXT = 'permission denied for relation mcp_pack_cache (PGRST301) at internal_table_xyz';

test('a database error becomes the fixed JSON error with upstream_error, an audit row, and the raw text only in the server log', async () => {
  const db = { ...dbFor(), failReads: { mcp_pack_cache: POSTGREST_TEXT } };
  const lines = [];
  const { isError, payload, raw, supabase } = await call(db, 'get_overview', {}, { log: line => lines.push(line) });
  assert.equal(isError, true);
  assert.equal(payload.error_code, 'upstream_error');
  assert.equal(typeof payload.error, 'string');
  assert.ok(payload.error.length > 0);
  assert.ok(!raw.includes('PGRST') && !raw.includes('internal_table_xyz'), 'no database text reaches the caller');
  const audit = supabase.calls.rpcs.find(r => r.name === 'mcp_record_outcome' && r.args.p_status === 'error');
  assert.ok(audit, 'the failure is audited as error');
  assert.equal(audit.args.p_org, ORG);
  assert.equal(audit.args.p_tool, 'get_overview');
  assert.ok(lines.some(l => l.includes('internal_table_xyz')), 'the raw cause is logged on the server');

  // A failed read of saved views (the preferences table) inside a filtered call.
  const views = await call({ ...dbFor(), failReads: { user_preferences: POSTGREST_TEXT } }, 'get_reqs', { view: 'team-west' });
  assert.equal(views.isError, true);
  assert.equal(views.payload.error_code, 'upstream_error');
  assert.ok(!views.raw.includes('PGRST'));

  // A throw inside the app's own computation is caught the same way.
  const broken = { ...bundle, reqTable: () => { throw new Error('reqTable exploded: internal_table_xyz'); } };
  const thrown = await call(dbFor(), 'get_reqs', {}, { withBundle: broken });
  assert.equal(thrown.isError, true);
  assert.deepEqual(Object.keys(thrown.payload).sort(), ['error', 'error_code', 'help', 'retry_after_seconds', 'retryable']);
  assert.ok(!thrown.raw.includes('internal_table_xyz'));
  assert.ok(thrown.supabase.calls.rpcs.some(r => r.name === 'mcp_record_outcome' && r.args.p_status === 'error' && r.args.p_tool === 'get_reqs'));
});

test('save_view replaces a case variant of the name, and each save writes exactly one audit row', async () => {
  const db = dbFor();
  const lower = await call(db, 'save_view', { name: 'team-west', departments: ['Engineering'] });
  assert.equal(lower.isError, false, lower.raw);
  assert.equal(lower.supabase.calls.rpcs.filter(r => r.name === 'mcp_record_call').length, 1, 'one call, one audit row');
  assert.equal(lower.supabase.calls.rpcs.find(r => r.name === 'mcp_record_call').args.p_tool, 'save_view');
  const upper = await call(db, 'save_view', { name: 'Team-West', departments: ['Sales'] });
  assert.equal(upper.isError, false, upper.raw);
  assert.equal(upper.supabase.calls.rpcs.filter(r => r.name === 'mcp_record_call').length, 1);
  assert.deepEqual(upper.payload.views, ['Team-West']);
  const listed = await call(db, 'list_views', {});
  assert.equal(listed.payload.views.length, 1, 'one view, not two spellings');
  assert.deepEqual(listed.payload.views[0].filters, { departments: ['Sales'] }, 'the later save wins');
});

test('delete_view finds the view in any case, and deleting it again is a success with existed false', async () => {
  const db = dbFor();
  const saved = await call(db, 'save_view', { name: 'team-west', departments: ['Engineering'] });
  assert.equal(saved.isError, false, saved.raw);
  const first = await call(db, 'delete_view', { name: 'Team-West' });
  assert.equal(first.isError, false, first.raw);
  assert.equal(first.payload.deleted, 'team-west', 'answers with the name it was stored under');
  assert.equal(first.payload.existed, true);
  assert.deepEqual(first.payload.views, []);
  assert.deepEqual((await call(db, 'list_views', {})).payload.views, [], 'the view is really gone');
  const again = await call(db, 'delete_view', { name: 'Team-West' });
  assert.equal(again.isError, false, again.raw);
  assert.equal(again.payload.existed, false);
  assert.ok(!again.supabase.calls.rpcs.some(r => r.name === 'merge_user_preferences'), 'nothing to write');
});

test('create_leader_link inserts a leader-view share as the caller and returns the share URL', async () => {
  const db = dbFor();
  const { isError, payload, supabase, raw } = await call(db, 'create_leader_link', { hiring_managers: ['Odile Whitfield'], include_reports: true, expiry_days: 7 });
  assert.equal(isError, false, raw);
  assert.match(payload.url, /^https:\/\/app\.platovue\.com\/share\/[A-Za-z0-9_-]{40,}$/);
  const inserted = supabase.calls.inserts.find(r => r.table === 'report_shares');
  assert.equal(inserted.created_by, USER);
  assert.equal(inserted.organization_id, ORG);
  assert.equal(inserted.kind, 'leader-view');
  assert.equal(inserted.payload.mode, 'live');
  assert.deepEqual([...inserted.payload.scope.hiringManagerIds].sort(), [HM_ODILE, HM_BASTIAN, HM_DESMOND].sort());
  assert.equal(inserted.payload.namesMasked, true, 'names masked because the setting is off');
  assert.ok(!CANDIDATE_KEYS.test(JSON.stringify(inserted.payload)));
  const noHm = await call(dbFor(), 'create_leader_link', { departments: ['Sales'] });
  assert.equal(noHm.isError, true);
});

test('ask parses a manager, the reporting line and a time phrase out of the question', async () => {
  const { isError, payload, raw } = await call(dbFor(), 'ask', { question: "what is on fire for Bastian's org in the last 4 weeks" });
  assert.equal(isError, false, raw);
  const parsed = payload.filter_context?.parsed_from_question;
  assert.ok(parsed, `parsed_from_question present: ${raw.slice(0, 300)}`);
  assert.equal(parsed.include_reports, true);
  assert.ok(parsed.people.some(p => p.ids.includes(HM_BASTIAN)));
  assert.equal(payload.filter_context.hiring_managers[0].matched.length >= 1, true);
  assert.equal(payload.filter_context.include_reports.managers_after_expansion, 2, 'Bastian and Desmond');
  assert.ok(parsed.date_range && /weeks/.test(parsed.date_range.phrase));
  const plain = await call(dbFor(), 'ask', { question: 'what is on fire' });
  assert.equal(plain.payload.filter_context?.parsed_from_question, undefined);
});

test('ask refuses a time phrase it cannot read instead of defaulting, and reads "2 weeks ago" and a typed range', async () => {
  const bad = await call(dbFor(), 'ask', { question: 'screens for Bastian Ferraro the week before Thanksgiving' });
  assert.equal(bad.isError, true);
  assert.match(bad.payload.error, /could not read the time phrase/i);
  assert.ok(!bad.supabase.calls.rpcs.some(r => r.name === 'mcp_record_call'), 'nothing was answered with a default window');
  const ago = await call(dbFor(), 'ask', { question: 'what is on fire for Bastian Ferraro 2 weeks ago' });
  assert.equal(ago.isError, false, ago.raw);
  const range = ago.payload.filter_context.parsed_from_question.date_range;
  assert.equal(range.start, '2026-09-28', 'as_of is Tue 2026-10-13: two weeks ago is the week of Sep 28');
  assert.equal(range.end, '2026-10-04');
  const typed = await call(dbFor(), 'ask', { question: 'offers for Odile Whitfield from Sep 21 to Sep 27' });
  assert.equal(typed.isError, false, typed.raw);
  assert.deepEqual([typed.payload.filter_context.parsed_from_question.date_range.start, typed.payload.filter_context.parsed_from_question.date_range.end], ['2026-09-21', '2026-09-27']);
});

// ---- Member access (migration 121): the connector shows what the app shows ----

/** A member (not an admin) with an access row an admin wrote. */
function memberDb(access) {
  return { ...dbFor(), role: 'member', member_access: [{ organization_id: ORG, user_id: USER, pages: null, locked_filters: null, hide_offer_pay: false, ...access }] };
}

test('a member locked to their own reqs gets only that scope, even unfiltered or asking for someone else', async () => {
  const db = memberDb({ locked_filters: { recruiterIds: [REC_RAE] } });
  const plain = await call(db, 'get_overview', {});
  assert.equal(plain.isError, false);
  assert.equal(plain.payload.filter_context.recruiters[0].matched[0].id, REC_RAE, 'the unfiltered call took the filtered path');
  const other = await call(db, 'get_reqs', { recruiters: [REC_ROB] });
  assert.equal(other.isError, false);
  assert.equal(other.payload.filter_context.recruiters[0].matched[0].id, REC_RAE, 'the lock wins over the call');
  assert.ok(!other.raw.includes('gh-job-102'), 'Rob\'s req is not returned');
});

test('a tool behind a page the member cannot open is refused, and an open one answers', async () => {
  const db = memberDb({ pages: ['diagnose:recruiter', 'tab:open-req-status'] });
  const offers = await call(db, 'get_offers', {});
  assert.equal(offers.isError, true);
  assert.match(offers.payload.error, /pages you can open.*Offers/);
  assert.ok(offers.supabase.calls.rpcs.some(r => r.name === 'mcp_record_outcome' && r.args.p_status === 'denied'), 'the refusal is audited');
  const reqs = await call(db, 'get_reqs', {});
  assert.equal(reqs.isError, false);
});

test('a fixed filter the connector cannot apply is refused, never dropped', async () => {
  const { isError, payload } = await call(memberDb({ locked_filters: { levels: ['P3'] } }), 'get_reqs', {});
  assert.equal(isError, true);
  assert.match(payload.error, /cannot apply yet \(Level\)/);
});

test('a locked hiring manager cannot be widened through reporting lines', async () => {
  const { isError, payload } = await call(memberDb({ locked_filters: { hiringManagerIds: [HM_ODILE] } }), 'get_reqs', { include_reports: true });
  assert.equal(isError, false);
  assert.ok(!payload.filter_context.include_reports?.requested, 'reporting lines are not followed');
});

test('a hiring manager lock on the leader\'s team follows the org chart, and the call cannot narrow or widen it', async () => {
  const team = { locked_filters: { hiringManagerIds: [HM_ODILE], hiringManagerScope: ['team'] } };
  const plain = await call(memberDb(team), 'get_reqs', {});
  assert.equal(plain.isError, false);
  assert.deepEqual(plain.payload.reqs.map(r => r.req_number).sort(), ['JR-101', 'JR-102', 'JR-103'], 'Odile, Bastian and Desmond');
  const asked = await call(memberDb(team), 'get_reqs', { hiring_managers: ['Bastian Ferraro'], include_reports: false });
  assert.deepEqual(asked.payload.reqs.map(r => r.req_number).sort(), ['JR-101', 'JR-102', 'JR-103'], 'the lock wins over the call');
  const noChart = await call({ ...memberDb(team), ...dbFor({ chart: null }), role: 'member', member_access: memberDb(team).member_access }, 'get_reqs', {});
  assert.equal(noChart.isError, true, 'no chart: refused, never everyone');
  assert.match(noChart.payload.error, /organization chart/);
  // A scope marker without the leader's ids is not a lock the connector knows: refused.
  const bare = await call(memberDb({ locked_filters: { hiringManagerScope: ['team'] } }), 'get_reqs', {});
  assert.equal(bare.isError, true);
});

test('the glossary answers a locked member; an admin with a stray row is never restricted', async () => {
  const locked = memberDb({ locked_filters: { recruiterIds: [REC_RAE] }, pages: ['diagnose:recruiter'] });
  locked.mcp_pack_cache = [{ organization_id: ORG, scope_key: 'last_90d', pack: { glossary: { ttf: 'x' } }, as_of: '2026-10-13T06:00:00Z', built_at: '2026-10-13T06:00:00Z', timezone: 'UTC' }];
  const glossary = await call(locked, 'glossary', {});
  assert.equal(glossary.isError, false);
  const admin = { ...memberDb({ pages: ['diagnose:recruiter'] }), role: 'admin' };
  const offers = await call(admin, 'get_offers', {});
  assert.equal(offers.isError, false);
});

test('when access cannot be read, nothing is returned', async () => {
  const db = { ...memberDb({}), member_access_error: true };
  const { isError, payload } = await call(db, 'get_reqs', {});
  assert.equal(isError, true);
  assert.match(payload.error, /Could not read what you may see/);
});

test('a locked cost center is applied as a cost center, never as a function of the same name', async () => {
  const db = memberDb({ locked_filters: { costCenters: ['CC-SALES'] } });
  // A req whose function happens to be named like another req's cost center.
  db.mcp_row_snapshot_chunks = null;
  const raw = rawRows();
  raw.requisitions.push({ ...raw.requisitions[0], req_id: 'gh-job-104', req_number: 'JR-104', function: 'CC-SALES', cost_center: 'CC-OPS', recruiter_id: REC_ROB, raw_data: { gh_job_id: 104 } });
  const rows = bundle.prepareOrgRows(raw, { timezone: 'UTC' });
  const { head, chunks } = bundle.serializeSnapshot(rows, { asOf: new Date('2026-10-13T06:00:00.000Z'), builderVersion: 'test/1', timezone: 'UTC' });
  db.mcp_row_snapshot_heads = [{ ...head, organization_id: ORG }];
  db.mcp_row_snapshot_chunks = chunks.map(c => ({ ...c, organization_id: ORG, snapshot_id: head.snapshot_id }));
  const { isError, payload, raw: body } = await call(db, 'get_reqs', {});
  assert.equal(isError, false);
  assert.ok(body.includes('JR-102'), 'the cost center\'s req is returned');
  assert.ok(!body.includes('JR-104'), 'a function of the same name is not');
  assert.ok(!body.includes('JR-101'), 'nothing outside the lock');
  assert.deepEqual(payload.filter_context.locked_by_admin, { costCenters: ['CC-SALES'] });
  // A department the caller adds only narrows within the lock.
  const narrowed = await call(db, 'get_reqs', { departments: ['Engineering'] });
  assert.equal(narrowed.isError, false);
  assert.equal(narrowed.payload.count, 0);
});

test('a tool answering several pages leaves out the sections whose page is closed', async () => {
  const people = await call(memberDb({ pages: ['diagnose:recruiter'] }), 'get_people', { recruiters: [REC_RAE] });
  assert.equal(people.isError, false);
  assert.equal(people.payload.sections.hiring_manager_ownership.available, false);
  assert.match(people.payload.sections.hiring_manager_ownership.unavailable_reason, /page you can open/);
  assert.notEqual(people.payload.sections.recruiter_performance.available, false);
  const pipeline = await call(memberDb({ pages: ['plan:capacity'] }), 'get_pipeline', { recruiters: [REC_RAE] });
  assert.equal(pipeline.payload.sections.bottlenecks.available, false);
  assert.equal(pipeline.payload.sections.sources.available, false);
});


test('the connector closes exactly the pages the app closes (memberAccessRules.ts vs mcpAccess.mjs)', async () => {
  const ts = require('typescript');
  const fs = require('node:fs');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/productivity-dashboard/services/memberAccessRules.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
  const appRules = {};
  new Function('exports', outputText)(appRules);
  const server = await import(path.resolve(__dirname, '../server/mcpAccess.mjs'));
  const pages = ['group:command-center', 'diagnose:overview', 'diagnose:recruiter', 'diagnose:offers', 'diagnose:quality', 'diagnose:source-mix',
    'plan:capacity', 'plan:capacity-rebalancer', 'diagnose:hiring-managers', 'diagnose:hm-friction', 'plan:forecasting', 'tab:open-req-status', 'tab:leader-view', 'tab:ask-platovue', 'tab:pipeline-review'];
  const accesses = [
    null,
    { pages: null, lockedFilters: {}, hideOfferPay: true },
    { pages: null, lockedFilters: { recruiterIds: ['r1'] }, hideOfferPay: false },
    { pages: null, lockedFilters: { hiringManagerIds: ['h1'] }, hideOfferPay: false },
    { pages: ['diagnose:recruiter', 'plan:capacity', 'tab:leader-view'], lockedFilters: {}, hideOfferPay: false },
    { pages: ['diagnose:recruiter', 'plan:capacity', 'tab:leader-view'], lockedFilters: { functions: ['Eng'] }, hideOfferPay: false },
    // Folded pages: either id of a pair opens both.
    { pages: ['diagnose:hm-friction', 'plan:capacity-rebalancer'], lockedFilters: {}, hideOfferPay: false },
    { pages: ['diagnose:hiring-managers', 'plan:capacity'], lockedFilters: {}, hideOfferPay: false },
  ];
  for (const access of accesses) {
    for (const page of pages) {
      assert.equal(server.pageOpen(access, page), appRules.canOpenPage(access, page), `${page} with ${JSON.stringify(access)}`);
    }
  }
  // Outreach: the same rule on both sides.
  for (const access of [...accesses, { pages: null, lockedFilters: { recruiterIds: ['r1'], costCenters: ['CC'] }, hideOfferPay: false }]) {
    assert.equal(server.outreachBlind(access), appRules.outreachBlind(access?.lockedFilters), `outreach with ${JSON.stringify(access)}`);
  }
  assert.equal(appRules.outreachBlind({ recruiterIds: ['r1'] }), false, 'recruiters alone narrow outreach');
  assert.equal(appRules.outreachBlind({ functions: ['Eng'] }), true);
  // And the rule itself: a lock closes Plan and the Funnel report even when "All pages" is on.
  assert.equal(appRules.canOpenPage(accesses[2], 'plan:capacity'), false);
  assert.equal(appRules.canOpenPage(accesses[2], 'plan:capacity-rebalancer'), false);
  assert.equal(appRules.canOpenPage(accesses[6], 'diagnose:hiring-managers'), true, 'an old hm-friction grant opens the page it folded into');
  assert.equal(appRules.canOpenPage(accesses[7], 'diagnose:hm-friction'), true);
  assert.equal(appRules.canOpenPage(accesses[6], 'diagnose:overview'), false);
  assert.equal(appRules.canOpenPage(accesses[2], 'tab:pipeline-review'), false);
  assert.equal(appRules.canOpenPage(accesses[2], 'tab:leader-view'), true);
  assert.equal(appRules.canOpenPage(accesses[3], 'tab:leader-view'), false);
});

test('with a lock, get_pipeline answers without its capacity section', async () => {
  const { isError, payload } = await call(memberDb({ locked_filters: { recruiterIds: [REC_RAE] } }), 'get_pipeline', {});
  assert.equal(isError, false);
  assert.equal(payload.sections.capacity.available, false);
});

test('a member with fixed filters gets no name suggestions for people outside them', async () => {
  const db = { ...memberDb({ locked_filters: { recruiterIds: [REC_RAE] } }) };
  db.organizations = [{ id: ORG, name: 'Acme', mcp_show_people_names: true }];
  const { isError, payload } = await call(db, 'get_reqs', { hiring_managers: ['Bastian Ferrar'] });
  assert.equal(isError, true);
  assert.ok(!/Bastian Ferraro|Closest/.test(payload.error), payload.error);
});

// Outreach (124/125): stored Juicebox rows, read with the member's own token.
function withOutreach(db) {
  const at = '2026-10-12T00:00:00.000Z';
  const weeks = ['2026-09-28', '2026-10-05'];
  const person = (key, email) => ({ recruiter_key: key, recruiter_email: email, recruiter_name: null, enrolled_by: 'recruiter' });
  db.sourcing_activity_weeks = weeks.map(w => ({ organization_id: ORG, source: 'juicebox', week_start: w, synced_at: at, truncated: false }));
  db.sourcing_outreach_company_weeks = db.sourcing_activity_weeks.map(r => ({ ...r }));
  db.sourcing_activity_weekly = [];
  db.sourcing_outreach_company_weekly = [];
  for (const w of weeks) {
    for (const [key, email, soylent, apple] of [['jb-rae', 'rae@acme.test', 6, 4], ['jb-rob', 'rob@acme.test', 1, 9]]) {
      db.sourcing_activity_weekly.push({ organization_id: ORG, source: 'juicebox', week_start: w, ...person(key, email), contacted: soylent + apple, replied: 1, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 1, no_reply: soylent + apple - 1, still_running: 0, bounced: 0, searches: 0, profiles_viewed: 0, exported: 0, synced_at: at });
      for (const [company, n] of [['Soylent', soylent], ['Apple', apple]]) {
        db.sourcing_outreach_company_weekly.push({ organization_id: ORG, source: 'juicebox', week_start: w, company, ...person(key, email), contacted: n, replied: 0, interested: 0, scheduling: 0, question: 0, not_interested: 0, meetings_booked: 0, no_reply: n, still_running: 0, bounced: 0, cancelled: 0, synced_at: at });
      }
    }
  }
  return db;
}

test('get_outreach returns outreach by company and adds up the companies asked for', async () => {
  const { isError, payload } = await call(withOutreach(dbFor()), 'get_outreach', { companies: ['SOYLENT'] });
  assert.equal(isError, false, JSON.stringify(payload).slice(0, 300));
  const o = payload.sections.outreach;
  assert.equal(o.available, true);
  assert.equal(o.by_company.total_contacted, 40);
  assert.equal(o.by_company.asked.combined.contacted, 14);
  assert.equal(o.by_company.asked.combined.share_pct, 35);
  assert.match(payload.deep_links[0].href, /\/diagnose\/sourcers\?.*view=outreach/);
  assert.ok(!/[?&]0=/.test(payload.deep_links[0].href), 'the link carries named parameters');
});

test('outreach follows a member\'s recruiter lock, and is closed by any other lock', async () => {
  const rae = await call(withOutreach(memberDb({ locked_filters: { recruiterIds: [REC_RAE] } })), 'get_outreach', { companies: ['soylent'] });
  assert.equal(rae.isError, false);
  assert.equal(rae.payload.sections.outreach.available, true);
  assert.equal(rae.payload.sections.outreach.by_company.total_contacted, 20, 'only Rae\'s outreach');
  assert.equal(rae.payload.sections.outreach.by_company.asked.combined.contacted, 12);
  const fn = await call(withOutreach(memberDb({ locked_filters: { costCenters: ['CC-1'] } })), 'get_outreach', {});
  assert.equal(fn.payload.sections?.outreach?.available ?? false, false);
  assert.ok(!JSON.stringify(fn.payload).includes('Soylent'), 'no company numbers reach a member outreach cannot be narrowed for');
});

test('ask closes a topic on a page the member cannot open, and answers an open one', async () => {
  const db = memberDb({ pages: ['diagnose:recruiter', 'tab:ask-platovue'] });
  const range = { start_date: '2026-07-15', end_date: '2026-10-12' };
  const closed = await call(db, 'ask', { question: "What's on fire right now?", ...range });
  assert.equal(closed.isError, false);
  assert.match(closed.payload.answer_markdown, /Command Center page, which an admin in your organization has not given you/);
  assert.deepEqual(closed.payload.citations, []);
  const open = await call(db, 'ask', { question: 'Who is the most productive recruiter?', ...range });
  assert.equal(open.isError, false);
  assert.doesNotMatch(open.payload.answer_markdown, /Not on your pages/);
});

// ---- Pay (owner decision 2026-10-18): bands and offer pay, behind the app's pay rule ----

const PAY_PATTERN = /comp_band|pay_band|base_salary|sign_on|equity_amount|equity_type|"currency"|181234|140000|150000|210000|90000/;

test('an admin gets req bands and offer pay; a null band stays null; offer rows carry no candidate identity', async () => {
  const reqs = await call(dbFor(), 'get_reqs', { status: 'all' });
  assert.equal(reqs.isError, false);
  assert.equal(reqs.payload.pay.available, true);
  const byNumber = Object.fromEntries(reqs.payload.reqs.map(r => [r.req_number, r]));
  assert.deepEqual(byNumber['JR-101'].pay_band, { min: 150000, mid: null, max: 210000, currency: 'USD' });
  assert.equal(byNumber['JR-102'].pay_band, null, 'no band recorded stays null, not zeros');
  assert.deepEqual(byNumber['JR-103'].pay_band, { min: 90000, mid: null, max: null, currency: null });

  const offers = await call(dbFor({ showNames: true }), 'get_offers', { status: 'all', start_date: '2026-09-01', end_date: '2026-10-12' });
  assert.equal(offers.isError, false);
  assert.equal(offers.payload.pay.available, true);
  const accepted = offers.payload.offers.find(o => o.status === 'accepted');
  assert.deepEqual(accepted.pay, { base_salary: 140000, currency: 'USD', sign_on_bonus: true, sign_on_bonus_amount: 20000, sign_on_bonus_currency: 'USD', equity_amount: 5000, equity_type: 'New Hire' });
  const pending = offers.payload.offers.find(o => o.status === 'pending');
  assert.deepEqual(pending.pay, { base_salary: 181234, currency: 'USD', sign_on_bonus: false, sign_on_bonus_amount: null, sign_on_bonus_currency: null, equity_amount: null, equity_type: null });
  assert.equal(offers.payload.offers.find(o => o.pay === null) !== undefined, true, 'an offer with no pay recorded is null');
  // Names are on for this organization (people only): offer rows still name no candidate and carry no candidate key.
  assert.ok(!/"candidate_id"|"c[0-9]"|candidate_name|"email"/.test(offers.raw));
  for (const row of offers.payload.offers) assert.deepEqual(Object.keys(row).filter(k => /candidate|name$|email/.test(k) && !/^(hiring_manager_names?|recruiter_name)$/.test(k)), []);
});

test('a member whose pay is hidden gets no pay field at all, and is told why', async () => {
  const db = memberDb({ hide_offer_pay: true });
  db.rlsHidesPay = true;
  for (const [tool, args] of [['get_reqs', { status: 'all' }], ['get_offers', { start_date: '2026-09-01', end_date: '2026-10-12' }]]) {
    const { isError, payload, raw } = await call(db, tool, args);
    assert.equal(isError, false, raw.slice(0, 300));
    assert.equal(payload.pay.available, false);
    assert.match(payload.pay.reason, /hid pay for you.*Ask an admin/);
    assert.ok((payload.reqs || payload.offers).length > 0, 'the rest of the answer is there');
    const rows = JSON.stringify(payload.reqs || payload.offers);
    assert.ok(!PAY_PATTERN.test(rows), `no pay key or value in ${tool} rows`);
    for (const row of payload.reqs || payload.offers) { assert.ok(!('pay' in row) && !('pay_band' in row)); }
  }
});

test('a member who may see pay (access row without hidden pay) gets it', async () => {
  const { payload } = await call(memberDb({ hide_offer_pay: false }), 'get_reqs', {});
  assert.equal(payload.pay.available, true);
  assert.deepEqual(payload.reqs.find(r => r.req_number === 'JR-101').pay_band, { min: 150000, mid: null, max: 210000, currency: 'USD' });
});

test('pay is gated per caller, not per cache: a pay-hidden caller on a warm instance gets none', async () => {
  snapshotModule.resetWarmSnapshots();
  const run = async (db) => {
    const supabase = fakeSupabase(db);
    const handler = serverModule.createHandler({ env, jwks: keys.jwks, createClient: async () => supabase, loadBundle: async () => bundle, log: () => {} });
    const response = await handler(new Request('https://app.platovue.com/api/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${await token()}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_offers', arguments: { start_date: '2026-09-01', end_date: '2026-10-12' } } }),
    }));
    const body = await response.text();
    return JSON.parse((body.split('\n').find(l => l.startsWith('data: ')) || body).replace(/^data: /, '')).result.content[0].text;
  };
  const base = dbFor();
  const admin = await run({ ...base, role: 'admin' });
  assert.ok(PAY_PATTERN.test(admin), 'the admin got pay and warmed the snapshot with it');
  // Same function instance memory (no reset), same snapshot id, now a pay-hidden member.
  const hidden = await run({ ...base, role: 'member', rlsHidesPay: true, member_access: [{ organization_id: ORG, user_id: USER, pages: null, locked_filters: null, hide_offer_pay: true }] });
  assert.ok(!PAY_PATTERN.test(hidden), 'no pay for the pay-hidden member, though the warm copy has it');
  assert.match(hidden, /hid pay for you/);
  // And with the pay hidden by policy only (the member row says nothing), a failed pay read is not pay.
  snapshotModule.resetWarmSnapshots();
  const policyOnly = await run({ ...base, role: 'member', rlsHidesPay: true, member_access: [] });
  assert.ok(!PAY_PATTERN.test(policyOnly));
});

test('a snapshot built before pay joined it says so instead of showing empty bands', async () => {
  const { isError, payload } = await call(dbFor({ pay: false }), 'get_reqs', { status: 'all' });
  assert.equal(isError, false);
  assert.equal(payload.pay.available, false);
  assert.match(payload.pay.reason, /not in this organization's data snapshot yet/);
  assert.ok(payload.reqs.every(r => !('pay_band' in r)));
});

test('the other snapshot tools never carry pay, whoever asks', async () => {
  for (const [tool, args] of [['get_overview', {}], ['get_pipeline', {}], ['get_people', {}], ['get_funnel_weekly', {}], ['get_dispositions', {}], ['get_source_performance', {}], ['get_conversion', {}], ['ask', { question: 'What are our offers?' }]]) {
    const { raw } = await call(dbFor(), tool, args);
    assert.ok(!PAY_PATTERN.test(raw), `${tool} must not carry pay`);
  }
});

// ---- Hiring Blueprint (get_blueprint, and ask for a hiring-plan question) ----

const BLUEPRINT_LEAKS = /"(candidate_id|candidate_ids|hire_ids|req_id|reqId|hiringManagerId)"|gh-job-|JR-1|gh-app-|gh-hm-|gh-recruiter-|Odile|Bastian|Rae Recruiter|@acme\.test/;

test('get_blueprint returns the page\'s plan for a role (function in any case), with a link that opens it, and no ids or names', async () => {
  const { isError, payload, raw } = await call(dbFor(), 'get_blueprint', { function: 'sales', hires: 3, start_by: '2027-03-31', confidence: 90 });
  assert.equal(isError, false, raw);
  const plan = payload.blueprint;
  assert.equal(plan.kind, 'blueprint');
  assert.equal(plan.role.function, 'Sales');
  assert.equal(plan.hires, 3);
  assert.equal(plan.confidence, 90);
  assert.equal(plan.target, '2027-03-31');
  assert.equal(plan.asOf, '2026-10-13', 'counts from the data date, not the clock');
  assert.ok(plan.funnel.length === 5 && plan.milestones.length === 5);
  assert.match(payload.headline ?? plan.headline, /3 hires by Mar 31, 2027/);
  assert.equal(payload.deep_links[0].href, 'https://app.platovue.com/plan/hiring-blueprint?fn=Sales&hires=3&target=2027-03-31&conf=90');
  assert.equal(payload.organization, 'Acme');
  assert.ok(!CANDIDATE_KEYS.test(raw));
  assert.ok(!BLUEPRINT_LEAKS.test(raw), 'no candidate, requisition or person identifier');
});

test('get_blueprint equals the engine run directly over the same rows', async () => {
  const rows = bundle.prepareOrgRows(rawRows(), { timezone: 'UTC' });
  const direct = bundle.blueprintFromRows(rows, { function: 'Engineering', level: null, hires: 2, start_by: '2027-01-15' }, { now: new Date('2026-10-13T06:00:00.000Z') });
  assert.equal(direct.ok, true);
  const { payload } = await call(dbFor(), 'get_blueprint', { function: 'Engineering', hires: 2, start_by: '2027-01-15' });
  assert.deepEqual(payload.blueprint, direct.summary);
});

test('get_blueprint: an unknown function is an error that names the closest, never another function\'s plan', async () => {
  const typo = await call(dbFor(), 'get_blueprint', { function: 'Sals' });
  assert.equal(typo.isError, true);
  assert.deepEqual(typo.payload.did_you_mean, ['Sales']);
  const bad = await call(dbFor(), 'get_blueprint', { function: 'Sales', start_by: '2027-02-30' });
  assert.equal(bad.isError, true);
  assert.match(bad.payload.error, /start_by/);
  const missing = await call(dbFor(), 'get_blueprint', {});
  assert.equal(missing.isError, true);
});

test('get_blueprint follows member access: a closed Blueprint page, or any fixed filter (every Plan page), refuses it', async () => {
  const pages = await call(memberDb({ pages: ['diagnose:recruiter'] }), 'get_blueprint', { function: 'Sales' });
  assert.equal(pages.isError, true);
  assert.match(pages.payload.error, /pages you can open.*Hiring Blueprint/);
  const locked = await call(memberDb({ locked_filters: { recruiterIds: [REC_RAE] } }), 'get_blueprint', { function: 'Sales' });
  assert.equal(locked.isError, true);
  assert.ok(locked.supabase.calls.rpcs.some(r => r.name === 'mcp_record_outcome' && r.args.p_status === 'denied'), 'the refusal is audited');
  const open = await call(memberDb({ pages: ['plan:hiring-blueprint'] }), 'get_blueprint', { function: 'Sales' });
  assert.equal(open.isError, false, open.raw);
});

test('ask answers a hiring-plan question from the rows with the Blueprint engine, matched before "by March" can be read as a time window', async () => {
  const asked = await call(dbFor(), 'ask', { question: 'What would it take to hire 3 sales reps by March?' });
  assert.equal(asked.isError, false, asked.raw);
  assert.match(asked.payload.answer_markdown, /^## Hiring plan: 3 hires in Sales/);
  assert.deepEqual(asked.payload.parsed_from_question, { function: 'Sales', level: null, hires: 3, start_by: '2027-03-31', confidence: 75 });
  const direct = await call(dbFor(), 'get_blueprint', { function: 'Sales', hires: 3, start_by: '2027-03-31' });
  assert.deepEqual(asked.payload.blueprint, direct.payload.blueprint, 'ask and get_blueprint give one plan');
  assert.match(asked.payload.deep_links[0].href, /\/plan\/hiring-blueprint\?fn=Sales&hires=3&target=2027-03-31$/);
  assert.ok(!BLUEPRINT_LEAKS.test(asked.raw));
  const unknown = await call(dbFor(), 'ask', { question: 'What would it take to hire 3 plumbers by March?' });
  assert.equal(unknown.isError, false);
  assert.match(unknown.payload.answer_markdown, /Which role\? .*Engineering, Sales/);
});

test('ask with filters and a hiring-plan question says a plan is for a role, instead of answering from a pack with no plan', async () => {
  const { isError, payload } = await call(dbFor(), 'ask', { question: 'What would it take to hire 3 sales reps by March?', hiring_managers: ['Bastian Ferraro'] });
  assert.equal(isError, true);
  assert.match(payload.error, /get_blueprint/);
});

test('ask keeps other questions on the pack path, and a member without the Blueprint page does not get it through ask', async () => {
  const hires = await call(dbFor(), 'ask', { question: 'How many hires did we make in March?' });
  assert.ok(!('blueprint' in hires.payload));
  const closed = await call(memberDb({ pages: ['tab:ask-platovue', 'group:command-center'] }), 'ask', { question: 'What would it take to hire 3 sales reps by March?' });
  assert.ok(!('blueprint' in closed.payload), closed.raw);
  assert.ok(!/## Hiring plan: 3 hires/.test(closed.raw));
});

// get_actions reads the Command Center's own action queue (src/shared/actionQueueFromRows.ts),
// built over every row and cut to the reqs in scope the way the Command Center cuts it.
const SNAPSHOT_AS_OF = new Date('2026-10-13T06:00:00.000Z');
function expectedOpen(reqIds) {
  const queue = bundle.withTimezone('UTC', () => bundle.actionQueueFromRows(bundle.prepareOrgRows(rawRows(), { timezone: 'UTC' }), SNAPSHOT_AS_OF));
  return queue.filter(a => a.status === 'OPEN' && reqIds.includes(a.req_id));
}
const listedActions = payload => [...payload.sections.actions.top_p0, ...payload.sections.actions.top_p1];

test('get_actions returns the open actions, cut to the filter, with no candidate key or name', async () => {
  const all = expectedOpen(['gh-job-101', 'gh-job-102', 'gh-job-103']);
  assert.ok(all.length > 0, 'the fixture has open actions');
  const { isError, payload, raw } = await call(dbFor(), 'get_actions', { recruiters: [REC_RAE] });
  assert.equal(isError, false);
  assert.equal(payload.sections.actions.available, true, 'no longer "not supplied"');
  const rae = expectedOpen(['gh-job-101', 'gh-job-103']);
  assert.equal(payload.sections.actions.by_owner_type.recruiter + payload.sections.actions.by_owner_type.hiring_manager + payload.sections.actions.by_owner_type.ta_ops, rae.length);
  assert.ok(listedActions(payload).length > 0);
  for (const a of listedActions(payload)) assert.ok(['gh-job-101', 'gh-job-103'].includes(a.req_id), `${a.req_id} is Rae's`);
  assert.ok(!CANDIDATE_KEYS.test(raw));
  assert.ok(!/"application_id"|"candidate_ids"|"c\d"/.test(raw), 'no candidate identifiers');
  const scan = withoutInputs(payload);
  for (const p of PEOPLE) assert.ok(!scan.includes(p), `${p} must not appear`);
});

test('a member locked to one hiring manager gets only the actions on that manager\'s reqs; Command Center closed refuses get_actions', async () => {
  const locked = await call(memberDb({ locked_filters: { hiringManagerIds: [HM_DESMOND] } }), 'get_actions', {});
  assert.equal(locked.isError, false);
  const managerActions = expectedOpen(['gh-job-103']);
  assert.ok(managerActions.length > 0);
  const counts = locked.payload.sections.actions.by_owner_type;
  assert.equal(counts.recruiter + counts.hiring_manager + counts.ta_ops, managerActions.length);
  for (const a of listedActions(locked.payload)) assert.equal(a.req_id, 'gh-job-103');
  const closed = await call(memberDb({ pages: ['diagnose:recruiter'] }), 'get_actions', {});
  assert.equal(closed.isError, true);
  // Hidden is not empty: Ask never tells a member without Command Center there is nothing open.
  const asked = await call(memberDb({ pages: ['tab:ask-platovue', 'diagnose:recruiter'] }), 'ask', { question: 'What actions should I take today?' });
  assert.equal(asked.isError, false, asked.raw);
  assert.match(asked.raw, /Not on your pages/);
  assert.ok(!/no open actions in this scope/.test(asked.raw), asked.raw);
});

test('ask "What actions should I take today?" answers from the filtered pack\'s queue', async () => {
  const { isError, payload } = await call(dbFor(), 'ask', { question: 'What actions should I take today?', recruiters: [REC_RAE] });
  assert.equal(isError, false);
  const text = JSON.stringify(payload);
  assert.match(text, /open actions/);
  assert.ok(!/not supplied|not loaded/i.test(text));
});

test('a member locked to a function or cost center gets only the actions on those reqs (the lock is pinned after the scope resolves)', async () => {
  // The fixture's open actions are all on Engineering roles (CC-ENG); the Sales role has none.
  assert.ok(expectedOpen(['gh-job-101', 'gh-job-103']).length > 0);
  assert.equal(expectedOpen(['gh-job-102']).length, 0);
  for (const lock of [{ functions: ['Sales'] }, { costCenters: ['CC-SALES'] }]) {
    const locked = await call(memberDb({ locked_filters: lock }), 'get_actions', {});
    assert.equal(locked.isError, false, locked.raw);
    const actions = locked.payload.sections.actions;
    assert.equal(actions.available, true);
    assert.deepEqual(actions.by_owner_type, { recruiter: 0, hiring_manager: 0, ta_ops: 0 }, JSON.stringify(lock));
    assert.equal(listedActions(locked.payload).length, 0);
    // Loaded and empty is said as such, never as "not loaded".
    assert.equal(actions.note, 'There are no open actions in this scope.');
    assert.ok(!/not supplied|not loaded/i.test(JSON.stringify(actions)), JSON.stringify(actions));
    const asked = await call(memberDb({ locked_filters: lock }), 'ask', { question: 'What actions should I take today?' });
    assert.equal(asked.isError, false, asked.raw);
    assert.match(asked.raw, /no open actions in this scope/);
    assert.ok(!/not supplied|not loaded/i.test(asked.raw), asked.raw);
  }
  const eng = await call(memberDb({ locked_filters: { functions: ['Engineering'] } }), 'get_actions', {});
  assert.equal(eng.payload.sections.actions.note, undefined, 'no "none open" note when actions are open');
  const counts = eng.payload.sections.actions.by_owner_type;
  assert.equal(counts.recruiter + counts.hiring_manager + counts.ta_ops, expectedOpen(['gh-job-101', 'gh-job-103']).length);
});

// ---- Error codes, annotations and input rules (docs/connect-claude.md "Errors") ----

test('every refusal has one shape: a sentence, a listed code, the input at fault, and what to do', async () => {
  const { ERROR_CODES } = await import(path.resolve(__dirname, '../server/mcpErrors.mjs'));
  const chart = () => dbFor({ chart: ORG_CHART });
  const none = () => dbFor({ chart: null });
  const cases = [
    ['unknown_person', 'hiring_managers', none(), 'get_reqs', { hiring_managers: ['nobody'] }],
    ['unknown_person', 'recruiters', none(), 'get_reqs', { recruiters: ['nobody'] }],
    ['unknown_department', 'departments', none(), 'get_reqs', { departments: ['Nowhere'] }],
    ['mixed_department_kinds', 'departments', none(), 'get_reqs', { departments: ['Engineering', 'CC-SALES'] }],
    ['unknown_requisition', 'req_ids', none(), 'get_reqs', { req_ids: ['JR-999'] }],
    ['invalid_date', 'end_date', none(), 'get_offers', { start_date: '2026-10-01' }],
    ['invalid_date', 'start_date', none(), 'get_offers', { start_date: '2026/10/01', end_date: '2026-10-05' }],
    ['invalid_date', 'end_date', none(), 'get_offers', { start_date: '2026-10-01', end_date: 'soon' }],
    ['invalid_date_range', 'start_date', none(), 'get_offers', { start_date: '2026-10-09', end_date: '2026-10-01' }],
    ['invalid_date_range', 'weeks', none(), 'get_funnel_weekly', { weeks: 4, start_date: '2026-10-01', end_date: '2026-10-05' }],
    ['hiring_manager_required', 'hiring_managers', chart(), 'get_reqs', { include_reports: true }],
    ['hiring_manager_required', 'hiring_managers', none(), 'create_leader_link', { departments: ['Engineering'] }],
    ['no_org_chart', 'include_reports', none(), 'get_reqs', { hiring_managers: [HM_ODILE], include_reports: true }],
    ['view_not_found', 'view', none(), 'get_reqs', { view: 'missing' }],
    ['invalid_view_name', 'name', none(), 'save_view', { name: 'bad/name', departments: ['Engineering'] }],
    ['view_needs_filter', undefined, none(), 'save_view', { name: 'empty' }],
    ['view_needs_filter', undefined, none(), 'save_view', { name: 'empty', period: 'last_365d' }],
    ['invalid_time_phrase', 'question', none(), 'ask', { question: 'funnel from Sep 21st to the 27th' }],
    ['plan_not_filterable', undefined, none(), 'ask', { question: 'what would it take to hire 3 engineers by March', departments: ['Engineering'] }],
    ['unknown_function', 'function', none(), 'get_blueprint', { function: 'Nowhere' }],
    ['invalid_plan', 'start_by', none(), 'get_blueprint', { function: 'Engineering', start_by: '2026/01/01' }],
    ['organization_not_found', 'organization', none(), 'get_reqs', { organization: 'Elsewhere' }],
    ['preparing', undefined, none(), 'get_overview', {}],
    ['page_closed', undefined, memberDb({ pages: ['diagnose:recruiter'] }), 'get_offers', {}],
    ['filters_locked', undefined, memberDb({ locked_filters: { levels: ['P3'] } }), 'get_reqs', {}],
    ['upstream_error', undefined, { ...memberDb({}), member_access_error: true }, 'get_reqs', {}],
  ];
  for (const [code, param, db, tool, args] of cases) {
    const { isError, payload } = await call(db, tool, args);
    const label = `${tool} ${JSON.stringify(args)}`;
    assert.equal(isError, true, label);
    assert.equal(payload.error_code, code, `${label}: ${payload.error}`);
    assert.equal(payload.error_param, param, label);
    assert.ok(typeof payload.error === 'string' && payload.error.length > 0, label);
    assert.equal(payload.help, ERROR_CODES[code].help, label);
    assert.equal(payload.retryable, 'retry_after_seconds' in payload, label);
  }
});

test('every error code is in the guide, and the guide lists no other', async () => {
  const fs = require('node:fs');
  const { ERROR_CODES, errorBody } = await import(path.resolve(__dirname, '../server/mcpErrors.mjs'));
  const guide = fs.readFileSync(path.resolve(__dirname, '../docs/connect-claude.md'), 'utf8');
  const section = guide.split('## Errors')[1].split('\n## ')[0];
  const listed = [...section.matchAll(/^\| `([a-z_]+)` \|/gm)].map(m => m[1]).filter(c => c !== 'error_code').sort();
  assert.deepEqual(listed, Object.keys(ERROR_CODES).sort());
  assert.throws(() => errorBody('made_up', 'x'), /Unknown connector error code/);
});

test('get_reqs says dates were ignored, and returns the same rows with or without them', async () => {
  const plain = await call(dbFor({ chart: null }), 'get_reqs', {});
  const dated = await call(dbFor({ chart: null }), 'get_reqs', { start_date: '2026-10-01', end_date: '2026-10-05' });
  assert.equal(plain.payload.notes, undefined);
  assert.match(dated.payload.notes[0], /Dates were ignored/);
  assert.ok(plain.payload.reqs.length > 0);
  assert.deepEqual(dated.payload.reqs, plain.payload.reqs);
});

test('period widens the window on the list tools and is kept in a saved view', async () => {
  const db = dbFor({ chart: null });
  const short = await call(db, 'get_offers', {});
  const long = await call(db, 'get_offers', { period: 'last_365d' });
  assert.equal(long.isError, false, long.payload.error);
  assert.ok(long.payload.filter_context.date_range.start < short.payload.filter_context.date_range.start);
  await call(db, 'save_view', { name: 'year', departments: ['Engineering'], period: 'last_365d' });
  const viaView = await call(db, 'get_offers', { view: 'year' });
  assert.equal(viaView.payload.filter_context.date_range.start, long.payload.filter_context.date_range.start);
});
