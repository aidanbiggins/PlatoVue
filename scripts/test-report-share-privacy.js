const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

// SHARE_PRIVACY_BASELINE=1 (or a git ref) builds the function from the
// committed copy of both files it is made of, so a new case can be shown to
// fail on what is deployed and pass on the working tree.
const BASELINE_FILES = new Set(['supabase/functions/report-share/index.ts', 'src/shared/reportSharePolicy.ts']);

function runtime(admin, disabled = true, useBaseline = false) {
  let handler;
  const modules = new Map();
  const load = filename => {
    if (modules.has(filename)) return modules.get(filename);
    const exports = {};
    modules.set(filename, exports);
    const relative = path.relative(root, filename);
    const original = useBaseline && BASELINE_FILES.has(relative)
      ? require('node:child_process').execFileSync('git', ['show', `${useBaseline === '1' ? 'HEAD' : useBaseline}:${relative}`], { cwd: root, encoding: 'utf8' })
      : fs.readFileSync(filename, 'utf8');
    const source = original + (filename.endsWith('/report-share/index.ts') ? '\nexport {loadLiveLeaderData, pageAll, refreshOne};' : '');
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
    vm.runInNewContext(compiled, {
      exports, console, URL, Request, Response, Headers, Blob, CompressionStream, AbortController, setTimeout, clearTimeout, crypto: require('node:crypto').webcrypto,
      Deno: { env: { get: key => key === 'LIVE_REFRESH_DISABLED' && disabled ? '1' : undefined } },
      require: specifier => {
        if (specifier.includes('deno.land')) return { serve: callback => { handler = callback; } };
        if (specifier.includes('esm.sh')) return { createClient: () => admin };
        if (specifier.endsWith('/cors.ts')) return { buildCorsHeaders: () => ({ allowed: true, headers: {} }) };
        return load(path.resolve(path.dirname(filename), specifier));
      },
    }, { filename });
    return exports;
  };
  const exports = load(path.join(root, 'supabase/functions/report-share/index.ts'));
  return { handler, ...exports };
}

function fixture({ masked = false, mode = 'live', cached = true } = {}) {
  const scope = { rootId: 'employee-root-private', depth: 'all', filters: { businessUnits: ['Public BU'], sources: ['Sourced'] } };
  const req = { req_id: 'gh-job-1', req_title: 'Engineer', req_number: 'JR1', hiring_manager_id: 'gh-hm-1', recruiter_id: 'rec-1', business_unit: 'Public BU', location_city: 'Fixture City', status: 'Open', raw_data: { hiring_manager_ids: ['gh-hm-1'], openings_observed: true, openings: [{ id: 'opening-secret', status: 'open', application_id: null }] } };
  const candidate = { candidate_id: 'gh-app-1', req_id: req.req_id, source: 'Sourced by rec.one@example.test', raw_source: 'Sourced by rec.one@example.test', current_stage: 'SCREEN', disposition: 'Active', applied_at: '2026-01-01', name: 'Candidate private', rejection_reason: 'Rejected: canary reason' };
  const structure = {
    schemaVersion: 2, asOf: '2026-09-18', sourceName: 'private-import.xlsx',
    nodes: [
      { id: scope.rootId, parentId: null, name: 'Leader Private', email: 'leader@example.test', employeeId: scope.rootId, location: 'Private address', title: 'Director', kind: 'person' },
      { id: 'employee-child-private', parentId: scope.rootId, name: 'Manager Private', email: 'manager@example.test', employeeId: 'employee-child-private', title: 'Manager', kind: 'person' },
      { id: 'outside-private', parentId: null, name: 'Outside Private', email: 'outside@example.test', employeeId: 'outside-private', title: 'Outside title', kind: 'person' },
    ], matches: { [scope.rootId]: ['gh-hm-1'], 'employee-child-private': ['gh-hm-2'], 'outside-private': ['gh-hm-3'] },
  };
  const live = {
    asOf: new Date().toISOString(), windowMonths: 13, scope, structure,
    config: {
      lastUpdatedBy: 'admin-private', greenhouseAppHost: 'private.greenhouse.io', levelWeights: { private: 10 }, recruiterGoals: [{ recruiterId: 'other-private' }],
      stageMapping: { mappings: [{ atsStage: 'SCREEN', canonicalStage: 'SCREEN', secret: 'mapping-private' }], lastEditedBy: 'mapping-admin-private', isComplete: true },
      pipelineBenchmarks: { targetTotalTTF: 60, stages: [{ stage: 'SCREEN', targetDays: 7, maxDays: 14, targetPassRate: 0.6, minPassRate: 0.3, secret: 'benchmark-private' }], private: 'private-nested' },
      openReqThresholds: { movementBusinessDays: 12, stageAgeRatio: 2, secret: 'threshold-private' },
      requisitionPurposes: { 'gh-job-1': 'hiring', 'excluded-job-private': 'review_queue' },
      enrichment: { sourceCategoryMappings: [{ rawSource: 'Sourced by rec.one@example.test', category: 'Sourced' }] },
    },
    requisitions: [req, { ...req, req_id: 'gh-job-2', req_title: 'Excluded job private', business_unit: 'Excluded BU' }],
    candidates: [candidate, { ...candidate, candidate_id: 'gh-app-2', req_id: 'gh-job-2', raw_source: 'Referral' }, { ...candidate, candidate_id: 'gh-app-3', raw_source: 'Referral', source: 'Referral' }],
    events: [
      { event_id: 'event-private-1', candidate_id: 'gh-app-1', req_id: 'gh-job-1', event_type: 'STAGE_CHANGE', from_stage: 'APPLIED', to_stage: 'SCREEN', event_at: '2026-09-01', metadata: { note: 'event-note-private' } },
      { event_id: 'event-private-2', candidate_id: 'gh-app-3', req_id: 'gh-job-1', event_type: 'STAGE_CHANGE', to_stage: 'SCREEN', event_at: '2026-09-02' },
      // Stage history for an application the window never loaded. It carries no
      // channel, so the Sourced filter has no evidence on which to drop it.
      { event_id: 'gh-history-private-3', candidate_id: 'gh-app-never-loaded', req_id: 'gh-job-1', event_type: 'STAGE_CHANGE', to_stage: 'SCREEN', event_at: '2026-09-03', metadata: { source: 'greenhouse_application_stages', entered_at: '2026-09-03', note: 'event-note-private' } },
    ],
    users: [
      { user_id: 'gh-hm-1', name: 'Leader Private', role: 'HiringManager', email: 'leader@example.test' },
      { user_id: 'rec-1', name: 'Recruiter Private', role: 'Recruiter', email: 'recruiter@example.test' },
      { user_id: 'unused-user', name: 'Unrelated user private', role: 'Recruiter' },
    ],
  };
  const payload = {
    version: 1, kind: 'leader-view', namesMasked: masked, mode, scope: mode === 'live' ? scope : null, orgName: 'Example Org',
    pack: {
      generatedAt: live.asOf, asOf: live.asOf, scope: { leaderName: 'Leader Private', leaderTitle: 'Director', label: 'Leader Private · full reporting chain', depth: 'all' },
      summary: { openRoles: 1, active: 1 }, windows: {}, roles: [{ reqId: 'gh-job-1', reqNumber: 'JR1', title: 'Engineer', hiringManagerName: 'Leader Private', recruiterName: 'Recruiter Private', candidateIds: ['candidate-private'] }],
      teams: [], recruiters: [], pipeline: [], orgTree: { rootId: scope.rootId, nodes: [{ id: scope.rootId, name: 'Leader Private', parentId: null }] }, momentum: [], fills: [], offersOut: [], pipelineStages: [], pipelineView: {}, ids: {},
      injected: { name: 'injected-private' }, openReqRows: [{ applications: [{ name: 'Candidate private' }] }],
    },
    openReqs: [{ req, applications: [candidate], managerIds: ['gh-hm-1'], openings: [], stages: [], signals: [] }],
    people: { 'gh-hm-1': 'Leader Private', 'rec-1': 'Recruiter Private', 'unused-user': 'Unrelated user private' },
    unexpected: { secret: 'payload-private' },
  };
  const share = { id: 'share-1', organization_id: 'org-1', kind: 'leader-view', title: 'Leader Private view', payload, created_at: live.asOf, expires_at: '2099-01-01', revoked_at: null, view_count: 0, live_cache: cached ? live : null, live_cached_at: live.asOf };
  return { share, live };
}

function hiringUpdateFixture({ masked = false } = {}) {
  const at = '2026-09-08T09:00:00.000Z';
  const hire = {
    candidateId: 'synth_cand_jane_doe_gh-job-1', atsCandidateId: '10000001', reqId: 'gh-job-1', reqNumber: 'JR1', reqTitle: 'Engineer', hiringManagerName: 'Leader Private', recruiterName: 'Recruiter Private',
    newHireName: 'Jane Doe', kind: 'New', hiredAt: '2026-09-01T00:00:00.000Z', raw_source: 'Referral from jane.doe@example.test', rejection_reason: 'Rejected: canary reason', notes: 'note-private',
  };
  const pack = {
    generatedAt: at,
    window: { asOf: at, lastWeekStart: '2026-08-31T00:00:00.000Z', lastWeekEnd: '2026-09-06T23:59:59.999Z', thisWeekStart: '2026-09-07T00:00:00.000Z', lastWeekLabel: 'Aug 31 – Sep 6', secret: 'window-private' },
    hires: {
      monthly: [{ month: '2026-08', label: 'Aug 2026', hires: 2, secret: 'monthly-private' }], lastClosedMonth: { month: '2026-08', label: 'Aug 2026', name: 'August', hires: 2, priorMonth: '2026-07', priorMonthName: 'July', priorMonthHires: 1, priorMonthsCompared: 11, isTwelveMonthHigh: true, consecutiveRecordMonths: 1 },
      sinceAnchor: null, weekly: [{ weekStart: '2026-08-31T00:00:00.000Z', label: 'Aug 31', hires: 2, isRecord: true }], recordWeek: { weekStart: '2026-08-31T00:00:00.000Z', label: 'Aug 31', hires: 2, weeksCompared: 26 }, lastWeek: 2, thisWeekToDate: 1,
    },
    activity: { recruiterScreens: 4, teamScreens: 3, interviews: 2, applicationsReceived: null },
    rolesFilled: { total: 1, rows: [hire], groups: [{ kind: 'New', label: 'New positions', count: 1, rows: [hire], secret: 'group-private' }] },
    offers: { liveNow: 3, weeksCompared: 26, maxPriorWeeks: 5, maxPriorWeekStart: '2026-07-05T00:00:00.000Z', isHighestInWindow: false, unplaceableOffers: 0 },
    pipelinePushes: [{ title: 'Engineer', activeCandidates: 6, recruiterScreens: 3, teamScreens: 2, offersExtended: 1, candidateIds: ['gh-app-private'] }],
    narrative: { month: null, sinceAnchor: null, recordWeek: null, week: 'Last week closed at 2 hires.', activity: 'Last week: 4 recruiter screens.', offers: 'Offers out: 3 live now.' },
    injected: { name: 'injected-private' },
  };
  const payload = { version: 1, kind: 'hiring-update', orgName: 'Example Org', scopeLabel: 'All roles', namesMasked: masked, pack, unexpected: { secret: 'payload-private' } };
  const share = { id: 'share-2', organization_id: 'org-1', kind: 'hiring-update', title: 'Weekly hiring update — Jane Doe', payload, created_at: at, expires_at: '2099-01-01', revoked_at: null, view_count: 0, live_cache: null, live_cached_at: null };
  return { share, live: fixture().live };
}

function clientFor(data) {
  return {
    from(table) {
      const value = table === 'report_shares' ? data.share : table === 'organizations' ? { name: 'Example Org' }
        : table === 'org_structure_versions' ? { payload: data.live.structure }
        : table === 'organization_settings' ? { config: data.live.config } : data.live[table];
      let output = value;
      const query = {};
      for (const method of ['select', 'eq', 'order', 'limit', 'gte', 'or']) query[method] = () => query;
      query.gt = (field, value) => { output = Array.isArray(output) ? output.filter(row => row[field] > value) : output; return query; };
      query.order = field => { output = Array.isArray(output) ? [...output].sort((first, second) => first[field] < second[field] ? -1 : first[field] > second[field] ? 1 : 0) : output; return query; };
      query.limit = count => { output = Array.isArray(output) ? output.slice(0, count) : output; return query; };
      query.in = (field, values) => { output = Array.isArray(output) ? output.filter(row => values.includes(row[field])) : output; return query; };
      query.is = (field, value) => { output = Array.isArray(output) && value === null ? output.filter(row => row[field] == null) : output; return query; };
      query.not = (field, operator, value) => { output = Array.isArray(output) && operator === 'is' && value === null ? output.filter(row => row[field] != null) : output; return query; };
      query.range = (from, to) => { output = Array.isArray(output) ? output.slice(from, to + 1) : output; return query; };
      query.update = () => query;
      query.maybeSingle = () => Promise.resolve({ data: output, error: null });
      query.then = resolve => Promise.resolve({ data: output, error: null }).then(resolve);
      return query;
    },
  };
}

const baseline = process.env.SHARE_PRIVACY_BASELINE || false;

test('pagination continues through a server cap and rejects a stalled cursor', async () => {
  const edge = runtime(clientFor(fixture()));
  const rows = Array.from({ length: 2500 }, (_, index) => ({ row_id: String(index).padStart(5, '0') }));
  let calls = 0;
  const result = await edge.pageAll('row_id', async cursor => {
    calls++;
    return { data: rows.filter(row => cursor === null || row.row_id > cursor).slice(0, 1000), error: null };
  });
  assert.equal(result.length, 2500);
  assert.equal(calls, 4);
  await assert.rejects(edge.pageAll('row_id', async () => ({ data: [rows[0]], error: null })), /did not advance/);
  // The database ordered these under its own collation; JS code-unit order
  // is not the test of progress, a repeated key is.
  let served = false;
  const collated = await edge.pageAll('row_id', async () => { if (served) return { data: [], error: null }; served = true; return { data: [{ row_id: 'gh-history-12345678-1' }, { row_id: 'gh-history-1234567-2' }], error: null }; });
  assert.equal(collated.length, 2);
});

test('two independent function instances share one lease before either loads data', async () => {
  const data = fixture();
  const admin = clientFor(data);
  let owner = null;
  let builds = 0;
  let finishes = 0;
  const from = admin.from;
  admin.from = table => { if (table === 'org_structure_versions') builds++; return from(table); };
  admin.rpc = (name, parameters) => ({ abortSignal: async () => {
    if (name === 'claim_live_share_refresh') {
      if (owner) return { data: false, error: null };
      owner = parameters.p_owner;
      return { data: true, error: null };
    }
    if (name === 'finish_live_share_refresh') {
      assert.equal(parameters.p_owner, owner);
      finishes++;
      return { data: true, error: null };
    }
    if (name === 'release_live_share_refresh' && owner === parameters.p_owner) owner = null;
    return { data: null, error: null };
  } });
  const first = runtime(admin, false);
  const second = runtime(admin, false);
  const results = await Promise.all([first.refreshOne(admin, data.share), second.refreshOne(admin, data.share)]);
  assert.deepEqual(results.sort(), [false, true]);
  assert.equal(builds, 1);
  assert.equal(finishes, 1);
  assert.equal(owner, null);
});

test('a failed lease service fails closed before expensive reads', async () => {
  let reads = 0;
  const admin = { from: () => { reads++; throw new Error('must not read'); }, rpc: () => ({ abortSignal: async () => ({ data: null, error: { message: 'missing RPC' } }) }) };
  const edge = runtime(admin, false);
  await assert.rejects(edge.refreshOne(admin, fixture().share), /coordination unavailable/);
  assert.equal(reads, 0);
});

test('a rebuild that exceeds its deadline cannot publish a cache and releases its lease', async () => {
  const data = fixture();
  const admin = clientFor(data);
  const from = admin.from;
  let published = false;
  let released = false;
  admin.from = table => {
    const query = from(table);
    if (table === 'organization_settings') {
      const single = query.maybeSingle;
      query.maybeSingle = async () => { await new Promise(resolve => setTimeout(resolve, 20)); return single(); };
    }
    return query;
  };
  admin.rpc = name => ({ abortSignal: async () => {
    if (name === 'finish_live_share_refresh') published = true;
    if (name === 'release_live_share_refresh') released = true;
    return { data: true, error: null };
  } });
  const edge = runtime(admin, false);
  await assert.rejects(edge.refreshOne(admin, data.share, 1), /timed out/);
  assert.equal(published, false);
  assert.equal(released, true);
});

test('a paused fresh cache is explicitly paused, not promised a refresh', async () => {
  const { body } = await responseFor(fixture());
  assert.equal(body.live_paused, true);
});
async function responseFor(data) {
  const edge = runtime(clientFor(data), true, baseline);
  const response = await edge.handler(new Request(`https://example.test/report-share?token=${'a'.repeat(43)}`));
  return { status: response.status, body: await response.json() };
}

test('stage history for an application outside the window survives a channel filter', async () => {
  const { status, body } = await responseFor(fixture());
  assert.equal(status, 200);
  const history = body.live.events.filter(event => String(event.event_id).startsWith('gh-history-'));
  assert.equal(history.length, 1, 'the unloaded application keeps the stage history that trains the baselines');
  assert.equal(history[0].candidate_id, 'gh-app-outside');
  // The loaded application the Sourced filter excluded still takes its events
  // with it: two of the three fixture events reach the reader, not all three.
  assert.equal(body.live.events.length, 2);
});

for (const masked of [false, true]) {
  test(`existing live cache is scoped and scrubbed on every read (masked=${masked})`, async () => {
    const data = fixture({ masked });
    const { status, body } = await responseFor(data);
    assert.equal(status, 200);
    const json = JSON.stringify(body);
    for (const secret of ['Outside Private', 'Outside title', 'outside@example.test', 'leader@example.test', 'manager@example.test', 'recruiter@example.test', 'employee-root-private', 'employee-child-private', 'private-import.xlsx', 'Private address', 'Unrelated user private', 'Excluded BU', 'Excluded job private', 'Candidate private', 'payload-private', 'injected-private', 'event-note-private', 'admin-private', 'private.greenhouse.io', 'mapping-private', 'benchmark-private', 'threshold-private', 'excluded-job-private']) assert.ok(!json.includes(secret), secret);
    assert.equal(body.live.requisitions.length, 1);
    // The feeder key reads the city; the shared page must see the same key the app does.
    assert.equal(body.live.requisitions[0].location_city, 'Fixture City');
    assert.equal(body.live.candidates.length, 1);
    assert.equal(body.live.events.length, 2);
    assert.ok(body.live.events.some(event => event.candidate_id === 'gh-app-outside'), 'stage history for an unloaded application survives a channel filter');
    assert.equal(body.live.structure.nodes.length, 2);
    assert.equal(body.live.config.pipelineBenchmarks.targetTotalTTF, 60);
    assert.equal(body.live.config.pipelineBenchmarks.stages[0].targetPassRate, 0.6);
    assert.equal(body.live.config.openReqThresholds.stageAgeRatio, 2);
    assert.deepEqual(Object.keys(body.payload.people).sort(), ['gh-hm-1', 'rec-1']);
    for (const name of ['Leader Private', 'Manager Private', 'Recruiter Private']) assert.equal(json.includes(name), !masked);
  });
  test(`legacy snapshot limits people and strips undeclared nested fields (masked=${masked})`, async () => {
    const { status, body } = await responseFor(fixture({ masked, mode: 'snapshot' }));
    assert.equal(status, 200);
    const json = JSON.stringify(body);
    for (const secret of ['Unrelated user private', 'Candidate private', 'candidate-private', 'payload-private', 'injected-private', 'employee-root-private']) assert.ok(!json.includes(secret), secret);
    assert.equal(body.payload.pack.summary.openRoles, 1);
    assert.equal(body.payload.openReqs[0].applications.length, 1);
    assert.equal(json.includes('Leader Private'), !masked);
  });
}

test('a shared scorecard event keeps only what the held rule reads: verdict, who owed it, the step, its name, the interview day', async () => {
  const data = fixture({ masked: true });
  data.live.events.push({
    event_id: 'gh-evt-1-fb-77', candidate_id: 'gh-app-1', req_id: 'gh-job-1', event_type: 'FEEDBACK_SUBMITTED', to_stage: 'SCREEN', event_at: '2026-09-04T18:00:00.000Z',
    metadata: { scorecard_id: 77, gh_interview_id: 602, interview_name: 'Recruiter Screen', interviewer_id: 'gh-hm-1', overall_recommendation: 'yes', answer_words: 140, interviewed_at: '2026-09-04T19:00:00.000Z', notes: 'scorecard-note-private' },
  });
  const edge = runtime(clientFor(data), true, baseline);
  const live = await edge.loadLiveLeaderData(clientFor(data), 'org-1', data.share.payload.scope, true);
  const card = live.events.find(event => event.event_type === 'FEEDBACK_SUBMITTED');
  assert.ok(card, 'the scorecard event is shared');
  assert.deepEqual(JSON.parse(JSON.stringify(card.metadata)), { overall_recommendation: 'yes', interviewer_id: 'gh-hm-1', gh_interview_id: 602, interview_name: 'Recruiter Screen', interviewed_at: '2026-09-04T19:00:00.000Z' });
  assert.ok(!JSON.stringify(live).includes('scorecard-note-private'));
});

test('new live builds are minimized before caching and remain safe when read again', async () => {
  const data = fixture({ masked: true });
  const edge = runtime(clientFor(data), true, baseline);
  const live = await edge.loadLiveLeaderData(clientFor(data), 'org-1', data.share.payload.scope, true);
  for (const secret of ['Outside Private', 'outside@example.test', 'Unrelated user private', 'Excluded BU', 'private.greenhouse.io', 'Leader Private']) assert.ok(!JSON.stringify(live).includes(secret), secret);
  data.share.live_cache = live;
  const { body } = await responseFor(data);
  assert.equal(body.live.candidates.length, 1);
  assert.equal(body.live.requisitions.length, 1);
});

test('an application deleted in Greenhouse leaves a new live build with every event of its own', async () => {
  const data = fixture();
  const removedAt = '2026-10-04T06:00:00.000Z';
  // Loaded and removed: an Active application with a pending offer on the shared role.
  data.live.candidates.push({ ...data.live.candidates[0], candidate_id: 'gh-app-900000094004', current_stage: 'OFFER', offer_extended_at: '2026-10-02', removed_in_ats_at: removedAt });
  data.live.events.push(
    { event_id: 'gh-evt-900000094004-offer', candidate_id: 'gh-app-900000094004', req_id: 'gh-job-1', event_type: 'OFFER_EXTENDED', to_stage: 'OFFER', event_at: '2026-10-02' },
    // Stage history of a removed application the window never loaded: it would
    // otherwise be kept as history of an unloaded application.
    { event_id: 'gh-history-removed-1', candidate_id: 'gh-app-555', req_id: 'gh-job-1', event_type: 'STAGE_CHANGE', to_stage: 'SCREEN', event_at: '2026-09-03', metadata: { source: 'greenhouse_application_stages' } },
  );
  data.live.candidates.push({ candidate_id: 'gh-app-555', req_id: 'gh-job-9-outside-scope', disposition: 'Rejected', removed_in_ats_at: removedAt });
  const edge = runtime(clientFor(data), true, baseline);
  const live = await edge.loadLiveLeaderData(clientFor(data), 'org-1', data.share.payload.scope, false);
  const json = JSON.stringify(live);
  assert.ok(!json.includes('OFFER_EXTENDED'), 'the removed application\'s offer event is gone');
  assert.ok(!json.includes('gh-app-555') && !json.includes('greenhouse_application_stages\",\"note') , 'the removed application\'s stage history is gone');
  assert.equal(live.candidates.length, 1, 'only the application still in Greenhouse');
  assert.ok(live.candidates.every(candidate => candidate.current_stage !== 'OFFER'));
});

test('revoked and expired shares still fail closed', async () => {
  for (const property of ['revoked_at', 'expires_at']) {
    const data = fixture();
    data.share[property] = '2000-01-01';
    const { status, body } = await responseFor(data);
    assert.equal(status, 404);
    assert.equal(body.live, undefined);
    assert.equal(body.payload, undefined);
  }
});

test('unknown filter semantics never return the unfiltered cache', async () => {
  const data = fixture();
  data.share.payload.scope.filters.unsupportedFilter = ['private'];
  const { status, body } = await responseFor(data);
  assert.equal(status, 404);
  assert.equal(body.live, undefined);
});

test('every requisition dimension is enforced on cached rows before disclosure', async () => {
  const fields = { businessUnits: 'business_unit', costCenters: 'cost_center', functions: 'function', jobFamilies: 'job_family', levels: 'level', regions: 'location_region', locationTypes: 'location_type', recruiterIds: 'recruiter_id' };
  for (const [filter, field] of Object.entries(fields)) {
    const data = fixture();
    data.share.payload.scope.filters = { [filter]: ['keep'] };
    data.live.requisitions[0][field] = 'keep';
    data.live.requisitions[1][field] = 'excluded';
    const { body } = await responseFor(data);
    assert.equal(body.live.requisitions.length, 1, filter);
    assert.equal(body.live.requisitions[0].req_id, 'gh-job-1', filter);
    assert.ok(body.live.candidates.every(candidate => candidate.req_id === 'gh-job-1'), filter);
  }
});

test('own, direct and all scopes trim nodes, matches and users consistently', async () => {
  for (const [depth, count] of [['own', 1], ['direct', 2], ['all', 3]]) {
    const data = fixture();
    data.share.payload.scope.depth = depth;
    data.live.structure.nodes.push({ id: 'grandchild-private', parentId: 'employee-child-private', name: 'Grandchild', kind: 'person' });
    const { body } = await responseFor(data);
    assert.equal(body.live.structure.nodes.length, count);
    assert.equal(Object.keys(body.live.structure.matches).length, count);
    assert.equal(body.live.structure.nodes[0].parentId, null);
    assert.ok(!JSON.stringify(body).includes('Outside Private'));
  }
});

test('manager-only scopes do not disclose an organization chart', async () => {
  const data = fixture();
  data.share.payload.scope = { rootId: null, depth: 'own', hiringManagerIds: ['gh-hm-1'] };
  const { body } = await responseFor(data);
  assert.equal(body.live.structure, null);
  assert.ok(!JSON.stringify(body.live).includes('Manager Private'));
});

test('a stale cache is scrubbed even when refresh is disabled', async () => {
  const data = fixture();
  data.share.live_cached_at = '2020-01-01';
  const { body } = await responseFor(data);
  assert.equal(body.live_paused, true);
  assert.ok(!JSON.stringify(body).includes('Outside Private'));
  assert.equal(body.live.candidates.length, 1);
});

test('an unusable old cache falls back to a sanitized snapshot, never raw data', async () => {
  const data = fixture();
  data.live.structure = null;
  const { status, body } = await responseFor(data);
  assert.equal(status, 200);
  assert.equal(body.live, undefined);
  assert.ok(body.live_error);
  assert.ok(!JSON.stringify(body).includes('Unrelated user private'));
  assert.equal(body.payload.pack.summary.openRoles, 1);
});

// ===== EVERY KIND THROUGH ITS ALLOW-LIST =====

for (const masked of [false, true]) {
  test(`a hiring update is served through its allow-list (masked=${masked})`, async () => {
    const { status, body } = await responseFor(hiringUpdateFixture({ masked }));
    assert.equal(status, 200);
    const json = JSON.stringify(body);
    for (const secret of ['Jane Doe', 'jane_doe', 'synth_cand_', '10000001', 'jane.doe@example.test', 'canary reason', 'note-private', 'gh-app-private', 'window-private', 'monthly-private', 'group-private', 'injected-private', 'payload-private']) assert.ok(!json.includes(secret), secret);
    assert.equal(body.kind, 'hiring-update');
    // The title is derived from the sanitized report, never read from the row.
    assert.equal(body.title, 'Weekly hiring update — week of Aug 31 – Sep 6');
    assert.equal(body.live, undefined);
    const pack = body.payload.pack;
    assert.equal(pack.hires.lastWeek, 2);
    assert.equal(pack.hires.weekly[0].hires, 2);
    assert.equal(pack.hires.lastClosedMonth.hires, 2);
    assert.equal(pack.rolesFilled.total, 1);
    assert.equal(pack.rolesFilled.rows[0].reqTitle, 'Engineer');
    assert.equal(pack.rolesFilled.rows[0].candidateId, 'row-1');
    assert.equal(pack.rolesFilled.groups[0].rows[0].candidateId, 'row-1', 'the same hire keeps one key in the list and in its group');
    assert.equal(pack.rolesFilled.rows[0].atsCandidateId, null);
    assert.ok(!('newHireName' in pack.rolesFilled.rows[0]), 'a hire row carries no name field at all');
    assert.equal(pack.offers.liveNow, 3);
    assert.equal(pack.pipelinePushes[0].activeCandidates, 6);
    assert.equal(pack.narrative.week, 'Last week closed at 2 hires.');
    assert.equal(body.payload.scopeLabel, 'All roles');
    for (const name of ['Leader Private', 'Recruiter Private']) assert.equal(json.includes(name), !masked, name);
  });
}

// Juicebox outreach rides a hiring update link only as team totals. Under a
// Recruiters filter the line is that person's own count: the app shows it,
// the link never does.
test('a hiring update carries team outreach, and never one person\'s', async () => {
  const outreach = {
    state: 'ok', weekOf: '2026-08-31', contacted: 1012, priorWeeksCompared: 4, priorAvgContacted: 1236, changePct: -18, repliedSoFar: 94, positiveSoFar: 21,
    stillInSequences: 550, agentAuto: 610, agentAutoPct: 60, firstWeekSynced: false, mayBeIncomplete: false, recruiterScoped: false, note: 'outreach-note-private',
    recruiter_email: 'juno@example.test', people: [{ name: 'Juno Private' }],
  };
  const line = 'Outreach (Juicebox): 1,012 people put into outreach last week, 18% below the 4-week average of 1,236.';
  const withOutreach = facts => {
    const data = hiringUpdateFixture();
    data.share.payload.pack.outreach = facts;
    data.share.payload.pack.narrative.outreach = line;
    return data;
  };

  const team = await responseFor(withOutreach(outreach));
  assert.equal(team.status, 200);
  assert.equal(team.body.payload.pack.narrative.outreach, line);
  assert.equal(team.body.payload.pack.outreach.contacted, 1012);
  assert.equal(team.body.payload.pack.outreach.note, null);
  const teamJson = JSON.stringify(team.body);
  for (const secret of ['outreach-note-private', 'juno@example.test', 'Juno Private', 'recruiter_email']) assert.ok(!teamJson.includes(secret), secret);

  for (const facts of [{ ...outreach, recruiterScoped: true }, { ...outreach, recruiterScoped: undefined }]) {
    const one = await responseFor(withOutreach(facts));
    assert.equal(one.status, 200);
    assert.equal(one.body.payload.pack.outreach, undefined);
    assert.ok(!('outreach' in one.body.payload.pack.narrative));
    assert.ok(!JSON.stringify(one.body).includes('Juicebox'));
  }
});

test('a share kind with no public page is refused like a bad token', async () => {
  const data = hiringUpdateFixture();
  data.share.kind = 'exec-brief';
  data.share.payload.kind = 'exec-brief';
  const { status, body } = await responseFor(data);
  assert.equal(status, 404);
  assert.equal(body.payload, undefined);
  assert.equal(body.title, undefined);
  assert.ok(!JSON.stringify(body).includes('Jane Doe'));
});

test('a payload that does not fit its row kind is refused', async () => {
  const data = fixture({ mode: 'snapshot' });
  data.share.kind = 'hiring-update';
  const { status, body } = await responseFor(data);
  assert.equal(status, 404);
  assert.equal(body.payload, undefined);
});

test('raw source labels, the mapping echo and rejection reasons never reach a live leader view', async () => {
  const data = fixture();
  // No channel filter on this link: the LinkedIn applicant must be served, so
  // the board flag can be checked on a row the reader actually gets.
  data.share.payload.scope.filters = { businessUnits: ['Public BU'] };
  data.live.candidates.push({ ...data.live.candidates[0], candidate_id: 'gh-app-4', source: 'LinkedIn (Job Posting)', raw_source: 'LinkedIn (Job Posting)', source_type: 'Job Boards', rejection_reason: null });
  const { status, body } = await responseFor(data);
  assert.equal(status, 200);
  const json = JSON.stringify(body);
  for (const secret of ['rec.one@example.test', 'Sourced by', 'LinkedIn (Job Posting)', 'Job Boards', 'canary reason', 'sourceCategoryMappings']) assert.ok(!json.includes(secret), secret);
  const byCategory = Object.fromEntries(body.live.candidates.map(candidate => [candidate.normalized_source_category, candidate]));
  assert.equal(byCategory.Sourced.source_board, null, 'sourcing is not board traffic');
  assert.equal(byCategory['Applied (Job Board)'].source_board, 'linkedin');
  for (const candidate of body.live.candidates) for (const field of ['source', 'raw_source', 'source_type', 'rejection_reason']) assert.ok(!(field in candidate), field);
});

test('open roles keep their headcount kind; the live link carries only that one custom field', async () => {
  const snap = fixture({ mode: 'snapshot', cached: false });
  Object.assign(snap.share.payload.pack.roles[0], { headcount: 'Unbudgeted', headcountRecorded: 'Unapproved Position' });
  const snapshot = await responseFor(snap);
  assert.equal(snapshot.status, 200);
  assert.equal(snapshot.body.payload.pack.roles[0].headcount, 'Unbudgeted');
  assert.equal(snapshot.body.payload.pack.roles[0].headcountRecorded, 'Unapproved Position');

  const data = fixture();
  data.share.payload.scope.filters = { businessUnits: ['Public BU'] };
  data.live.requisitions[0].raw_data.custom_fields = { additional_headcount_or_replacement: 'Backfill', cost_center: 'cost-center-private', compensation_maximum: 'comp-private' };
  const { status, body } = await responseFor(data);
  assert.equal(status, 200);
  assert.deepEqual(body.live.requisitions[0].raw_data.custom_fields, { additional_headcount_or_replacement: 'Backfill' });
  const json = JSON.stringify(body);
  for (const secret of ['cost-center-private', 'comp-private']) assert.ok(!json.includes(secret), secret);
});

test('a snapshot keeps time in stage as counts per stage and per role, never the applications behind them', async () => {
  const snap = fixture({ mode: 'snapshot', cached: false });
  snap.share.payload.pack.pipeline = [{ label: 'Screen', count: 4, candidateIds: ['candidate-private'], wait: [1, 1, 1, 1], waitIds: [['candidate-private'], [], [], []] }];
  Object.assign(snap.share.payload.pack.roles[0], { pipeline: [0, 4, 0, 0, 0], pipelineWait: [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0], ['candidate-private', 2, 0, 0]] });
  const { status, body } = await responseFor(snap);
  assert.equal(status, 200);
  const stage = body.payload.pack.pipeline[0];
  assert.deepEqual(stage.wait, [1, 1, 1, 1]);
  assert.deepEqual(stage.waitIds, []);
  assert.deepEqual(stage.candidateIds, []);
  assert.deepEqual(body.payload.pack.roles[0].pipelineWait[1], [1, 1, 1, 1]);
  assert.deepEqual(body.payload.pack.roles[0].pipelineWait[4], [2, 0, 0]);
  assert.ok(!JSON.stringify(body).includes('candidate-private'));
});

test('a cache built without labels keeps its channels and board flags on every later read', async () => {
  const data = fixture();
  data.share.payload.scope.filters = { businessUnits: ['Public BU'] };
  data.live.candidates.push({ ...data.live.candidates[0], candidate_id: 'gh-app-4', source: 'Indeed', raw_source: 'Indeed', source_type: 'Job Boards' });
  const edge = runtime(clientFor(data), true, baseline);
  const live = await edge.loadLiveLeaderData(clientFor(data), 'org-1', data.share.payload.scope, false);
  assert.ok(!JSON.stringify(live).includes('rec.one@example.test'));
  data.share.live_cache = live;
  data.share.payload.scope.filters = { businessUnits: ['Public BU'], sources: ['Sourced', 'Applied (Job Board)'] };
  const { body } = await responseFor(data);
  assert.deepEqual(body.live.candidates.map(candidate => [candidate.normalized_source_category, candidate.source_board]).sort(), [['Applied (Job Board)', 'indeed'], ['Sourced', null]]);
  assert.ok(!JSON.stringify(body).includes('rec.one@example.test'));
});

test('a pipeline review serves each group through the leader allow-list and keeps only weekly numbers', async () => {
  const leader = fixture({ mode: 'snapshot', cached: false });
  const payload = {
    version: 1, kind: 'pipeline-review', orgName: 'Example Org', namesMasked: false, asOf: '2026-09-23T00:00:00.000Z', greenhouseHost: 'app2.greenhouse.io',
    groups: [{
      label: 'Northstar',
      leaders: [{ name: 'Leader Private', title: 'Director', email: 'leader@example.test' }],
      missingLeaders: 0,
      pack: leader.share.payload.pack,
      openReqs: leader.share.payload.openReqs,
      people: leader.share.payload.people,
      weeks: [{ weekStart: '2026-09-14T00:00:00.000Z', partial: false, screens: 3, hmScreens: 1, panels: 1, offers: 0, hires: 1, names: ['Candidate private'], candidateIds: ['gh-app-1'] }],
    }],
    unexpected: { secret: 'payload-private' },
  };
  const data = { share: { ...leader.share, kind: 'pipeline-review', title: 'Pipeline review', payload, live_cache: null }, live: leader.live };
  const { status, body } = await responseFor(data);
  assert.equal(status, 200);
  assert.equal(body.kind, 'pipeline-review');
  assert.match(body.title, /^Funnel report — Northstar/);
  assert.equal(body.payload.greenhouseHost, 'app2.greenhouse.io');
  const forged = await responseFor({ ...data, share: { ...data.share, payload: { ...payload, greenhouseHost: 'evil.example/app2.greenhouse.io' } } });
  assert.equal(forged.body.payload.greenhouseHost, null, 'only a Greenhouse app host travels');
  const group = body.payload.groups[0];
  assert.equal(group.label, 'Northstar');
  // Version 1 counted stage entries; it keeps its version, so the page keeps its words.
  assert.equal(body.payload.version, 1);
  assert.deepEqual(group.weeks, [{ weekStart: '2026-09-14T00:00:00.000Z', partial: false, screens: 3, hmScreens: 1, panels: 1, offers: 0, hires: 1 }]);
  assert.deepEqual(group.leaders, [{ name: 'Leader Private', title: 'Director' }]);
  const text = JSON.stringify(body);
  for (const secret of ['Candidate private', 'candidate-private', 'gh-app-1', 'Unrelated user private', 'injected-private', 'payload-private', 'leader@example.test', 'canary reason']) {
    assert.equal(text.includes(secret), false, `${secret} leaked`);
  }
});

test('a pipeline review of held interviews is served as version 2, an unknown count staying unknown', async () => {
  const leader = fixture({ mode: 'snapshot', cached: false });
  const payload = {
    version: 2, kind: 'pipeline-review', orgName: 'Example Org', namesMasked: false, asOf: '2026-09-28T00:00:00.000Z',
    groups: [{
      label: 'Northstar', leaders: [], missingLeaders: 0,
      pack: leader.share.payload.pack, openReqs: leader.share.payload.openReqs, people: leader.share.payload.people,
      weeks: [{ weekStart: '2026-09-21T00:00:00.000Z', partial: false, screensEntered: 4, screens: null, hmScreensEntered: 2, hmScreens: null, panelsEntered: 1, panels: null, offers: 0, hires: 1, candidateIds: ['gh-app-1'] }],
    }],
    columns: ['screensEntered', 'screens', 'hires', 'candidateIds'],
  };
  const { status, body } = await responseFor({ share: { ...leader.share, kind: 'pipeline-review', title: 'Pipeline review', payload, live_cache: null }, live: leader.live });
  assert.equal(status, 200);
  assert.equal(body.payload.version, 2);
  // Entered counts ride beside the held ones; ids never do.
  assert.deepEqual(body.payload.groups[0].weeks, [{ weekStart: '2026-09-21T00:00:00.000Z', partial: false, screensEntered: 4, screens: null, hmScreensEntered: 2, hmScreens: null, panelsEntered: 1, panels: null, offers: 0, hires: 1 }]);
  assert.deepEqual(body.payload.columns, ['screensEntered', 'screens', 'hires']);
  assert.equal(JSON.stringify(body).includes('gh-app-1'), false);
  const unknownVersion = await responseFor({ share: { ...leader.share, kind: 'pipeline-review', title: 'Pipeline review', payload: { ...payload, version: 3 }, live_cache: null }, live: leader.live });
  assert.equal(unknownVersion.status, 404, 'a version the page cannot read is not served');
});

test('a hiring blueprint serves aggregates only: ids, names and unknown fields never travel', async () => {
  const data = hiringUpdateFixture();
  const summary = {
    kind: 'blueprint', version: 1, asOf: '2026-10-22',
    role: { function: 'Engineering', level: 'Senior', jobFamily: null, locationType: null, office: 'Lakeside, OR', title: 'Controls Engineer', hiringManagerId: 'gh-hm-private' },
    hires: 2, confidence: 75, target: '2027-01-15', status: 'at-risk', headline: '2 hires by Jan 15, 2027 is at risk.',
    cohort: { tier: 'functionLevel', description: 'similar Engineering Senior roles', hires: 12, hireIds: ['gh-app-private'] },
    timing: { p25: 40, p50: 55, p75: 70, p90: null, days: 70, date: '2026-12-31', fillDays: [1, 2] },
    likelihood: 0.5, latestKickoff: '2026-11-06', daysLate: 0,
    milestones: [{ step: 'SCREEN', label: 'Recruiter screens', date: '2026-11-20', gapDays: 9, gapN: 10, gapFrom: 'similar roles', edited: false, ids: ['gh-app-private'] }],
    funnel: [{ key: 'SCREEN', label: 'Recruiter screens', mustEnter: 20, perWeek: 3, completeBy: '2026-11-20', rate: 0.5, rateN: 40, rateFrom: 'similar roles', edited: true, ids: ['gh-app-private'] }],
    sources: [{ source: 'Referral', share: 0.5, pastHires: 6, hireRate: 0.2, candidatesNeeded: 5, hireIds: ['gh-app-private'] }, { source: 'Sourced by rec.one@example.test', share: 0.5, pastHires: 6, hireRate: null, candidatesNeeded: null }],
    outreach: null, load: [{ step: 'SCREEN', label: 'Recruiter screens', hoursPerCandidate: 0.5, totalHours: 10, hoursPerWeek: 1.5, who: 'recruiter', names: ['Recruiter Private'] }],
    manager: { hires: 3, medianFillDays: 60, feedbackHours: 20, decisionHours: 48, hiringManagerId: 'gh-hm-private', name: 'Leader Private' },
    accuracy: { held: 31, n: 48, rangeHeld: 22 }, edited: true, comparables: [{ reqId: 'gh-job-1', title: 'Engineer' }],
    injected: { secret: 'payload-private' },
  };
  data.share.kind = 'blueprint';
  data.share.payload = summary;
  const { status, body } = await responseFor(data);
  assert.equal(status, 200);
  assert.equal(body.title, 'Hiring blueprint — 2 × Engineering Senior');
  assert.equal(body.payload.funnel[0].mustEnter, 20);
  assert.equal(body.payload.funnel[0].edited, true);
  assert.equal(body.payload.accuracy.held, 31);
  assert.equal(body.payload.manager.medianFillDays, 60);
  assert.equal(body.payload.sources[1].source, 'Unknown');
  assert.equal(body.payload.role.office, 'Lakeside, OR');
  assert.equal(body.payload.role.title, 'Controls Engineer');
  const json = JSON.stringify(body);
  for (const secret of ['gh-app-private', 'gh-hm-private', 'Leader Private', 'Recruiter Private', 'gh-job-1', 'payload-private', 'fillDays', 'hireIds', 'comparables', 'rec.one@example.test']) assert.ok(!json.includes(secret), secret);

  data.share.payload = { ...summary, version: 2 };
  assert.equal((await responseFor(data)).status, 404);
});
