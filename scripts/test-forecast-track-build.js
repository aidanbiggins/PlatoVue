// Proves api/forecast-track-build.mjs against a fake Supabase client and the
// committed server bundle, on the example company's rows: no network.
// Run with: node --test scripts/test-forecast-track-build.js
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ORG = '10000000-0000-0000-0000-0000000000a1';
const SECRET = 'cron-secret-for-tests';
const env = { SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-key', GH_CRON_SECRET: SECRET };
const NOW = new Date('2026-12-21T14:22:00Z');
const day = n => new Date(NOW.getTime() - n * 86400000).toISOString();
let real; let createHandler;
before(async () => {
  real = await import(path.resolve(__dirname, '../server/assistant.bundle.mjs'));
  ({ createHandler } = await import(path.resolve(__dirname, '../api/forecast-track-build.mjs')));
});

/** 60 roles that each opened, took four people to an onsite and closed; half of them hired. */
function rawRows() {
  const requisitions = []; const candidates = []; const events = [];
  for (let r = 0; r < 60; r++) {
    const opened = 330 - r * 4; const end = opened - 60; const id = `gh-job-${r}`; const hires = r % 2 === 0;
    requisitions.push({ req_id: id, req_title: `Secret Title ${r}`, function: 'Eng', job_family: 'Software', level: 'P3', location_type: 'Hybrid', location_region: 'AMER', opened_at: day(opened), closed_at: day(end), status: 'Closed', hiring_manager_id: 'hm', recruiter_id: 'rec', openings_count: 1,
      raw_data: { openings_observed: true, openings: [{ id: `o-${r}`, status: 'closed', application_id: null, opened_at: day(opened), closed_at: day(end) }] } });
    for (let c = 0; c < 4; c++) {
      const cid = `person-${r}-${c}`; const won = hires && c === 0;
      candidates.push({ candidate_id: cid, req_id: id, source: 'Other', applied_at: day(opened - 1), current_stage: won ? 'HIRED' : 'REJECTED', current_stage_entered_at: day(end), disposition: won ? 'Hired' : 'Rejected', hired_at: won ? day(end) : null, rejected_at: won ? null : day(end), offer_extended_at: won ? day(end + 3) : null, offer_accepted_at: won ? day(end) : null });
      const move = (n, to, at, type = 'STAGE_CHANGE') => events.push({ event_id: `${cid}-${n}`, candidate_id: cid, req_id: id, event_type: type, from_stage: null, to_stage: to, actor_user_id: 'rec', event_at: at, metadata_json: null });
      move(1, 'SCREEN', day(opened - 2)); move(2, 'ONSITE', day(opened - 20));
      if (won) { move(3, 'OFFER', day(end + 3)); move(4, 'HIRED', day(end)); } else move(3, 'REJECTED', day(end), 'REJECTION_SENT');
    }
  }
  return { requisitions, candidates, events, users: [{ user_id: 'hm', name: 'Hana Example', role: 'HiringManager', email: 'hana@customer.test' }, { user_id: 'rec', name: 'Rory Example', role: 'Recruiter', email: 'rory@customer.test' }] };
}

function run({ due = ORG, load, finishError = null, over = {} } = {}) {
  const calls = []; const logs = [];
  const handler = createHandler({
    env: { ...env, ...over }, now: () => NOW, log: line => logs.push(line),
    createClient: async () => ({ rpc: async (name, args) => { calls.push({ name, args }); return name === 'forecast_track_next_org' ? { data: due, error: null } : { data: null, error: finishError }; } }),
    loadBundle: async () => ({ ...real, loadOrgRows: load || (async (_c, options) => { assert.equal(options.purpose, 'assistant'); return { raw: rawRows(), config: { timezone: 'America/Los_Angeles' } }; }) }),
  });
  const call = (body = {}, secret = SECRET, method = 'POST') => handler(new Request('https://app.test/api/forecast-track-build', { method, headers: secret ? { 'x-gh-cron-secret': secret } : {}, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) }));
  return { call, calls, logs };
}

test('builds the due organization and stores odds by role, with no person, name or title', async () => {
  const { call, calls, logs } = run();
  const res = await call();
  const body = await res.json();
  assert.equal(body.result, 'built', JSON.stringify(logs));
  const stored = calls.find(c => c.name === 'forecast_track_finish').args;
  assert.equal(stored.p_error, null);
  assert.equal(stored.p_payload.as_of, '2026-12-21');
  assert.equal(stored.p_payload.minimum, 30);
  assert.ok(stored.p_payload.role.past.length > 0, 'past roles were scored');
  assert.ok(stored.p_payload.role.past.some(p => p.filled) && stored.p_payload.role.past.some(p => !p.filled));
  for (const p of [...stored.p_payload.role.past, ...stored.p_payload.stage.past]) assert.deepEqual(Object.keys(p).sort(), ['day', 'filled', 'odds', 'req_id', 'stage', 'tone']);
  const text = JSON.stringify([stored, body, logs]);
  for (const leak of ['person-', 'Secret Title', 'Example', '@customer.test']) assert.ok(!text.includes(leak), leak);
});

test('a failed load is recorded as a failure, with no payload', async () => {
  const { call, calls } = run({ load: async () => { throw new Error('timeout'); } });
  assert.equal((await (await call()).json()).result, 'failed');
  assert.deepEqual(calls.at(-1).args, { p_org: ORG, p_payload: null, p_error: 'timeout' });
});

test('nothing due, no secret, a bad id, the kill switch and a failed store', async () => {
  assert.equal((await (await run({ due: null }).call()).json()).result, 'nothing_due');
  const anon = run(); assert.equal((await anon.call({}, null)).status, 401); assert.equal(anon.calls.length, 0);
  assert.equal((await run().call({}, SECRET, 'GET')).status, 405);
  assert.equal((await run().call({ organization_id: 'x' })).status, 400);
  assert.equal((await run({ over: { FORECAST_TRACK_DISABLED: '1' } }).call()).status, 503);
  assert.equal((await run({ finishError: { message: 'no' } }).call()).status, 500);
});
