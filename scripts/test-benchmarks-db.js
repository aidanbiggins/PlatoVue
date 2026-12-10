// Proves migration 111 (cross-company benchmarks) on a disposable database on the
// local Postgres: RLS on the snapshots, the anonymity floor in benchmark_cohort,
// the audited super-admin comparison, the opt-in switch, the job lease and null
// propagation. Same shape as test-candidate-names-races-db.js: scratch database,
// prerequisite stubs, the migration applied as written, users impersonated with
// request.jwt.claims, node:test assertions.
// Run with: node scripts/test-benchmarks-db.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const root = path.join(__dirname, '..');
const database = `proddash_benchmarks_${process.pid}_${Date.now()}`;
const connection = ['--host=/tmp', '--port=5432', `--username=${os.userInfo().username}`];
const env = { ...process.env, PGHOST: '/tmp', PGPORT: '5432' };
for (const key of ['PGSERVICE', 'PGSERVICEFILE', 'PGHOSTADDR', 'PGDATABASE', 'PGOPTIONS']) delete env[key];
const psqlArgs = [...connection, '--no-psqlrc', '--quiet', '--tuples-only', '--no-align', '--dbname', database, '--set=ON_ERROR_STOP=1'];

// Run SQL, optionally as an API role with a user's JWT claims. Returns trimmed stdout.
function sql(input, { role, user } = {}) {
  const prefix = role
    ? `SET ROLE ${role}; SELECT set_config('request.jwt.claims', ${user ? `'{"sub":"${user}","role":"${role}"}'` : `''`}, false) \\g /dev/null\n`
    : '';
  return execFileSync('psql', psqlArgs, { env, encoding: 'utf8', input: prefix + input, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}
function fails(input, opts, pattern) {
  assert.throws(() => sql(input, opts), (error) => {
    assert.match(String(error.stderr || error.message), pattern);
    return true;
  });
}

const ORG_A = '10000000-0000-0000-0000-00000000000a';
const ORG_B = '10000000-0000-0000-0000-00000000000b';
const ADMIN_A = '20000000-0000-0000-0000-00000000000a';
const MEMBER_A = '20000000-0000-0000-0000-00000000000c';
const ADMIN_B = '20000000-0000-0000-0000-00000000000b';
const SUPER = '20000000-0000-0000-0000-0000000000f0';
const OUTSIDER = '20000000-0000-0000-0000-0000000000f9';
const as = (user) => ({ role: 'authenticated', user });
const orgId = (n) => `30000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const METRIC = 'ttf_days';
const PERIOD = 'trailing_90d';

// Linear-interpolation percentile, the semantics of percentile_cont.
function percentileCont(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = p * (sorted.length - 1);
  const lo = Math.floor(index);
  const hi = Math.ceil(index);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (index - lo);
}

// Fresh organizations and people for each test; the snapshot tables start empty.
function resetFixture() {
  sql(`
    TRUNCATE public.benchmark_snapshots, public.benchmark_audit, public.benchmark_runs;
    DELETE FROM public.organization_members;
    DELETE FROM public.super_admins;
    DELETE FROM public.organizations;
    INSERT INTO public.organizations (id, name) VALUES ('${ORG_A}', 'Org A'), ('${ORG_B}', 'Org B');
    INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
      ('${ORG_A}', '${ADMIN_A}', 'admin'), ('${ORG_A}', '${MEMBER_A}', 'member'), ('${ORG_B}', '${ADMIN_B}', 'admin');
    INSERT INTO public.super_admins VALUES ('${SUPER}');
  `);
}
// Cohort organizations: one per entry, opted in, with a latest row of value/sample.
function seedCohort(entries) {
  sql(entries.map(([value, sample], i) => `
    INSERT INTO public.organizations (id, name, benchmarks_opt_in) VALUES ('${orgId(i + 1)}', 'Cohort ${i + 1}', true);
    INSERT INTO public.benchmark_snapshots (organization_id, metric_key, period, value, sample_size)
      VALUES ('${orgId(i + 1)}', '${METRIC}', '${PERIOD}', ${value}, ${sample});`).join('\n'));
}
const cohort = (user = ADMIN_A) => JSON.parse(sql(`SELECT public.benchmark_cohort('${METRIC}', '${PERIOD}');`, as(user)));

let created = false;
before(() => {
  execFileSync('createdb', [...connection, database], { env });
  created = true;
  sql(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
    END $$;
    -- Supabase's auth.uid(): the sub claim of request.jwt.claims.
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid;
    $$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

    -- Production shapes (001 and 4x), reduced to the columns 111 reads.
    CREATE TABLE public.organizations (id uuid PRIMARY KEY, name text NOT NULL, deleted_at timestamptz);
    CREATE TABLE public.organization_members (
      id uuid DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, user_id uuid NOT NULL,
      role text NOT NULL CHECK (role IN ('admin','member')), UNIQUE (organization_id, user_id));
    CREATE TABLE public.super_admins (user_id uuid PRIMARY KEY);
    CREATE FUNCTION public.user_org_ids() RETURNS SETOF uuid LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
      SELECT organization_id FROM public.organization_members WHERE user_id = auth.uid();
    $$;
    CREATE FUNCTION public.is_org_admin(org_id uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
      SELECT EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = auth.uid() AND organization_id = org_id AND role = 'admin');
    $$;
    CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
      SELECT EXISTS (SELECT 1 FROM public.super_admins WHERE user_id = auth.uid());
    $$;

    -- Stand-ins for Vault, pg_net and pg_cron (111's schedule section calls them).
    CREATE SCHEMA vault;
    CREATE TABLE vault.decrypted_secrets (name text PRIMARY KEY, decrypted_secret text);
    CREATE SCHEMA net;
    CREATE FUNCTION net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;
    CREATE SCHEMA cron;
    CREATE TABLE cron.job (jobid bigserial PRIMARY KEY, jobname text, schedule text, command text);
    CREATE FUNCTION cron.schedule(job_name text, schedule text, command text) RETURNS bigint LANGUAGE sql AS $$
      INSERT INTO cron.job (jobname, schedule, command) VALUES (job_name, schedule, command) RETURNING jobid $$;
    CREATE FUNCTION cron.unschedule(job_id bigint) RETURNS boolean LANGUAGE sql AS $$ DELETE FROM cron.job WHERE jobid = job_id RETURNING true $$;
  `);
  // Apply 111 as written, twice: it must be idempotent.
  const migration = fs.readFileSync(path.join(root, 'supabase/migrations/111_benchmarks.sql'), 'utf8');
  sql(migration);
  sql(migration);
  sql(`GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role; GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;`);
});
after(() => {
  if (created) execFileSync('dropdb', [...connection, database], { env });
});

test('migration 111 applies twice and schedules its two cron jobs once', () => {
  assert.equal(sql(`SELECT count(*) FROM cron.job WHERE jobname LIKE 'benchmark-snapshot-%';`), '2');
});

// 1. RLS ---------------------------------------------------------------------
test('RLS: a member reads only their organization, an outsider none, a super admin all', () => {
  resetFixture();
  sql(`INSERT INTO public.benchmark_snapshots (organization_id, metric_key, period, value, sample_size) VALUES
    ('${ORG_A}', '${METRIC}', '${PERIOD}', 10, 5), ('${ORG_A}', 'offer_accept_rate', '${PERIOD}', 0.5, 8), ('${ORG_B}', '${METRIC}', '${PERIOD}', 20, 9);`);
  const count = (user) => Number(sql(`SELECT count(*) FROM public.benchmark_snapshots;`, as(user)));
  assert.equal(count(MEMBER_A), 2, 'member sees own organization only');
  assert.equal(sql(`SELECT count(*) FROM public.benchmark_snapshots WHERE organization_id = '${ORG_B}';`, as(MEMBER_A)), '0');
  assert.equal(count(ADMIN_B), 1);
  assert.equal(count(OUTSIDER), 0, 'outsider reads nothing');
  assert.equal(count(SUPER), 3, 'super admin reads every row');
  assert.equal(sql(`SELECT count(*) FROM public.benchmark_snapshots;`, { role: 'service_role' }), '3');
  fails(`SELECT count(*) FROM public.benchmark_snapshots;`, { role: 'anon' }, /permission denied/);
});

test('RLS: no API role can insert, update or delete a snapshot; the service role can', () => {
  resetFixture();
  sql(`INSERT INTO public.benchmark_snapshots (organization_id, metric_key, period, value, sample_size) VALUES ('${ORG_A}', '${METRIC}', '${PERIOD}', 10, 5);`);
  for (const [label, opts] of [['authenticated member', as(MEMBER_A)], ['authenticated admin', as(ADMIN_A)], ['authenticated super admin', as(SUPER)], ['anon', { role: 'anon' }]]) {
    fails(`INSERT INTO public.benchmark_snapshots (organization_id, metric_key, period, value, sample_size) VALUES ('${ORG_A}', 'offer_accept_rate', '${PERIOD}', 1, 1);`, opts, /permission denied/);
    fails(`UPDATE public.benchmark_snapshots SET value = 999;`, opts, /permission denied/);
    fails(`DELETE FROM public.benchmark_snapshots;`, opts, /permission denied/);
    assert.ok(label);
  }
  assert.equal(sql(`SELECT value FROM public.benchmark_snapshots;`, { role: 'service_role' }), '10');
  sql(`UPDATE public.benchmark_snapshots SET value = 11;`, { role: 'service_role' });
  sql(`INSERT INTO public.benchmark_snapshots (organization_id, metric_key, period, value, sample_size) VALUES ('${ORG_A}', 'offer_accept_rate', '${PERIOD}', 0.3, 4);`, { role: 'service_role' });
  sql(`DELETE FROM public.benchmark_snapshots WHERE metric_key = 'offer_accept_rate';`, { role: 'service_role' });
  assert.equal(sql(`SELECT count(*) FROM public.benchmark_snapshots;`, { role: 'service_role' }), '1');
});

// 2. benchmark_cohort --------------------------------------------------------
test('cohort: 4 opted-in organizations are suppressed as too_few_organizations', () => {
  resetFixture();
  seedCohort([[10, 10], [20, 10], [30, 10], [40, 10]]);
  const result = cohort();
  assert.equal(result.suppressed, true);
  assert.equal(result.reason, 'too_few_organizations');
  assert.equal(result.organizations, 4);
  assert.equal(result.median, null);
  assert.equal(result.p25, null);
  assert.equal(result.p75, null);
});

test('cohort: 5 organizations with one holding 60% of the sample are suppressed as one_organization_dominates', () => {
  resetFixture();
  seedCohort([[10, 60], [20, 10], [30, 10], [40, 10], [50, 10]]);
  const result = cohort();
  assert.equal(result.suppressed, true);
  assert.equal(result.reason, 'one_organization_dominates');
  assert.equal(result.organizations, 5);
  assert.equal(result.median, null);
});

test('cohort: exactly half the sample is not dominating (the floor is "more than half")', () => {
  resetFixture();
  seedCohort([[10, 40], [20, 10], [30, 10], [40, 10], [50, 10]]);
  assert.equal(cohort().suppressed, false);
});

test('cohort: 5 balanced organizations give the percentile_cont median, p25 and p75', () => {
  resetFixture();
  const values = [10, 12, 20, 31, 50];
  seedCohort(values.map((v) => [v, 10]));
  const result = cohort();
  assert.equal(result.suppressed, false);
  assert.equal(result.reason, null);
  assert.equal(result.organizations, 5);
  assert.equal(Number(result.median), percentileCont(values, 0.5));
  assert.equal(Number(result.p25), percentileCont(values, 0.25));
  assert.equal(Number(result.p75), percentileCont(values, 0.75));
  assert.ok(result.as_of);
  assert.equal(result.metric_key, METRIC);
  assert.equal(result.period, PERIOD);
  assert.equal(JSON.stringify(result).includes('Cohort'), false, 'the answer never names an organization');
});

test('cohort: interpolates between values (6 organizations)', () => {
  resetFixture();
  const values = [10, 20, 30, 40, 50, 60];
  seedCohort(values.map((v) => [v, 10]));
  const result = cohort();
  assert.equal(Number(result.median), 35);
  assert.equal(Number(result.p25), percentileCont(values, 0.25));
  assert.equal(Number(result.p75), percentileCont(values, 0.75));
});

test('cohort: an opted-out organization and a deleted organization are excluded', () => {
  resetFixture();
  seedCohort([[10, 10], [20, 10], [30, 10], [40, 10], [50, 10]]);
  assert.equal(cohort().organizations, 5);
  sql(`UPDATE public.organizations SET benchmarks_opt_in = false WHERE id = '${orgId(1)}';`);
  let result = cohort();
  assert.equal(result.organizations, 4);
  assert.equal(result.reason, 'too_few_organizations');
  sql(`UPDATE public.organizations SET benchmarks_opt_in = true WHERE id = '${orgId(1)}'; UPDATE public.organizations SET deleted_at = now() WHERE id = '${orgId(2)}';`);
  result = cohort();
  assert.equal(result.organizations, 4);
  assert.equal(result.reason, 'too_few_organizations');
  // organizations that never opted in (the default) do not count either
  sql(`INSERT INTO public.benchmark_snapshots (organization_id, metric_key, period, value, sample_size) VALUES ('${ORG_A}', '${METRIC}', '${PERIOD}', 5, 10), ('${ORG_B}', '${METRIC}', '${PERIOD}', 6, 10);`);
  assert.equal(cohort().organizations, 4);
});

test('cohort: only the latest row per organization counts', () => {
  resetFixture();
  seedCohort([[10, 10], [20, 10], [30, 10], [40, 10], [50, 10]]);
  sql(`INSERT INTO public.benchmark_snapshots (organization_id, metric_key, period, value, sample_size, computed_on)
       SELECT organization_id, metric_key, period, 100000, 10, current_date - 3 FROM public.benchmark_snapshots;`);
  assert.equal(Number(sql(`SELECT count(*) FROM public.benchmark_snapshots;`, { role: 'service_role' })), 10);
  const result = cohort();
  assert.equal(result.organizations, 5, 'an organization counts once however many days it has');
  assert.equal(Number(result.median), 30);
  assert.equal(Number(result.p75), 40);
});

test('cohort: a null-value row does not count, even when it is the newest', () => {
  resetFixture();
  seedCohort([[10, 10], [20, 10], [30, 10], [40, 10], [50, 10]]);
  // the newest row of org 1 is NULL (sample too small today): it has no value to contribute
  sql(`UPDATE public.benchmark_snapshots SET value = NULL, sample_size = 0 WHERE organization_id = '${orgId(1)}';`, { role: 'service_role' });
  const result = cohort();
  assert.equal(result.organizations, 4);
  assert.equal(result.reason, 'too_few_organizations');
});

test('cohort: other metrics and periods are not mixed in', () => {
  resetFixture();
  seedCohort([[10, 10], [20, 10], [30, 10], [40, 10], [50, 10]]);
  sql(`INSERT INTO public.benchmark_snapshots (organization_id, metric_key, period, value, sample_size) SELECT organization_id, 'offer_accept_rate', period, 0.9, 10 FROM public.benchmark_snapshots;
       INSERT INTO public.benchmark_snapshots (organization_id, metric_key, period, value, sample_size) SELECT organization_id, metric_key, 'trailing_365d', 999, 10 FROM public.benchmark_snapshots WHERE metric_key = '${METRIC}';`, { role: 'service_role' });
  assert.equal(Number(cohort().median), 30);
});

test('cohort: refuses an anonymous caller', () => {
  resetFixture();
  seedCohort([[10, 10], [20, 10], [30, 10], [40, 10], [50, 10]]);
  fails(`SELECT public.benchmark_cohort('${METRIC}', '${PERIOD}');`, { role: 'anon' }, /permission denied for function benchmark_cohort/);
  fails(`SELECT public.benchmark_cohort('${METRIC}', '${PERIOD}');`, { role: 'authenticated' }, /Sign in required/);
});

// 3. benchmark_internal_rows --------------------------------------------------
test('internal rows: refuses anyone who is not a super admin', () => {
  resetFixture();
  for (const user of [ADMIN_A, MEMBER_A, OUTSIDER]) {
    fails(`SELECT * FROM public.benchmark_internal_rows();`, as(user), /Only super admins can compare organizations/);
  }
  fails(`SELECT * FROM public.benchmark_internal_rows();`, { role: 'anon' }, /permission denied/);
  assert.equal(sql(`SELECT count(*) FROM public.benchmark_audit;`), '0', 'a refusal writes no audit row');
});

test('internal rows: latest row per org/metric/period, live orgs, opt-in ignored, one audit row naming the organizations', () => {
  resetFixture();
  const DELETED = orgId(99);
  sql(`
    INSERT INTO public.organizations (id, name, deleted_at) VALUES ('${DELETED}', 'Gone Inc', now());
    INSERT INTO public.benchmark_snapshots (organization_id, metric_key, period, value, sample_size, computed_on) VALUES
      ('${ORG_A}', '${METRIC}', '${PERIOD}', 111, 5, current_date - 2),
      ('${ORG_A}', '${METRIC}', '${PERIOD}', 12, 6, current_date),
      ('${ORG_A}', 'offer_accept_rate', '${PERIOD}', 0.5, 7, current_date),
      ('${ORG_B}', '${METRIC}', '${PERIOD}', 20, 9, current_date),
      ('${DELETED}', '${METRIC}', '${PERIOD}', 77, 9, current_date);`);
  const rows = JSON.parse(sql(`SELECT coalesce(json_agg(r ORDER BY r.organization_name, r.metric_key), '[]') FROM public.benchmark_internal_rows() r;`, as(SUPER)));
  assert.equal(rows.length, 3, 'two metrics for A, one for B, none for the deleted organization');
  const a = rows.find((r) => r.organization_id === ORG_A && r.metric_key === METRIC);
  assert.equal(Number(a.value), 12, 'the latest day, not the older wild value');
  assert.equal(a.organization_name, 'Org A');
  assert.equal(a.sample_size, 6);
  assert.ok(rows.every((r) => r.organization_id !== DELETED));
  assert.ok(rows.every((r) => r.organization_name), 'rows carry organization names');
  // opt-in is off for both and they are still shown
  assert.equal(sql(`SELECT count(*) FROM public.organizations WHERE benchmarks_opt_in;`), '0');

  const audit = JSON.parse(sql(`SELECT json_agg(a) FROM public.benchmark_audit a;`));
  assert.equal(audit.length, 1);
  assert.equal(audit[0].action, 'view_internal');
  assert.equal(audit[0].user_id, SUPER);
  assert.deepEqual([...audit[0].details.organization_ids].sort(), [ORG_A, ORG_B].sort());
  assert.ok(!audit[0].details.organization_ids.includes(DELETED), 'a deleted organization is not named');
  // a second view is a second audit row
  sql(`SELECT count(*) FROM public.benchmark_internal_rows();`, as(SUPER));
  assert.equal(sql(`SELECT count(*) FROM public.benchmark_audit;`), '2');
});

// 4. set_benchmarks_opt_in ---------------------------------------------------
test('opt-in: an org admin sets it; an audit row is written only when the value changes', () => {
  resetFixture();
  const auditActions = () => sql(`SELECT coalesce(string_agg(action, ',' ORDER BY id), '') FROM public.benchmark_audit;`);
  const optIn = () => sql(`SELECT benchmarks_opt_in FROM public.organizations WHERE id = '${ORG_A}';`);
  assert.equal(optIn(), 'f', 'default off');
  sql(`SELECT public.set_benchmarks_opt_in('${ORG_A}', false);`, as(ADMIN_A));
  assert.equal(auditActions(), '', 'false to false is no change');
  sql(`SELECT public.set_benchmarks_opt_in('${ORG_A}', true);`, as(ADMIN_A));
  assert.equal(optIn(), 't');
  assert.equal(auditActions(), 'opt_in');
  sql(`SELECT public.set_benchmarks_opt_in('${ORG_A}', true);`, as(ADMIN_A));
  assert.equal(auditActions(), 'opt_in', 'true to true writes nothing');
  sql(`SELECT public.set_benchmarks_opt_in('${ORG_A}', false);`, as(ADMIN_A));
  assert.equal(optIn(), 'f');
  assert.equal(auditActions(), 'opt_in,opt_out');
  const row = JSON.parse(sql(`SELECT row_to_json(a) FROM public.benchmark_audit a ORDER BY id DESC LIMIT 1;`));
  assert.equal(row.user_id, ADMIN_A);
  assert.equal(row.organization_id, ORG_A);
  // the org admin can read their own audit rows; a member and another org's admin cannot
  assert.equal(sql(`SELECT count(*) FROM public.benchmark_audit;`, as(ADMIN_A)), '2');
  assert.equal(sql(`SELECT count(*) FROM public.benchmark_audit;`, as(MEMBER_A)), '0');
  assert.equal(sql(`SELECT count(*) FROM public.benchmark_audit;`, as(ADMIN_B)), '0');
});

test('opt-in: a plain member, another organization\'s admin, an outsider and anon are refused', () => {
  resetFixture();
  for (const user of [MEMBER_A, ADMIN_B, OUTSIDER]) {
    fails(`SELECT public.set_benchmarks_opt_in('${ORG_A}', true);`, as(user), /Only organization admins can change benchmark sharing/);
  }
  fails(`SELECT public.set_benchmarks_opt_in('${ORG_A}', true);`, { role: 'anon' }, /permission denied/);
  fails(`SELECT public.set_benchmarks_opt_in('${ORG_A}', NULL);`, as(ADMIN_A), /Enabled flag required/);
  assert.equal(sql(`SELECT benchmarks_opt_in FROM public.organizations WHERE id = '${ORG_A}';`), 'f');
  assert.equal(sql(`SELECT count(*) FROM public.benchmark_audit;`), '0');
});

// 5. The lease ----------------------------------------------------------------
test('lease: next_org hands out each live org once, oldest finish first with nulls first; deleted orgs are excluded', () => {
  resetFixture();
  sql(`INSERT INTO public.organizations (id, name, deleted_at) VALUES ('${orgId(99)}', 'Gone', now());`);
  const next = () => sql(`SELECT coalesce(public.benchmark_next_org()::text, 'none');`, { role: 'service_role' });
  // org B has finished before (older than A's never-finished), so A and then B are not both "null first": make B finished
  sql(`INSERT INTO public.benchmark_runs (organization_id, last_finished_at) VALUES ('${ORG_B}', now() - interval '1 day');`);
  const first = next();
  const second = next();
  assert.equal(first, ORG_A, 'never finished goes first');
  assert.equal(second, ORG_B);
  assert.equal(next(), 'none', 'both leased, the deleted org never handed out');
  assert.equal(sql(`SELECT count(*) FROM public.benchmark_runs WHERE organization_id = '${orgId(99)}';`), '0');
  assert.equal(sql(`SELECT lease_until > now() + interval '29 minutes' AND last_started_at IS NOT NULL FROM public.benchmark_runs WHERE organization_id = '${ORG_A}';`), 't');
});

test('lease: older finish goes first among finished orgs; an expired lease is re-handed; a live lease is skipped', () => {
  resetFixture();
  sql(`INSERT INTO public.benchmark_runs (organization_id, last_finished_at) VALUES ('${ORG_A}', now() - interval '1 hour'), ('${ORG_B}', now() - interval '2 hours');`);
  const next = () => sql(`SELECT coalesce(public.benchmark_next_org()::text, 'none');`, { role: 'service_role' });
  assert.equal(next(), ORG_B, 'oldest finish first');
  // B is now leased; expire it and it comes back
  sql(`UPDATE public.benchmark_runs SET lease_until = now() - interval '1 minute' WHERE organization_id = '${ORG_B}';`);
  assert.equal(next(), ORG_B, 'an org whose lease expired is handed out again');
  assert.equal(next(), ORG_A);
  assert.equal(next(), 'none');
  // an org that became deleted while leased is not re-handed after expiry
  sql(`UPDATE public.benchmark_runs SET lease_until = now() - interval '1 minute'; UPDATE public.organizations SET deleted_at = now() WHERE id = '${ORG_A}';`);
  assert.equal(next(), ORG_B);
  assert.equal(next(), 'none');
});

test('lease: finish clears the lease and stores the error; a clean finish clears the error; API roles cannot call either', () => {
  resetFixture();
  const next = () => sql(`SELECT coalesce(public.benchmark_next_org()::text, 'none');`, { role: 'service_role' });
  const org = next();
  assert.ok([ORG_A, ORG_B].includes(org));
  sql(`SELECT public.benchmark_finish('${org}', 'boom');`, { role: 'service_role' });
  const run = () => JSON.parse(sql(`SELECT row_to_json(r) FROM public.benchmark_runs r WHERE organization_id = '${org}';`));
  assert.equal(run().lease_until, null);
  assert.equal(run().last_error, 'boom');
  assert.ok(run().last_finished_at);
  sql(`SELECT public.benchmark_finish('${org}');`, { role: 'service_role' });
  assert.equal(run().last_error, null);
  // finished orgs go to the back: the other org (never finished) comes first
  assert.notEqual(next(), org);
  for (const opts of [as(ADMIN_A), as(SUPER), { role: 'anon' }]) {
    fails(`SELECT public.benchmark_next_org();`, opts, /permission denied/);
    fails(`SELECT public.benchmark_finish('${ORG_A}', 'x');`, opts, /permission denied/);
    fails(`SELECT * FROM public.benchmark_runs;`, opts, /permission denied/);
  }
});

// 6. Null propagation ----------------------------------------------------------
test('null propagation: NULL value with sample_size 0 inserts; a negative sample_size is refused', () => {
  resetFixture();
  sql(`INSERT INTO public.benchmark_snapshots (organization_id, metric_key, period, value, sample_size) VALUES ('${ORG_A}', '${METRIC}', '${PERIOD}', NULL, 0);`, { role: 'service_role' });
  assert.equal(sql(`SELECT value IS NULL AND sample_size = 0 FROM public.benchmark_snapshots;`, { role: 'service_role' }), 't');
  fails(`INSERT INTO public.benchmark_snapshots (organization_id, metric_key, period, value, sample_size) VALUES ('${ORG_B}', '${METRIC}', '${PERIOD}', 5, -1);`, { role: 'service_role' }, /sample_size_check|check constraint/);
  fails(`INSERT INTO public.benchmark_snapshots (organization_id, metric_key, period, value) VALUES ('${ORG_B}', '${METRIC}', '${PERIOD}', 5);`, { role: 'service_role' }, /null value in column "sample_size"/);
  fails(`INSERT INTO public.benchmark_snapshots (organization_id, metric_key, period, value, sample_size) VALUES ('${ORG_B}', 'bogus', '${PERIOD}', 5, 1);`, { role: 'service_role' }, /check constraint/);
});
