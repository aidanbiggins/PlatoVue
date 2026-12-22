// Runs supabase/tests/first_visit_funnel.sql against a disposable database on
// the local Postgres (same shape as test-example-data-flag-db.js). Proves
// migration 135 before it is applied: only a super admin reads the funnel
// (an organization admin, a token with no user, a connected app and anon are
// refused) and each read is audited; test organizations, staff-made ones and
// organizations older than 90 days are left out while an example-data one is
// kept; staff events are not counted; a return counts calendar days in the
// organization's timezone; and only fixed codes leave the function.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const database = `platovue_first_visit_${process.pid}_${Date.now()}`;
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
let funnelSql = null;
try {
  run('createdb', [...connection, database]);
  created = true;
  // 135 also holds the gh_ready email part, which needs the onboarding email
  // tables; scripts/test-gh-ready-email-db.js proves it. Cut it out here.
  const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/135_first_visit_funnel.sql'), 'utf8');
  const begin = migration.indexOf('-- >>> gh_ready email: begin');
  const end = migration.indexOf('-- <<< gh_ready email: end');
  const funnelOnly = begin < 0 ? migration : migration.slice(0, begin) + migration.slice(end + '-- <<< gh_ready email: end'.length);
  funnelSql = path.join(os.tmpdir(), `${database}.sql`);
  fs.writeFileSync(funnelSql, funnelOnly);
  run('psql', [...connection, '--no-psqlrc', '--quiet', '--dbname', database, '-v', `funnel_sql=${funnelSql}`, '--file', path.join(__dirname, '../supabase/tests/first_visit_funnel.sql')]);
  console.log('First-visit funnel DB tests passed: only a super admin reads it and each read is audited (an organization admin, a token with no user, a connected app and anon are refused); test, staff-made and older-than-90-day organizations are left out, an example-data one is kept; staff events are not counted; a return counts calendar days in the organization\'s timezone; only fixed codes leave the function.');
} catch (error) {
  console.error(error.message.includes('createdb') || error.message.includes('ENOENT')
    ? 'A local Postgres with createdb on /tmp:5432 is required for the first-visit funnel DB tests.'
    : error.message);
  process.exitCode = 1;
} finally {
  if (funnelSql) { try { fs.unlinkSync(funnelSql); } catch { /* already gone */ } }
  if (created) {
    try { run('dropdb', [...connection, database]); }
    catch (error) { console.error(`Could not remove disposable database ${database}: ${error.message}`); process.exitCode = 1; }
  }
}
