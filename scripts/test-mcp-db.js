// Proves migration 112 (MCP server) on a disposable database on the local
// Postgres: RLS on the pack cache and audit, the per-user rate limit, the
// organizations a token covers, and the builder lease. Same shape as
// test-benchmarks-db.js: scratch database, prerequisite stubs, the migration
// applied as written (twice), users impersonated with request.jwt.claims.
// Run with: node scripts/test-mcp-db.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const root = path.join(__dirname, '..');
const database = `proddash_mcp_${process.pid}_${Date.now()}`;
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
const ORG_GONE = '99999999-0000-0000-0000-000000000001'; // never created
const ADMIN_A = '20000000-0000-0000-0000-00000000000a';
const MEMBER_A = '20000000-0000-0000-0000-00000000000c';
const ADMIN_B = '20000000-0000-0000-0000-00000000000b';
const MULTI = '20000000-0000-0000-0000-0000000000e1'; // member of A, admin of B
const SUPER = '20000000-0000-0000-0000-0000000000f0'; // super admin, member of B only
const OUTSIDER = '20000000-0000-0000-0000-0000000000f9';
const CLIENT = 'claude-ai';
const as = (user) => ({ role: 'authenticated', user });
const svc = { role: 'service_role' };

function resetFixture() {
  sql(`
    TRUNCATE public.mcp_pack_cache, public.mcp_audit, public.mcp_client_organizations, public.mcp_pack_runs, public.gh_sync_state, public.mcp_row_snapshot_heads, public.mcp_row_snapshot_chunks;
    DELETE FROM public.organization_members;
    DELETE FROM public.super_admins;
    DELETE FROM public.organizations;
    INSERT INTO public.organizations (id, name) VALUES ('${ORG_A}', 'Org A'), ('${ORG_B}', 'Org B');
    INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
      ('${ORG_A}', '${ADMIN_A}', 'admin'), ('${ORG_A}', '${MEMBER_A}', 'member'), ('${ORG_B}', '${ADMIN_B}', 'admin'),
      ('${ORG_A}', '${MULTI}', 'member'), ('${ORG_B}', '${MULTI}', 'admin'), ('${ORG_B}', '${SUPER}', 'member');
    INSERT INTO public.super_admins VALUES ('${SUPER}');
  `);
}
const putPack = (org, builtAgo = '0 minutes') => sql(`INSERT INTO public.mcp_pack_cache (organization_id, scope_key, pack, as_of, built_at, builder_version, bytes)
  VALUES ('${org}', 'last_90d', '{"k":1}', now(), now() - interval '${builtAgo}', 't', 7)
  ON CONFLICT (organization_id, scope_key) DO UPDATE SET built_at = EXCLUDED.built_at;`);
const touch = (org, user = ADMIN_A) => sql(`SELECT public.mcp_record_outcome('${org}', '${CLIENT}', 'list_organizations', 'error');`, as(user));
const nextOrg = () => sql(`SELECT coalesce(public.mcp_pack_next_org()::text, 'null');`, svc);
const orgs = (user) => sql(`SELECT organization_id FROM public.mcp_user_organizations('${CLIENT}') ORDER BY organization_id;`, as(user)).split('\n').filter(Boolean);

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

    -- Production shapes (001 and 4x), reduced to the columns 112 reads.
    CREATE TABLE public.organizations (id uuid PRIMARY KEY, name text NOT NULL, deleted_at timestamptz);
    CREATE TABLE public.organization_members (
      id uuid DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, user_id uuid NOT NULL,
      role text NOT NULL CHECK (role IN ('admin','member')), UNIQUE (organization_id, user_id));
    CREATE TABLE public.super_admins (user_id uuid PRIMARY KEY);
    -- Production grants these to authenticated behind RLS; the stubs have no RLS, so mcp_user_organizations must filter by user itself.
    GRANT SELECT ON public.organizations, public.organization_members TO authenticated;
    CREATE FUNCTION public.user_org_ids() RETURNS SETOF uuid LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
      SELECT organization_id FROM public.organization_members WHERE user_id = auth.uid();
    $$;
    CREATE FUNCTION public.is_org_admin(org_id uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
      SELECT EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = auth.uid() AND organization_id = org_id AND role = 'admin');
    $$;
    CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
      SELECT EXISTS (SELECT 1 FROM public.super_admins WHERE user_id = auth.uid());
    $$;

    CREATE FUNCTION public.is_org_member(org_id uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
      SELECT EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = auth.uid() AND organization_id = org_id);
    $$;
    CREATE TABLE public.gh_sync_state (organization_id uuid NOT NULL, resource text NOT NULL, status text NOT NULL, completed_at timestamptz);

    -- Stand-ins for Vault, pg_net and pg_cron (112's schedule section calls them).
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
  // Apply 112 as written, twice: it must be idempotent.
  const migration = fs.readFileSync(path.join(root, 'supabase/migrations/112_mcp_server.sql'), 'utf8');
  sql(migration);
  sql(migration);
  // 113 (row snapshot, people names, snapshot trigger) on top, also twice.
  const filters = fs.readFileSync(path.join(root, 'supabase/migrations/113_mcp_filters.sql'), 'utf8');
  sql(filters);
  sql(filters);
  // 114 (the lease checks the scope key the builder writes), twice.
  const lease = fs.readFileSync(path.join(root, 'supabase/migrations/114_mcp_pack_lease_scope.sql'), 'utf8');
  sql(lease);
  sql(lease);
  // 119 (a connection reaches only what its user granted it), twice.
  const delegated = fs.readFileSync(path.join(root, 'supabase/migrations/119_delegated_token_scope.sql'), 'utf8');
  sql(delegated);
  sql(delegated);
  sql(`GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role; GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;`);
});
after(() => {
  if (created) execFileSync('dropdb', [...connection, database], { env });
});


test('migration 112 applies twice and schedules its cron job once', () => {
  assert.equal(sql(`SELECT count(*) FROM cron.job WHERE jobname = 'mcp-pack-build';`), '1');
  assert.equal(sql(`SELECT schedule FROM cron.job WHERE jobname = 'mcp-pack-build';`), '5-55/10 * * * *');
});

test('pack cache: members read their organization only, anon nothing, no API role writes', () => {
  resetFixture();
  putPack(ORG_A); putPack(ORG_B);
  const count = (user) => Number(sql(`SELECT count(*) FROM public.mcp_pack_cache;`, as(user)));
  assert.equal(count(MEMBER_A), 1);
  assert.equal(sql(`SELECT count(*) FROM public.mcp_pack_cache WHERE organization_id = '${ORG_B}';`, as(MEMBER_A)), '0');
  assert.equal(count(MULTI), 2);
  assert.equal(count(OUTSIDER), 0);
  fails(`SELECT count(*) FROM public.mcp_pack_cache;`, { role: 'anon' }, /permission denied/);
  for (const opts of [as(ADMIN_A), as(SUPER), { role: 'anon' }]) {
    fails(`INSERT INTO public.mcp_pack_cache (organization_id, scope_key, pack, as_of, builder_version, bytes) VALUES ('${ORG_A}', 'x', '{}', now(), 't', 2);`, opts, /permission denied/);
    fails(`UPDATE public.mcp_pack_cache SET bytes = 1;`, opts, /permission denied/);
    fails(`DELETE FROM public.mcp_pack_cache;`, opts, /permission denied/);
  }
  assert.equal(sql(`SELECT count(*) FROM public.mcp_pack_cache;`, svc), '2');
});

test('audit: org admins and the user read it; other members and outsiders do not; no direct writes', () => {
  resetFixture();
  sql(`SELECT public.mcp_record_call('${ORG_A}', '${CLIENT}', 'get_overview', now());`, as(MEMBER_A));
  const count = (user) => Number(sql(`SELECT count(*) FROM public.mcp_audit;`, as(user)));
  assert.equal(count(ADMIN_A), 1, 'org admin');
  assert.equal(count(MEMBER_A), 1, 'the user');
  assert.equal(count(MULTI), 0, 'another member of the same organization');
  assert.equal(count(ADMIN_B), 0, 'admin of another organization');
  assert.equal(count(OUTSIDER), 0);
  assert.equal(count(SUPER), 1, 'super admin');
  fails(`SELECT count(*) FROM public.mcp_audit;`, { role: 'anon' }, /permission denied/);
  fails(`INSERT INTO public.mcp_audit (user_id, tool, status) VALUES ('${MEMBER_A}', 'x', 'ok');`, as(MEMBER_A), /permission denied/);
  fails(`DELETE FROM public.mcp_audit;`, as(ADMIN_A), /permission denied/);
  fails(`SELECT public.mcp_record_call('${ORG_A}', '${CLIENT}', 't', now());`, { role: 'anon' }, /permission denied/);
  fails(`SELECT public.mcp_record_call('${ORG_A}', '${CLIENT}', 't', now());`, { role: 'authenticated' }, /Sign in required/);
  fails(`SELECT public.mcp_record_call('${ORG_A}', '${CLIENT}', 't', now());`, svc, /permission denied/);
  fails(`SELECT public.mcp_record_outcome('${ORG_A}', '${CLIENT}', 't', 'error');`, { role: 'anon' }, /permission denied/);
  fails(`SELECT public.mcp_record_outcome('${ORG_A}', '${CLIENT}', 't', 'ok');`, as(MEMBER_A), /Status must be/);
  assert.equal(sql(`SELECT public.mcp_record_call('${ORG_B}', '${CLIENT}', 'get_overview', now());`, as(MEMBER_A)), 'denied', 'foreign organization');
  assert.equal(sql(`SELECT count(*) FROM public.mcp_audit WHERE user_id = '${MEMBER_A}' AND status = 'denied' AND organization_id IS NULL;`, svc), '1', 'a denied row, attached to no organization');
  assert.equal(count(ADMIN_B), 0, 'the foreign organization sees nothing of the attempt');
  sql(`SELECT public.mcp_record_outcome('${ORG_B}', '${CLIENT}', 'get_overview', 'error');`, as(MEMBER_A));
  assert.equal(sql(`SELECT count(*) FROM public.mcp_audit WHERE organization_id = '${ORG_B}';`, svc), '0', 'outcomes for a foreign organization are also denied');
});

test('rate limit: 120 ok, then rate_limited with an audit row; per user; old rows age out', () => {
  resetFixture();
  const results = sql(`SELECT public.mcp_record_call('${ORG_A}', '${CLIENT}', 'get_overview', now()) FROM generate_series(1, 121);`, as(MEMBER_A)).split('\n');
  assert.equal(results.filter((r) => r === 'ok').length, 120);
  assert.equal(results[120], 'rate_limited');
  assert.equal(sql(`SELECT count(*) FROM public.mcp_audit WHERE user_id = '${MEMBER_A}' AND status = 'rate_limited';`, svc), '1');
  assert.equal(sql(`SELECT public.mcp_record_call('${ORG_A}', '${CLIENT}', 'get_overview', now());`, as(ADMIN_A)), 'ok', 'another user is unaffected');
  sql(`UPDATE public.mcp_audit SET created_at = now() - interval '2 hours' WHERE user_id = '${MEMBER_A}';`, svc);
  assert.equal(sql(`SELECT public.mcp_record_call('${ORG_A}', '${CLIENT}', 'get_overview', now());`, as(MEMBER_A)), 'ok', 'rows older than an hour do not count');
  assert.equal(sql(`SELECT public.mcp_record_call(NULL, '${CLIENT}', 'list_organizations', NULL, 1);`, as(ADMIN_A)), 'rate_limited', 'custom limit');
  fails(`SELECT public.mcp_record_outcome('${ORG_A}', '${CLIENT}', 't', 'ok');`, as(MEMBER_A), /Status must be/);
});

test('retention: prune_mcp_audit removes a 91-day row and keeps an 89-day row; API roles cannot call it', () => {
  resetFixture();
  assert.equal(sql(`SELECT count(*) FROM cron.job WHERE jobname = 'prune-mcp-audit' AND schedule = '35 3 * * *';`), '1');
  sql(`INSERT INTO public.mcp_audit (user_id, organization_id, tool, status, created_at) VALUES
    ('${MEMBER_A}', '${ORG_A}', 'old', 'ok', now() - interval '91 days'),
    ('${MEMBER_A}', '${ORG_A}', 'recent', 'ok', now() - interval '89 days');`, svc);
  fails(`SELECT public.prune_mcp_audit();`, as(ADMIN_A), /permission denied/);
  assert.equal(sql(`SELECT public.prune_mcp_audit();`, svc), '1');
  assert.equal(sql(`SELECT string_agg(tool, ',') FROM public.mcp_audit;`, svc), 'recent');
});

test('mcp_user_organizations: all when nothing ticked, only ticked after set, foreign id rejected', () => {
  resetFixture();
  assert.deepEqual(orgs(MULTI), [ORG_A, ORG_B]);
  assert.deepEqual(orgs(OUTSIDER), []);
  assert.deepEqual(orgs(SUPER), [ORG_B], 'a super admin gets only their own memberships');
  assert.equal(sql(`SELECT role FROM public.mcp_user_organizations('${CLIENT}') WHERE organization_id = '${ORG_B}';`, as(MULTI)), 'admin');
  sql(`SELECT public.mcp_set_client_organizations('${CLIENT}', ARRAY['${ORG_B}']::uuid[]);`, as(MULTI));
  assert.deepEqual(orgs(MULTI), [ORG_B]);
  assert.deepEqual(sql(`SELECT organization_id FROM public.mcp_user_organizations('other-client') ORDER BY 1;`, as(MULTI)).split('\n'), [ORG_A, ORG_B], 'ticks are per client');
  sql(`SELECT public.mcp_set_client_organizations('${CLIENT}', ARRAY['${ORG_A}','${ORG_A}']::uuid[]);`, as(MULTI));
  assert.deepEqual(orgs(MULTI), [ORG_A], 'replace, not add');
  fails(`SELECT public.mcp_set_client_organizations('${CLIENT}', ARRAY['${ORG_B}']::uuid[]);`, as(MEMBER_A), /Not a member/);
  assert.equal(sql(`SELECT count(*) FROM public.mcp_client_organizations;`, as(MEMBER_A)), '0', 'a rejected call changes nothing');
  fails(`SELECT public.mcp_set_client_organizations('${CLIENT}', ARRAY['${ORG_A}','${ORG_B}']::uuid[]);`, as(MEMBER_A), /Not a member/);
  assert.equal(sql(`SELECT count(*) FROM public.mcp_client_organizations;`, as(MEMBER_A)), '0', 'one foreign id rejects the whole list');
  fails(`SELECT public.mcp_set_client_organizations('${CLIENT}', ARRAY[]::uuid[]);`, as(MULTI), /at least one/);
  assert.deepEqual(orgs(MULTI), [ORG_A], 'an empty list changes nothing');
  fails(`INSERT INTO public.mcp_client_organizations (user_id, client_id, organization_id) VALUES ('${MEMBER_A}', '${CLIENT}', '${ORG_A}');`, as(MULTI), /row-level security/);
  fails(`INSERT INTO public.mcp_client_organizations (user_id, client_id, organization_id) VALUES ('${MEMBER_A}', '${CLIENT}', '${ORG_B}');`, as(MEMBER_A), /row-level security/);
  assert.equal(sql(`SELECT count(*) FROM public.mcp_client_organizations;`, as(OUTSIDER)), '0', 'rows are private to their owner');
  fails(`SELECT public.mcp_set_client_organizations('${CLIENT}', ARRAY['${ORG_A}']::uuid[]);`, { role: 'anon' }, /permission denied/);
});

test('deleted organizations are excluded from mcp_user_organizations', () => {
  resetFixture();
  sql(`UPDATE public.organizations SET deleted_at = now() WHERE id = '${ORG_A}';`);
  assert.deepEqual(orgs(MULTI), [ORG_B]);
  sql(`SELECT public.mcp_set_client_organizations('${CLIENT}', ARRAY['${ORG_B}']::uuid[]);`, as(MULTI));
  sql(`UPDATE public.organizations SET deleted_at = now() WHERE id = '${ORG_B}';`);
  assert.deepEqual(orgs(MULTI), []);
});

test('builder lease: null when nobody is active, then eligible, leased, finished', () => {
  resetFixture();
  assert.equal(nextOrg(), 'null', 'no audit rows, no active organization');
  touch(ORG_A);
  assert.equal(nextOrg(), ORG_A, 'active with no pack');
  assert.equal(nextOrg(), 'null', 'leased');
  sql(`SELECT public.mcp_pack_finish('${ORG_A}');`, svc);
  assert.equal(sql(`SELECT lease_until IS NULL FROM public.mcp_pack_runs WHERE organization_id = '${ORG_A}';`, svc), 't');
  assert.equal(nextOrg(), ORG_A, 'still no pack, lease cleared');
  sql(`SELECT public.mcp_pack_finish('${ORG_A}');`, svc);
  putPack(ORG_A, '10 minutes');
  assert.equal(nextOrg(), 'null', 'fresh pack');
  putPack(ORG_A, '61 minutes');
  assert.equal(nextOrg(), ORG_A, 'pack older than an hour');
  sql(`SELECT public.mcp_pack_finish('${ORG_A}');`, svc);
  fails(`SELECT public.mcp_pack_next_org();`, as(ADMIN_A), /permission denied/);
  fails(`SELECT public.mcp_pack_finish('${ORG_A}');`, { role: 'anon' }, /permission denied/);
});

test('builder lease: a lapsed lease is reclaimable; old activity and deleted organizations are not active', () => {
  resetFixture();
  touch(ORG_A);
  assert.equal(nextOrg(), ORG_A);
  sql(`UPDATE public.mcp_pack_runs SET lease_until = now() - interval '1 minute';`, svc);
  assert.equal(nextOrg(), ORG_A, 'lease expired');
  sql(`SELECT public.mcp_pack_finish('${ORG_A}');`, svc);
  sql(`UPDATE public.mcp_audit SET created_at = now() - interval '8 days';`, svc);
  assert.equal(nextOrg(), 'null', 'activity older than 7 days');
  touch(ORG_B, ADMIN_B);
  sql(`UPDATE public.organizations SET deleted_at = now() WHERE id = '${ORG_B}';`);
  assert.equal(nextOrg(), 'null', 'deleted organization');
});

test('builder: a newer completed Greenhouse applications sync makes a fresh pack stale', () => {
  resetFixture();
  touch(ORG_A);
  putPack(ORG_A, '20 minutes');
  assert.equal(nextOrg(), 'null');
  sql(`INSERT INTO public.gh_sync_state VALUES ('${ORG_A}', 'applications', 'running', now());`);
  assert.equal(nextOrg(), 'null', 'a running sync does not count');
  sql(`INSERT INTO public.gh_sync_state VALUES ('${ORG_A}', 'jobs', 'completed', now());`);
  assert.equal(nextOrg(), 'null', 'only the applications sync counts');
  sql(`UPDATE public.gh_sync_state SET status = 'completed' WHERE resource = 'applications';`);
  assert.equal(nextOrg(), ORG_A, 'sync completed after the pack was built');
});

test('mcp_pack_request makes an organization eligible; a request during a build survives finish', () => {
  resetFixture();
  putPack(ORG_A, '1 minutes');
  assert.equal(nextOrg(), 'null', 'fresh pack, no activity');
  sql(`SELECT public.mcp_pack_request('${ORG_A}');`, as(MEMBER_A));
  assert.equal(nextOrg(), ORG_A);
  sql(`SELECT pg_sleep(0.05); SELECT public.mcp_pack_request('${ORG_A}');`, svc);
  sql(`SELECT public.mcp_pack_finish('${ORG_A}');`, svc);
  assert.equal(sql(`SELECT requested_at IS NOT NULL FROM public.mcp_pack_runs WHERE organization_id = '${ORG_A}';`, svc), 't');
  assert.equal(nextOrg(), ORG_A, 'the later request is still wanted');
  sql(`SELECT public.mcp_pack_finish('${ORG_A}');`, svc);
  assert.equal(sql(`SELECT requested_at IS NULL FROM public.mcp_pack_runs WHERE organization_id = '${ORG_A}';`, svc), 't');
  assert.equal(nextOrg(), 'null');
  fails(`SELECT public.mcp_pack_request('${ORG_B}');`, as(MEMBER_A), /Not a member/);
  fails(`SELECT public.mcp_pack_request('${ORG_A}');`, { role: 'anon' }, /permission denied/);
  sql(`SELECT public.mcp_pack_request('${ORG_GONE}');`, svc);
  assert.equal(sql(`SELECT count(*) FROM public.mcp_pack_runs WHERE organization_id = '${ORG_GONE}';`, svc), '0', 'unknown organization ignored');
});

// ---- 113: row snapshot, people names, snapshot trigger -------------------------

const SNAP_1 = '30000000-0000-0000-0000-000000000001';
const putHead = (org, builtAgo = '0 minutes', snapshot = SNAP_1) => sql(`
  INSERT INTO public.mcp_row_snapshot_heads (organization_id, snapshot_id, as_of, built_at, builder_version, timezone, tables)
  VALUES ('${org}', '${snapshot}', now(), now() - interval '${builtAgo}', 't', 'UTC', '{"requisitions":{"chunks":1,"rows":1,"bytes":4}}')
  ON CONFLICT (organization_id) DO UPDATE SET snapshot_id = EXCLUDED.snapshot_id, built_at = EXCLUDED.built_at;
  INSERT INTO public.mcp_row_snapshot_chunks (organization_id, snapshot_id, table_name, chunk_no, payload, rows, bytes)
  VALUES ('${org}', '${snapshot}', 'requisitions', 0, 'H4sI', 1, 4) ON CONFLICT DO NOTHING;`);
const needsBuild = (org) => sql(`SELECT public.mcp_snapshot_needs_build('${org}');`, svc);

test('row snapshot: members read their organization only; outsiders, other members and anon read nothing; no API role writes', () => {
  resetFixture();
  putHead(ORG_A);
  putHead(ORG_B, '0 minutes', '30000000-0000-0000-0000-000000000002');
  assert.equal(sql(`SELECT count(*) FROM public.mcp_row_snapshot_heads;`, as(MEMBER_A)), '1');
  assert.equal(sql(`SELECT snapshot_id FROM public.mcp_row_snapshot_heads;`, as(MEMBER_A)), SNAP_1);
  assert.equal(sql(`SELECT count(*) FROM public.mcp_row_snapshot_chunks;`, as(MEMBER_A)), '1');
  assert.equal(sql(`SELECT count(*) FROM public.mcp_row_snapshot_heads;`, as(MULTI)), '2', 'a member of both sees both');
  assert.equal(sql(`SELECT count(*) FROM public.mcp_row_snapshot_heads;`, as(OUTSIDER)), '0');
  assert.equal(sql(`SELECT count(*) FROM public.mcp_row_snapshot_chunks;`, as(OUTSIDER)), '0');
  fails(`SELECT count(*) FROM public.mcp_row_snapshot_heads;`, { role: 'anon' }, /permission denied/);
  fails(`SELECT count(*) FROM public.mcp_row_snapshot_chunks;`, { role: 'anon' }, /permission denied/);
  fails(`INSERT INTO public.mcp_row_snapshot_heads (organization_id, snapshot_id, as_of, built_at, builder_version, tables) VALUES ('${ORG_A}', '${SNAP_1}', now(), now(), 't', '{}');`, as(ADMIN_A), /permission denied/);
  fails(`INSERT INTO public.mcp_row_snapshot_chunks (organization_id, snapshot_id, table_name, chunk_no, payload, rows, bytes) VALUES ('${ORG_A}', '${SNAP_1}', 'users', 0, 'x', 0, 1);`, as(ADMIN_A), /permission denied/);
  fails(`DELETE FROM public.mcp_row_snapshot_chunks;`, as(ADMIN_A), /permission denied/);
  assert.equal(sql(`SELECT count(*) FROM public.mcp_row_snapshot_chunks;`, svc), '2', 'the service role sees every row');
});

test('people names: off by default, readable by members, changed only by org admins or super admins', () => {
  resetFixture();
  assert.equal(sql(`SELECT mcp_show_people_names FROM public.organizations WHERE id = '${ORG_A}';`, as(MEMBER_A)), 'f');
  fails(`SELECT public.set_mcp_show_people_names('${ORG_A}', true);`, as(MEMBER_A), /Only organization admins/);
  fails(`SELECT public.set_mcp_show_people_names('${ORG_A}', true);`, as(ADMIN_B), /Only organization admins/);
  fails(`SELECT public.set_mcp_show_people_names('${ORG_A}', true);`, { role: 'anon' }, /permission denied/);
  sql(`SELECT public.set_mcp_show_people_names('${ORG_A}', true);`, as(ADMIN_A));
  assert.equal(sql(`SELECT mcp_show_people_names FROM public.organizations WHERE id = '${ORG_A}';`, as(MEMBER_A)), 't', 'a member reads the flag');
  assert.equal(sql(`SELECT mcp_show_people_names FROM public.organizations WHERE id = '${ORG_B}';`, svc), 'f', 'the other organization is untouched');
  sql(`SELECT public.set_mcp_show_people_names('${ORG_A}', false);`, as(SUPER));
  assert.equal(sql(`SELECT mcp_show_people_names FROM public.organizations WHERE id = '${ORG_A}';`, svc), 'f', 'a super admin can turn it off');
  fails(`SELECT public.set_mcp_show_people_names('${ORG_A}', NULL);`, as(ADMIN_A), /Enabled flag required/);
});

test('snapshot trigger (F3): missing head, a newer completed applications sync, or a request; never merely age', () => {
  resetFixture();
  assert.equal(needsBuild(ORG_A), 't', 'no head yet');
  putHead(ORG_A, '3 hours');
  assert.equal(needsBuild(ORG_A), 'f', 'a three-hour-old snapshot is still current without new data');
  sql(`INSERT INTO public.gh_sync_state VALUES ('${ORG_A}', 'applications', 'running', now());`);
  assert.equal(needsBuild(ORG_A), 'f', 'a running sync does not count');
  sql(`INSERT INTO public.gh_sync_state VALUES ('${ORG_A}', 'jobs', 'completed', now());`);
  assert.equal(needsBuild(ORG_A), 'f', 'only the applications sync counts');
  sql(`UPDATE public.gh_sync_state SET status = 'completed' WHERE resource = 'applications';`);
  assert.equal(needsBuild(ORG_A), 't', 'applications sync completed after the snapshot was built');
  putHead(ORG_A, '0 minutes', '30000000-0000-0000-0000-000000000003');
  sql(`UPDATE public.mcp_row_snapshot_heads SET built_at = now() + interval '1 second' WHERE organization_id = '${ORG_A}';`);
  assert.equal(needsBuild(ORG_A), 'f', 'rebuilt after the sync: current again');
  sql(`SELECT public.mcp_pack_request('${ORG_A}');`, as(MEMBER_A));
  assert.equal(needsBuild(ORG_A), 't', 'an explicit request forces a rebuild');
  sql(`UPDATE public.mcp_pack_runs SET last_started_at = now() WHERE organization_id = '${ORG_A}'; SELECT pg_sleep(0.02); SELECT public.mcp_pack_finish('${ORG_A}');`, svc);
  assert.equal(needsBuild(ORG_A), 'f', 'finish clears the request');
  assert.equal(needsBuild(ORG_B), 't', 'another organization with no head');
  fails(`SELECT public.mcp_snapshot_needs_build('${ORG_A}');`, as(ADMIN_A), /permission denied/);
  fails(`SELECT public.mcp_snapshot_needs_build('${ORG_A}');`, { role: 'anon' }, /permission denied/);
});

test('builder lease regression (114): a fresh pack under the scope key the builder writes is not rebuilt', () => {
  sql(`DELETE FROM public.mcp_pack_runs; DELETE FROM public.mcp_pack_cache; DELETE FROM public.mcp_audit;`);
  touch(ORG_A);
  sql(`INSERT INTO public.mcp_pack_cache (organization_id, scope_key, pack, as_of, built_at, builder_version, bytes)
       VALUES ('${ORG_A}', 'last_90d', '{}', now(), now(), 't', 2), ('${ORG_A}', 'last_365d', '{}', now(), now(), 't', 2);`);
  assert.equal(nextOrg(), 'null', 'a pack built just now under last_90d must not be rebuilt');
  sql(`UPDATE public.mcp_pack_cache SET built_at = now() - interval '61 minutes' WHERE organization_id = '${ORG_A}';`);
  assert.equal(nextOrg(), ORG_A, 'an hour-old pack is rebuilt');
});

// ── 119: a connection token (client_id claim) reaches only what its user granted ──
// Run SQL as an OAuth connection token: the user's claims plus a client_id.
function asConnection(user, client, input) {
  const claims = JSON.stringify({ sub: user, role: 'authenticated', client_id: client, scope: 'openid email profile' });
  return sql(`SET ROLE authenticated; SELECT set_config('request.jwt.claims', '${claims}', false) \\g /dev/null\n${input}`);
}
const putChunk = (org) => sql(`INSERT INTO public.mcp_row_snapshot_chunks (organization_id, snapshot_id, table_name, chunk_no, payload, rows, bytes)
  VALUES ('${org}', '30000000-0000-0000-0000-000000000001', 'events', 0, 'x', 1, 1) ON CONFLICT DO NOTHING;`);

test('119: a connection granted A cannot read B through the tables; the app sign-in still reads both', () => {
  resetFixture();
  putPack(ORG_A); putPack(ORG_B); putChunk(ORG_A); putChunk(ORG_B);
  sql(`SELECT public.mcp_set_client_organizations('${CLIENT}', ARRAY['${ORG_A}']::uuid[]);`, as(MULTI));
  const read = (scope) => asConnection(MULTI, CLIENT, `SELECT (SELECT count(*) FROM public.mcp_user_organizations('${CLIENT}')) || ',' ||
    (SELECT count(*) FROM public.mcp_pack_cache WHERE organization_id = '${scope}') || ',' ||
    (SELECT count(*) FROM public.mcp_row_snapshot_chunks WHERE organization_id = '${scope}');`);
  assert.equal(read(ORG_B), '1,0,0');
  assert.equal(read(ORG_A), '1,1,1');
  // The app's own sign-in (no client_id) is unchanged: both organizations.
  assert.equal(sql(`SELECT count(*) FROM public.mcp_pack_cache;`, as(MULTI)), '2');
  // Asking about another client id does not widen what the connection lists.
  assert.equal(asConnection(MULTI, CLIENT, `SELECT count(*) FROM public.mcp_user_organizations('some-other-client');`), '1');
});

test('119: a connection with no grant on record reaches no organization', () => {
  resetFixture();
  putPack(ORG_A);
  assert.equal(asConnection(ADMIN_A, CLIENT, `SELECT count(*) FROM public.mcp_pack_cache;`), '0');
  assert.equal(asConnection(ADMIN_A, CLIENT, `SELECT count(*) FROM public.mcp_user_organizations('${CLIENT}');`), '0');
  // The app's own sign-in keeps "nothing ticked means all".
  assert.equal(sql(`SELECT count(*) FROM public.mcp_user_organizations('${CLIENT}');`, as(ADMIN_A)), '1');
});

test('119: a connection cannot widen its own grant', () => {
  resetFixture();
  sql(`SELECT public.mcp_set_client_organizations('${CLIENT}', ARRAY['${ORG_A}']::uuid[]);`, as(MULTI));
  assert.throws(() => asConnection(MULTI, CLIENT, `SELECT public.mcp_set_client_organizations('${CLIENT}', ARRAY['${ORG_A}','${ORG_B}']::uuid[]);`), /cannot change its own access/);
  assert.throws(() => asConnection(MULTI, CLIENT, `INSERT INTO public.mcp_client_organizations (user_id, client_id, organization_id) VALUES ('${MULTI}', '${CLIENT}', '${ORG_B}');`), /row-level security/);
  asConnection(MULTI, CLIENT, `DELETE FROM public.mcp_client_organizations WHERE user_id = '${MULTI}';`);
  assert.equal(sql(`SELECT count(*) FROM public.mcp_client_organizations WHERE user_id = '${MULTI}';`), '1');
});

test('119: a connection is never a super admin', () => {
  resetFixture();
  assert.equal(sql(`SELECT public.is_super_admin();`, as(SUPER)), 't');
  sql(`SELECT public.mcp_set_client_organizations('${CLIENT}', ARRAY['${ORG_B}']::uuid[]);`, as(SUPER));
  assert.equal(asConnection(SUPER, CLIENT, `SELECT public.is_super_admin()::text || ',' || public.is_org_admin_or_super('${ORG_A}')::text;`), 'false,false');
});

test('119: the request gate lets a connection reach only what the MCP server uses', () => {
  const gate = (claims, path) => sql(`SET ROLE authenticated; SELECT set_config('request.jwt.claims', '${JSON.stringify(claims)}', false), set_config('request.path', '${path}', false) \\g /dev/null\nSELECT public.api_pre_request();`);
  const conn = { sub: MULTI, role: 'authenticated', client_id: CLIENT };
  const app = { sub: MULTI, role: 'authenticated' };
  assert.doesNotThrow(() => gate(conn, '/mcp_pack_cache'));
  assert.doesNotThrow(() => gate(conn, '/rpc/mcp_record_call'));
  for (const path of ['/candidates', '/events', '/organization_members', '/rpc/create_organization', '/rpc/accept_organization_invite', '/user_ai_vault', '/']) {
    assert.throws(() => gate(conn, path), /connected app cannot use/, path);
  }
  assert.doesNotThrow(() => gate(app, '/candidates'));
  assert.doesNotThrow(() => gate({ role: 'anon' }, '/candidates'));
});

