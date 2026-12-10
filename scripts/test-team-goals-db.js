// Runs supabase/tests/team_goals.sql against a disposable database on the
// local Postgres (same shape as test-invite-welcome-db.js). Proves migration
// 094 before it is applied: an outsider reads 0 rows, a member reads every
// revision, a member's save gets 42501, an admin's save gets revision + 1, a
// stale revision gets 40001, and anon has no access.
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');

const database = `proddash_team_goals_${process.pid}_${Date.now()}`;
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
  run('psql', [...connection, '--no-psqlrc', '--quiet', '--dbname', database, '--file', path.join(__dirname, '../supabase/tests/team_goals.sql')]);
  console.log('Team goals DB tests passed: an outsider reads 0 rows, a member reads every revision and gets 42501 on save, an admin save is revision + 1, a stale save is 40001, bad input is refused, clients cannot write the table, and anon has no access.');
} catch (error) {
  console.error(error.message.includes('createdb') || error.message.includes('ENOENT')
    ? 'A local Postgres with createdb on /tmp:5432 is required for the team goals DB tests.'
    : error.message);
  process.exitCode = 1;
} finally {
  if (created) {
    try { run('dropdb', [...connection, database]); }
    catch (error) { console.error(`Could not remove disposable database ${database}: ${error.message}`); process.exitCode = 1; }
  }
}
