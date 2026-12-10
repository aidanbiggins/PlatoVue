const assert = require('node:assert/strict');
const { execFile, execFileSync } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs');
const path = require('node:path');

const args = ['-h', '/private/tmp', '-p', '55439', '-U', 'audit', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'];
const sql = statement => execFileSync('psql', [...args, '-c', statement], { encoding: 'utf8' }).trim();
const org = '00000000-0000-0000-0000-000000000001';
const first = '00000000-0000-0000-0000-000000000002';
const second = '00000000-0000-0000-0000-000000000003';
const share = '00000000-0000-0000-0000-900000093004';
assert.equal(sql('select current_user'), 'audit');
assert.equal(sql("select count(*) from information_schema.tables where table_schema='public'"), '0', 'use a fresh isolated audit database');
sql(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE organizations(id uuid PRIMARY KEY);
CREATE TABLE report_shares(id uuid PRIMARY KEY, organization_id uuid, payload jsonb, live_cache jsonb, live_cached_at timestamptz, revoked_at timestamptz, expires_at timestamptz);
CREATE TABLE events(organization_id uuid, event_at timestamptz, event_id text);
CREATE TABLE candidates(candidate_id text);
INSERT INTO organizations VALUES ('${org}');
INSERT INTO report_shares VALUES ('${share}', '${org}', '{}', null, null, null, now() + interval '1 day');`);
for (const migration of ['075_audit_event_cursor.sql', '076_live_share_refresh_lease.sql', '077_offer_bonus_currency.sql']) {
  sql(fs.readFileSync(path.join(__dirname, '../supabase/migrations', migration), 'utf8'));
}

async function main() {
  const run = promisify(execFile);
  const results = await Promise.all([first, second].map(owner => run('psql', [...args, '-c', `select claim_live_share_refresh('${org}', '${owner}')`])));
  assert.deepEqual(results.map(result => result.stdout.trim()).sort(), ['f', 't']);
  const winner = sql('select owner from live_share_refresh_lease');
  const loser = winner === first ? second : first;
  const finish = (owner, payload = '{}') => sql(`select finish_live_share_refresh('${org}', '${owner}', '${share}', '${payload}', '{"asOf":"2026-09-18T00:00:00Z"}')`);
  assert.equal(finish(loser), 'f');
  assert.equal(finish(winner, '{"changed":true}'), 'f');
  assert.equal(finish(winner), 't');
  sql(`UPDATE report_shares SET revoked_at = now()`);
  assert.equal(finish(winner), 'f');
  sql(`UPDATE report_shares SET revoked_at = null; UPDATE live_share_refresh_lease SET expires_at = now() - interval '1 second'`);
  assert.equal(finish(winner), 'f');
  assert.equal(sql(`select claim_live_share_refresh('${org}', '${loser}')`), 't');
  sql(`select release_live_share_refresh('${org}', '${winner}')`);
  assert.equal(sql('select owner from live_share_refresh_lease'), loser);
  assert.equal(sql("select has_function_privilege('anon', 'claim_live_share_refresh(uuid,uuid)', 'execute')"), 'f');
  assert.equal(sql("select has_function_privilege('authenticated', 'finish_live_share_refresh(uuid,uuid,uuid,jsonb,jsonb)', 'execute')"), 'f');
  assert.equal(sql("select has_function_privilege('service_role', 'claim_live_share_refresh(uuid,uuid)', 'execute')"), 't');
  console.log('PASS: all three migrations, simultaneous claims, fencing, revocation, changed scope, expiry, owner-safe release and RPC privileges');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
