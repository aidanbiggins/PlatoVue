// scripts/first-run-check-cleanup.js: list by default, soft-delete only test orgs, never hard-delete.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cleanup = require('./first-run-check-cleanup');

const ORG = '11111111-2222-4333-8444-555555555555';
const row = (over = {}) => ({ id: ORG, name: 'first-run-check-20261221-0930', created_at: '2026-12-21T09:30:00Z', deleted_at: null, reqs: 40, ...over });

/** A fake Management API: records each statement, answers from a queue. */
function fakeApi(answers) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, auth: init.headers.Authorization, ...body });
    const next = answers.shift();
    if (next instanceof Error) return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => next };
  };
  return { calls, fetchImpl };
}

test('list is the default and only reads', async () => {
  const api = fakeApi([[row()]]);
  const text = await cleanup.run({ args: cleanup.parseArgs([]), ref: 'a'.repeat(20), token: 'tok', fetchImpl: api.fetchImpl });
  assert.equal(api.calls.length, 1);
  assert.equal(api.calls[0].read_only, true);
  assert.match(api.calls[0].query, /^select /);
  assert.match(text, /first-run-check-20261221-0930/);
  assert.match(text, /LIVE/);
  assert.match(text, /40 reqs/);
});

test('--soft-delete sets deleted_at on live test orgs only, then lists again', async () => {
  const api = fakeApi([[row()], [row({ deleted_at: '2026-12-21T10:00:00Z' })], [row({ deleted_at: '2026-12-21T10:00:00Z' })]]);
  const text = await cleanup.run({ args: cleanup.parseArgs(['--soft-delete']), ref: 'a'.repeat(20), token: 'tok', fetchImpl: api.fetchImpl });
  assert.equal(api.calls.length, 3);
  const write = api.calls[1];
  assert.equal(write.read_only, false);
  assert.match(write.query, /^update public\.organizations o\s+set deleted_at = now\(\)/);
  assert.match(write.query, /left\(o\.name, 16\) = 'first-run-check-'/);
  assert.match(write.query, /o\.deleted_at is null/);
  assert.match(text, /Soft-deleted 1 organization/);
});

test('no statement ever deletes rows', () => {
  for (const sql of [cleanup.listSql(), cleanup.softDeleteSql(null), cleanup.softDeleteSql(ORG)]) {
    assert.doesNotMatch(sql, /\bdelete\b|\btruncate\b|\bdrop\b/i);
    assert.match(sql, /left\(o\.name, 16\) = 'first-run-check-'/);
  }
  assert.equal('first-run-check-'.length, 16);
});

test('--org narrows the soft-delete to one uuid and must be a uuid', () => {
  assert.deepEqual(cleanup.parseArgs(['--soft-delete', '--org', ORG]), { softDelete: true, org: ORG });
  assert.match(cleanup.softDeleteSql(ORG), new RegExp(`o\\.id = '${ORG}'`));
  assert.throws(() => cleanup.parseArgs(['--soft-delete', '--org', "x' or true --"]), /uuid/);
  assert.throws(() => cleanup.parseArgs(['--org', ORG]), /goes with --soft-delete/);
  assert.throws(() => cleanup.softDeleteSql("x' or true --"), /uuid/);
});

test('unknown arguments are refused', () => {
  assert.throws(() => cleanup.parseArgs(['--hard-delete']), /unknown argument/);
});

test('a returned row that is not a test org stops the run', async () => {
  const api = fakeApi([[row({ name: 'A real company' })]]);
  await assert.rejects(
    cleanup.run({ args: cleanup.parseArgs(['--soft-delete']), ref: 'a'.repeat(20), token: 'tok', fetchImpl: api.fetchImpl }),
    /refusing/,
  );
  assert.equal(api.calls.length, 1, 'nothing is written after the refusal');
});

test('an API failure reports the status only, never the token', async () => {
  const api = fakeApi([new Error('boom')]);
  await assert.rejects(
    cleanup.run({ args: cleanup.parseArgs([]), ref: 'a'.repeat(20), token: 'secret-token-value', fetchImpl: api.fetchImpl }),
    err => /HTTP 500/.test(err.message) && !err.message.includes('secret-token-value'),
  );
});

test('the project ref comes from the env, the linked project, then the local creds file', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'frc-'));
  assert.throws(() => cleanup.projectRef({}, root), /no project ref/);
  fs.mkdirSync(path.join(root, 'e2e'));
  fs.writeFileSync(path.join(root, 'e2e/.first-run.local.json'), JSON.stringify({ supabaseUrl: `https://${'c'.repeat(20)}.supabase.co` }));
  assert.equal(cleanup.projectRef({}, root), 'c'.repeat(20));
  fs.mkdirSync(path.join(root, 'supabase/.temp'), { recursive: true });
  fs.writeFileSync(path.join(root, 'supabase/.temp/project-ref'), `${'b'.repeat(20)}\n`);
  assert.equal(cleanup.projectRef({}, root), 'b'.repeat(20));
  assert.equal(cleanup.projectRef({ SUPABASE_PROJECT_REF: 'a'.repeat(20) }, root), 'a'.repeat(20));
  fs.rmSync(root, { recursive: true, force: true });
});

test('an empty list says so', () => {
  assert.equal(cleanup.formatRows([]), 'No organizations named first-run-check-*.');
});
