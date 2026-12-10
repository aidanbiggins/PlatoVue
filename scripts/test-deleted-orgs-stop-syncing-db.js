// Runs supabase/tests/deleted_orgs_stop_syncing.sql against a disposable database
// on the local Postgres (same shape as test-invite-welcome-db.js). Proves
// migration 108 before it is applied: the Greenhouse and Juicebox schedulers
// call only live organizations, and only pg_cron runs them.
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');

const database = `proddash_deleted_orgs_${process.pid}_${Date.now()}`;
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
  run('psql', [...connection, '--no-psqlrc', '--quiet', '--dbname', database, '--file', path.join(__dirname, '../supabase/tests/deleted_orgs_stop_syncing.sql')]);
  console.log('Deleted organization sync DB tests passed: the Greenhouse and Juicebox schedulers skip a deleted organization (and pick it up again once restored), and no API role can start them.');
} catch (error) {
  console.error(error.message.includes('createdb') || error.message.includes('ENOENT')
    ? 'A local Postgres with createdb on /tmp:5432 is required for the deleted organization sync DB tests.'
    : error.message);
  process.exitCode = 1;
} finally {
  if (created) {
    try { run('dropdb', [...connection, database]); }
    catch (error) { console.error(`Could not remove disposable database ${database}: ${error.message}`); process.exitCode = 1; }
  }
}
