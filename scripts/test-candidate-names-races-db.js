// Races the name store and the read rate rule across two real connections on a
// disposable local Postgres (adversarial review 2026-09-23, CN2 and CN5). Loads
// the same fixture and migrations as supabase/tests/candidate_names.sql.
// Run with: node scripts/test-candidate-names-races-db.js
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { execFileSync, execFile } = require('node:child_process');

const root = path.join(__dirname, '..');
const database = `proddash_names_races_${process.pid}_${Date.now()}`;
const connection = ['--host=/tmp', '--port=5432', `--username=${os.userInfo().username}`];
const env = { ...process.env, PGHOST: '/tmp', PGPORT: '5432' };
for (const key of ['PGSERVICE', 'PGSERVICEFILE', 'PGHOSTADDR', 'PGDATABASE', 'PGOPTIONS']) delete env[key];
const psqlArgs = [...connection, '--no-psqlrc', '--quiet', '--tuples-only', '--no-align', '--dbname', database, '--set=ON_ERROR_STOP=1'];
const sql = (input) => execFileSync('psql', psqlArgs, { env, encoding: 'utf8', input }).trim();
const session = (query) => new Promise((resolve, reject) => {
  execFile('psql', [...psqlArgs, '--command', query], { env, encoding: 'utf8' }, (error, stdout) => (error ? reject(error) : resolve(stdout.trim())));
});

const ORG = '10000000-0000-0000-0000-000000000001';
const USER = '20000000-0000-0000-0000-000000000002';
const ingest = (key, delayBefore, delayAfter) => `BEGIN; SET LOCAL ROLE service_role; SELECT pg_sleep(${delayBefore});
  INSERT INTO public.candidate_names (organization_id, person_key, ciphertext, iv, key_version, name_hmac, anonymized_at)
    VALUES ('${ORG}', '${key}', 'bmV3', 'BBBBBBBBBBBBBBBB', 1, 'bmV3', NULL)
    ON CONFLICT (organization_id, person_key) DO UPDATE SET ciphertext = EXCLUDED.ciphertext, iv = EXCLUDED.iv, key_version = EXCLUDED.key_version, name_hmac = EXCLUDED.name_hmac, anonymized_at = NULL;
  SELECT pg_sleep(${delayAfter}); COMMIT;`;
const tombstone = (key, delayBefore) => `BEGIN; SET LOCAL ROLE service_role; SELECT pg_sleep(${delayBefore});
  INSERT INTO public.candidate_names (organization_id, person_key, anonymized_at)
    VALUES ('${ORG}', '${key}', now())
    ON CONFLICT (organization_id, person_key) DO UPDATE SET ciphertext = NULL, iv = NULL, key_version = NULL, name_hmac = NULL, anonymized_at = EXCLUDED.anonymized_at;
  COMMIT;`;
const isTombstone = (key) => sql(`SELECT anonymized_at IS NOT NULL AND ciphertext IS NULL FROM public.candidate_names WHERE person_key = '${key}';`) === 't';

let created = false;
async function main() {
  execFileSync('createdb', [...connection, database], { env });
  created = true;
  let fixture = fs.readFileSync(path.join(root, 'supabase/tests/candidate_names.sql'), 'utf8');
  fixture = fixture.slice(0, fixture.indexOf('-- The identity rule'));
  fixture = fixture.replace(/^BEGIN;$/m, '');
  fixture = fixture.replace(/\\ir (.+)/g, (_, relative) => `\\i ${path.resolve(root, 'supabase/tests', relative.trim())}`);
  sql(fixture);

  // CN5: two reads in flight after 119 cannot both pass the 120 rule.
  sql(`INSERT INTO public.candidate_name_access_log (organization_id, user_id, action) SELECT '${ORG}', '${USER}', 'read' FROM generate_series(1, 119);`);
  const read = `BEGIN; SELECT coalesce(public.record_candidate_name_access('${ORG}', '${USER}', 'read')::text, 'denied'); SELECT pg_sleep(1); COMMIT;`;
  const receipts = await Promise.all([session(read), session(read)]);
  assert.equal(Number(sql(`SELECT count(*) FROM public.candidate_name_access_log WHERE action = 'read';`)), 120, 'overlapping reads exceeded the limit');
  assert.equal(receipts.filter((r) => r.includes('denied')).length, 1, 'exactly one of the overlapping reads is refused');
  // another person is not held up by this person's bucket
  const other = sql(`SELECT public.record_candidate_name_access('${ORG}', '20000000-0000-0000-0000-000000000001', 'read') IS NOT NULL;`);
  assert.equal(other, 't');
  console.log('ok - overlapping reads at the limit: one accepted, one refused (120 total)');

  // CN2: an anonymize that commits while an ingest is in flight wins, in both orders and on a first insert.
  await Promise.all([session(ingest('gh:501', 0.6, 0)), session(tombstone('gh:501', 0))]);
  assert.ok(isTombstone('gh:501'), 'ingest that wrote after the anonymize resurrected the person');
  await Promise.all([session(ingest('gh:502', 0, 0.8)), session(tombstone('gh:502', 0.2))]);
  assert.ok(isTombstone('gh:502'), 'anonymize that waited on an in-flight ingest did not win');
  sql(`INSERT INTO public.candidate_names (organization_id, person_key, ciphertext, iv, key_version, name_hmac) VALUES ('${ORG}', 'gh:503', 'b2xk', 'AAAAAAAAAAAAAAAA', 1, 'b2xk');`);
  await Promise.all([session(ingest('gh:503', 0.6, 0)), session(tombstone('gh:503', 0))]);
  assert.ok(isTombstone('gh:503'), 'rotation-style rewrite after the anonymize resurrected the person');
  console.log('ok - a committed anonymize stays anonymized whichever write lands second');
}

main()
  .then(() => console.log('Candidate names race tests passed.'))
  .catch((error) => {
    console.error(error.message.includes('createdb') || error.code === 'ENOENT'
      ? 'A local Postgres with createdb on /tmp:5432 is required for the candidate names race tests.'
      : error.message);
    process.exitCode = 1;
  })
  .finally(() => {
    if (created) {
      try { execFileSync('dropdb', [...connection, database], { env }); }
      catch (error) { console.error(`Could not remove disposable database ${database}: ${error.message}`); process.exitCode = 1; }
    }
  });
