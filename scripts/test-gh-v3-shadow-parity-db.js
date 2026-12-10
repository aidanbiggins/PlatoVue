// Runs supabase/tests/gh_v3_shadow_parity.sql against a disposable database
// on the local Postgres (same shape as test-gh-harvest-v3-credentials-db.js).
// Proves migration 099 before it is applied: gh_sync_state.api_version takes
// v1/v3 only; every gh_shadow_* table copies its live table's columns,
// identity and CHECKs but not its triggers, keys on the persist code's upsert
// target, has RLS on and no policy, and only the service role touches it;
// gh_v3_parity finds missing / extra / mismatched rows inside the window,
// stays inside one org, returns at most 10 sample ids, and answers only the
// service role, org admins and a direct database session; the migration reruns.
// Migration 100: explained / excluded rows (service accounts, hiring-manager
// order, stale openings, offers v3 no longer lists, superseded live events,
// kept-earliest stage entries, rows the live sync wrote after the shadow
// started) leave only unexplained rows under missing / mismatch. Migration 101:
// openings subset rule, and the guarded fix touches only the listed, untouched rows.
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');

const database = `proddash_gh_v3_shadow_parity_${process.pid}_${Date.now()}`;
const connection = ['--host=/tmp', '--port=5432', `--username=${os.userInfo().username}`];
const environment = { ...process.env, PGHOST: '/tmp', PGPORT: '5432' };
for (const key of ['PGSERVICE', 'PGSERVICEFILE', 'PGHOSTADDR', 'PGDATABASE', 'PGOPTIONS']) delete environment[key];

function run(command, args) {
  const result = spawnSync(command, args, { env: environment, encoding: 'utf8' });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error || result.status !== 0) throw result.error || new Error(`${command} exited with ${result.status}`);
}

let created = false;
try {
  run('createdb', [...connection, database]);
  created = true;
  run('psql', [...connection, '--no-psqlrc', '--quiet', '--dbname', database, '--file', path.join(__dirname, '../supabase/tests/gh_v3_shadow_parity.sql')]);
  console.log('Harvest v3 shadow + parity DB tests passed: api_version check, shadow tables copy columns/identity/CHECKs not triggers, upsert keys, service role only, parity finds missing/extra/mismatched rows in the window, explained/excluded rows (100, 101), the guarded fix of the 92 re-filed rows (101), one org, <=10 samples, admin/service-role guard, migrations rerun.');
} catch (error) {
  console.error(error.message.includes('createdb') || error.message.includes('ENOENT')
    ? 'A local Postgres with createdb on /tmp:5432 is required for the Harvest v3 shadow + parity DB tests.'
    : error.message);
  process.exitCode = 1;
} finally {
  if (created) {
    try { run('dropdb', [...connection, database]); }
    catch (error) { console.error(`Could not remove disposable database ${database}: ${error.message}`); process.exitCode = 1; }
  }
}
