// Runs supabase/tests/close_anon_write_paths.sql against a disposable database
// on the local Postgres (same shape as test-invite-welcome-db.js). Proves
// migration 106 before it is applied: the anon key writes no snapshot rows and
// runs no whole-database refresh, an outsider writes nothing into another
// organization, and members keep their own organization's rows.
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');

const database = `proddash_close_anon_${process.pid}_${Date.now()}`;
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
  run('psql', [...connection, '--no-psqlrc', '--quiet', '--dbname', database, '--file', path.join(__dirname, '../supabase/tests/close_anon_write_paths.sql')]);
  console.log('Anon write path DB tests passed: anon and outsiders write no snapshot rows into another organization, no one but the cron owner and service role runs the nightly refreshes, and members keep their own rows.');
} catch (error) {
  console.error(error.message.includes('createdb') || error.message.includes('ENOENT')
    ? 'A local Postgres with createdb on /tmp:5432 is required for the anon write path DB tests.'
    : error.message);
  process.exitCode = 1;
} finally {
  if (created) {
    try { run('dropdb', [...connection, database]); }
    catch (error) { console.error(`Could not remove disposable database ${database}: ${error.message}`); process.exitCode = 1; }
  }
}
