// Proves migration 121 (member access) on a disposable database on the local
// Postgres: a member reads only their own access row and cannot write it; an
// org admin reads and writes their own organization's rows, only for its
// members; another organization's admin sees and writes nothing; a member
// who leaves takes their row with them. Same shape as
// test-admin-organizations-db.js.
// Run with: node scripts/test-member-access-db.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const root = path.join(__dirname, '..');
const database = `proddash_member_access_${process.pid}_${Date.now()}`;
const connection = ['--host=/tmp', '--port=5432', `--username=${os.userInfo().username}`];
const env = { ...process.env, PGHOST: '/tmp', PGPORT: '5432' };
for (const key of ['PGSERVICE', 'PGSERVICEFILE', 'PGHOSTADDR', 'PGDATABASE', 'PGOPTIONS']) delete env[key];
const psqlArgs = [...connection, '--no-psqlrc', '--quiet', '--tuples-only', '--no-align', '--dbname', database, '--set=ON_ERROR_STOP=1'];

function sql(input, { role, user, client } = {}) {
  const claims = user ? JSON.stringify({ sub: user, role, ...(client ? { client_id: client } : {}) }) : '';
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
const ADMIN_B = '20000000-0000-0000-0000-00000000000b';
const MEMBER_A = '20000000-0000-0000-0000-00000000000c';
const MEMBER_A2 = '20000000-0000-0000-0000-00000000000d';
const OUTSIDER = '20000000-0000-0000-0000-00000000000e';
const INVITEE = '20000000-0000-0000-0000-00000000000f';
const INVITEE_FULL = '20000000-0000-0000-0000-000000000010';
const INVITEE_ADMIN = '20000000-0000-0000-0000-000000000011';
const as = (user) => ({ role: 'authenticated', user });
/** The same user through a connected app (an OAuth token carries client_id). */
const asApp = (user) => ({ role: 'authenticated', user, client: 'claude' });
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
    CREATE TABLE public.organizations (id uuid PRIMARY KEY, name text NOT NULL, deleted_at timestamptz);
    CREATE TABLE public.organization_members (id uuid DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, user_id uuid NOT NULL,
      role text NOT NULL CHECK (role IN ('admin','member')), UNIQUE (organization_id, user_id));
    GRANT SELECT, DELETE ON public.organization_members TO authenticated;
    CREATE FUNCTION public.is_org_member(org_id uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
      SELECT EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = auth.uid() AND organization_id = org_id);
    $$;
    CREATE FUNCTION public.is_org_admin(org_id uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
      SELECT EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = auth.uid() AND organization_id = org_id AND role = 'admin');
    $$;
    -- 119's pieces the connector block extends.
    CREATE FUNCTION public.jwt_client_id() RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
      SELECT nullif(btrim(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'client_id'), '');
    $$;
    GRANT EXECUTE ON FUNCTION public.jwt_client_id() TO PUBLIC;
    CREATE FUNCTION public.user_org_ids() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
      SELECT organization_id FROM public.organization_members WHERE user_id = auth.uid();
    $$;
    CREATE TABLE public.mcp_client_organizations (user_id uuid NOT NULL, client_id text NOT NULL,
      organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE, PRIMARY KEY (user_id, client_id, organization_id));
    ALTER TABLE public.mcp_client_organizations ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, DELETE ON public.mcp_client_organizations TO authenticated;
    GRANT SELECT ON public.organizations TO authenticated;
    CREATE POLICY own_grants ON public.mcp_client_organizations FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
    INSERT INTO public.organizations (id, name) VALUES ('${ORG_A}', 'Org A'), ('${ORG_B}', 'Org B');
    INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
      ('${ORG_A}', '${ADMIN_A}', 'admin'), ('${ORG_A}', '${MEMBER_A}', 'member'), ('${ORG_A}', '${MEMBER_A2}', 'member'),
      ('${ORG_B}', '${ADMIN_B}', 'admin');
  `);
  const migration = fs.readFileSync(path.join(root, 'supabase/migrations/121_member_access.sql'), 'utf8');
  sql(migration);
  sql(migration); // idempotent
  const parity = fs.readFileSync(path.join(root, 'supabase/migrations/122_member_access_connector_parity.sql'), 'utf8');
  sql(parity);
  sql(parity); // idempotent
  // 123 reads the organization and share tables 119 gates; reduced stand-ins.
  sql(`
    ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
    GRANT UPDATE, DELETE ON public.organizations TO authenticated;
    CREATE POLICY org_read ON public.organizations FOR SELECT TO authenticated USING (public.is_org_member(id));
    CREATE POLICY org_admin_update ON public.organizations FOR UPDATE TO authenticated USING (public.is_org_admin(id)) WITH CHECK (public.is_org_admin(id));
    CREATE POLICY org_admin_delete ON public.organizations FOR DELETE TO authenticated USING (public.is_org_admin(id));
    CREATE TABLE public.report_shares (token text PRIMARY KEY, organization_id uuid NOT NULL, created_by uuid NOT NULL, title text);
    ALTER TABLE public.report_shares ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, UPDATE ON public.report_shares TO authenticated;
    CREATE POLICY share_read ON public.report_shares FOR SELECT TO authenticated USING (public.is_org_member(organization_id));
    CREATE POLICY share_insert ON public.report_shares FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid() AND public.is_org_member(organization_id));
    CREATE POLICY share_update ON public.report_shares FOR UPDATE TO authenticated USING (public.is_org_admin(organization_id)) WITH CHECK (public.is_org_admin(organization_id));
  `);
  const readOnly = fs.readFileSync(path.join(root, 'supabase/migrations/123_connection_tokens_read_only.sql'), 'utf8');
  sql(readOnly);
  sql(readOnly); // idempotent
  // 128 (pay in the connector's row snapshot) rests on 113's tables and policies; reduced stand-ins for what they read.
  sql(`
    CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE TABLE public.gh_sync_state (organization_id uuid, resource text, status text, completed_at timestamptz);
    CREATE TABLE public.mcp_pack_runs (organization_id uuid PRIMARY KEY, requested_at timestamptz);
    DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF; END $$;
  `);
  sql(fs.readFileSync(path.join(root, 'supabase/migrations/113_mcp_filters.sql'), 'utf8'));
  const pay = fs.readFileSync(path.join(root, 'supabase/migrations/128_mcp_snapshot_pay.sql'), 'utf8');
  sql(pay);
  sql(pay); // idempotent
  // 129 (an invite carries access) rests on the invites table, its policies and
  // auth.users; reduced stand-ins, plus the old uuid overload it removes.
  sql(`
    CREATE TABLE auth.users (id uuid PRIMARY KEY, email text);
    INSERT INTO auth.users VALUES ('${INVITEE}', 'new.member@example.com'), ('${INVITEE_FULL}', 'full.member@example.com'),
      ('${INVITEE_ADMIN}', 'new.admin@example.com'), ('${OUTSIDER}', 'someone@example.com');
    CREATE TABLE public.organization_invites (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
      email text NOT NULL, role text NOT NULL, token text NOT NULL, invited_by uuid, created_at timestamptz DEFAULT now(),
      expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days', accepted_at timestamptz);
    ALTER TABLE public.organization_invites ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.organization_invites TO authenticated;
    CREATE POLICY org_invites_select ON public.organization_invites FOR SELECT USING (public.is_org_admin(organization_id));
    CREATE POLICY org_invites_insert ON public.organization_invites FOR INSERT WITH CHECK (public.is_org_admin(organization_id));
    CREATE POLICY org_invites_update ON public.organization_invites FOR UPDATE USING (public.is_org_admin(organization_id)) WITH CHECK (public.is_org_admin(organization_id));
    CREATE POLICY org_invites_delete ON public.organization_invites FOR DELETE USING (public.is_org_admin(organization_id));
    CREATE FUNCTION public.accept_organization_invite(invite_token uuid) RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
  `);
  const inviteAccess = fs.readFileSync(path.join(root, 'supabase/migrations/129_invite_access.sql'), 'utf8');
  sql(inviteAccess);
  sql(inviteAccess); // idempotent
});
after(() => {
  if (created) execFileSync('dropdb', [...connection, database], { env });
});

const restrict = (user, pages = `'{diagnose:recruiter}'`) =>
  `INSERT INTO public.member_access (organization_id, user_id, pages, locked_filters, hide_offer_pay)
   VALUES ('${ORG_A}', '${user}', ${pages}, '{"recruiterIds":["gh-recruiter-1"]}', true)
   ON CONFLICT (organization_id, user_id) DO UPDATE SET pages = excluded.pages;`;

test('an org admin restricts a member of their own organization', () => {
  sql(restrict(MEMBER_A), as(ADMIN_A));
  sql(restrict(MEMBER_A2), as(ADMIN_A));
  assert.equal(sql(`SELECT count(*) FROM public.member_access;`, as(ADMIN_A)), '2');
});

test('a member reads only their own row and cannot write any', () => {
  assert.equal(sql(`SELECT count(*) FROM public.member_access;`, as(MEMBER_A)), '1');
  assert.equal(sql(`SELECT user_id FROM public.member_access;`, as(MEMBER_A)), MEMBER_A);
  // Lifting their own restriction: no row matches the update or delete.
  assert.equal(sql(`UPDATE public.member_access SET pages = NULL WHERE user_id = '${MEMBER_A}' RETURNING 1;`, as(MEMBER_A)), '');
  assert.equal(sql(`DELETE FROM public.member_access WHERE user_id = '${MEMBER_A}' RETURNING 1;`, as(MEMBER_A)), '');
  fails(`INSERT INTO public.member_access (organization_id, user_id) VALUES ('${ORG_A}', '${MEMBER_A}');`, as(MEMBER_A), RLS);
  assert.equal(sql(`SELECT pages IS NULL FROM public.member_access WHERE user_id = '${MEMBER_A}';`), 'f', 'the restriction is untouched');
});

test('another organization\'s admin sees and writes nothing here', () => {
  assert.equal(sql(`SELECT count(*) FROM public.member_access;`, as(ADMIN_B)), '0');
  assert.equal(sql(`UPDATE public.member_access SET pages = NULL RETURNING 1;`, as(ADMIN_B)), '');
  fails(restrict(MEMBER_A).replace(ORG_A, ORG_B), as(ADMIN_B), RLS);
});

test('an admin cannot write a row for someone outside the organization, and anon reads nothing', () => {
  fails(restrict(OUTSIDER), as(ADMIN_A), RLS);
  fails(`SELECT count(*) FROM public.member_access;`, { role: 'anon' }, /permission denied/);
});

test('locked filters must be an object', () => {
  fails(`UPDATE public.member_access SET locked_filters = '[1]' WHERE user_id = '${MEMBER_A}';`, as(ADMIN_A), /member_access_locked_filters_object/);
});

test('a restricted member may still connect an app (the server applies their access, 122)', () => {
  sql(`INSERT INTO public.mcp_client_organizations VALUES ('${MEMBER_A}', 'claude', '${ORG_A}') ON CONFLICT DO NOTHING;`);
  assert.equal(sql(`SELECT public.delegated_org_allowed('${ORG_A}');`, asApp(MEMBER_A)), 't', 'the connection reaches the organization');
  sql(`SELECT public.mcp_set_client_organizations('claude', ARRAY['${ORG_A}'::uuid]);`, as(MEMBER_A));
  assert.equal(sql(`SELECT count(*) FROM public.mcp_user_organizations('claude');`, as(MEMBER_A)), '1', 'the consent page offers it');
  assert.equal(sql(`SELECT count(*) FROM pg_proc WHERE proname = 'member_access_restricted';`), '0');
});

test('a connection token reads its own restrictions, and only its own', () => {
  assert.equal(sql(`SELECT count(*) FROM public.member_access;`, asApp(MEMBER_A)), '1');
  assert.equal(sql(`SELECT user_id FROM public.member_access;`, asApp(MEMBER_A)), MEMBER_A);
  assert.equal(sql(`UPDATE public.member_access SET pages = NULL RETURNING 1;`, asApp(MEMBER_A)), '', 'and cannot lift them');
});

test('the request gate lets a connection read member_access and nothing new besides', () => {
  const gate = (route, opts) => sql(`SELECT set_config('request.path', '${route}', false) \\g /dev/null\nSELECT public.api_pre_request();`, opts);
  gate('/member_access', asApp(MEMBER_A));
  fails(`SELECT set_config('request.path', '/candidates', false) \\g /dev/null\nSELECT public.api_pre_request();`, asApp(MEMBER_A), /cannot use \/candidates/);
  gate('/candidates', as(MEMBER_A)); // the app's own sign-in is not gated
});

test('a member who leaves takes their restrictions with them', () => {
  sql(`DELETE FROM public.organization_members WHERE organization_id = '${ORG_A}' AND user_id = '${MEMBER_A2}';`);
  assert.equal(sql(`SELECT count(*) FROM public.member_access WHERE user_id = '${MEMBER_A2}';`), '0');
});

test('a connected app cannot change who sees what, even with an admin\'s grant (123)', () => {
  sql(`INSERT INTO public.mcp_client_organizations VALUES ('${ADMIN_A}', 'claude', '${ORG_A}') ON CONFLICT DO NOTHING;`);
  // The admin's own sign-in still can.
  sql(`UPDATE public.member_access SET hide_offer_pay = true WHERE user_id = '${MEMBER_A}';`, as(ADMIN_A));
  // The same admin through a connected app cannot write, update or delete.
  assert.equal(sql(`UPDATE public.member_access SET pages = NULL WHERE user_id = '${MEMBER_A}' RETURNING 1;`, asApp(ADMIN_A)), '');
  assert.equal(sql(`DELETE FROM public.member_access WHERE user_id = '${MEMBER_A}' RETURNING 1;`, asApp(ADMIN_A)), '');
  fails(`INSERT INTO public.member_access (organization_id, user_id, hide_offer_pay) VALUES ('${ORG_A}', '${ADMIN_A}', true);`, asApp(ADMIN_A), RLS);
  assert.equal(sql(`SELECT pages IS NULL FROM public.member_access WHERE user_id = '${MEMBER_A}';`), 'f', 'the restriction is untouched');
  // Nor rename the organization; a leader link can still be created, not edited.
  assert.equal(sql(`UPDATE public.organizations SET name = 'Hacked' WHERE id = '${ORG_A}' RETURNING 1;`, asApp(ADMIN_A)), '');
  assert.equal(sql(`UPDATE public.organizations SET name = 'Org A2' WHERE id = '${ORG_A}' RETURNING 1;`, as(ADMIN_A)), '1', 'the app\'s own sign-in can');
  sql(`INSERT INTO public.report_shares VALUES ('t1', '${ORG_A}', '${ADMIN_A}', 'Leader');`, asApp(ADMIN_A));
  assert.equal(sql(`UPDATE public.report_shares SET title = 'x' RETURNING 1;`, asApp(ADMIN_A)), '');
});

test('a locked filter must be a list of text values', () => {
  fails(`UPDATE public.member_access SET locked_filters = '{"recruiterIds":[123]}' WHERE user_id = '${MEMBER_A}';`, as(ADMIN_A), /member_access_locked_filters_valid/);
  fails(`UPDATE public.member_access SET locked_filters = '{"recruiterIds":"r1"}' WHERE user_id = '${MEMBER_A}';`, as(ADMIN_A), /member_access_locked_filters_valid/);
  sql(`UPDATE public.member_access SET locked_filters = '{"recruiterIds":["r1"]}' WHERE user_id = '${MEMBER_A}';`, as(ADMIN_A));
});


// ---- 128: the pay stream of the connector's row snapshot ----------------------------

const SNAP = '30000000-0000-0000-0000-000000000001';
const chunk = (table) => `('${ORG_A}', '${SNAP}', '${table}', 0, 'H4sI', 1, 4)`;

test('128: pay chunks are read by an admin and by a member who may see pay, never by a member whose pay is hidden', () => {
  sql(`DELETE FROM public.member_access; TRUNCATE public.mcp_row_snapshot_chunks, public.mcp_row_snapshot_heads;
    INSERT INTO public.mcp_row_snapshot_chunks (organization_id, snapshot_id, table_name, chunk_no, payload, rows, bytes) VALUES ${chunk('requisitions')}, ${chunk('pay')};`);
  const count = (user, opts = {}) => sql(`SELECT count(*) FROM public.mcp_row_snapshot_chunks WHERE table_name = 'pay';`, { ...as(user), ...opts });
  assert.equal(count(ADMIN_A), '1', 'an admin');
  assert.equal(count(MEMBER_A), '1', 'a member with no access row');
  sql(`INSERT INTO public.member_access (organization_id, user_id, pages, hide_offer_pay) VALUES ('${ORG_A}', '${MEMBER_A}', NULL, false);`, as(ADMIN_A));
  assert.equal(count(MEMBER_A), '1', 'a member whose pay is not hidden');
  sql(`UPDATE public.member_access SET hide_offer_pay = true WHERE user_id = '${MEMBER_A}';`, as(ADMIN_A));
  assert.equal(count(MEMBER_A), '0', 'a member whose pay is hidden');
  assert.equal(sql(`SELECT count(*) FROM public.mcp_row_snapshot_chunks;`, as(MEMBER_A)), '1', 'the other streams are still theirs');
  assert.equal(count(MEMBER_A, { client: 'claude' }), '0', 'and through a connected app');
  assert.equal(count(OUTSIDER), '0', 'someone outside the organization');
  assert.equal(count(ADMIN_B), '0', 'another organization\'s admin');
  // An admin is never restricted, even with a stray hidden-pay row.
  sql(`INSERT INTO public.member_access (organization_id, user_id, pages, hide_offer_pay) VALUES ('${ORG_A}', '${ADMIN_A}', NULL, true) ON CONFLICT (organization_id, user_id) DO UPDATE SET hide_offer_pay = true;`, as(ADMIN_A));
  assert.equal(count(ADMIN_A), '1');
});

test('128: a snapshot with no pay stream is rebuilt; one with it is current', () => {
  sql(`TRUNCATE public.mcp_row_snapshot_heads;
    INSERT INTO public.mcp_row_snapshot_heads (organization_id, snapshot_id, as_of, built_at, builder_version, timezone, tables)
    VALUES ('${ORG_A}', '${SNAP}', now(), now(), 't', 'UTC', '{"requisitions":{"chunks":1,"rows":1,"bytes":4}}');`);
  const needs = () => sql(`SELECT public.mcp_snapshot_needs_build('${ORG_A}');`, { role: 'service_role' });
  sql(`GRANT USAGE ON SCHEMA public TO service_role; GRANT SELECT ON ALL TABLES IN SCHEMA public TO service_role;`);
  assert.equal(needs(), 't');
  sql(`UPDATE public.mcp_row_snapshot_heads SET tables = tables || '{"pay":{"chunks":1,"rows":1,"bytes":4}}'::jsonb;`);
  assert.equal(needs(), 'f');
});


// ---- 129: an invite carries what the invitee may see ---------------------------------

const invite = (token, email, role, access = '') =>
  `INSERT INTO public.organization_invites (organization_id, email, role, token, invited_by${access ? ', access_pages, access_locked_filters, access_hide_offer_pay' : ''})
   VALUES ('${ORG_A}', '${email}', '${role}', '${token}', '${ADMIN_A}'${access ? `, ${access}` : ''});`;
const RESTRICTED = `'{diagnose:recruiter}', '{"recruiterIds":["gh-recruiter-1"],"functions":[]}', true`;
const accept = (token, user) => sql(`SELECT public.accept_organization_invite('${token}', '${user}') IS NOT NULL;`, as(user));

test('129: an admin writes access onto a member invite; no one else can change it', () => {
  sql(invite('tok-restricted', 'new.member@example.com', 'member', RESTRICTED), as(ADMIN_A));
  sql(invite('tok-full', 'full.member@example.com', 'member'), as(ADMIN_A));
  sql(`UPDATE public.organization_invites SET access_hide_offer_pay = true WHERE token = 'tok-full' RETURNING 1;`, as(ADMIN_A));
  sql(`UPDATE public.organization_invites SET access_hide_offer_pay = false WHERE token = 'tok-full';`, as(ADMIN_A));
  assert.equal(sql(`UPDATE public.organization_invites SET access_pages = NULL WHERE token = 'tok-restricted' RETURNING 1;`, as(MEMBER_A)), '', 'a member');
  assert.equal(sql(`UPDATE public.organization_invites SET access_pages = NULL WHERE token = 'tok-restricted' RETURNING 1;`, as(ADMIN_B)), '', 'another organization\'s admin');
  assert.equal(sql(`UPDATE public.organization_invites SET access_pages = NULL WHERE token = 'tok-restricted' RETURNING 1;`, asApp(ADMIN_A)), '', 'the admin through a connected app');
  fails(invite('tok-app', 'app@example.com', 'member'), asApp(ADMIN_A), RLS);
  assert.equal(sql(`DELETE FROM public.organization_invites WHERE token = 'tok-restricted' RETURNING 1;`, asApp(ADMIN_A)), '');
  assert.equal(sql(`SELECT access_pages FROM public.organization_invites WHERE token = 'tok-restricted';`), '{diagnose:recruiter}', 'the access is untouched');
});

test('129: an invite\'s locked filters must be lists of text, and an admin invite carries no restriction', () => {
  fails(invite('tok-bad', 'bad@example.com', 'member', `NULL, '{"recruiterIds":"r1"}', false`), as(ADMIN_A), /organization_invites_access_lock_valid/);
  fails(invite('tok-admin-bad', 'new.admin@example.com', 'admin', `NULL, NULL, true`), as(ADMIN_A), /organization_invites_admin_full_access/);
  sql(invite('tok-admin', 'new.admin@example.com', 'admin'), as(ADMIN_A));
});

test('129: accepting a member invite writes its restriction in the same step', () => {
  fails(`SELECT public.accept_organization_invite('tok-restricted', '${OUTSIDER}');`, as(OUTSIDER), /different email address/);
  assert.equal(accept('tok-restricted', INVITEE), 't');
  assert.equal(
    sql(`SELECT pages::text || ' ' || locked_filters::text || ' ' || hide_offer_pay || ' ' || (updated_by = '${ADMIN_A}') FROM public.member_access WHERE user_id = '${INVITEE}';`),
    '{diagnose:recruiter} {"functions": [], "recruiterIds": ["gh-recruiter-1"]} true true',
  );
  assert.equal(sql(`SELECT user_id FROM public.member_access;`, as(INVITEE)), INVITEE, 'the new member reads it as theirs');
  // Accepted: an admin's late edit to the invite changes nothing (the app then says to use Members).
  assert.equal(sql(`UPDATE public.organization_invites SET access_pages = NULL WHERE token = 'tok-restricted' AND accepted_at IS NULL RETURNING 1;`, as(ADMIN_A)), '');
  fails(`SELECT public.accept_organization_invite('tok-restricted', '${INVITEE}');`, as(INVITEE), /not found or expired/);
});

test('129: a full-access member invite and an admin invite leave no access row', () => {
  assert.equal(accept('tok-full', INVITEE_FULL), 't');
  assert.equal(accept('tok-admin', INVITEE_ADMIN), 't');
  assert.equal(sql(`SELECT count(*) FROM public.member_access WHERE user_id IN ('${INVITEE_FULL}', '${INVITEE_ADMIN}');`), '0');
  assert.equal(sql(`SELECT role FROM public.organization_members WHERE user_id = '${INVITEE_ADMIN}';`), 'admin');
});

test('129: no other accept path is left', () => {
  assert.equal(sql(`SELECT count(*) FROM pg_proc WHERE proname = 'accept_organization_invite';`), '1');
  assert.equal(sql(`SELECT has_function_privilege('anon', 'public.accept_organization_invite(text, uuid)', 'EXECUTE');`), 'f');
});
