// Proves api/weekly-digest-build.mjs (the Monday email's builder, dry run
// only) against a fake Supabase client and the committed server bundle with
// its row loader swapped for a fixture: no network, no email.
// Run with: node --test scripts/test-weekly-digest-build.js
const { test, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const SECRET = 'cron-secret-for-tests';
const env = { SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-key', GH_CRON_SECRET: SECRET, APP_ORIGIN: 'https://app.example.test' };

const ORG = {
  la: '10000000-0000-0000-0000-0000000000a1', // America/Los_Angeles
  utc: '10000000-0000-0000-0000-0000000000a2', // config timezone unset
  india: '10000000-0000-0000-0000-0000000000a3', // Asia/Kolkata, +05:30
  bogus: '10000000-0000-0000-0000-0000000000a4', // a zone Intl does not know
};
const USER = {
  admin: '20000000-0000-0000-0000-000000000001',
  member: '20000000-0000-0000-0000-000000000002',
  optedOut: '20000000-0000-0000-0000-000000000003',
  superOnly: '20000000-0000-0000-0000-000000000009',
};
const EMAIL = { [USER.admin]: 'hm.one@customer.test', [USER.member]: 'member.two@customer.test', [USER.optedOut]: 'member.three@customer.test', [USER.superOnly]: 'staff@platovue.test' };
const CANDIDATE = 'cand-7d3f1a';
// The loader's 'connector' column set (pay included, lifted off by the builder).
const PAY_SPLIT_PURPOSE = 'connector';

// Monday Dec 21 2026 14:07 UTC = Monday 06:07 in Los Angeles; the week reported is Dec 14-20.
const LA_MONDAY_0607 = new Date('2026-12-21T14:07:00Z');

let realBundle;
before(async () => { realBundle = await import(path.resolve(__dirname, '../server/assistant.bundle.mjs')); });

// Nothing may reach the network: no Resend, no Supabase, nothing.
/* global globalThis */
let realFetch;
beforeEach(() => { realFetch = globalThis.fetch; globalThis.fetch = () => { throw new Error('network call in a dry-run test'); }; });
afterEach(() => { globalThis.fetch = realFetch; });

function rawRows() {
  const entered = new Date('2026-12-08T15:00:00Z');
  return {
    requisitions: [{ req_id: 'gh-job-1', req_title: 'Platform Engineer', function: 'Eng', job_family: null, level: null, location_type: 'Hybrid', location_region: 'AMER', location_city: null, comp_band_min: 100, comp_band_max: 150, opened_at: new Date('2026-09-01T12:00:00Z'), closed_at: null, status: 'Open', hiring_manager_id: 'gh-hm-1', recruiter_id: 'gh-recruiter-1', business_unit: null, headcount_type: null, priority: null, target_start_date: null, candidate_slate_required: false, search_firm_used: false }],
    candidates: [{ candidate_id: CANDIDATE, req_id: 'gh-job-1', source: 'Other', applied_at: new Date('2026-11-20T12:00:00Z'), first_contacted_at: null, current_stage: 'HM_SCREEN', current_stage_entered_at: entered, disposition: 'Active', hired_at: null, offer_extended_at: null, offer_accepted_at: null }],
    events: [{ event_id: 'e1', candidate_id: CANDIDATE, req_id: 'gh-job-1', event_type: 'STAGE_CHANGE', from_stage: null, to_stage: 'HM_SCREEN', actor_user_id: 'u', event_at: entered, metadata_json: null }],
    users: [
      { user_id: 'gh-hm-1', name: 'Hana Example', role: 'HiringManager', team: null, manager_user_id: null, email: EMAIL[USER.admin] },
      { user_id: 'gh-recruiter-1', name: 'Rory Example', role: 'Recruiter', team: null, manager_user_id: null, email: 'rory@customer.test' },
    ],
  };
}

/** The real bundle with its loader swapped for the fixture (and counted). */
function bundleWith(overrides = {}) {
  const loads = [];
  const bundle = {
    ...realBundle,
    async loadOrgRows(client, options) {
      loads.push({ organizationId: options.organizationId, purpose: options.purpose, now: options.now });
      return { raw: rawRows(), config: client.__db.settings[options.organizationId] ?? null, window: { days: null, cutoff: null }, counts: {} };
    },
    ...overrides,
  };
  return { bundle, loads };
}

/** One live organization with a role, two members and an opted-out member; tweak per test. */
function baseDb() {
  const iso = (s) => new Date(s).toISOString();
  return {
    organizations: [{ id: ORG.la, deleted_at: null, example_data_at: null }],
    settings: { [ORG.la]: { timezone: 'America/Los_Angeles' } },
    organization_members: [
      { organization_id: ORG.la, user_id: USER.admin, role: 'admin' },
      { organization_id: ORG.la, user_id: USER.member, role: 'member' },
      { organization_id: ORG.la, user_id: USER.optedOut, role: 'member' },
    ],
    member_access: [
      // Ignored: admins are never restricted.
      { organization_id: ORG.la, user_id: USER.admin, pages: ['diagnose:quality'], locked_filters: null, hide_offer_pay: true },
      // Command Center closed: no actions section for this member.
      { organization_id: ORG.la, user_id: USER.member, pages: ['tab:open-req-status', 'diagnose:offers'], locked_filters: null, hide_offer_pay: false },
    ],
    weekly_digest_prefs: [{ organization_id: ORG.la, user_id: USER.optedOut, enabled: false }],
    weekly_digests: [],
    user_action_states: [],
    requisitions: [{ organization_id: ORG.la, req_id: 'gh-job-1', synced_at: iso('2026-12-18T10:00:00Z') }],
    candidates: [{ organization_id: ORG.la, candidate_id: CANDIDATE, synced_at: iso('2026-12-18T10:00:00Z') }],
    events: [],
    users: [],
    sync_tombstones: [],
    excluded: new Set(),
    leases: new Map(),
    authUsers: Object.fromEntries(Object.entries(EMAIL).map(([id, email]) => [id, { id, email }])),
  };
}

/** A supabase-js-shaped fake over `db`: from().select/eq/gt/in/limit/maybeSingle/update/upsert, rpc, auth.admin. */
function fakeSupabase(db, options = {}) {
  const calls = { rpcs: [], writes: [] };
  const tableRows = (table) => (table === 'organization_settings'
    ? Object.entries(db.settings).map(([organization_id, config]) => ({ organization_id, config }))
    : db[table]);
  function from(table) {
    const q = { op: 'select', filters: [], eqs: {}, limit: null, single: false };
    const api = {
      select(cols) { q.cols = cols; return api; },
      eq(c, v) { q.filters.push(r => r[c] === v); q.eqs[c] = v; return api; },
      gt(c, v) { q.filters.push(r => r[c] != null && String(r[c]) > String(v)); return api; },
      in(c, vs) { q.filters.push(r => vs.includes(r[c])); return api; },
      limit(n) { q.limit = n; return api; },
      order(c, o) { q.order = { c, asc: o?.ascending !== false }; return api; },
      maybeSingle() { q.single = true; return api; },
      update(patch) { q.op = 'update'; q.patch = patch; return api; },
      upsert(rows, o) { q.op = 'upsert'; q.rows = rows; q.o = o; return api; },
      then(resolve, reject) { return Promise.resolve().then(run).then(resolve, reject); },
    };
    function run() {
      if (options.fail?.(table, q.op, q.eqs)) return { data: null, error: { message: `${table} unavailable` } };
      const rows = tableRows(table);
      if (!rows) return { data: null, error: { message: `unknown table ${table}` } };
      if (q.op === 'upsert') {
        calls.writes.push({ table, op: 'upsert', rows: q.rows });
        const key = (r) => `${r.organization_id}|${r.user_id}|${r.week_start}`;
        for (const row of q.rows) {
          const at = rows.findIndex(r => key(r) === key(row));
          if (at >= 0) { if (!q.o?.ignoreDuplicates) rows[at] = { ...rows[at], ...row }; continue; }
          rows.push({ created_at: new Date(options.createdAt || Date.now()).toISOString(), ...row });
        }
        return { data: null, error: null };
      }
      const matched = rows.filter(r => q.filters.every(f => f(r)));
      if (q.op === 'update') {
        calls.writes.push({ table, op: 'update', eqs: q.eqs, patch: q.patch });
        for (const r of matched) Object.assign(r, q.patch);
        return { data: null, error: null };
      }
      let out = matched;
      if (q.order) out = [...out].sort((a, b) => (String(a[q.order.c]) < String(b[q.order.c]) ? -1 : String(a[q.order.c]) > String(b[q.order.c]) ? 1 : 0) * (q.order.asc ? 1 : -1));
      if (table === 'organization_settings') out = out.map(r => ({ organization_id: r.organization_id, timezone: r.config?.timezone ?? null }));
      if (q.limit != null) out = out.slice(0, q.limit);
      return { data: q.single ? (out[0] ?? null) : out.map(r => ({ ...r })), error: null };
    }
    return api;
  }
  return {
    __db: db,
    calls,
    from,
    async rpc(name, args) {
      calls.rpcs.push({ name, args });
      if (options.failRpc?.(name)) return { data: null, error: { message: `${name} unavailable` } };
      if (name === 'adoption_excluded') return { data: db.excluded.has(args.p_org), error: null };
      if (name === 'weekly_digest_claim') {
        const k = `${args.p_org}|${args.p_week}`;
        if (db.leases.get(k) === 'held') return { data: false, error: null };
        db.leases.set(k, 'held');
        return { data: true, error: null };
      }
      if (name === 'weekly_digest_finish') { db.leases.set(`${args.p_org}|${args.p_week}`, args.p_error ? `error:${args.p_error}` : 'done'); return { data: null, error: null }; }
      return { data: null, error: { message: `unknown rpc ${name}` } };
    },
    auth: { admin: { async getUserById(id) { const user = db.authUsers[id]; return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: 'not found' } }; } } },
  };
}

async function makeHandler(db, { now = LA_MONDAY_0607, options = {}, overrides = {}, envOverrides = {} } = {}) {
  const { createHandler } = await import(path.resolve(__dirname, '../api/weekly-digest-build.mjs'));
  const supabase = fakeSupabase(db, options);
  const { bundle, loads } = bundleWith(overrides);
  const logs = [];
  const handler = createHandler({
    env: { ...env, ...envOverrides },
    createClient: async () => supabase,
    loadBundle: async () => bundle,
    log: (line) => logs.push(line),
    now: () => now,
  });
  return { handler, supabase, loads, logs };
}

function post(body, secret = SECRET) {
  const headers = { 'content-type': 'application/json' };
  if (secret !== null) headers['x-gh-cron-secret'] = secret;
  return new Request('https://app.example.test/api/weekly-digest-build', { method: 'POST', headers, body: JSON.stringify(body ?? {}) });
}

const rowsOf = (db, org = ORG.la) => db.weekly_digests.filter(r => r.organization_id === org);
const rowFor = (db, user, org = ORG.la) => rowsOf(db, org).find(r => r.user_id === user);

test('the secret, the kill switch and the method gate every call', async () => {
  const db = baseDb();
  const { handler, supabase } = await makeHandler(db);
  assert.equal((await handler(post({}, 'wrong-secret'))).status, 401);
  assert.equal((await handler(post({}, null))).status, 401);
  assert.equal((await handler(new Request('https://x.test', { method: 'GET' }))).status, 405);
  const off = await makeHandler(db, { envOverrides: { DIGEST_DISABLED: '1' } });
  assert.equal((await off.handler(post({}))).status, 503);
  const noSecret = await makeHandler(db, { envOverrides: { GH_CRON_SECRET: '' } });
  assert.equal((await noSecret.handler(post({}, ''))).status, 401);
  assert.equal(supabase.calls.rpcs.length + supabase.calls.writes.length, 0);
  assert.equal(db.weekly_digests.length, 0);
});

test('builds at Monday 06:00-06:59 on each organization\'s own clock, and only then', async () => {
  const db = baseDb();
  db.organizations.push({ id: ORG.utc, deleted_at: null, example_data_at: null }, { id: ORG.india, deleted_at: null, example_data_at: null }, { id: ORG.bogus, deleted_at: null, example_data_at: null });
  db.settings[ORG.india] = { timezone: 'Asia/Kolkata' };
  db.settings[ORG.bogus] = { timezone: 'Mars/Olympus_Mons' };
  for (const org of [ORG.utc, ORG.india, ORG.bogus]) db.requisitions.push({ organization_id: org, req_id: `r-${org}`, synced_at: '2026-12-18T10:00:00.000Z' });

  // 14:07 UTC Monday: 06:07 in Los Angeles (in), 14:07 UTC (out), 19:37 in Kolkata (out).
  let run = await makeHandler(db);
  let body = await (await run.handler(post({}))).json();
  assert.equal(body.mode, 'scheduled');
  assert.deepEqual(body.organizations.map(o => o.organization_id), [ORG.la]);
  assert.equal(body.outside_window, 3);
  assert.ok(rowsOf(db).every(r => r.week_start === '2026-12-14'), 'the week reported is the last complete Monday-Sunday week on Los Angeles dates');
  assert.deepEqual(run.loads, [{ organizationId: ORG.la, purpose: PAY_SPLIT_PURPOSE, now: LA_MONDAY_0607 }]);

  // 06:07 UTC Monday: Sunday 22:07 in Los Angeles (out); the unset and the unknown zone count in UTC (in, logged by id); Kolkata 11:37 (out).
  run = await makeHandler(db, { now: new Date('2026-12-21T06:07:00Z') });
  body = await (await run.handler(post({}))).json();
  assert.deepEqual(body.organizations.map(o => o.organization_id).sort(), [ORG.utc, ORG.bogus].sort());
  assert.ok(run.logs.some(l => l === `${ORG.utc} timezone unset, counting in UTC`));
  assert.ok(run.logs.some(l => l === `${ORG.bogus} timezone unknown, counting in UTC`));
  assert.ok(!run.logs.some(l => l.includes('Mars/')), 'the stored value is not logged');

  // Kolkata is +05:30: the 00:07 UTC tick is 05:37 there (out), the 01:07 UTC tick 06:37 (in).
  run = await makeHandler(db, { now: new Date('2026-12-21T00:07:00Z') });
  body = await (await run.handler(post({}))).json();
  assert.deepEqual(body.organizations, []);
  run = await makeHandler(db, { now: new Date('2026-12-21T01:07:00Z') });
  body = await (await run.handler(post({}))).json();
  assert.deepEqual(body.organizations.map(o => o.organization_id), [ORG.india]);
  assert.ok(rowsOf(db, ORG.india).every(r => r.week_start === '2026-12-14'));

  // 07:07 in Los Angeles: the hour is over.
  run = await makeHandler(db, { now: new Date('2026-12-21T15:07:00Z') });
  body = await (await run.handler(post({}))).json();
  assert.deepEqual(body.organizations, []);
});

test('each member gets one row: drafts by their access, opted out skipped, a non-member super admin nothing', async () => {
  const db = baseDb();
  const { handler, logs } = await makeHandler(db);
  const body = await (await handler(post({}))).json();
  const [org] = body.organizations;
  assert.equal(org.result, 'built');
  assert.equal(org.members, 3);
  assert.equal(org.drafts, 2);
  assert.deepEqual(org.skipped, { opted_out: 1 });
  assert.equal(rowsOf(db).length, 3);
  assert.equal(rowFor(db, USER.superOnly), undefined);

  const admin = rowFor(db, USER.admin);
  assert.equal(admin.status, 'draft');
  // An admin's member_access row is ignored: Command Center stays open, so actions are there.
  assert.notEqual(admin.content.actions, null);
  assert.equal(admin.content.actions.basis, 'owned', 'matched to their own ATS record by email');
  assert.ok(admin.content.what_changed.length > 0);
  // Every link opens this workspace (a member of two would otherwise land in the one they used last).
  const hrefs = [...admin.content.what_changed, ...(admin.content.roles?.items ?? []), ...admin.content.actions.items].map(x => x.href);
  assert.ok(hrefs.length > 0 && hrefs.every(h => new URL(h).searchParams.get('workspace') === ORG.la));
  assert.ok(Array.isArray(admin.sent_action_ids));
  // The member's closed Command Center: no actions section, nothing sent for the streak.
  const member = rowFor(db, USER.member);
  assert.equal(member.status, 'draft');
  assert.equal(member.content.actions, null);
  assert.deepEqual(member.sent_action_ids, []);
  assert.notEqual(member.content.roles, null);
  assert.equal(rowFor(db, USER.optedOut).status, 'skipped');
  assert.equal(rowFor(db, USER.optedOut).skip_reason, 'opted_out');
  assert.deepEqual(rowFor(db, USER.optedOut).content, { streak: { weeks: 0, line: null } }, "no email: only the carried streak");

  // No candidate id, no email and no pay anywhere it wrote, logged or answered.
  const written = JSON.stringify(db.weekly_digests);
  for (const text of [written, logs.join('\n'), JSON.stringify(body)]) {
    assert.ok(!text.includes(CANDIDATE));
    for (const email of Object.values(EMAIL)) assert.ok(!text.includes(email));
    assert.ok(!text.includes('comp_band'));
  }
  // The response carries counts and sections, never content.
  assert.ok(!/"(href|text|req_title|title|reason|label)"/.test(JSON.stringify(body)), 'no content keys in the response');
  assert.ok(org.sections.every(s => typeof s.what_changed === 'number'));
});

test('a failed read skips only that member, and fails closed', async () => {
  const db = baseDb();
  db.authUsers[USER.optedOut] = undefined;
  db.weekly_digest_prefs = [];
  const { handler } = await makeHandler(db, { options: { fail: (table, op, eqs) => table === 'member_access' && eqs.user_id === USER.member } });
  const [org] = (await (await handler(post({}))).json()).organizations;
  assert.deepEqual(org.skipped, { access_unreadable: 1, account_unreadable: 1 });
  assert.equal(rowFor(db, USER.member).skip_reason, 'access_unreadable');
  assert.equal(rowFor(db, USER.optedOut).skip_reason, 'account_unreadable');
  assert.equal(rowFor(db, USER.admin).status, 'draft');

  // Switches unreadable: nobody is assumed on.
  const db2 = baseDb();
  const two = await makeHandler(db2, { options: { fail: (table) => table === 'weekly_digest_prefs' } });
  const [org2] = (await (await two.handler(post({}))).json()).organizations;
  assert.deepEqual(org2.skipped, { prefs_unreadable: 3 });
  assert.equal(org2.drafts, 0);

  // Action states unreadable: that member is skipped, not shown done actions.
  const db3 = baseDb();
  const three = await makeHandler(db3, { options: { fail: (table, op, eqs) => table === 'user_action_states' && eqs.user_id === USER.admin } });
  await three.handler(post({}));
  assert.equal(rowFor(db3, USER.admin).skip_reason, 'states_unreadable');
});

test('skips deleted, example-data, staff and empty organizations without loading their rows', async () => {
  const db = baseDb();
  const orgs = { deleted: 'a0000000-0000-0000-0000-000000000001', example: 'a0000000-0000-0000-0000-000000000002', staff: 'a0000000-0000-0000-0000-000000000003', empty: 'a0000000-0000-0000-0000-900000093004', unreadable: 'a0000000-0000-0000-0000-000000000005' };
  db.organizations = [
    { id: orgs.deleted, deleted_at: '2026-12-01T00:00:00Z', example_data_at: null },
    { id: orgs.example, deleted_at: null, example_data_at: '2026-12-01T00:00:00Z' },
    { id: orgs.staff, deleted_at: null, example_data_at: null },
    { id: orgs.empty, deleted_at: null, example_data_at: null },
    { id: orgs.unreadable, deleted_at: null, example_data_at: null },
  ];
  for (const id of Object.values(orgs)) {
    db.settings[id] = { timezone: 'America/Los_Angeles' };
    db.organization_members.push({ organization_id: id, user_id: USER.admin, role: 'admin' });
    if (id !== orgs.empty) db.requisitions.push({ organization_id: id, req_id: `r-${id}`, synced_at: '2026-12-18T10:00:00.000Z' });
  }
  db.excluded.add(orgs.staff);
  const { handler, loads } = await makeHandler(db);
  const body = await (await handler(post({}))).json();
  const reasons = Object.fromEntries(body.organizations.map(o => [o.organization_id, o.reason]));
  assert.deepEqual(reasons, { [orgs.deleted]: 'deleted', [orgs.example]: 'example_data', [orgs.staff]: 'staff_or_test', [orgs.empty]: 'empty', [orgs.unreadable]: undefined });
  assert.deepEqual(loads.map(l => l.organizationId), [orgs.unreadable]);
  assert.equal(db.weekly_digests.filter(r => r.organization_id !== orgs.unreadable).length, 0, 'an excluded organization gets no rows');

  // The exclusion rule unreadable: fail closed.
  const db2 = baseDb();
  const two = await makeHandler(db2, { options: { failRpc: (name) => name === 'adoption_excluded' } });
  const [org] = (await (await two.handler(post({}))).json()).organizations;
  assert.equal(org.reason, 'exclusion_unreadable');
  assert.equal(two.loads.length, 0);
  assert.equal(db2.weekly_digests.length, 0);
});

test('data that did not change since last week\'s email: every member gets a skipped row saying so', async () => {
  const db = baseDb();
  // Last week's rows were written Dec 14, after the last change (Dec 10).
  for (const r of [...db.requisitions, ...db.candidates]) r.synced_at = '2026-12-10T10:00:00.000Z';
  db.weekly_digests.push(
    { organization_id: ORG.la, user_id: USER.admin, week_start: '2026-12-07', status: 'draft', content: { streak: { weeks: 2 } }, sent_action_ids: [], created_at: '2026-12-14T14:07:30.000Z' },
    { organization_id: ORG.la, user_id: USER.member, week_start: '2026-12-07', status: 'sent', content: { streak: { weeks: 3 } }, sent_action_ids: ['action_x'], created_at: '2026-12-14T14:07:20.000Z' },
  );
  const { handler, loads } = await makeHandler(db);
  const [org] = (await (await handler(post({}))).json()).organizations;
  assert.equal(org.result, 'skipped');
  assert.equal(org.reason, 'data_unchanged');
  assert.deepEqual(org.skipped, { data_unchanged: 3 });
  assert.equal(loads.length, 0, 'nothing loaded');
  assert.ok(rowsOf(db).filter(r => r.week_start === '2026-12-14').every(r => r.status === 'skipped' && r.skip_reason === 'data_unchanged'));
  // The skipped week carries last week's streak and actions: the sent email's
  // member keeps 3 and action_x's check moves to next week; the admin's unsent
  // draft carries nothing on the schedule.
  const week = rowsOf(db).filter(r => r.week_start === '2026-12-14');
  const carried = week.find(r => r.user_id === USER.member);
  assert.deepEqual([carried.content, carried.sent_action_ids], [{ streak: { weeks: 3, line: null } }, ['action_x']]);
  const admin = week.find(r => r.user_id === USER.admin);
  assert.deepEqual([admin.content, admin.sent_action_ids], [{ streak: { weeks: 0, line: null } }, []]);

  // A removal after last week's email is a change.
  const db2 = baseDb();
  for (const r of [...db2.requisitions, ...db2.candidates]) r.synced_at = '2026-12-10T10:00:00.000Z';
  db2.weekly_digests.push({ organization_id: ORG.la, user_id: USER.admin, week_start: '2026-12-07', status: 'draft', content: {}, sent_action_ids: [], created_at: '2026-12-14T14:07:30.000Z' });
  db2.sync_tombstones.push({ organization_id: ORG.la, deleted_at: '2026-12-16T09:00:00.000Z' });
  const two = await makeHandler(db2);
  const [org2] = (await (await two.handler(post({}))).json()).organizations;
  assert.equal(org2.result, 'built');
  assert.equal(two.loads.length, 1);

  // No email last week: build (the first Monday always builds).
  const db3 = baseDb();
  for (const r of [...db3.requisitions, ...db3.candidates]) r.synced_at = '2026-01-01T00:00:00.000Z';
  const three = await makeHandler(db3);
  assert.equal((await (await three.handler(post({}))).json()).organizations[0].result, 'built');
});

test('a rerun is idempotent: one row per member per week', async () => {
  const db = baseDb();
  const first = await makeHandler(db);
  await first.handler(post({}));
  const before = JSON.stringify(rowsOf(db));
  const second = await makeHandler(db);
  const body = await (await second.handler(post({}))).json();
  assert.equal(body.organizations[0].reason, 'already_built');
  assert.equal(second.loads.length, 0);
  assert.equal(JSON.stringify(rowsOf(db)), before);
  assert.equal(rowsOf(db).length, 3);

  // Two runs at once: the lease lets one build; the other leaves it.
  const db2 = baseDb();
  const [a, b] = await Promise.all([makeHandler(db2), makeHandler(db2)]);
  const results = await Promise.all([a.handler(post({})), b.handler(post({}))].map(p => p.then(r => r.json())));
  const outcomes = results.map(r => r.organizations[0].result === 'built' ? 'built' : r.organizations[0].reason).sort();
  assert.deepEqual(outcomes, ['built', 'busy']);
  assert.equal(rowsOf(db2).length, 3);
});

test('a held lease: the organization is left to the run that holds it', async () => {
  const db = baseDb();
  db.leases.set(`${ORG.la}|2026-12-14`, 'held');
  const { handler, loads } = await makeHandler(db);
  const [org] = (await (await handler(post({}))).json()).organizations;
  assert.equal(org.reason, 'busy');
  assert.equal(loads.length, 0);
  assert.equal(db.weekly_digests.length, 0);
});

test('content that fails the PII gate is never stored', async () => {
  const db = baseDb();
  const { handler, logs } = await makeHandler(db, {
    overrides: {
      weeklyDigestFor(...args) {
        const result = realBundle.weeklyDigestFor(...args);
        return { ...result, content: { ...result.content, planted: CANDIDATE }, violations: ['candidate or application id (1)'] };
      },
    },
  });
  const [org] = (await (await handler(post({}))).json()).organizations;
  assert.deepEqual(org.skipped, { opted_out: 1, pii_gate: 2 });
  assert.equal(org.drafts, 0);
  for (const user of [USER.admin, USER.member]) {
    const row = rowFor(db, user);
    assert.equal(row.status, 'skipped');
    assert.equal(row.skip_reason, 'pii_gate');
    assert.deepEqual(row.content, { streak: { weeks: 0, line: null } }, "nothing the gate caught is stored");
    assert.deepEqual(row.sent_action_ids, []);
    assert.equal(row.error, 'candidate or application id (1)');
  }
  assert.ok(!JSON.stringify(db.weekly_digests).includes(CANDIDATE));
  assert.ok(!logs.join('\n').includes(CANDIDATE));
});

test('manual: force_week builds one organization now, as a dry run, and checks its input', async () => {
  const db = baseDb();
  // Tuesday afternoon: no organization is in its window.
  const now = new Date('2026-12-22T20:00:00Z');
  const bad = async (body) => { const { handler } = await makeHandler(db, { now }); const res = await handler(post(body)); return [res.status, (await res.json()).error]; };
  assert.deepEqual(await bad({ org_id: ORG.la, force_week: '2026-12-15', dry_run: true }), [400, 'force_week_must_be_a_monday']);
  assert.deepEqual(await bad({ org_id: ORG.la, force_week: '2026-02-30', dry_run: true }), [400, 'force_week_must_be_a_monday']);
  assert.deepEqual(await bad({ org_id: ORG.la, force_week: '2026-12-14' }), [400, 'dry_run_required']);
  assert.deepEqual(await bad({ org_id: ORG.la, force_week: '2026-12-14', dry_run: false }), [400, 'dry_run_required']);
  assert.deepEqual(await bad({ org_id: 'not-a-uuid', force_week: '2026-12-14', dry_run: true }), [400, 'org_id_required']);
  assert.deepEqual(await bad({ org_id: ORG.la, force_week: '2026-12-21', dry_run: true }), [400, 'week_not_complete']);
  assert.deepEqual(await bad({ org_id: '10000000-0000-0000-0000-0000000000ff', force_week: '2026-12-14', dry_run: true }), [404, 'organization_not_found']);
  assert.equal(db.weekly_digests.length, 0);

  // A past week: its drafts, as of the Monday after it on the organization's clock.
  const { handler, loads } = await makeHandler(db, { now });
  const res = await handler(post({ org_id: ORG.la, force_week: '2026-12-07', dry_run: true }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.mode, 'manual');
  assert.equal(body.dry_run, true);
  assert.equal(body.organizations[0].drafts, 2);
  assert.equal(loads.length, 1);
  // The rows are loaded as of the build's clock (the data window cut from the Monday after the week), not today.
  assert.equal(loads[0].now.toISOString(), '2026-12-14T14:30:00.000Z');
  assert.ok(rowsOf(db).every(r => r.week_start === '2026-12-07'));
  assert.equal(rowFor(db, USER.admin).content.week.start, '2026-12-07');
  assert.equal(rowFor(db, USER.admin).content.week.end, '2026-12-13');
});

test('manual rerun rebuilds drafts and skips but never a row the sender has taken', async () => {
  const db = baseDb();
  const now = new Date('2026-12-22T20:00:00Z');
  const body = { org_id: ORG.la, force_week: '2026-12-14', dry_run: true };
  await (await makeHandler(db, { now })).handler(post(body));
  assert.equal(rowsOf(db).length, 3);
  rowFor(db, USER.admin).status = 'sent';
  rowFor(db, USER.admin).content = { kept: true };
  rowFor(db, USER.member).content = { stale: true };
  db.weekly_digest_prefs = []; // the opted-out member turned it back on

  const later = await makeHandler(db, { now: new Date('2026-12-22T21:00:00Z') });
  const out = await (await later.handler(post(body))).json();
  assert.equal(out.organizations[0].kept, 1);
  assert.equal(rowsOf(db).length, 3, 'still one row per member and week');
  assert.deepEqual(rowFor(db, USER.admin).content, { kept: true });
  assert.equal(rowFor(db, USER.member).status, 'draft');
  assert.equal(rowFor(db, USER.member).content.version, 'weekly-digest/3');
  assert.equal(rowFor(db, USER.optedOut).status, 'draft');
  assert.equal(rowFor(db, USER.optedOut).skip_reason, null);
});

test('preview: counts and sections only, and nothing is written', async () => {
  const db = baseDb();
  const { handler, supabase, logs } = await makeHandler(db, { now: new Date('2026-12-22T20:00:00Z') });
  const res = await handler(post({ org_id: ORG.la, force_week: '2026-12-14', dry_run: true, preview: true }));
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.preview, true);
  const [org] = body.organizations;
  assert.equal(org.members, 3);
  assert.equal(org.drafts, 2);
  assert.deepEqual(org.skipped, { opted_out: 1 });
  assert.deepEqual(Object.keys(org.sections[0]).sort(), ['actions', 'actions_basis', 'roles', 'streak_line', 'user_id', 'what_changed']);
  assert.equal(db.weekly_digests.length, 0);
  assert.equal(supabase.calls.writes.length, 0);
  const text = JSON.stringify(body);
  for (const leak of ['href', 'http', 'text', 'req_title', CANDIDATE, ...Object.values(EMAIL)]) assert.ok(!text.includes(leak), `${leak} in a preview`);
  assert.ok(!logs.join('\n').includes('@'));
});

test('deleted and example-data organizations are refused in manual mode too', async () => {
  const db = baseDb();
  db.organizations[0].example_data_at = '2026-12-01T00:00:00Z';
  const { handler, loads } = await makeHandler(db, { now: new Date('2026-12-22T20:00:00Z') });
  const body = await (await handler(post({ org_id: ORG.la, force_week: '2026-12-14', dry_run: true }))).json();
  assert.equal(body.organizations[0].reason, 'example_data');
  assert.equal(loads.length, 0);
  assert.equal(db.weekly_digests.length, 0);
});

test('the streak reads last week\'s ledger row (drafts count only in a manual backfill)', async () => {
  const db = baseDb();
  const now = new Date('2026-12-22T20:00:00Z');
  const body = (week) => ({ org_id: ORG.la, force_week: week, dry_run: true });
  await (await makeHandler(db, { now })).handler(post(body('2026-12-07')));
  const first = rowFor(db, USER.admin);
  assert.equal(first.content.streak.weeks, 0);
  assert.ok(first.sent_action_ids.length > 0, 'the fixture sends the hiring manager an action');
  // Every action it sent marked done: the next week counts it.
  db.user_action_states = first.sent_action_ids.map(id => ({ organization_id: ORG.la, user_id: USER.admin, action_id: id, status: 'DONE' }));
  await (await makeHandler(db, { now })).handler(post(body('2026-12-14')));
  const second = rowsOf(db).find(r => r.user_id === USER.admin && r.week_start === '2026-12-14');
  assert.equal(second.content.streak.weeks, 1);
  // The scheduled build counts sent emails only: a draft week is no email.
  const db2 = baseDb();
  db2.weekly_digests.push({ ...first, week_start: '2026-12-07', created_at: '2026-12-14T14:07:30.000Z' });
  db2.user_action_states = db.user_action_states;
  await (await makeHandler(db2)).handler(post({}));
  assert.equal(rowsOf(db2).find(r => r.user_id === USER.admin && r.week_start === '2026-12-14').content.streak.weeks, 0);
  db2.weekly_digests = [{ ...first, status: 'sent', week_start: '2026-12-07', created_at: '2026-12-14T14:07:30.000Z' }];
  await (await makeHandler(db2)).handler(post({}));
  assert.equal(rowsOf(db2).find(r => r.user_id === USER.admin && r.week_start === '2026-12-14').content.streak.weeks, 1);
});

test('every page of a member\'s action states is read: a done action past the first 1000 is not sent again', async () => {
  // Week one: the hiring manager is sent their actions.
  const db = baseDb();
  const now = new Date('2026-12-22T20:00:00Z');
  await (await makeHandler(db, { now })).handler(post({ org_id: ORG.la, force_week: '2026-12-07', dry_run: true }));
  const sent = rowFor(db, USER.admin).sent_action_ids;
  assert.ok(sent.length > 0, 'the fixture sends the hiring manager an action');

  // 1000 older states sort ahead of the real ones; the Mark done states sit on the second page.
  const filler = Array.from({ length: 1000 }, (_, i) => ({ organization_id: ORG.la, user_id: USER.admin, action_id: `!old-${String(i).padStart(4, '0')}`, status: 'DONE' }));
  db.user_action_states = [...filler, ...sent.map(id => ({ organization_id: ORG.la, user_id: USER.admin, action_id: id, status: 'DONE' }))];
  const run = await makeHandler(db, { now });
  await run.handler(post({ org_id: ORG.la, force_week: '2026-12-14', dry_run: true }));
  const next = rowsOf(db).find(r => r.user_id === USER.admin && r.week_start === '2026-12-14');
  assert.equal(next.status, 'draft');
  for (const id of sent) assert.ok(!next.sent_action_ids.includes(id), 'a done action is not sent again');
  assert.equal(next.content.streak.weeks, 1, 'the done states count toward the streak');
});
