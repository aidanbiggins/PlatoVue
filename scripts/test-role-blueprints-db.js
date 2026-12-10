// Proves migration 130 (saved Hiring Blueprints) on a disposable database on
// the local Postgres: every member of an organization reads its blueprints;
// a member saves only as themselves; the author or an admin renames, links
// and deletes, another member cannot; nobody outside the organization reads
// or writes a row; who wrote it and for which organization never change.
// Same shape as test-member-access-db.js.
// Run with: node scripts/test-role-blueprints-db.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const root = path.join(__dirname, '..');
const database = `proddash_role_blueprints_${process.pid}_${Date.now()}`;
const connection = ['--host=/tmp', '--port=5432', `--username=${os.userInfo().username}`];
const env = { ...process.env, PGHOST: '/tmp', PGPORT: '5432' };
for (const key of ['PGSERVICE', 'PGSERVICEFILE', 'PGHOSTADDR', 'PGDATABASE', 'PGOPTIONS']) delete env[key];
const psqlArgs = [...connection, '--no-psqlrc', '--quiet', '--tuples-only', '--no-align', '--dbname', database, '--set=ON_ERROR_STOP=1'];

function sql(input, { role, user } = {}) {
  const claims = user ? JSON.stringify({ sub: user, role }) : '';
  const prefix = role
    ? `SET ROLE ${role}; SELECT set_config('request.jwt.claims', '${claims}', false) \\g /dev/null\n`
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
const AUTHOR_A = '20000000-0000-0000-0000-00000000000c';
const MEMBER_A = '20000000-0000-0000-0000-00000000000d';
const ADMIN_B = '20000000-0000-0000-0000-00000000000b';
const BP_A = '30000000-0000-0000-0000-00000000000a';
const BP_B = '30000000-0000-0000-0000-00000000000b';
const as = (user) => ({ role: 'authenticated', user });
const RLS = /row-level security|permission denied/;
const SUMMARY = `'{"kind":"blueprint","version":1}'::jsonb`;
const PARAMS = `'{"profile":{"function":"Engineering"},"hires":2}'::jsonb`;

let created = false;
before(() => {
  execFileSync('createdb', [...connection, database], { env });
  created = true;
  sql(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
    END $$;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid;
    $$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated;
    GRANT USAGE ON SCHEMA public TO anon, authenticated;
    CREATE TABLE public.organizations (id uuid PRIMARY KEY, name text NOT NULL);
    CREATE TABLE public.organization_members (organization_id uuid NOT NULL, user_id uuid NOT NULL,
      role text NOT NULL CHECK (role IN ('admin','member')), UNIQUE (organization_id, user_id));
    CREATE FUNCTION public.is_org_member(org_id uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
      SELECT EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = auth.uid() AND organization_id = org_id);
    $$;
    CREATE FUNCTION public.is_org_admin(org_id uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
      SELECT EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = auth.uid() AND organization_id = org_id AND role = 'admin');
    $$;
    INSERT INTO public.organizations VALUES ('${ORG_A}', 'A'), ('${ORG_B}', 'B');
    INSERT INTO public.organization_members VALUES
      ('${ORG_A}', '${ADMIN_A}', 'admin'), ('${ORG_A}', '${AUTHOR_A}', 'member'), ('${ORG_A}', '${MEMBER_A}', 'member'),
      ('${ORG_B}', '${ADMIN_B}', 'admin');
  `);
  sql(fs.readFileSync(path.join(root, 'supabase/migrations/130_role_blueprints.sql'), 'utf8'));
  // Applying it twice changes nothing (idempotent).
  sql(fs.readFileSync(path.join(root, 'supabase/migrations/130_role_blueprints.sql'), 'utf8'));
  sql(`
    INSERT INTO public.role_blueprints (id, organization_id, created_by, name, params, summary)
      VALUES ('${BP_A}', '${ORG_A}', '${AUTHOR_A}', 'Two engineers', ${PARAMS}, ${SUMMARY}),
             ('${BP_B}', '${ORG_B}', '${ADMIN_B}', 'B plan', ${PARAMS}, ${SUMMARY});
  `);
});

after(() => {
  if (created) execFileSync('dropdb', [...connection, '--if-exists', database], { env });
});

test('every member of the organization reads its blueprints, and only its own', () => {
  assert.equal(sql('SELECT string_agg(name, \',\' ORDER BY name) FROM public.role_blueprints', as(MEMBER_A)), 'Two engineers');
  assert.equal(sql('SELECT string_agg(name, \',\' ORDER BY name) FROM public.role_blueprints', as(ADMIN_A)), 'Two engineers');
  assert.equal(sql('SELECT string_agg(name, \',\' ORDER BY name) FROM public.role_blueprints', as(ADMIN_B)), 'B plan');
  // Another organization's admin cannot read A's row by id either.
  assert.equal(sql(`SELECT count(*) FROM public.role_blueprints WHERE id = '${BP_A}'`, as(ADMIN_B)), '0');
});

test('the anonymous role reads nothing', () => {
  fails('SELECT count(*) FROM public.role_blueprints', { role: 'anon' }, RLS);
});

test('a member saves only as themselves, only into their own organization', () => {
  sql(`INSERT INTO public.role_blueprints (organization_id, created_by, name, params, summary) VALUES ('${ORG_A}', '${MEMBER_A}', 'Mine', ${PARAMS}, ${SUMMARY})`, as(MEMBER_A));
  fails(`INSERT INTO public.role_blueprints (organization_id, created_by, name, params, summary) VALUES ('${ORG_A}', '${AUTHOR_A}', 'Forged', ${PARAMS}, ${SUMMARY})`, as(MEMBER_A), RLS);
  fails(`INSERT INTO public.role_blueprints (organization_id, created_by, name, params, summary) VALUES ('${ORG_B}', '${MEMBER_A}', 'Elsewhere', ${PARAMS}, ${SUMMARY})`, as(MEMBER_A), RLS);
});

test('the author and an admin change and link a blueprint; another member cannot', () => {
  sql(`UPDATE public.role_blueprints SET name = 'Two senior engineers', req_id = 'REQ-1', linked_at = now() WHERE id = '${BP_A}'`, as(AUTHOR_A));
  assert.equal(sql(`SELECT name || '|' || req_id FROM public.role_blueprints WHERE id = '${BP_A}'`), 'Two senior engineers|REQ-1');
  sql(`UPDATE public.role_blueprints SET name = 'Renamed by admin' WHERE id = '${BP_A}'`, as(ADMIN_A));
  assert.equal(sql(`SELECT name FROM public.role_blueprints WHERE id = '${BP_A}'`), 'Renamed by admin');
  // Row security hides the row from the update: nothing changes.
  sql(`UPDATE public.role_blueprints SET name = 'Hijacked' WHERE id = '${BP_A}'`, as(MEMBER_A));
  sql(`UPDATE public.role_blueprints SET name = 'Hijacked' WHERE id = '${BP_A}'`, as(ADMIN_B));
  assert.equal(sql(`SELECT name FROM public.role_blueprints WHERE id = '${BP_A}'`), 'Renamed by admin');
});

test('who wrote it and for which organization never change', () => {
  fails(`UPDATE public.role_blueprints SET created_by = '${MEMBER_A}' WHERE id = '${BP_A}'`, as(AUTHOR_A), /permission denied/);
  fails(`UPDATE public.role_blueprints SET organization_id = '${ORG_B}' WHERE id = '${BP_A}'`, as(ADMIN_A), /permission denied/);
});

test('only the author or an admin deletes', () => {
  sql(`DELETE FROM public.role_blueprints WHERE id = '${BP_A}'`, as(MEMBER_A));
  sql(`DELETE FROM public.role_blueprints WHERE id = '${BP_A}'`, as(ADMIN_B));
  assert.equal(sql(`SELECT count(*) FROM public.role_blueprints WHERE id = '${BP_A}'`), '1');
  sql(`DELETE FROM public.role_blueprints WHERE id = '${BP_A}'`, as(AUTHOR_A));
  assert.equal(sql(`SELECT count(*) FROM public.role_blueprints WHERE id = '${BP_A}'`), '0');
});

test('a blank name is refused', () => {
  fails(`INSERT INTO public.role_blueprints (organization_id, created_by, name, params, summary) VALUES ('${ORG_A}', '${MEMBER_A}', '   ', ${PARAMS}, ${SUMMARY})`, as(MEMBER_A), /check constraint/);
});
