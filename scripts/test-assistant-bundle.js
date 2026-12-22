// Proves the committed server bundle (server/assistant.bundle.mjs) runs on
// Node and keeps the app's conventions: Monday weeks, an injectable clock the
// pack and the deterministic answer share, deep links that read as the app's
// own addresses, and the PII gate over a built pack.
// Run with: node --test scripts/test-assistant-bundle.js
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

let bundle;
before(async () => { bundle = await import(path.resolve(__dirname, '../server/assistant.bundle.mjs')); });

test('exports the builder surface the Vercel functions use', () => {
  for (const name of ['loadOrgRows', 'prepareOrgRows', 'buildAssistantPack', 'answerFromPack', 'deepLinkHref', 'scopeDateRange', 'PACK_SCOPES', 'BUILDER_VERSION']) {
    assert.ok(name in bundle, `${name} missing`);
  }
  assert.deepEqual([...bundle.PACK_SCOPES], ['last_90d', 'last_365d']);
});

test('scope ranges end at the end of the day, as the dashboard default does', () => {
  const now = new Date('2026-10-07T15:30:00.000Z');
  const r90 = bundle.scopeDateRange('last_90d', now);
  assert.equal(r90.endDate.getHours(), 23);
  assert.equal(Math.round((now - r90.startDate) / 86400000), 90);
  const r365 = bundle.scopeDateRange('last_365d', now);
  assert.equal(Math.round((now - r365.startDate) / 86400000), 365);
});

test('an empty organization builds a pack with no violations and no candidate identifiers', () => {
  const now = new Date('2026-10-07T03:00:00.000Z');
  const built = bundle.buildAssistantPack({
    raw: { requisitions: [], candidates: [], events: [], users: [] },
    storedConfig: null, orgId: '10000000-0000-0000-0000-00000000000a', orgName: 'Acme', scope: 'last_90d', now,
  });
  assert.deepEqual(built.violations, []);
  assert.equal(built.pack.meta.org_name, 'Acme');
  assert.equal(built.pack.meta.generated_at, now.toISOString());
  const json = JSON.stringify(built.pack);
  assert.ok(!/"candidate_id"|"candidate_name"|"email"/.test(json));
});

test('the deterministic answer uses the pack clock for "last month"', () => {
  const now = new Date('2026-10-07T03:00:00.000Z');
  const built = bundle.buildAssistantPack({ raw: { requisitions: [], candidates: [], events: [], users: [] }, storedConfig: null, orgId: 'o', orgName: 'Acme', scope: 'last_365d', now });
  const answer = bundle.answerFromPack('how many hires did we make last month', built.pack, now);
  assert.ok(typeof answer.answer_markdown === 'string' && answer.answer_markdown.length > 0);
  assert.ok(Array.isArray(answer.deep_links));
});

test('deep links become app addresses with the address bar\'s parameter names', () => {
  const href = bundle.deepLinkHref({ label: 'x', tab: 'control-tower', params: { dateStart: '2026-07-10T00:00:00.000Z', dateEnd: '2026-10-08T23:59:59.999Z', recruiterIds: 'u1,u2' } }, 'https://app.platovue.com');
  const url = new URL(href);
  assert.equal(url.origin, 'https://app.platovue.com');
  assert.equal(url.searchParams.get('start'), '2026-07-10');
  assert.equal(url.searchParams.get('end'), '2026-10-08');
  assert.equal(url.searchParams.get('recruiters'), 'u1,u2');
  assert.equal(bundle.deepLinkHref({ label: 'r', tab: 'recruiter', params: { recruiterId: 'abc' } }, 'https://app.platovue.com'), 'https://app.platovue.com/diagnose/recruiter/abc');
});

test('withTimezone moves the Sunday-evening boundary entry between weeks (plain Node honours a TZ switch)', () => {
  if (!('funnelWeekly' in bundle)) return; // the filters work lands with its own branch
  const now = new Date('2026-10-14T18:00:00.000Z');
  const rows = {
    requisitions: [{ req_id: 'gh-job-1', req_title: 'Role', function: 'Eng', job_family: null, level: null, location_type: 'Hybrid', location_region: 'AMER', location_city: null, comp_band_min: null, comp_band_max: null, opened_at: new Date('2026-07-01T12:00:00Z'), closed_at: null, status: 'Open', hiring_manager_id: 'gh-hm-1', recruiter_id: 'gh-recruiter-1', business_unit: null, headcount_type: null, priority: null, target_start_date: null, candidate_slate_required: false, search_firm_used: false }],
    candidates: [{ candidate_id: 'c1', req_id: 'gh-job-1', source: 'Other', applied_at: new Date('2026-09-01T12:00:00Z'), first_contacted_at: null, current_stage: 'ONSITE', current_stage_entered_at: new Date('2026-10-12T03:00:00Z'), disposition: 'Active', hired_at: null, offer_extended_at: null, offer_accepted_at: null }],
    events: [{ event_id: 'e1', candidate_id: 'c1', req_id: 'gh-job-1', event_type: 'STAGE_CHANGE', from_stage: null, to_stage: 'ONSITE', actor_user_id: 'u', event_at: new Date('2026-10-12T03:00:00Z'), metadata_json: null }],
    users: [],
    config: null,
  };
  const scope = { filters: { dateRange: { startDate: new Date('2026-07-16T00:00:00Z'), endDate: now }, useWeighted: false, normalizeByLoad: false }, reqIds: null, hiringManagerIds: [], recruiterIds: [], showPeopleNames: false, timezone: 'UTC' };
  const run = (tz) => bundle.withTimezone(tz, () => {
    // The bundle's config must be a full DashboardConfig; prepareOrgRows gives one from stored null.
    const prepared = bundle.prepareOrgRows({ requisitions: [], candidates: [], events: [], users: [] }, null);
    const out = bundle.funnelWeekly({ ...rows, config: prepared.config }, scope, { weeks: 2, now });
    return Object.fromEntries(out.weeks.map(w => [w.week_start, w.onsites]));
  });
  assert.deepEqual(run('UTC'), { '2026-10-05': 0, '2026-10-12': 1 });
  assert.deepEqual(run('America/Los_Angeles'), { '2026-10-05': 1, '2026-10-12': 0 });
});

test('Phase 2 computations are exported and an empty organization yields empty results', () => {
  for (const name of ['offersTable', 'dispositions', 'sourcePerformance', 'conversion', 'offerDefinitions', 'dispositionDefinitions', 'sourceDefinitions', 'conversionDefinitions']) {
    assert.ok(name in bundle, `${name} missing`);
  }
  const prepared = bundle.prepareOrgRows({ requisitions: [], candidates: [], events: [], users: [] }, null);
  const now = new Date('2026-10-14T18:00:00.000Z');
  const scope = { filters: { dateRange: { startDate: new Date('2026-07-16T00:00:00Z'), endDate: now }, useWeighted: false, normalizeByLoad: false }, reqIds: null, hiringManagerIds: [], recruiterIds: [], showPeopleNames: false, timezone: 'UTC' };
  assert.deepEqual(bundle.offersTable(prepared, scope, { now }), []);
  assert.equal(bundle.dispositions(prepared, scope, { now }).total, 0);
  assert.deepEqual(bundle.sourcePerformance(prepared, scope, { groupBy: 'category', now }).groups, []);
  assert.equal(bundle.conversion(prepared, scope, { now }).in_person, null);
});

test('weeks start on Monday inside the bundle', () => {
  const wednesday = new Date(2026, 9, 7, 12); // 2026-10-07 is a Wednesday
  const monday = bundle.mondayOf(wednesday);
  assert.equal(monday.getDay(), 1);
  assert.equal(monday.getDate(), 5);
});

test('Phase 3 exports: saved-view helpers, ask parsing and the leader share row builder', () => {
  for (const name of ['buildLeaderShareInsert', 'validateViewName', 'viewsFrom', 'viewsPatch', 'viewDeletePatch', 'mergeViewIntoInput', 'parseAskScope', 'cleanScopeInput']) {
    assert.ok(typeof bundle[name] === 'function', `${name} missing`);
  }
  const parsed = bundle.parseAskScope('what is on fire last 2 weeks', { users: [], requisitions: [], now: new Date('2026-10-14T18:00:00Z'), timezone: 'UTC' });
  assert.equal(parsed.input.start_date, '2026-10-05');
  assert.equal(parsed.input.end_date, '2026-10-14');
  assert.equal(parsed.remainder, 'what is on fire');
  const patch = bundle.viewsPatch({}, 'org-1', 'v', { recruiters: ['Ana'] }, new Date('2026-10-14T18:00:00Z'));
  assert.deepEqual(Object.keys(patch), ['mcp_views']);
  assert.deepEqual(patch.mcp_views['org-1'].v.filters, { recruiters: ['Ana'] });
});

test('the action queue runs in the bundle under withTimezone: day counts fall on the organization\'s dates', () => {
  for (const name of ['actionQueueFromRows', 'actionQueueInputs', 'actionQueueFromInputs', 'actionsInScope']) {
    assert.ok(typeof bundle[name] === 'function', `${name} missing`);
  }
  const now = new Date('2026-10-14T18:00:00.000Z');
  // Entered the HM screen at 03:00 UTC on Oct 4: Oct 4 in UTC, still Oct 3 in Los Angeles.
  const entered = new Date('2026-10-04T03:00:00Z');
  const raw = {
    requisitions: [{ req_id: 'gh-job-1', req_title: 'Role', function: 'Eng', job_family: null, level: null, location_type: 'Hybrid', location_region: 'AMER', location_city: null, comp_band_min: null, comp_band_max: null, opened_at: new Date('2026-07-01T12:00:00Z'), closed_at: null, status: 'Open', hiring_manager_id: 'gh-hm-1', recruiter_id: 'gh-recruiter-1', business_unit: null, headcount_type: null, priority: null, target_start_date: null, candidate_slate_required: false, search_firm_used: false }],
    candidates: [{ candidate_id: 'c1', req_id: 'gh-job-1', source: 'Other', applied_at: new Date('2026-09-01T12:00:00Z'), first_contacted_at: null, current_stage: 'HM_SCREEN', current_stage_entered_at: entered, disposition: 'Active', hired_at: null, offer_extended_at: null, offer_accepted_at: null }],
    events: [{ event_id: 'e1', candidate_id: 'c1', req_id: 'gh-job-1', event_type: 'STAGE_CHANGE', from_stage: null, to_stage: 'HM_SCREEN', actor_user_id: 'u', event_at: entered, metadata_json: null }],
    users: [{ user_id: 'gh-hm-1', name: 'Hana Example', role: 'HiringManager', team: null, manager_user_id: null, email: null }],
  };
  const run = (tz) => bundle.withTimezone(tz, () => {
    const prepared = bundle.prepareOrgRows(raw, null);
    return bundle.actionQueueFromRows(prepared, now).filter(a => a.action_type === 'REVIEW_DUE');
  });
  const utc = run('UTC');
  const la = run('America/Los_Angeles');
  assert.equal(utc.length, 1);
  assert.equal(la.length, 1);
  // The same action either way (its id is owner, req and type), waiting one more calendar day in Los Angeles.
  assert.equal(utc[0].action_id, la[0].action_id);
  assert.match(utc[0].evidence.short_reason, /^10d waiting/);
  assert.match(la[0].evidence.short_reason, /^11d waiting/);
  // Due dates follow the clock passed in, and nothing names the candidate.
  assert.equal(utc[0].created_at.getTime(), now.getTime());
  assert.ok(!JSON.stringify([utc[0].title, utc[0].recommended_steps, utc[0].evidence]).includes('c1'));
  // Done states are passed in (server mode), never read from browser storage.
  const done = bundle.withTimezone('UTC', () => bundle.actionQueueFromRows(bundle.prepareOrgRows(raw, null), now, { [utc[0].action_id]: 'DONE' }));
  assert.equal(done.find(a => a.action_id === utc[0].action_id).status, 'DONE');
  // The filtered pack keeps one queue per rows and clock for a warm snapshot; another timezone builds its own.
  const prepared = bundle.prepareOrgRows(raw, null);
  const scope = { filters: { dateRange: { startDate: new Date('2026-07-16T00:00:00Z'), endDate: now }, useWeighted: false, normalizeByLoad: false }, reqIds: null, hiringManagerIds: [], recruiterIds: [], showPeopleNames: false, timezone: 'UTC' };
  const overdue = (tz) => bundle.withTimezone(tz, () => bundle.filteredPack(prepared, scope, { orgId: 'o', orgName: 'Acme', now }).pack.actions.top_p0[0].due_in_days);
  assert.equal(overdue('UTC'), -7);
  assert.equal(overdue('America/Los_Angeles'), -8);
  assert.equal(overdue('UTC'), -7);
});

test('a built pack carries the action queue, so its actions section is available', () => {
  const now = new Date('2026-10-07T03:00:00.000Z');
  const built = bundle.buildAssistantPack({ raw: { requisitions: [], candidates: [], events: [], users: [] }, storedConfig: null, orgId: 'o', orgName: 'Acme', scope: 'last_90d', now });
  assert.equal(built.pack.actions.available, true);
  assert.equal(built.pack.control_tower.action_summary.total_open, 0);
  assert.deepEqual(built.violations, []);
});

test('the weekly digest cuts its week on the organization\'s own dates (its config timezone, no caller wrap)', () => {
  for (const name of ['weeklyDigestFor', 'digestWeekStart', 'checkWeeklyDigestForPII', 'streakWeeks', 'weekCleared']) {
    assert.ok(typeof bundle[name] === 'function', `${name} missing`);
  }
  const tzBefore = process.env.TZ;
  // Sunday Dec 20, 23:30 in Los Angeles is already Monday Dec 21 in UTC.
  const sundayNight = new Date('2026-12-21T07:30:00Z');
  const empty = { requisitions: [], candidates: [], events: [], users: [] };
  const digest = (timezone) => bundle.weeklyDigestFor(
    { user_id: 'member-1', email: 'member@example.test' },
    bundle.prepareOrgRows(empty, { timezone }),
    null, {}, [], sundayNight, { baseUrl: 'https://app.example.test' },
  );
  const la = digest('America/Los_Angeles');
  const utc = digest('UTC');
  assert.equal(la.week_start, '2026-12-07');
  assert.equal(la.content.timezone, 'America/Los_Angeles');
  assert.equal(utc.week_start, '2026-12-14');
  assert.equal(bundle.digestWeekStart(sundayNight, 'America/Los_Angeles'), '2026-12-07');
  assert.equal(bundle.digestWeekStart(sundayNight, 'UTC'), '2026-12-14');
  // The process clock comes back after each build.
  assert.equal(process.env.TZ, tzBefore);
  for (const built of [la, utc]) {
    assert.deepEqual(built.violations, []);
    assert.deepEqual(built.sent_action_ids, []);
    assert.equal(built.content.what_changed.length, 3);
    assert.ok(built.content.what_changed.every(line => new URL(line.href).searchParams.get('wk') === built.week_start));
  }
});
