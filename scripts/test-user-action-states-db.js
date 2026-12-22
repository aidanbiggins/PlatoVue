// Runs supabase/tests/user_action_states.sql against a disposable database on
// the local Postgres (same shape as test-new-accounts-prove-email-db.js).
// Proves migration 134 before it is applied: each member reads and writes only
// their own action states in organizations they belong to, a connection token
// cannot write, anon gets nothing, and nobody deletes.
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');

const database = `platovue_user_action_states_${process.pid}_${Date.now()}`;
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
  run('psql', [...connection, '--no-psqlrc', '--quiet', '--dbname', database, '--file', path.join(__dirname, '../supabase/tests/user_action_states.sql')]);
  console.log('User action states DB tests passed: a member reads and writes only their own rows in their own organizations, another member or organization cannot, a connection token cannot write, anon gets nothing, and Undo reopens the row.');
} catch (error) {
  console.error(error.message.includes('createdb') || error.message.includes('ENOENT')
    ? 'A local Postgres with createdb on /tmp:5432 is required for the user action states DB tests.'
    : error.message);
  process.exitCode = 1;
} finally {
  if (created) {
    try { run('dropdb', [...connection, database]); }
    catch (error) { console.error(`Could not remove disposable database ${database}: ${error.message}`); process.exitCode = 1; }
  }
}
