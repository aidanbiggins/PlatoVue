// Runs supabase/tests/gh_removed_in_ats.sql against a disposable database on
// the local Postgres (same shape as test-team-goals-db.js). Proves migration
// 097 before it is applied: the presence sweep's pending list holds only old,
// unseen, unmarked Greenhouse applications of the org; marking and unmarking
// move synced_at; finish clears only marks the sweep saw and only its own
// seen ids; non-Greenhouse rows and other orgs are never touched; only the
// service role reaches the table and the functions; the open-req snapshot
// count leaves removed applications out; the migration reruns cleanly.
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');

const database = `proddash_gh_removed_in_ats_${process.pid}_${Date.now()}`;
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
  run('psql', [...connection, '--no-psqlrc', '--quiet', '--dbname', database, '--file', path.join(__dirname, '../supabase/tests/gh_removed_in_ats.sql')]);
  console.log('Removed-in-ATS DB tests passed: pending = old unseen unmarked Greenhouse applications only, marks move synced_at, finish clears only seen marks and its own sweep, other orgs and non-Greenhouse rows untouched, service role only, snapshot count excludes removed, migration reruns.');
} catch (error) {
  console.error(error.message.includes('createdb') || error.message.includes('ENOENT')
    ? 'A local Postgres with createdb on /tmp:5432 is required for the removed-in-ATS DB tests.'
    : error.message);
  process.exitCode = 1;
} finally {
  if (created) {
    try { run('dropdb', [...connection, database]); }
    catch (error) { console.error(`Could not remove disposable database ${database}: ${error.message}`); process.exitCode = 1; }
  }
}
