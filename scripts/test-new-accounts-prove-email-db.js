// Runs supabase/tests/new_accounts_prove_their_email.sql against a disposable
// database on the local Postgres (same shape as test-invite-welcome-db.js).
// Proves migration 107 before it is applied: the sign-up hook lets in Google
// and invitees holding their own open invite, and nobody else by password or
// link; a Google sign-in linked onto a never-link-confirmed account clears its
// password and ends its sessions.
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');

const database = `proddash_prove_email_${process.pid}_${Date.now()}`;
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
  run('psql', [...connection, '--no-psqlrc', '--quiet', '--dbname', database, '--file', path.join(__dirname, '../supabase/tests/new_accounts_prove_their_email.sql')]);
  console.log('New-account DB tests passed: email sign-ups need their own open invite, Google and SSO pass, phone and anonymous do not, and a Google link ends a planted password and its sessions while link-confirmed accounts keep theirs.');
} catch (error) {
  console.error(error.message.includes('createdb') || error.message.includes('ENOENT')
    ? 'A local Postgres with createdb on /tmp:5432 is required for the new-account DB tests.'
    : error.message);
  process.exitCode = 1;
} finally {
  if (created) {
    try { run('dropdb', [...connection, database]); }
    catch (error) { console.error(`Could not remove disposable database ${database}: ${error.message}`); process.exitCode = 1; }
  }
}
