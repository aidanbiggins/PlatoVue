const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = ts.createSourceFile('backfill.ts', fs.readFileSync(path.join(__dirname, '../supabase/functions/greenhouse-backfill/index.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
const persist = source.statements.find(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === 'persistOffers');
assert(persist);
const helperNames = ['customKeyFor', 'offerText', 'offerNumber', 'yesNo', 'customFieldMoney', 'moneyFromRule', 'normKey', 'customFieldValue', 'offerExpiry'];
const helpers = source.statements.filter(statement => ts.isFunctionDeclaration(statement) && helperNames.includes(statement.name?.text));
const constantNames = ['OFFER_TERM_DEFAULT_KEYS', 'OFFER_EXPIRY_KEYS'];
const defaults = source.statements.filter(statement => ts.isVariableStatement(statement) && statement.declarationList.declarations.some(declaration => constantNames.includes(declaration.name.getText(source))));
const compiled = ts.transpileModule([...helpers, ...defaults, persist].map(statement => statement.getText(source)).join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;

async function run(rows, fieldMapping = {}) {
  const writes = new Map();
  const persistOffers = vm.runInNewContext(`${compiled}\npersistOffers`, {
    console,
    offerWasDeclined: () => false,
    eventRow: (organizationId, candidateId, reqId, eventType, fromStage, toStage, at) => ({ event_type: eventType, candidate_id: candidateId, req_id: reqId, event_at: at }),
    resilientUpsert: async (admin, table, values) => writes.set(table, JSON.parse(JSON.stringify(values))),
  });
  const admin = { from: () => ({ select: () => ({ eq: () => ({ in: async () => ({ data: [{ candidate_id: 'gh-app-1', req_id: 'gh-job-1', disposition: 'Hired' }], error: null }) }) }) }) };
  await persistOffers(admin, 'test-org', { rows }, fieldMapping);
  return writes;
}

test('accepted offers retain explicit start dates without claiming actual starts', async () => {
  const writes = await run([{ application_id: 1, status: 'accepted', sent_at: '2026-09-01', resolved_at: '2026-09-10', start_date: '2026-10-01', candidate_name: 'Never persist this name' }]);
  const acceptance = writes.get('events').find(event => event.event_type === 'OFFER_ACCEPTED');
  assert.deepEqual(acceptance.metadata, { planned_start_at: '2026-10-01', start_date_source: 'greenhouse_offer', actual_start_verified: false });
  assert.equal(JSON.stringify([...writes]).includes('Never persist'), false);
});

test('bonus currency comes from the bonus field, never the salary field', async () => {
  const writes = await run([{ application_id: 1, status: 'accepted', sent_at: '2026-09-01', resolved_at: '2026-09-10',
    custom_fields: { salary: { value: 120000, unit: 'USD' }, bonus: { value: 1000, unit: 'EUR' } },
  }], { offer_salary: { source: 'custom:salary' }, offer_sign_on_bonus_amount: { source: 'custom:bonus' } });
  const candidate = writes.get('candidates')[0];
  assert.equal(candidate.offer_sign_on_bonus_amount, 1000);
  assert.equal(candidate.offer_sign_on_bonus_currency, 'EUR');
});

test('legacy numeric bonuses stay currency unknown', async () => {
  const writes = await run([{ application_id: 1, status: 'accepted', sent_at: '2026-09-01', resolved_at: '2026-09-10', custom_fields: { sign_on_bonus_amount: 1000 } }]);
  assert.equal(writes.get('candidates')[0].offer_sign_on_bonus_currency, null);
});

test('an acceptance-time hired_at fallback never becomes a planned start date', async () => {
  const writes = await run([{ application_id: 1, status: 'accepted', resolved_at: '2026-09-10' }]);
  assert.equal(writes.get('candidates')[0].hired_at, '2026-09-10');
  assert.equal(writes.get('candidates')[0].planned_start_at, null);
  assert.equal(writes.get('events')[0].metadata.planned_start_at, null);
});

test('the accepted offer is the hire event: hired_at is the acceptance even when a start date exists', async () => {
  const writes = await run([{ application_id: 1, status: 'accepted', sent_at: '2026-09-01', resolved_at: '2026-09-10', start_date: '2026-10-01' }]);
  const candidate = writes.get('candidates')[0];
  assert.equal(candidate.hired_at, '2026-09-10');
  assert.equal(candidate.planned_start_at, '2026-10-01');
});

test('the latest acceptance in a page keeps its own start date regardless of row order', async () => {
  const newer = { application_id: 1, status: 'accepted', resolved_at: '2026-09-10', start_date: '2026-10-01' };
  const older = { ...newer, resolved_at: '2026-09-01', start_date: '2026-09-15' };
  for (const rows of [[newer, older], [older, newer]]) {
    const writes = await run(rows);
    const acceptance = writes.get('events').find(event => event.event_type === 'OFFER_ACCEPTED');
    assert.equal(acceptance.metadata.planned_start_at, '2026-10-01');
    assert.equal(acceptance.event_at, '2026-09-10');
  }
});
