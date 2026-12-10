// Proves migration 131 (the talent market pilot) on a disposable database on
// the local Postgres: an organization's cached figures and saved picks are
// read only by its members; only an admin saves a pick, as themselves; the
// PDL credit ledger is unreadable and grows only through claim_pdl_credit,
// which stops at 90 a month across every organization.
// Same shape as test-role-blueprints-db.js.
// Run with: node scripts/test-talent-market-db.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const root = path.join(__dirname, '..');
const database = `proddash_talent_market_${process.pid}_${Date.now()}`;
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
const as = (user) => ({ role: 'authenticated', user });
const RLS = /row-level security|permission denied/;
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
  const migration = fs.readFileSync(path.join(root, 'supabase/migrations/131_talent_market.sql'), 'utf8');
  sql(migration);
  // Applying it twice changes nothing (idempotent).
  sql(migration);
  sql(`
    INSERT INTO public.talent_market_cache (organization_id, source, query_key, result) VALUES
      ('${ORG_A}', 'bls', '0021660|172071', '{"year":2025}'), ('${ORG_B}', 'bls', '0041860|172071', '{"year":2025}');
    INSERT INTO public.talent_market_choices (organization_id, kind, key, code, name, updated_by) VALUES
      ('${ORG_A}', 'place', 'Lakeside, OR', '0021660', 'Eugene, OR', '${ADMIN_A}');
  `);
});

after(() => {
  if (created) execFileSync('dropdb', [...connection, '--if-exists', database], { env });
});

test("an organization's cached figures and picks are its members' alone", () => {
  assert.equal(sql('SELECT string_agg(query_key, \',\') FROM public.talent_market_cache', as(MEMBER_A)), '0021660|172071');
  assert.equal(sql('SELECT string_agg(query_key, \',\') FROM public.talent_market_cache', as(ADMIN_B)), '0041860|172071');
  assert.equal(sql('SELECT count(*) FROM public.talent_market_choices', as(ADMIN_B)), '0');
  assert.equal(sql('SELECT name FROM public.talent_market_choices', as(MEMBER_A)), 'Eugene, OR');
  fails('SELECT count(*) FROM public.talent_market_cache', { role: 'anon' }, RLS);
});

test('a member caches figures for their own organization only', () => {
  sql(`INSERT INTO public.talent_market_cache (organization_id, source, query_key, result) VALUES ('${ORG_A}', 'pdl', 'controls engineer|eugene, oregon', '{"total":12}')`, as(MEMBER_A));
  fails(`INSERT INTO public.talent_market_cache (organization_id, source, query_key, result) VALUES ('${ORG_B}', 'pdl', 'x|y', '{"total":1}')`, as(MEMBER_A), RLS);
});

test('only an admin saves a pick, and only as themselves', () => {
  fails(`INSERT INTO public.talent_market_choices (organization_id, kind, key, code, name, updated_by) VALUES ('${ORG_A}', 'occupation', 'controls engineer', '172071', 'Electrical Engineers', '${MEMBER_A}')`, as(MEMBER_A), RLS);
  fails(`INSERT INTO public.talent_market_choices (organization_id, kind, key, code, name, updated_by) VALUES ('${ORG_A}', 'occupation', 'controls engineer', '172071', 'Electrical Engineers', '${MEMBER_A}')`, as(ADMIN_A), RLS);
  sql(`INSERT INTO public.talent_market_choices (organization_id, kind, key, code, name, updated_by) VALUES ('${ORG_A}', 'occupation', 'controls engineer', '172071', 'Electrical Engineers', '${ADMIN_A}')`, as(ADMIN_A));
  fails(`INSERT INTO public.talent_market_choices (organization_id, kind, key, code, name, updated_by) VALUES ('${ORG_B}', 'occupation', 'x', '172071', 'Electrical Engineers', '${ADMIN_A}')`, as(ADMIN_A), RLS);
});

test('the credit ledger is closed; claims stop at 90 a month across every organization; outsiders cannot claim', () => {
  fails('SELECT count(*) FROM public.pdl_credit_ledger', as(ADMIN_A), /permission denied/);
  assert.equal(sql(`SELECT public.claim_pdl_credit('${ORG_A}')`, as(MEMBER_A)), 't');
  assert.equal(sql(`SELECT public.claim_pdl_credit('${ORG_B}')`, as(MEMBER_A)), 'f');
  sql(`INSERT INTO public.pdl_credit_ledger (organization_id, spent_by) SELECT '${ORG_B}', '${ADMIN_B}' FROM generate_series(1, 88)`);
  assert.equal(sql(`SELECT public.claim_pdl_credit('${ORG_B}')`, as(ADMIN_B)), 't');
  assert.equal(sql(`SELECT public.claim_pdl_credit('${ORG_A}')`, as(ADMIN_A)), 'f');
  // Last month's credits do not count.
  sql(`UPDATE public.pdl_credit_ledger SET spent_at = now() - interval '40 days'`);
  assert.equal(sql(`SELECT public.claim_pdl_credit('${ORG_A}')`, as(ADMIN_A)), 't');
  fails(`SELECT public.claim_pdl_credit('${ORG_A}')`, { role: 'anon' }, /permission denied/);
});
