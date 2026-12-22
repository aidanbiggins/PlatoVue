// Runs supabase/tests/example_data_flag.sql against a disposable database on
// the local Postgres (same shape as test-new-accounts-prove-email-db.js).
// Proves migration 133 before it is applied: an organization's admin (or a
// super admin) sets and clears the example-data flag, nobody else can (a
// member, another organization's admin, a connected app, anon);
// clear_org_data clears it and stays closed to the client; adoption_excluded
// answers each rule, and only the operator and definer readouts can call it.
// Also runs docs/adoption-metrics.sql and checks the week it counts.
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');

const database = `platovue_example_flag_${process.pid}_${Date.now()}`;
const connection = ['--host=/tmp', '--port=5432', `--username=${os.userInfo().username}`];
const environment = { ...process.env, PGHOST: '/tmp', PGPORT: '5432' };
for (const key of ['PGSERVICE', 'PGSERVICEFILE', 'PGHOSTADDR', 'PGDATABASE', 'PGOPTIONS']) delete environment[key];
// Where the docs readout's rows are written, then read back by the test.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'example-flag-'));
const wauOut = path.join(scratch, 'wau.csv');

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
  run('psql', [...connection, '--no-psqlrc', '--quiet', `--set=wau_out=${wauOut}`, '--dbname', database, '--file', path.join(__dirname, '../supabase/tests/example_data_flag.sql')]);
  console.log('Example-data flag DB tests passed: an organization admin or super admin sets and clears it, a member, another organization\'s admin, a connected app and anon cannot; clear_org_data clears it and stays closed to the client; adoption_excluded leaves out staff, test organizations, staff-made organizations and example data, and signed-in users cannot call it; the weekly-active-users readout counts on it.');
} catch (error) {
  console.error(error.message.includes('createdb') || error.message.includes('ENOENT')
    ? 'A local Postgres with createdb on /tmp:5432 is required for the example-data flag DB tests.'
    : error.message);
  process.exitCode = 1;
} finally {
  if (created) {
    try { run('dropdb', [...connection, database]); }
    catch (error) { console.error(`Could not remove disposable database ${database}: ${error.message}`); process.exitCode = 1; }
  }
  fs.rmSync(scratch, { recursive: true, force: true });
}
