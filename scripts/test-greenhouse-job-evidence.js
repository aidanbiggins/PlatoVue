const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { greenhouseJobEvidence, greenhouseJobEvidenceFingerprint } = require('../supabase/functions/_shared/greenhouseJobEvidence.ts');

test('missing source collections remain unknown rather than becoming empty collections', () => {
  for (const openings of [undefined, null, {}, 'unavailable']) {
    const result = greenhouseJobEvidence({ openings });
    assert.equal(result.openings, null);
    assert.equal(result.openings_observed, false);
    assert.equal(result.opening_ids, null);
    assert.equal(result.hiring_manager_ids, null);
  }
});

test('an explicitly empty source array carries evidence of zero records', () => {
  const result = greenhouseJobEvidence({ openings: [], hiring_team: { hiring_managers: [] } });
  assert.deepEqual(result.openings, []);
  assert.equal(result.openings_observed, true);
  assert.deepEqual(result.hiring_manager_ids, []);
});

test('all valid manager accounts are retained once; partial malformed teams are not certified', () => {
  assert.deepEqual(greenhouseJobEvidence({ hiring_team: { hiring_managers: [{ id: 1 }, { id: 2 }, { id: 1 }] } }).hiring_manager_ids, ['gh-hm-1', 'gh-hm-2']);
  for (const manager of [null, {}, { id: 0 }, { id: -1 }, { id: 1.5 }, { id: Number.MAX_SAFE_INTEGER + 1 }]) {
    assert.equal(greenhouseJobEvidence({ hiring_team: { hiring_managers: [{ id: 1 }, manager] } }).hiring_manager_ids, null);
  }
});

test('opening records retain required assignment evidence but not unrelated source fields', () => {
  const result = greenhouseJobEvidence({ openings: [{ id: 1, opening_id: 'JR-1', status: 'closed', application_id: 123, opened_at: '2026-09-01', close_reason: { name: 'Filled' }, candidate_name: 'Do not retain', private_field: 'secret' }] });
  assert.equal(result.openings[0].application_id, 123);
  assert.equal(result.openings[0].close_reason, 'Filled');
  assert.equal(JSON.stringify(result).includes('Do not retain'), false);
  assert.equal(JSON.stringify(result).includes('secret'), false);
});

test('malformed array entries remain unresolved records instead of disappearing from the count', () => {
  const result = greenhouseJobEvidence({ openings: [null, 'broken', { id: 1, status: 'open' }] });
  assert.equal(result.openings.length, 3);
  assert.equal(result.openings[0].id, null);
  assert.equal(result.openings[1].status, null);
});

test('malformed scalar fields cannot carry nested private data or imply an unassigned opening', () => {
  const privateValue = { name: 'Private candidate' };
  const result = greenhouseJobEvidence({ openings: [{ id: privateValue, opening_id: privateValue, status: 'open', application_id: privateValue, opened_at: privateValue, closed_at: privateValue, close_reason: { name: privateValue } }] });
  assert.equal(JSON.stringify(result).includes('Private candidate'), false);
  assert.equal(result.openings[0].status, null);
  assert.equal(result.openings[0].id, null);
});

test('numeric string identifiers survive without precision loss', () => {
  const result = greenhouseJobEvidence({ openings: [{ id: '12345678901234567890', status: 'closed', application_id: '12345678901234567891' }] });
  assert.equal(result.openings[0].id, '12345678901234567890');
  assert.equal(result.openings[0].application_id, '12345678901234567891');
});

test('opening assignments and secondary manager changes invalidate the visible evidence fingerprint', () => {
  const initial = greenhouseJobEvidence({ hiring_team: { hiring_managers: [{ id: 1 }] }, openings: [{ id: 1, status: 'open' }] });
  const assigned = greenhouseJobEvidence({ hiring_team: { hiring_managers: [{ id: 1 }] }, openings: [{ id: 1, status: 'open', application_id: 123 }] });
  const secondManager = { ...initial, hiring_manager_ids: ['gh-hm-1', 'gh-hm-2'] };
  assert.notEqual(greenhouseJobEvidenceFingerprint(initial), greenhouseJobEvidenceFingerprint(assigned));
  assert.notEqual(greenhouseJobEvidenceFingerprint(initial), greenhouseJobEvidenceFingerprint(secondManager));
  assert.notEqual(greenhouseJobEvidenceFingerprint(initial), greenhouseJobEvidenceFingerprint({ ...initial, openings: null, openings_observed: false }));
});

test('source ordering, timestamp formatting and unrelated metadata do not cause refresh churn', () => {
  const first = { hiring_manager_ids: ['gh-hm-2', 'gh-hm-1'], openings: [{ id: 1, status: 'open', opened_at: '2026-09-01T12:00:00Z' }, { id: 2, status: 'closed', application_id: 123 }] };
  const reordered = { hiring_manager_ids: ['gh-hm-1', 'gh-hm-2'], openings: [{ id: '2', status: 'closed', application_id: '123' }, { id: '1', status: 'open', opened_at: '2026-09-01T12:00:00+00:00' }], custom_fields: { ignored: true }, job_created_at: '2020-01-01' };
  assert.equal(greenhouseJobEvidenceFingerprint(first), greenhouseJobEvidenceFingerprint(reordered));
});

test('the actual sync change detector selects and compares opening and ownership evidence', async () => {
  const source = ts.createSourceFile('backfill.ts', fs.readFileSync(path.join(__dirname, '../supabase/functions/greenhouse-backfill/index.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
  const detector = source.statements.find(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === 'countMeaningfulJobChanges');
  const fields = source.statements.find(statement => ts.isVariableStatement(statement) && statement.declarationList.declarations.some(declaration => declaration.name.getText(source) === 'JOB_VISIBLE_FIELDS'));
  assert(detector && fields);
  const compiled = ts.transpileModule(`${fields.getText(source)}\n${detector.getText(source)}`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const countChanges = vm.runInNewContext(`${compiled}\ncountMeaningfulJobChanges`, { greenhouseJobEvidenceFingerprint, console: { log() {} } });
  const previous = { req_id: 'gh-job-1', openings_count: 1, raw_data: { openings: [{ id: 1, status: 'open' }], hiring_manager_ids: ['gh-hm-1'] } };
  let selectedFields;
  const admin = { from: table => {
    assert.equal(table, 'requisitions');
    return { select: fields => {
      selectedFields = fields;
      return { eq: (column, organization) => {
        assert.equal(column, 'organization_id');
        assert.equal(organization, 'test-org');
        return { in: async (column, ids) => {
          assert.equal(column, 'req_id');
          assert.equal(ids.join(','), previous.req_id);
          return { data: [previous], error: null };
        } };
      } };
    } };
  } };
  assert.equal(await countChanges(admin, 'test-org', [{ ...previous, raw_data: { ...previous.raw_data, openings: [{ id: 1, status: 'closed', application_id: 42 }] } }]), 1);
  assert.equal(await countChanges(admin, 'test-org', [{ ...previous, raw_data: { ...previous.raw_data, hiring_manager_ids: ['gh-hm-1', 'gh-hm-2'] } }]), 1);
  assert.equal(await countChanges(admin, 'test-org', [{ ...previous, raw_data: { ...previous.raw_data, custom_fields: { unrelated: 'change' } } }]), 0);
  assert(selectedFields.split(',').includes('raw_data'));
  assert(selectedFields.split(',').includes('openings_count'));
});
