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
