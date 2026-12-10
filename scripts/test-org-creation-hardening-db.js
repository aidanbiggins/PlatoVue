// Runs supabase/tests/org_creation_hardening.sql against a disposable database
// on the local Postgres (same shape as test-invite-welcome-db.js). Proves
// migration 104 before it is applied: only a signed-in user creates an
// organization, only for themselves, at most 3 ever (deleted ones count),
// and anon can do neither.
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');

const database = `proddash_org_create_${process.pid}_${Date.now()}`;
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
  run('psql', [...connection, '--no-psqlrc', '--quiet', '--dbname', database, '--file', path.join(__dirname, '../supabase/tests/org_creation_hardening.sql')]);
  console.log('Organization creation DB tests passed: a signed-in user creates an organization for themselves (both forms), never for another user, at most 3 per account ever (a soft or hard delete, a moved creator or an organization made before 104 does not reset the count; super admins excepted), never by a direct insert, and anon can do neither.');
} catch (error) {
  console.error(error.message.includes('createdb') || error.message.includes('ENOENT')
    ? 'A local Postgres with createdb on /tmp:5432 is required for the organization creation DB tests.'
    : error.message);
  process.exitCode = 1;
} finally {
  if (created) {
    try { run('dropdb', [...connection, database]); }
    catch (error) { console.error(`Could not remove disposable database ${database}: ${error.message}`); process.exitCode = 1; }
  }
}
