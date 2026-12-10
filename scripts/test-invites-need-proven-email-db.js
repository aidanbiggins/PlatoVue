// Runs supabase/tests/invites_need_proven_email.sql against a disposable
// database on the local Postgres (same shape as test-invite-welcome-db.js).
// Proves migration 105 before it is applied: an invite and its token are
// listed only to a session that proved the address (OAuth or an emailed
// link), never to a password session; admins keep their list; anon reads
// nothing; the token-only accept_invite loses its grants.
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');

const database = `proddash_invite_proof_${process.pid}_${Date.now()}`;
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
  run('psql', [...connection, '--no-psqlrc', '--quiet', '--dbname', database, '--file', path.join(__dirname, '../supabase/tests/invites_need_proven_email.sql')]);
  console.log('Invite proof DB tests passed: Google and emailed-link sessions see their invite, password sessions see no token by list or row, admins keep their list, anon reads nothing, accept_invite(text) is closed, migration reruns.');
} catch (error) {
  console.error(error.message.includes('createdb') || error.message.includes('ENOENT')
    ? 'A local Postgres with createdb on /tmp:5432 is required for the invite proof DB tests.'
    : error.message);
  process.exitCode = 1;
} finally {
  if (created) {
    try { run('dropdb', [...connection, database]); }
    catch (error) { console.error(`Could not remove disposable database ${database}: ${error.message}`); process.exitCode = 1; }
  }
}
