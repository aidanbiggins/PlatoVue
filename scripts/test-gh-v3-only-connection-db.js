// Runs supabase/tests/gh_v3_only_connection.sql against a disposable database
// on the local Postgres (same shape as test-gh-harvest-v3-credentials-db.js).
// Proves migration 103 before it is applied: existing rows are untouched, the
// service role can store a v3-only connection, every row keeps a usable
// credential (v1 key or the whole v3 pair), members read has_harvest_v1_key
// but no secret and insert nothing, the 086 names trigger still holds, and
// the migration reruns cleanly.
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');

const database = `proddash_gh_v3_only_${process.pid}_${Date.now()}`;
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
  run('psql', [...connection, '--no-psqlrc', '--quiet', '--dbname', database, '--file', path.join(__dirname, '../supabase/tests/gh_v3_only_connection.sql')]);
  console.log('Harvest v3-only connection DB tests passed: existing rows untouched, service role stores a v3-only row, every row keeps a credential, members read the v1 flag but no secret and insert nothing, names trigger holds, migration reruns.');
} catch (error) {
  console.error(error.message.includes('createdb') || error.message.includes('ENOENT')
    ? 'A local Postgres with createdb on /tmp:5432 is required for the Harvest v3-only connection DB tests.'
    : error.message);
  process.exitCode = 1;
} finally {
  if (created) {
    try { run('dropdb', [...connection, database]); }
    catch (error) { console.error(`Could not remove disposable database ${database}: ${error.message}`); process.exitCode = 1; }
  }
}
