// Runs supabase/tests/weekly_digests.sql against a disposable database on
// the local Postgres (same shape as test-user-action-states-db.js).
// Proves migration 136 before it is applied: the Monday email's switch is each
// member's own (another member, another organization, a connection token and
// anon cannot touch it), the ledger and the lease are closed to the client,
// the drafts readout is super-admin only and audited, the hourly posters are
// quiet without their vault secrets, and the file reruns cleanly.
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');

const database = `platovue_weekly_digests_${process.pid}_${Date.now()}`;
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
  run('psql', [...connection, '--no-psqlrc', '--quiet', '--dbname', database, '--file', path.join(__dirname, '../supabase/tests/weekly_digests.sql')]);
  console.log('Weekly digests DB tests passed: own-row switches, a closed ledger and lease, audited super-admin drafts, quiet posters, and a clean rerun.');
} catch (error) {
  console.error(error.message.includes('createdb') || error.message.includes('ENOENT')
    ? 'A local Postgres with createdb on /tmp:5432 is required for the weekly digests DB tests.'
    : error.message);
  process.exitCode = 1;
} finally {
  if (created) {
    try { run('dropdb', [...connection, database]); }
    catch (error) { console.error(`Could not remove disposable database ${database}: ${error.message}`); process.exitCode = 1; }
  }
}
