// Runs supabase/tests/forecast_track_records.sql against a disposable database on
// the local Postgres (same shape as test-weekly-digests-db.js).
// Proves migration 137 before it is applied: one organization is leased at a
// time and only when due, a failure keeps the last record, members read their
// own organization's record and nothing else, and the file reruns cleanly.
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');

const database = `platovue_forecast_track_${process.pid}_${Date.now()}`;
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
  run('psql', [...connection, '--no-psqlrc', '--quiet', '--dbname', database, '--file', path.join(__dirname, '../supabase/tests/forecast_track_records.sql')]);
  console.log('Forecast track DB tests passed: one due organization at a time, failures keep the last record, own-organization reads only, a quiet poster, and a clean rerun.');
} catch (error) {
  console.error(error.message.includes('createdb') || error.message.includes('ENOENT')
    ? 'A local Postgres with createdb on /tmp:5432 is required for the forecast track DB tests.'
    : error.message);
  process.exitCode = 1;
} finally {
  if (created) {
    try { run('dropdb', [...connection, database]); }
    catch (error) { console.error(`Could not remove disposable database ${database}: ${error.message}`); process.exitCode = 1; }
  }
}
