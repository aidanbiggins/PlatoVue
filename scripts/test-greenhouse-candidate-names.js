// The Greenhouse paths that may touch a name: the backfill's /candidates walk
// and the webhook's application and forgetting events. Both are extracted by
// AST from the deployed functions and run against stubs, so the tests pin the
// real code: names go only to the store, only behind the org's switch, and a
// person Greenhouse forgets is tombstoned here.
// Run with: node --test scripts/test-greenhouse-candidate-names.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const CANARY = 'Zelda Fixture-Private';
const plain = (value) => JSON.parse(JSON.stringify(value)); // values built inside the vm have their own prototypes
const ORG = '10000000-0000-0000-0000-000000000001';
const RUN = { v3: { kind: 'v3-session' } };

function extract(file, names) {
  const source = ts.createSourceFile(file, fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), ts.ScriptTarget.Latest, true);
  const statements = source.statements.filter((statement) =>
    (ts.isFunctionDeclaration(statement) && names.includes(statement.name?.text))
    || (ts.isVariableStatement(statement) && statement.declarationList.declarations.some((d) => names.includes(d.name.getText(source)))));
  const missing = names.filter((n) => !statements.some((s) => (ts.isFunctionDeclaration(s) ? s.name?.text === n : s.declarationList.declarations.some((d) => d.name.getText(source) === n))));
  assert.deepEqual(missing, [], `missing statements: ${missing.join(', ')}`);
  return ts.transpileModule(statements.map((s) => s.getText(source)).join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
}

function recordingConsole(logs) {
  return { log: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')) };
}

// ---------------------------------------------------------------------------
// Backfill: processCandidates
// ---------------------------------------------------------------------------
const backfill = extract('supabase/functions/greenhouse-backfill/index.ts', ['processCandidates', 'PER_INVOCATION_BUDGET_MS']);

function backfillRuntime({ pages, known = [], budgetExceeded = false }) {
  const logs = [];
  const calls = { state: [], stored: [], audits: [], fetched: 0, asked: [] };
  let now = 1_000_000;
  class FakeDate extends Date { static now() { return budgetExceeded ? (now += 60_000) : now; } }
  const processCandidates = vm.runInNewContext(`${backfill}\nprocessCandidates`, {
    console: recordingConsole(logs),
    Date: FakeDate,
    Set, Map, String, Array, Object, Promise,
    upsertSyncState: async (_admin, _org, resource, patch) => { calls.state.push({ resource, ...patch }); },
    fetchV3CandidateNamePages: async function* (_session, opts) { calls.asked.push(opts); for (const page of pages) { calls.fetched++; yield page; } },
    knownAtsCandidateIds: async (_admin, _org, ids) => new Set(ids.filter((id) => known.includes(id))),
    storeCandidateNames: async (_admin, _org, entries) => { calls.stored.push(...entries); return { stored: entries.length, skipped: {} }; },
    recordNameAccess: async (_admin, _org, user, action, extra) => { calls.audits.push({ user, action, ...extra }); return 1; },
    normalizeName: (raw) => { const n = String(raw).replace(/\s+/g, ' ').trim(); return n && n.length <= 200 ? n : null; },
    deltaCursorFrom: (iso) => (iso ? `cursor:${iso}` : null),
  });
  return { processCandidates, calls, logs };
}

test('backfill: with the switch off nothing is fetched, nothing is stored, and the resource completes', async () => {
  const rt = backfillRuntime({ pages: [{ rows: [{ id: 7, first_name: 'Zelda', last_name: 'Fixture-Private' }], nextUrl: null }] });
  const result = await rt.processCandidates({}, ORG, null, 0, { namesIngestEnabled: false }, RUN);
  assert.equal(result.status, 'noop_completed');
  assert.equal(rt.calls.fetched, 0);
  assert.deepEqual(rt.calls.stored, []);
  assert.equal(rt.calls.state.at(-1).status, 'completed');
});

test('backfill: with the switch on, names go to the store only for people with application rows, and never anywhere else', async () => {
  const rt = backfillRuntime({
    pages: [{ rows: [{ id: 7, first_name: 'Zelda ', last_name: ' Fixture-Private' }, { id: 8, first_name: 'Nobody', last_name: 'Here' }, { id: null, first_name: 'X', last_name: 'Y' }], nextUrl: null, requestId: 'r1' }],
    known: ['7'],
  });
  const result = await rt.processCandidates({}, ORG, { started_at: '2026-09-22T00:00:00Z', rows_seen: 0, rows_persisted: 0 }, 0, { namesIngestEnabled: true }, RUN);
  assert.equal(result.status, 'completed');
  assert.equal(result.rows_persisted, 1);
  assert.deepEqual(plain(rt.calls.stored), [{ personKey: 'gh:7', name: CANARY }]);
  const completed = rt.calls.state.find((s) => s.status === 'completed');
  assert.equal(completed.last_activity_after, 'cursor:2026-09-22T00:00:00Z');
  assert.equal(rt.calls.audits.length, 1);
  assert.equal(rt.calls.audits[0].user, null);
  assert.equal(rt.calls.audits[0].action, 'ingest');
  assert.equal(rt.calls.audits[0].requested, 3);
  // The name reaches no sync-state row, no audit row and no console line.
  assert.equal(JSON.stringify([rt.calls.state, rt.calls.audits, rt.logs]).includes('Zelda'), false);
});

test('backfill: a delta pass carries updated_after and the walk pauses on budget with its next url saved', async () => {
  const rt = backfillRuntime({ pages: [{ rows: [], nextUrl: 'https://harvest.greenhouse.io/v3/candidates?cursor=abc', requestId: 'r1' }, { rows: [], nextUrl: null }], budgetExceeded: true });
  const result = await rt.processCandidates({}, ORG, { started_at: '2026-09-22T00:00:00Z', last_activity_after: '2026-09-21T00:00:00Z' }, 0, { namesIngestEnabled: true }, RUN);
  assert.equal(result.status, 'paused');
  assert.equal(rt.calls.fetched, 1);
  assert.equal(rt.calls.asked[0].updatedSince, '2026-09-21T00:00:00Z');
  assert.equal(rt.calls.state.at(-1).next_url, 'https://harvest.greenhouse.io/v3/candidates?cursor=abc');
});

// ---------------------------------------------------------------------------
// Webhook: applyWebhookEvent and forgetPerson, redactPii
// ---------------------------------------------------------------------------
const webhook = extract('supabase/functions/greenhouse-webhook/index.ts', ['applyWebhookEvent', 'forgetPerson', 'FORGET_ACTIONS', 'statusOverrideFor', 'redactPii', 'keepDeliveryValue', 'DELIVERY_CONTAINERS', 'DELIVERY_ID', 'DELIVERY_STATUS', 'DELIVERY_TIME']);

function webhookRuntime({ failUpdate = false } = {}) {
  const logs = [];
  const calls = { tombstoned: [], stored: [], audits: [], updates: [], upserts: [] };
  const admin = {
    from: (table) => ({
      update: (patch) => ({ eq: (c1, v1) => ({ eq: async (c2, v2) => { calls.updates.push({ table, patch, [c1]: v1, [c2]: v2 }); return { error: failUpdate ? { message: 'boom' } : null }; } }) }),
    }),
  };
  const fns = vm.runInNewContext(`${webhook}\n({ applyWebhookEvent, redactPii })`, {
    console: recordingConsole(logs), Set, Map, String, Array, Object, Promise, JSON, Date,
    tombstoneCandidateNames: async (_admin, _org, keys) => { calls.tombstoned.push(...keys); return keys.length; },
    storeCandidateNames: async (_admin, _org, entries) => { calls.stored.push(...entries); return { stored: entries.length, skipped: {} }; },
    recordNameAccess: async (_admin, _org, user, action, extra) => { calls.audits.push({ user, action, ...extra }); return 1; },
    normalizeName: (raw) => { const n = String(raw).replace(/\s+/g, ' ').trim(); return n && n.length <= 200 ? n : null; },
    ghCandidateId: (id) => `gh-app-${id}`,
    ghReqId: (id) => `gh-job-${id}`,
    loadStageMaps: async () => ({ stageMap: new Map(), stageNameMap: new Map() }),
    resolveCanonicalStage: () => 'SCREEN',
    classifyApplicationOutcome: () => ({ rawStatus: null, disposition: null }),
    ghResilientUpsert: async (_admin, table, rows) => { calls.upserts.push({ table, rows }); },
    writeStageEntryEvent: async () => {},
    upsertEvents: async () => {},
    ghEventRow: () => ({}),
    applyOfferFacts: async () => {},
  });
  return { ...fns, admin, calls, logs };
}

// Payload shapes from Greenhouse's webhook contract (docs.greenhouse.io/webhooks.html#candidate-events).
const GH_PERSON = { first_name: 'Zelda', last_name: 'Fixture-Private', company: 'Private Co', title: 'Captain', headline: CANARY, is_private: false, recruiter_user_id: 123 };

test('webhook: documented privacy events tombstone the person whether or not ingestion is on', async () => {
  const rt = webhookRuntime();
  await rt.applyWebhookEvent(rt.admin, ORG, 'candidate_anonymized', { candidate_id: 77, anonymized_fields: ['full_name'] }, false);
  await rt.applyWebhookEvent(rt.admin, ORG, 'delete_candidate', { person: { id: 78, ...GH_PERSON, deleted_application_ids: [1, 2] } }, true);
  assert.deepEqual(plain(rt.calls.tombstoned), ['gh:77', 'gh:78']);
  assert.deepEqual(plain(rt.calls.audits.map((a) => [a.action, a.reason, a.user])), [['anonymize', 'candidate_anonymized', null], ['anonymize', 'delete_candidate', null]]);
  assert.deepEqual(rt.calls.stored, []);
  assert.equal(rt.logs.join('\n').includes('Zelda'), false);
});

test('webhook: merge_candidate tombstones the merged person and moves its applications to the person kept', async () => {
  const rt = webhookRuntime();
  await rt.applyWebhookEvent(rt.admin, ORG, 'merge_candidate', { person: { id: 2, ...GH_PERSON, new_candidate_id: 1 } }, true);
  assert.deepEqual(plain(rt.calls.tombstoned), ['gh:2']);
  assert.deepEqual(plain(rt.calls.updates), [{ table: 'candidates', patch: { ats_candidate_id: '1' }, organization_id: ORG, ats_candidate_id: '2' }]);
  // A replay is harmless: the same tombstone and the same (now empty) move.
  await rt.applyWebhookEvent(rt.admin, ORG, 'merge_candidate', { person: { id: 2, new_candidate_id: 1 } }, true);
  assert.deepEqual(plain(rt.calls.tombstoned), ['gh:2', 'gh:2']);
});

test('webhook: a privacy event it cannot act on fails loudly instead of passing as processed', async () => {
  const rt = webhookRuntime();
  await assert.rejects(rt.applyWebhookEvent(rt.admin, ORG, 'delete_candidate', { person: {} }, true), /without a person id/);
  await assert.rejects(rt.applyWebhookEvent(rt.admin, ORG, 'merge_candidate', { person: { id: 2 } }, true), /without both person ids/);
  await assert.rejects(rt.applyWebhookEvent(rt.admin, ORG, 'candidate_anonymized', { candidate_id: 'Zelda Fixture' }, true), /without a person id/);
  assert.deepEqual(rt.calls.tombstoned, []);
  assert.equal(rt.logs.join('\n').includes('Zelda'), false);
});

test('webhook: a merge whose application move fails is not reported as done', async () => {
  const rt = webhookRuntime({ failUpdate: true });
  await assert.rejects(rt.applyWebhookEvent(rt.admin, ORG, 'merge_candidate', { person: { id: 2, new_candidate_id: 1 } }, true), /could not move applications/);
});

test('webhook: application events store the name only behind the switch, and unknown actions do nothing', async () => {
  const rt = webhookRuntime();
  const application = { id: 5, candidate_id: 77, candidate: { id: 77, first_name: 'Zelda', last_name: 'Fixture-Private' }, jobs: [{ id: 9 }], current_stage: { id: 1, name: 'Screen' } };
  await rt.applyWebhookEvent(rt.admin, ORG, 'candidate_stage_change', { application }, false);
  assert.deepEqual(rt.calls.stored, []);
  assert.equal(JSON.stringify(rt.calls.upserts).includes('Zelda'), false, 'the candidates row never carries the name');
  await rt.applyWebhookEvent(rt.admin, ORG, 'candidate_stage_change', { application }, true);
  assert.deepEqual(plain(rt.calls.stored), [{ personKey: 'gh:77', name: CANARY }]);
  await rt.applyWebhookEvent(rt.admin, ORG, 'something_else', { application }, true);
  assert.equal(rt.calls.stored.length, 1);
  assert.equal(rt.logs.join('\n').includes('Zelda'), false);
});

test('webhook: stored deliveries keep ids, statuses and times only; any other text is dropped', () => {
  const rt = webhookRuntime();
  const stored = plain(rt.redactPii({
    action: 'candidate_stage_change',
    payload: {
      application: {
        id: 5, status: 'active', applied_at: '2026-09-20T10:00:00Z', prospect: false,
        candidate: { id: 1, first_name: 'Zelda', last_name: 'Fixture', headline: CANARY, title: 'Engineer at Private Co', website_addresses: ['linkedin.com/in/zelda'], tags: ['referral by Zelda'], custom_fields: { note: 'Zelda' }, answers: [{ answer: 'Zelda' }] },
        current_stage: { id: 9, name: 'Zelda interview' },
        jobs: [{ id: 3, name: 'Zelda team' }],
        brand_new_field: { anything: CANARY },
        rejection_details: { note: 'Zelda' },
        credited_to: { id: 4, name: 'Zelda Recruiter' },
      },
      person: { id: 'Zelda Fixture', new_candidate_id: 88, headline: CANARY, deleted_application_ids: [1, 'Zelda'] },
    },
  }));
  const text = JSON.stringify(stored);
  for (const canary of ['Zelda', 'linkedin', 'Private Co', CANARY]) assert.equal(text.includes(canary), false, `${canary} survived`);
  assert.equal(stored.action, 'candidate_stage_change');
  assert.equal(stored.payload.application.id, 5);
  assert.equal(stored.payload.application.status, 'active');
  assert.equal(stored.payload.application.applied_at, '2026-09-20T10:00:00Z');
  assert.equal(stored.payload.application.candidate.id, 1);
  assert.equal(stored.payload.application.current_stage.id, 9);
  assert.deepEqual(stored.payload.application.jobs, [{ id: 3 }]);
  assert.equal(stored.payload.person.new_candidate_id, 88);
  assert.deepEqual(stored.payload.person.deleted_application_ids, [1]);
});
