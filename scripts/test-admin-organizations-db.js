// Proves migration 115 (super-admin Organizations overview) on a disposable
// database on the local Postgres: only a super admin may call
// admin_organizations_overview(); it returns one row per organization, live
// and deleted, with correct counts; and every call writes an admin_audit row.
// Same shape as test-benchmarks-db.js: scratch database, prerequisite stubs,
// the migration applied as written (twice), users impersonated with
// request.jwt.claims, node:test assertions.
// Run with: node scripts/test-admin-organizations-db.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const root = path.join(__dirname, '..');
const database = `proddash_admin_orgs_${process.pid}_${Date.now()}`;
const connection = ['--host=/tmp', '--port=5432', `--username=${os.userInfo().username}`];
const env = { ...process.env, PGHOST: '/tmp', PGPORT: '5432' };
for (const key of ['PGSERVICE', 'PGSERVICEFILE', 'PGHOSTADDR', 'PGDATABASE', 'PGOPTIONS']) delete env[key];
const psqlArgs = [...connection, '--no-psqlrc', '--quiet', '--tuples-only', '--no-align', '--dbname', database, '--set=ON_ERROR_STOP=1'];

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
const GONE = '10000000-0000-0000-0000-00000000000d';
const ADMIN_A = '20000000-0000-0000-0000-00000000000a';
const MEMBER_A = '20000000-0000-0000-0000-00000000000c';
const SUPER = '20000000-0000-0000-0000-0000000000f0';
const as = (user) => ({ role: 'authenticated', user });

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
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid;
    $$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

    -- Production shapes reduced to the columns 115 reads.
    CREATE TABLE public.organizations (id uuid PRIMARY KEY, name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz,
      benchmarks_opt_in boolean NOT NULL DEFAULT false, mcp_show_people_names boolean NOT NULL DEFAULT false);
    CREATE TABLE public.organization_members (id uuid DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, user_id uuid NOT NULL,
      role text NOT NULL CHECK (role IN ('admin','member')), UNIQUE (organization_id, user_id));
    CREATE TABLE public.super_admins (user_id uuid PRIMARY KEY);
    CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
      SELECT EXISTS (SELECT 1 FROM public.super_admins WHERE user_id = auth.uid());
    $$;
    CREATE TABLE public.gh_integrations (id uuid DEFAULT gen_random_uuid(), organization_id uuid NOT NULL UNIQUE);
    CREATE TABLE public.gh_sync_state (id uuid DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, resource text NOT NULL, status text NOT NULL DEFAULT 'pending', completed_at timestamptz);
    CREATE TABLE public.requisitions (req_id text, organization_id uuid NOT NULL);
    CREATE TABLE public.candidates (candidate_id text, organization_id uuid NOT NULL);
    CREATE TABLE public.events (event_id text, organization_id uuid NOT NULL);
    CREATE TABLE public.organization_settings (organization_id uuid PRIMARY KEY, config jsonb NOT NULL DEFAULT '{}'::jsonb);
    CREATE TABLE public.mcp_audit (id bigserial PRIMARY KEY, user_id uuid NOT NULL, organization_id uuid, tool text, status text, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE public.mcp_pack_cache (organization_id uuid NOT NULL, scope_key text NOT NULL, built_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (organization_id, scope_key));
    CREATE TABLE public.mcp_row_snapshot_heads (organization_id uuid PRIMARY KEY, built_at timestamptz NOT NULL DEFAULT now());
  `);
  const migration = fs.readFileSync(path.join(root, 'supabase/migrations/115_admin_organizations.sql'), 'utf8');
  sql(migration);
  sql(migration); // idempotent
  sql(`
    INSERT INTO public.organizations (id, name, created_at, mcp_show_people_names, benchmarks_opt_in) VALUES
      ('${ORG_A}', 'Org A', '2026-05-01', true, false),
      ('${ORG_B}', 'Org B', '2026-06-01', false, true);
    INSERT INTO public.organizations (id, name, created_at, deleted_at) VALUES ('${GONE}', 'Gone Inc', '2026-01-01', '2026-09-01');
    INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
      ('${ORG_A}', '${ADMIN_A}', 'admin'), ('${ORG_A}', '${MEMBER_A}', 'member'), ('${ORG_B}', '${ADMIN_A}', 'admin');
    INSERT INTO public.super_admins VALUES ('${SUPER}');
    INSERT INTO public.gh_integrations (organization_id) VALUES ('${ORG_A}');
    INSERT INTO public.gh_sync_state (organization_id, resource, status, completed_at) VALUES
      ('${ORG_A}', 'jobs', 'completed', '2026-10-08T01:00:00Z'), ('${ORG_A}', 'applications', 'completed', '2026-10-09T02:00:00Z'), ('${ORG_A}', 'offers', 'running', NULL);
    INSERT INTO public.requisitions SELECT 'r' || g, '${ORG_A}' FROM generate_series(1, 7) g;
    INSERT INTO public.candidates SELECT 'c' || g, '${ORG_A}' FROM generate_series(1, 30) g;
    INSERT INTO public.events SELECT 'e' || g, '${ORG_A}' FROM generate_series(1, 90) g;
    INSERT INTO public.requisitions VALUES ('rb', '${ORG_B}');
    INSERT INTO public.organization_settings VALUES ('${ORG_A}', '{"dataWindowDays": 400, "timezone": "America/Los_Angeles"}'), ('${ORG_B}', '{"dataWindowDays": null}');
    INSERT INTO public.mcp_audit (user_id, organization_id, tool, status, created_at) VALUES
      ('${ADMIN_A}', '${ORG_A}', 'ask', 'ok', now() - interval '2 days'),
      ('${ADMIN_A}', '${ORG_A}', 'ask', 'ok', now() - interval '40 days'),
      ('${ADMIN_A}', NULL, 'resolve', 'denied', now());
    INSERT INTO public.mcp_pack_cache VALUES ('${ORG_A}', 'last_90d', '2026-10-09T03:00:00Z'), ('${ORG_A}', 'last_365d', '2026-10-09T03:05:00Z');
    INSERT INTO public.mcp_row_snapshot_heads VALUES ('${ORG_A}', '2026-10-09T03:10:00Z');
  `);
});
after(() => {
  if (created) execFileSync('dropdb', [...connection, database], { env });
});

const rows = (user) => sql(`SELECT row_to_json(t) FROM public.admin_organizations_overview() t;`, as(user)).split('\n').filter(Boolean).map(l => JSON.parse(l));

test('a member or org admin cannot call it; anon cannot either', () => {
  fails(`SELECT * FROM public.admin_organizations_overview();`, as(ADMIN_A), /Only super admins/);
  fails(`SELECT * FROM public.admin_organizations_overview();`, as(MEMBER_A), /Only super admins/);
  fails(`SELECT * FROM public.admin_organizations_overview();`, { role: 'anon' }, /permission denied|Only super admins/);
  assert.equal(sql(`SELECT count(*) FROM public.admin_audit;`), '0', 'a refused call writes no audit row');
});

test('a super admin gets every organization, live and deleted, with correct counts', () => {
  const list = rows(SUPER);
  assert.equal(list.length, 3);
  const a = list.find(r => r.organization_id === ORG_A);
  assert.equal(a.name, 'Org A');
  assert.equal(a.deleted_at, null);
  assert.equal(a.members, 2);
  assert.equal(a.admins, 1);
  assert.equal(a.has_greenhouse, true);
  assert.equal(new Date(a.greenhouse_last_sync).toISOString(), '2026-10-09T02:00:00.000Z');
  assert.equal(a.requisitions, 7);
  assert.equal(a.candidates, 30);
  assert.equal(a.events, 90);
  assert.equal(a.data_window_days, 400);
  assert.equal(a.timezone, 'America/Los_Angeles');
  assert.equal(a.benchmarks_opt_in, false);
  assert.equal(a.mcp_show_people_names, true);
  assert.equal(a.mcp_calls_30d, 1, 'the 40-day-old call is outside the window');
  assert.ok(a.mcp_last_call);
  assert.equal(new Date(a.mcp_snapshot_built_at).toISOString(), '2026-10-09T03:10:00.000Z');
  assert.equal(new Date(a.mcp_pack_built_at).toISOString(), '2026-10-09T03:05:00.000Z', 'the latest pack build');
  const b = list.find(r => r.organization_id === ORG_B);
  assert.equal(b.members, 1);
  assert.equal(b.has_greenhouse, false);
  assert.equal(b.greenhouse_last_sync, null);
  assert.equal(b.requisitions, 1);
  assert.equal(b.candidates, 0);
  assert.equal(b.data_window_days, null, 'a JSON null window is null, not 0');
  assert.equal(b.timezone, null);
  assert.equal(b.benchmarks_opt_in, true);
  assert.equal(b.mcp_calls_30d, 0);
  assert.equal(b.mcp_last_call, null);
  const gone = list.find(r => r.organization_id === GONE);
  assert.ok(gone.deleted_at, 'deleted organizations are returned with their deleted_at');
  assert.equal(gone.members, 0);
  assert.equal(list[list.length - 1].organization_id, GONE, 'deleted organizations sort last');
});

test('every call writes one admin_audit row that only a super admin can read', () => {
  const before = Number(sql(`SELECT count(*) FROM public.admin_audit;`));
  rows(SUPER);
  rows(SUPER);
  assert.equal(Number(sql(`SELECT count(*) FROM public.admin_audit;`)), before + 2);
  const last = JSON.parse(sql(`SELECT row_to_json(a) FROM public.admin_audit a ORDER BY id DESC LIMIT 1;`));
  assert.equal(last.user_id, SUPER);
  assert.equal(last.action, 'view_organizations');
  assert.equal(last.details.organizations, 3);
  assert.equal(sql(`SELECT count(*) FROM public.admin_audit;`, as(SUPER)), String(before + 2), 'a super admin reads the audit');
  assert.equal(sql(`SELECT count(*) FROM public.admin_audit;`, as(ADMIN_A)), '0', 'an org admin sees none of it');
});
