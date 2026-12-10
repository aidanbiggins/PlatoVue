// Proves migrations 124 (outreach by company) and 125 (the connector reads
// outreach) on a disposable database on the local Postgres: members read
// their own organization's company rows and ledger, and nothing else;
// nobody but the service role writes them or calls the week replace; the
// replace swaps a whole week and its ledger row in one go; and a connected
// app may read the four outreach tables through the request gate, still
// nothing it could not before. Same shape as test-member-access-db.js.
// Run with: node scripts/test-outreach-by-company-db.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const root = path.join(__dirname, '..');
const database = `proddash_outreach_company_${process.pid}_${Date.now()}`;
const connection = ['--host=/tmp', '--port=5432', `--username=${os.userInfo().username}`];
const env = { ...process.env, PGHOST: '/tmp', PGPORT: '5432' };
for (const key of ['PGSERVICE', 'PGSERVICEFILE', 'PGHOSTADDR', 'PGDATABASE', 'PGOPTIONS']) delete env[key];
const psqlArgs = [...connection, '--no-psqlrc', '--quiet', '--tuples-only', '--no-align', '--dbname', database, '--set=ON_ERROR_STOP=1'];

function sql(input, { role, user, client } = {}) {
  const claims = user ? JSON.stringify({ sub: user, role, ...(client ? { client_id: client } : {}) }) : '';
  const prefix = role ? `SET ROLE ${role}; SELECT set_config('request.jwt.claims', '${claims}', false) \\g /dev/null\n` : '';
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
const MEMBER_A = '20000000-0000-0000-0000-00000000000c';
const MEMBER_B = '20000000-0000-0000-0000-00000000000d';
const OUTSIDER = '20000000-0000-0000-0000-00000000000e';
const as = (user) => ({ role: 'authenticated', user });
const asApp = (user) => ({ role: 'authenticated', user, client: 'claude' });
const DENIED = /row-level security|permission denied/;

const replace = (org, week, rows, at = '2026-10-17T01:00:00Z', truncated = false) =>
  `SELECT public.replace_sourcing_company_week('${org}', 'juicebox', '${week}', '${at}', ${truncated}, '${JSON.stringify(rows)}'::jsonb);`;
const row = (company, contacted, extra = {}) => ({ company, recruiter_key: 'u1', recruiter_email: 'ana@x.com', recruiter_name: 'Ana', enrolled_by: 'recruiter', contacted, ...extra });

let created = false;
before(() => {
  execFileSync('createdb', [...connection, database], { env });
  created = true;
  sql(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
    END $$;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid;
    $$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated;
    GRANT USAGE ON SCHEMA public TO anon, authenticated;
    CREATE TABLE public.organizations (id uuid PRIMARY KEY, name text NOT NULL);
    CREATE TABLE public.organization_members (organization_id uuid NOT NULL, user_id uuid NOT NULL, role text NOT NULL);
    CREATE FUNCTION public.user_org_ids() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
      SELECT organization_id FROM public.organization_members WHERE user_id = auth.uid();
    $$;
    CREATE FUNCTION public.jwt_client_id() RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
      SELECT nullif(btrim(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'client_id'), '');
    $$;
    GRANT EXECUTE ON FUNCTION public.jwt_client_id() TO PUBLIC;
    INSERT INTO public.organizations VALUES ('${ORG_A}', 'Org A'), ('${ORG_B}', 'Org B');
    INSERT INTO public.organization_members VALUES ('${ORG_A}', '${MEMBER_A}', 'member'), ('${ORG_B}', '${MEMBER_B}', 'member');
  `);
  for (const file of ['124_sourcing_outreach_by_company.sql', '125_connector_reads_outreach.sql']) {
    const migration = fs.readFileSync(path.join(root, 'supabase/migrations', file), 'utf8');
    sql(migration);
    sql(migration); // idempotent
  }
  sql(replace(ORG_A, '2026-10-05', [row('Soylent', 3, { replied: 1, question: 1 }), row('Hooli', 1)]));
  sql(replace(ORG_B, '2026-10-05', [row('Apple', 9)]));
});
after(() => {
  if (created) execFileSync('dropdb', [...connection, database], { env });
});

test('a member reads their own organization\'s company rows and ledger, nobody else\'s', () => {
  assert.equal(sql(`SELECT string_agg(company || ':' || contacted, ',' ORDER BY company) FROM public.sourcing_outreach_company_weekly;`, as(MEMBER_A)), 'Hooli:1,Soylent:3');
  assert.equal(sql(`SELECT count(*) FROM public.sourcing_outreach_company_weeks;`, as(MEMBER_A)), '1');
  assert.equal(sql(`SELECT string_agg(company, ',') FROM public.sourcing_outreach_company_weekly;`, as(MEMBER_B)), 'Apple');
  assert.equal(sql(`SELECT count(*) FROM public.sourcing_outreach_company_weekly;`, as(OUTSIDER)), '0');
  fails(`SELECT count(*) FROM public.sourcing_outreach_company_weekly;`, { role: 'anon' }, DENIED);
});

test('only the service role writes: members cannot insert, change, delete or call the replace', () => {
  fails(`INSERT INTO public.sourcing_outreach_company_weekly (organization_id, source, week_start, company, recruiter_key, enrolled_by) VALUES ('${ORG_A}', 'juicebox', '2026-10-12', 'X', '', 'recruiter');`, as(MEMBER_A), DENIED);
  fails(`UPDATE public.sourcing_outreach_company_weekly SET contacted = 99;`, as(MEMBER_A), DENIED);
  fails(`DELETE FROM public.sourcing_outreach_company_weeks;`, as(MEMBER_A), DENIED);
  fails(replace(ORG_A, '2026-10-05', []), as(MEMBER_A), DENIED);
  assert.equal(sql(`SELECT sum(contacted) FROM public.sourcing_outreach_company_weekly WHERE organization_id = '${ORG_A}';`), '4');
});

test('the replace swaps a whole week and its ledger row, and leaves other weeks and organizations alone', () => {
  sql(replace(ORG_A, '2026-10-12', [row('Soylent', 2)]));
  sql(replace(ORG_A, '2026-10-05', [row('Soylent', 5)], '2026-10-17T02:00:00Z', true));
  assert.equal(sql(`SELECT string_agg(week_start || ' ' || company || ':' || contacted, ',' ORDER BY week_start) FROM public.sourcing_outreach_company_weekly WHERE organization_id = '${ORG_A}';`),
    '2026-10-05 Soylent:5,2026-10-12 Soylent:2');
  assert.equal(sql(`SELECT synced_at = '2026-10-17T02:00:00Z' AND truncated FROM public.sourcing_outreach_company_weeks WHERE organization_id = '${ORG_A}' AND week_start = '2026-10-05';`), 't');
  // A quiet week is read and holds no rows: 0, not "not read".
  sql(replace(ORG_A, '2026-09-28', []));
  assert.equal(sql(`SELECT count(*) FROM public.sourcing_outreach_company_weeks WHERE organization_id = '${ORG_A}';`), '3');
  assert.equal(sql(`SELECT count(*) FROM public.sourcing_outreach_company_weekly WHERE week_start = '2026-09-28';`), '0');
  assert.equal(sql(`SELECT sum(contacted) FROM public.sourcing_outreach_company_weekly WHERE organization_id = '${ORG_B}';`), '9');
  fails(`SELECT public.replace_sourcing_company_week('${ORG_A}', 'juicebox', '2026-10-05', now(), false, '{}'::jsonb);`, {}, /must be an array/);
});

test('a connected app may read the four outreach tables through the gate, and still nothing else', () => {
  const gate = (route) => `SELECT set_config('request.path', '${route}', false) \\g /dev/null\nSELECT public.api_pre_request();`;
  for (const route of ['/sourcing_activity_weekly', '/sourcing_activity_weeks', '/sourcing_outreach_company_weekly', '/sourcing_outreach_company_weeks', '/member_access', '/mcp_pack_cache']) {
    sql(gate(route), asApp(MEMBER_A));
  }
  fails(gate('/candidates'), asApp(MEMBER_A), /cannot use \/candidates/);
  fails(gate('/juicebox_integrations'), asApp(MEMBER_A), /cannot use \/juicebox_integrations/);
  fails(gate('/rpc/replace_sourcing_company_week'), asApp(MEMBER_A), /cannot use/);
  // The app's own sign-in is not gated.
  sql(gate('/candidates'), as(MEMBER_A));
  // And through the app the rows are still the member's own organization only.
  assert.equal(sql(`SELECT count(DISTINCT organization_id) FROM public.sourcing_outreach_company_weekly;`, asApp(MEMBER_A)), '1');
});
