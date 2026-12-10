// Runs supabase/tests/gh_harvest_v3_credentials.sql against a disposable
// database on the local Postgres (same shape as test-gh-removed-in-ats-db.js).
// Proves migration 098 before it is applied: the v3 columns land with an empty
// v1/v3 switch, the switch takes only 'v1' / 'v3', the sub is numeric, members
// read the status columns but never the encrypted secret, only the service
// role writes, anon reads nothing, and the migration reruns cleanly.
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');

const database = `proddash_gh_v3_credentials_${process.pid}_${Date.now()}`;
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
  run('psql', [...connection, '--no-psqlrc', '--quiet', '--dbname', database, '--file', path.join(__dirname, '../supabase/tests/gh_harvest_v3_credentials.sql')]);
  console.log('Harvest v3 credential DB tests passed: columns and empty switch, switch takes v1/v3 only, numeric sub, members read status but never the secret, service role only writes, anon reads nothing, migration reruns.');
} catch (error) {
  console.error(error.message.includes('createdb') || error.message.includes('ENOENT')
    ? 'A local Postgres with createdb on /tmp:5432 is required for the Harvest v3 credential DB tests.'
    : error.message);
  process.exitCode = 1;
} finally {
  if (created) {
    try { run('dropdb', [...connection, database]); }
    catch (error) { console.error(`Could not remove disposable database ${database}: ${error.message}`); process.exitCode = 1; }
  }
}
