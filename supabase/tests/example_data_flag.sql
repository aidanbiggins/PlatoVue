-- Tests for migration 133 (example-data flag, adoption exclusion rule) on a
-- disposable database. Run with: node scripts/test-example-data-flag-db.js
\set ON_ERROR_STOP on
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;

CREATE SCHEMA auth;
-- Read the way Supabase reads the token: one claims object (sub, and client_id for a connected app).
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid;
$$;
GRANT USAGE ON SCHEMA auth TO authenticated, anon;
GRANT USAGE ON SCHEMA public TO authenticated, anon;
-- Supabase's defaults: new tables and functions are granted to anon and authenticated.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;

CREATE TABLE auth.users (id uuid PRIMARY KEY, email text);
INSERT INTO auth.users VALUES
  ('20000000-0000-0000-0000-00000000000a', 'admin-a@example.test'),
  ('20000000-0000-0000-0000-00000000000b', 'admin-b@example.test'),
  ('20000000-0000-0000-0000-00000000000c', 'member-a@example.test'),
  ('20000000-0000-0000-0000-00000000000d', 'staff@example.test');

-- The production shapes (reduced): organizations as today (before 133), members, staff.
CREATE TABLE public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, slug text NOT NULL UNIQUE,
  created_at timestamptz DEFAULT now(), created_by uuid REFERENCES auth.users(id), deleted_at timestamptz,
  benchmarks_opt_in boolean NOT NULL DEFAULT false, mcp_show_people_names boolean NOT NULL DEFAULT false);
CREATE TABLE public.organization_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id), role text NOT NULL CHECK (role IN ('admin','member')),
  UNIQUE (organization_id, user_id));
CREATE TABLE public.super_admins (user_id uuid PRIMARY KEY REFERENCES auth.users(id));
CREATE TABLE public.mcp_client_organizations (
  user_id uuid NOT NULL, client_id text NOT NULL, organization_id uuid NOT NULL,
  PRIMARY KEY (user_id, client_id, organization_id));
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
CREATE POLICY organizations_select ON public.organizations FOR SELECT USING (true);

-- 119's membership checks, as deployed.
CREATE FUNCTION public.jwt_client_id() RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT nullif(btrim(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'client_id'), '');
$$;
CREATE FUNCTION public.delegated_org_allowed(org_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.jwt_client_id() IS NULL
      OR EXISTS (SELECT 1 FROM public.mcp_client_organizations c
                  WHERE c.user_id = auth.uid() AND c.client_id = public.jwt_client_id() AND c.organization_id = org_id);
$$;
CREATE FUNCTION public.is_org_admin(org_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.organization_members
                  WHERE user_id = auth.uid() AND organization_id = org_id AND role = 'admin')
     AND public.delegated_org_allowed(org_id);
$$;
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.jwt_client_id() IS NULL AND EXISTS (SELECT 1 FROM public.super_admins WHERE user_id = auth.uid());
$$;

-- The data tables clear_org_data empties (reduced to the org key).
CREATE TABLE public.users (user_id text PRIMARY KEY, organization_id uuid);
CREATE TABLE public.requisitions (req_id text PRIMARY KEY, organization_id uuid);
CREATE TABLE public.candidates (candidate_id text PRIMARY KEY, organization_id uuid);
CREATE TABLE public.events (event_id text PRIMARY KEY, organization_id uuid);
CREATE TABLE public.product_analytics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, user_id uuid,
  event_type text NOT NULL, event_properties jsonb DEFAULT '{}'::jsonb, created_at timestamptz DEFAULT now());

-- clear_org_data as deployed: 028's body, then 043 closed it to the client.
CREATE OR REPLACE FUNCTION clear_org_data(p_org_id UUID) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET statement_timeout = '300s' AS $$
DECLARE v_events INT; v_candidates INT; v_requisitions INT; v_users INT;
BEGIN
  IF p_org_id IS NULL THEN RAISE EXCEPTION 'p_org_id is required'; END IF;
  DELETE FROM events WHERE organization_id = p_org_id; GET DIAGNOSTICS v_events = ROW_COUNT;
  DELETE FROM candidates WHERE organization_id = p_org_id; GET DIAGNOSTICS v_candidates = ROW_COUNT;
  DELETE FROM requisitions WHERE organization_id = p_org_id; GET DIAGNOSTICS v_requisitions = ROW_COUNT;
  DELETE FROM users WHERE organization_id = p_org_id; GET DIAGNOSTICS v_users = ROW_COUNT;
  RETURN jsonb_build_object('events', v_events, 'candidates', v_candidates, 'requisitions', v_requisitions, 'users', v_users);
END; $$;
REVOKE EXECUTE ON FUNCTION public.clear_org_data(uuid) FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.clear_org_data(uuid) FROM PUBLIC;

-- Two organizations with an admin each, a member in A, staff, a test org and a staff-made org.
INSERT INTO public.organizations (id, name, slug, created_by) VALUES
  ('10000000-0000-0000-0000-00000000000a', 'Acme Hiring', 'acme', '20000000-0000-0000-0000-00000000000a'),
  ('10000000-0000-0000-0000-00000000000b', 'Beta Talent', 'beta', '20000000-0000-0000-0000-00000000000b'),
  ('10000000-0000-0000-0000-00000000000e', 'first-run-check-2026-12-21', 'frc', '20000000-0000-0000-0000-00000000000a'),
  ('10000000-0000-0000-0000-00000000000f', 'Staff Sandbox', 'staff-sandbox', '20000000-0000-0000-0000-00000000000d');
INSERT INTO public.organizations (id, name, slug, created_by, deleted_at) VALUES
  ('10000000-0000-0000-0000-000000000010', 'Gone Co', 'gone', '20000000-0000-0000-0000-00000000000a', now());
INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'admin'),
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000c', 'member'),
  ('10000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-00000000000b', 'admin'),
  ('10000000-0000-0000-0000-000000000010', '20000000-0000-0000-0000-00000000000a', 'admin');
INSERT INTO public.super_admins VALUES ('20000000-0000-0000-0000-00000000000d');
-- Admin A granted a connected app organization A (119), so is_org_admin passes for that token.
INSERT INTO public.mcp_client_organizations VALUES ('20000000-0000-0000-0000-00000000000a', 'claude', '10000000-0000-0000-0000-00000000000a');

-- Runs a statement as the current role and returns 'ok' or the SQLSTATE it raised.
CREATE FUNCTION public.t_try(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE;
END; $$;
-- Signs in as a user (and optionally through a connected app) for the rest of the transaction.
CREATE FUNCTION public.t_as(p_user text, p_client text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',
    CASE WHEN p_user IS NULL THEN '' ELSE (jsonb_build_object('sub', p_user)
      || CASE WHEN p_client IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('client_id', p_client) END)::text END, true);
$$;

\ir ../migrations/133_example_data_flag.sql
-- Rerunnable (quietly: the column is already there).
SET LOCAL client_min_messages = warning;
\ir ../migrations/133_example_data_flag.sql

-- ---- grants ---------------------------------------------------------------------------
DO $$ BEGIN
  IF has_function_privilege('anon', 'public.set_example_data(uuid,boolean)', 'execute') THEN RAISE EXCEPTION 'anon can call set_example_data'; END IF;
  IF NOT has_function_privilege('authenticated', 'public.set_example_data(uuid,boolean)', 'execute') THEN RAISE EXCEPTION 'signed-in users cannot call set_example_data'; END IF;
  IF has_function_privilege('authenticated', 'public.adoption_excluded(uuid,uuid,jsonb)', 'execute') THEN RAISE EXCEPTION 'signed-in users can call adoption_excluded'; END IF;
  IF has_function_privilege('anon', 'public.adoption_excluded(uuid,uuid,jsonb)', 'execute') THEN RAISE EXCEPTION 'anon can call adoption_excluded'; END IF;
  IF has_function_privilege('authenticated', 'public.clear_org_data(uuid)', 'execute') THEN RAISE EXCEPTION 'the migration reopened clear_org_data to signed-in users'; END IF;
  IF has_function_privilege('anon', 'public.clear_org_data(uuid)', 'execute') THEN RAISE EXCEPTION 'the migration reopened clear_org_data to anon'; END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.set_example_data(uuid,boolean)'::regprocedure) IS NOT TRUE THEN RAISE EXCEPTION 'set_example_data is not SECURITY DEFINER'; END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.adoption_excluded(uuid,uuid,jsonb)'::regprocedure) IS NOT TRUE THEN RAISE EXCEPTION 'adoption_excluded is not SECURITY DEFINER'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'public.set_example_data(uuid,boolean)'::regprocedure AND proconfig @> ARRAY['search_path=""']) THEN RAISE EXCEPTION 'set_example_data has no fixed search_path'; END IF;
  -- Signed-in users still read the organization row, so the app reads the column with it.
  IF NOT has_column_privilege('authenticated', 'public.organizations', 'example_data_at', 'select') THEN RAISE EXCEPTION 'signed-in users cannot read example_data_at'; END IF;
  IF (SELECT example_data_at FROM public.organizations WHERE id = '10000000-0000-0000-0000-00000000000a') IS NOT NULL THEN RAISE EXCEPTION 'the flag starts set'; END IF;
END $$;

-- ---- an org admin sets and clears it -------------------------------------------------
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM public.t_as('20000000-0000-0000-0000-00000000000a'); END $$;
DO $$
DECLARE v_first timestamptz; v_again timestamptz;
BEGIN
  v_first := public.set_example_data('10000000-0000-0000-0000-00000000000a', true);
  IF v_first IS NULL THEN RAISE EXCEPTION 'set returned no time'; END IF;
  IF (SELECT example_data_at FROM public.organizations WHERE id = '10000000-0000-0000-0000-00000000000a') IS DISTINCT FROM v_first THEN
    RAISE EXCEPTION 'the admin could not set the flag';
  END IF;
  -- A retry keeps the first time.
  v_again := public.set_example_data('10000000-0000-0000-0000-00000000000a', true);
  IF v_again IS DISTINCT FROM v_first THEN RAISE EXCEPTION 'a second set moved the time'; END IF;
  IF public.set_example_data('10000000-0000-0000-0000-00000000000a', false) IS NOT NULL THEN RAISE EXCEPTION 'clear returned a time'; END IF;
  IF (SELECT example_data_at FROM public.organizations WHERE id = '10000000-0000-0000-0000-00000000000a') IS NOT NULL THEN
    RAISE EXCEPTION 'the admin could not clear the flag';
  END IF;
  -- Clearing twice is fine.
  PERFORM public.set_example_data('10000000-0000-0000-0000-00000000000a', false);
  -- A deleted organization is not found; nulls are refused.
  IF public.t_try($q$SELECT public.set_example_data('10000000-0000-0000-0000-000000000010', true)$q$) <> 'P0002' THEN RAISE EXCEPTION 'a deleted organization was flagged'; END IF;
  IF public.t_try($q$SELECT public.set_example_data(NULL, true)$q$) <> '22023' THEN RAISE EXCEPTION 'a null organization was not refused'; END IF;
  IF public.t_try($q$SELECT public.set_example_data('10000000-0000-0000-0000-00000000000a', NULL)$q$) <> '22023' THEN RAISE EXCEPTION 'a null value was not refused'; END IF;
END $$;
-- Set again for the refusal checks below.
DO $$ BEGIN PERFORM public.set_example_data('10000000-0000-0000-0000-00000000000a', true); END $$;
RESET ROLE;

-- ---- a member, another org's admin, a connected app and a token with no user cannot ----
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM public.t_as('20000000-0000-0000-0000-00000000000c'); END $$;
DO $$ BEGIN
  IF public.t_try($q$SELECT public.set_example_data('10000000-0000-0000-0000-00000000000a', false)$q$) <> '42501' THEN RAISE EXCEPTION 'a member cleared the flag'; END IF;
END $$;
DO $$ BEGIN PERFORM public.t_as('20000000-0000-0000-0000-00000000000b'); END $$;
DO $$ BEGIN
  IF public.t_try($q$SELECT public.set_example_data('10000000-0000-0000-0000-00000000000a', false)$q$) <> '42501' THEN RAISE EXCEPTION 'another organization''s admin cleared the flag'; END IF;
  IF public.t_try($q$SELECT public.set_example_data('10000000-0000-0000-0000-00000000000b', true)$q$) <> 'ok' THEN RAISE EXCEPTION 'admin B could not flag their own organization'; END IF;
END $$;
DO $$ BEGIN PERFORM public.t_as('20000000-0000-0000-0000-00000000000a', 'claude'); END $$;
DO $$ BEGIN
  -- The app's grant covers organization A, so is_org_admin passes; the function still refuses it.
  IF NOT public.is_org_admin('10000000-0000-0000-0000-00000000000a') THEN RAISE EXCEPTION 'fixture: the app token should pass is_org_admin'; END IF;
  IF public.t_try($q$SELECT public.set_example_data('10000000-0000-0000-0000-00000000000a', false)$q$) <> '42501' THEN RAISE EXCEPTION 'a connected app cleared the flag'; END IF;
END $$;
DO $$ BEGIN PERFORM public.t_as(NULL); END $$;
DO $$ BEGIN
  IF public.t_try($q$SELECT public.set_example_data('10000000-0000-0000-0000-00000000000a', false)$q$) <> '42501' THEN RAISE EXCEPTION 'a token with no user cleared the flag'; END IF;
END $$;
RESET ROLE;

SET LOCAL ROLE anon;
DO $$ BEGIN PERFORM public.t_as(NULL); END $$;
DO $$ BEGIN
  IF public.t_try($q$SELECT public.set_example_data('10000000-0000-0000-0000-00000000000a', false)$q$) <> '42501' THEN RAISE EXCEPTION 'anon cleared the flag'; END IF;
END $$;
RESET ROLE;

DO $$ BEGIN
  IF (SELECT example_data_at FROM public.organizations WHERE id = '10000000-0000-0000-0000-00000000000a') IS NULL THEN
    RAISE EXCEPTION 'a refused caller changed the flag';
  END IF;
END $$;

-- ---- a super admin can, and clear_org_data clears it --------------------------------------
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM public.t_as('20000000-0000-0000-0000-00000000000d'); END $$;
DO $$ BEGIN
  IF public.t_try($q$SELECT public.set_example_data('10000000-0000-0000-0000-00000000000b', false)$q$) <> 'ok' THEN RAISE EXCEPTION 'a super admin could not clear the flag'; END IF;
  IF public.t_try($q$SELECT public.set_example_data('10000000-0000-0000-0000-00000000000b', true)$q$) <> 'ok' THEN RAISE EXCEPTION 'a super admin could not set the flag'; END IF;
  -- Still not callable from the client, staff included.
  IF public.t_try($q$SELECT public.clear_org_data('10000000-0000-0000-0000-00000000000a')$q$) <> '42501' THEN RAISE EXCEPTION 'clear_org_data is callable from the client'; END IF;
END $$;
RESET ROLE;

INSERT INTO public.users VALUES ('u-a', '10000000-0000-0000-0000-00000000000a'), ('u-b', '10000000-0000-0000-0000-00000000000b');
INSERT INTO public.requisitions VALUES ('r-a', '10000000-0000-0000-0000-00000000000a'), ('r-b', '10000000-0000-0000-0000-00000000000b');
INSERT INTO public.candidates VALUES ('c-a', '10000000-0000-0000-0000-00000000000a');
INSERT INTO public.events VALUES ('e-a', '10000000-0000-0000-0000-00000000000a');
DO $$
DECLARE v_result jsonb;
BEGIN
  v_result := public.clear_org_data('10000000-0000-0000-0000-00000000000a');
  IF v_result ->> 'requisitions' <> '1' OR v_result ->> 'events' <> '1' OR v_result ->> 'enrichment_metadata' <> '0' THEN
    RAISE EXCEPTION 'clear_org_data returned %', v_result;
  END IF;
  IF (SELECT example_data_at FROM public.organizations WHERE id = '10000000-0000-0000-0000-00000000000a') IS NOT NULL THEN
    RAISE EXCEPTION 'clear_org_data left the flag set';
  END IF;
  IF EXISTS (SELECT 1 FROM public.requisitions WHERE organization_id = '10000000-0000-0000-0000-00000000000a') THEN RAISE EXCEPTION 'rows left behind'; END IF;
  -- Only that organization.
  IF (SELECT example_data_at FROM public.organizations WHERE id = '10000000-0000-0000-0000-00000000000b') IS NULL THEN
    RAISE EXCEPTION 'clear_org_data cleared another organization''s flag';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.requisitions WHERE organization_id = '10000000-0000-0000-0000-00000000000b') THEN RAISE EXCEPTION 'another organization lost rows'; END IF;
END $$;

-- ---- adoption_excluded: each rule, and a plain case --------------------------------------
DO $$
DECLARE
  org_a CONSTANT uuid := '10000000-0000-0000-0000-00000000000a';
  org_b CONSTANT uuid := '10000000-0000-0000-0000-00000000000b';
  admin_a CONSTANT uuid := '20000000-0000-0000-0000-00000000000a';
  staff CONSTANT uuid := '20000000-0000-0000-0000-00000000000d';
BEGIN
  -- Organization A holds real data now (cleared above); B holds example data.
  IF public.adoption_excluded(org_a, admin_a, '{"tab":"overview"}') IS DISTINCT FROM false THEN RAISE EXCEPTION 'a plain row was excluded'; END IF;
  IF public.adoption_excluded(org_a, admin_a) IS DISTINCT FROM false THEN RAISE EXCEPTION 'a plain row without properties was excluded'; END IF;
  IF public.adoption_excluded(org_a, NULL, NULL) IS DISTINCT FROM false THEN RAISE EXCEPTION 'a row with no user was excluded (or null)'; END IF;
  IF public.adoption_excluded(NULL, NULL, NULL) IS DISTINCT FROM false THEN RAISE EXCEPTION 'all-null is not false'; END IF;
  IF public.adoption_excluded(org_a, admin_a, '{"example":false}') IS DISTINCT FROM false THEN RAISE EXCEPTION 'example=false was excluded'; END IF;
  -- Staff.
  IF NOT public.adoption_excluded(org_a, staff) THEN RAISE EXCEPTION 'a super admin was counted'; END IF;
  -- The end-to-end test organization prefix.
  IF NOT public.adoption_excluded('10000000-0000-0000-0000-00000000000e', admin_a) THEN RAISE EXCEPTION 'a first-run-check- organization was counted'; END IF;
  -- An organization a super admin created.
  IF NOT public.adoption_excluded('10000000-0000-0000-0000-00000000000f', admin_a) THEN RAISE EXCEPTION 'a staff-made organization was counted'; END IF;
  -- An event recorded on example data.
  IF NOT public.adoption_excluded(org_a, admin_a, '{"example":true}') THEN RAISE EXCEPTION 'an example-data event was counted'; END IF;
  -- An organization that holds example data now.
  IF NOT public.adoption_excluded(org_b, '20000000-0000-0000-0000-00000000000b') THEN RAISE EXCEPTION 'an example-data organization was counted'; END IF;
END $$;

-- Signed-in users and anon cannot call it, even for themselves.
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM public.t_as('20000000-0000-0000-0000-00000000000a'); END $$;
DO $$ BEGIN
  IF public.t_try($q$SELECT public.adoption_excluded('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a')$q$) <> '42501' THEN
    RAISE EXCEPTION 'a signed-in user called adoption_excluded';
  END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $$ BEGIN
  IF public.t_try($q$SELECT public.adoption_excluded('10000000-0000-0000-0000-00000000000a', NULL)$q$) <> '42501' THEN RAISE EXCEPTION 'anon called adoption_excluded'; END IF;
END $$;
RESET ROLE;

-- ---- the weekly-active-users readout in docs runs on the helper ---------------------------
-- Dated in last week (UTC), whatever today is.
CREATE TEMP TABLE t_week AS SELECT ((date_trunc('week', now() AT TIME ZONE 'UTC') - interval '1 week') AT TIME ZONE 'UTC') AS monday;
INSERT INTO public.product_analytics (organization_id, user_id, event_type, event_properties, created_at)
SELECT v.org::uuid, v.usr::uuid, v.kind, v.props::jsonb, t.monday + v.offset_hours * interval '1 hour'
  FROM t_week t, (VALUES
  -- Counted: admin A on real data twice, and the member of A once: 2 people, 1 organization.
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'tab_view', '{"example":false}', 10),
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'session_started', '{}', 34),
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000c', 'session_started', '{}', 58),
  -- Left out: staff, an example-data event (the week before), the example-data organization, the test organization.
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000d', 'session_started', '{}', 11),
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000c', 'tab_view', '{"example":true}', -100),
  ('10000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-00000000000b', 'session_started', '{}', 12),
  ('10000000-0000-0000-0000-00000000000e', '20000000-0000-0000-0000-00000000000a', 'session_started', '{}', 13)
  ) AS v(org, usr, kind, props, offset_hours);

-- Run the doc's query as written and read its rows back (the runner passes wau_out, a scratch file).
CREATE TEMP TABLE wau (week_start date, weekly_active_users bigint, active_orgs bigint);
\pset format unaligned
\pset tuples_only on
\pset fieldsep ','
\o :wau_out
\ir ../../docs/adoption-metrics.sql
\o
COPY wau FROM :'wau_out' WITH (FORMAT csv);
DO $$
DECLARE v_monday date := (SELECT (monday AT TIME ZONE 'UTC')::date FROM t_week);
BEGIN
  IF (SELECT count(*) FROM wau) <> 1 THEN RAISE EXCEPTION 'expected one counted week, got %', (SELECT count(*) FROM wau); END IF;
  IF (SELECT week_start FROM wau) <> v_monday THEN RAISE EXCEPTION 'the counted week starts %, expected %', (SELECT week_start FROM wau), v_monday; END IF;
  IF (SELECT weekly_active_users FROM wau) <> 2 THEN RAISE EXCEPTION 'expected 2 weekly active users, got %', (SELECT weekly_active_users FROM wau); END IF;
  IF (SELECT active_orgs FROM wau) <> 1 THEN RAISE EXCEPTION 'expected 1 active organization, got %', (SELECT active_orgs FROM wau); END IF;
END $$;

ROLLBACK;
