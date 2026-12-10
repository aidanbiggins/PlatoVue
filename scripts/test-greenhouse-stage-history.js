const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');

function load(fetch, harvestV3Fetch) {
  const context = { exports: {}, URL, AbortSignal, fetch, Date, Number, Map, Set, Object,
    require: () => ({
      resolveCanonicalStage: ({ stageId, stageMap }) => stageMap.get(String(stageId)) ?? null, harvestV3Fetch }) };
  const code = ts.transpileModule(fs.readFileSync('supabase/functions/_shared/greenhouseStageHistory.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, context);
  return context.exports;
}
const row = { id: 10, application_id: 20, job_interview_stage_id: 30, entered_at: '2026-09-01T00:00:00Z', exited_at: null, current: true, updated_at: '2026-09-02T00:00:00Z' };
const definition = { id: 30, job_id: 40, name: 'Recruiter screen' };
const map = new Map([['30', 'SCREEN']]);
const convert = input => load().stageHistoryEvent('org', input, definition, 'gh-job-40', map, new Map(), new Date('2026-09-12'));

test('retains genuine entry/exit provenance and no candidate names or activity text', () => {
  const event = convert({ ...row, candidate_name: 'Private', activity_body: 'Private note' });
  assert.equal(event.event_at, '2026-09-01T00:00:00.000Z');
  assert.equal(event.event_id, 'gh-history-10');
  assert.equal(event.metadata.current, true);
  assert.equal(JSON.stringify(event).includes('Private'), false);
  assert.equal(convert({ ...row, id: 11 }).event_id, 'gh-history-11');
});
test('never substitutes updated_at for missing, future or invalid entry dates', () => {
  for (const entered_at of [null, '', 'broken', '2027-01-01T00:00:00Z']) assert.equal(convert({ ...row, entered_at }), null);
  assert.equal(convert({ ...row, exited_at: '2026-08-01T00:00:00Z', current: false }), null);
  assert.equal(convert({ ...row, exited_at: '2026-09-02T00:00:00Z' }), null);
});
test('keeps completed visits and rejects cross-job or invalid identities', () => {
  assert.equal(convert({ ...row, exited_at: '2026-09-03T00:00:00Z', current: false }).metadata.exited_at, '2026-09-03T00:00:00.000Z');
  assert.equal(load().stageHistoryEvent('org', row, definition, 'gh-job-99', map, new Map()), null);
  assert.equal(convert({ ...row, application_id: -1 }), null);
});
test('reads through the shared v3 client with the OAuth session, only the two history resources', async () => {
  const calls = [];
  const session = { kind: 'v3-session' };
  const v3Fetch = async (passed, opts) => { calls.push({ passed, url: opts.pathOrUrl }); return { rows: [], nextUrl: opts.pathOrUrl.includes('cursor') ? null : 'https://harvest.greenhouse.io/v3/application_stages?cursor=abc' }; };
  const legacyFetch = async () => { throw new Error('a raw fetch must not run'); };
  const client = load(legacyFetch, v3Fetch).createStageHistoryClient(session);
  const first = await client('/v3/application_stages?current=true');
  assert.equal(first.nextUrl, 'https://harvest.greenhouse.io/v3/application_stages?cursor=abc');
  await client(first.nextUrl);
  assert.equal(calls.length, 2);
  assert(calls.every(call => call.passed === session));
  assert.equal(calls[0].url, 'https://harvest.greenhouse.io/v3/application_stages?current=true');
  for (const path of ['https://evil.example/v3/application_stages', '/v3/applications', 'https://harvest.greenhouse.io:444/v3/application_stages']) await assert.rejects(() => client(path));
  const poisoned = load(legacyFetch, async () => ({ rows: [], nextUrl: 'https://harvest.greenhouse.io/v3/job_interview_stages?cursor=x' })).createStageHistoryClient(session);
  await assert.rejects(() => poisoned('/v3/application_stages'), /pagination/);
});

const SESSION = { kind: 'v3-session' };
async function processPages(state, pages, options = {}) {
  const source = ts.createSourceFile('backfill.ts', fs.readFileSync('supabase/functions/greenhouse-backfill/index.ts', 'utf8'), ts.ScriptTarget.Latest, true);
  const declaration = source.statements.find(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === 'processApplicationStages');
  const compiled = ts.transpileModule(declaration.getText(source), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const checkpoints = [], writes = [], requests = [], invalidations = [], authUsed = [];
  const admin = { from: table => ({
    select: () => ({ eq: (column, org) => ({ in: async () => { assert.equal(org, 'org'); return { data: [{ candidate_id: 'gh-app-20', req_id: 'gh-job-40' }], error: null }; } }) }),
    update: values => ({ eq: (column, org) => ({ in: async (key, ids) => { assert.equal(table, 'events'); assert.equal(org, 'org'); invalidations.push({ values, ids }); return { error: null }; } }) }),
  }) };
  const process = vm.runInNewContext(`${compiled}\nprocessApplicationStages`, {
    URLSearchParams, Date, Number, Map, Set,
    PER_INVOCATION_BUDGET_MS: options.expire ? -1 : 25000,
    createStageHistoryClient: auth => { authUsed.push(auth); return async path => {
      requests.push(path);
      if (path.includes('job_interview_stages')) return { rows: [definition], nextUrl: null };
      const page = pages.shift();
      if (page instanceof Error) throw page;
      assert(page, 'Unexpected extra page');
      return page;
    }; },
    loadStageMapping: async () => map,
    loadStageNameMapping: async () => new Map(),
    stageHistoryEvent: load().stageHistoryEvent,
    resilientUpsert: async (client, table, values) => {
      if (options.failWrite) throw new Error('write failed');
      writes.push(...values);
    },
    upsertSyncState: async (client, org, resource, patch) => { assert.equal(org, 'org'); assert.equal(resource, state.resource || 'application_stages'); checkpoints.push(patch); },
    deltaCursorFrom: start => start,
  });
  let result, error;
  try { result = await process(admin, 'org', state, Date.now(), { v3: SESSION }); } catch (caught) { error = caught; }
  return { result, error, checkpoints, writes, requests, invalidations, authUsed };
}

test('stage history reads with the pass\'s v3 OAuth session', async () => {
  const capture = await processPages({}, [{ rows: [], nextUrl: null }]);
  assert.deepEqual(capture.authUsed, [SESSION]);
});

test('current-stage capture completes independently of the historical backlog', async () => {
  const capture = await processPages({ started_at: '2026-09-01' }, [{ rows: [row, { ...row, id: 11, application_id: 999 }], nextUrl: null }]);
  assert.equal(capture.error, undefined);
  assert.equal(capture.result.status, 'completed');
  assert.match(capture.requests[0], /current=true/);
  assert.equal(capture.writes.length, 1);
  assert.equal(capture.checkpoints.at(-1).status, 'completed');
});

test('resumed pages preserve the exact cursor and stop only after a durable page', async () => {
  const nextUrl = 'https://harvest.greenhouse.io/v3/application_stages?cursor=next';
  const capture = await processPages({ next_url: '/v3/application_stages?cursor=resume', next_page: 0, rows_seen: 100, rows_persisted: 8 }, [{ rows: [row], nextUrl }], { expire: true });
  assert.equal(capture.requests[0], '/v3/application_stages?cursor=resume');
  assert.equal(capture.result.status, 'paused');
  assert.equal(capture.checkpoints[0].next_url, nextUrl);
  assert.equal(capture.checkpoints[0].rows_seen, 101);
  assert.equal(capture.checkpoints[0].rows_persisted, 9);
});

test('full-history completion sets a delta cursor and later passes use updated_at', async () => {
  const start = '2026-09-01T00:00:00Z';
  const full = await processPages({ resource: 'application_stage_history', started_at: start }, [{ rows: [row], nextUrl: null }]);
  assert.equal(full.result.status, 'completed');
  assert(!full.requests[0].includes('current='));
  assert.equal(full.checkpoints.at(-1).last_activity_after, start);
  const delta = await processPages({ sync_mode: 'delta', last_activity_after: start }, [{ rows: [], nextUrl: null }]);
  assert.equal(new URL(delta.requests[0], 'https://harvest.greenhouse.io').searchParams.get('updated_at'), `gte|${start}`);
  assert(!delta.requests[0].includes('current='));
});

test('failed reads or writes never advance a page checkpoint', async () => {
  const failedRead = await processPages({}, [new Error('permission denied')]);
  const failedWrite = await processPages({}, [{ rows: [row], nextUrl: null }], { failWrite: true });
  for (const failure of [failedRead, failedWrite]) {
    assert(failure.error);
    assert.equal(failure.checkpoints.length, 0);
  }
});

test('source corrections invalidate only the retained application’s matching job history', async () => {
  const capture = await processPages({ resource: 'application_stage_history' }, [{ rows: [{ ...row, entered_at: null, current: false }, { ...row, id: 11, application_id: 999, entered_at: null }], nextUrl: null }]);
  assert.equal(capture.writes.length, 0);
  assert.equal(capture.invalidations.length, 1);
  assert.deepEqual(Array.from(capture.invalidations[0].ids), ['gh-history-10']);
  assert.equal(capture.invalidations[0].values.to_stage, null);
});

test('historical backfill cannot hold the regular delta cycle open or run before live resources', () => {
  const source = ts.createSourceFile('backfill.ts', fs.readFileSync('supabase/functions/greenhouse-backfill/index.ts', 'utf8'), ts.ScriptTarget.Latest, true);
  const delta = source.statements.find(statement => ts.isVariableStatement(statement) && statement.declarationList.declarations.some(declaration => declaration.name.getText(source) === 'DELTA_RESOURCES'));
  assert(!delta.getText(source).includes('application_stage_history'));
  const shared = ts.createSourceFile('shared.ts', fs.readFileSync('supabase/functions/_shared/greenhouse.ts', 'utf8'), ts.ScriptTarget.Latest, true);
  const order = shared.statements.find(statement => ts.isVariableStatement(statement) && statement.declarationList.declarations.some(declaration => declaration.name.getText(shared) === 'BACKFILL_ORDER'));
  const resources = order.declarationList.declarations[0].initializer.elements.map(element => element.text);
  assert.equal(resources.at(-1), 'application_stage_history');
  assert(resources.indexOf('application_stages') > resources.indexOf('offers'));
});
