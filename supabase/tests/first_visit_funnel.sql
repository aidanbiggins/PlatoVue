-- Tests for migration 135 (first-visit funnel readout) on a disposable
-- database. Run with: node scripts/test-first-visit-funnel-db.js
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

CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz);
INSERT INTO auth.users VALUES
  ('20000000-0000-0000-0000-00000000000a', 'founder-a@example.test', now() - interval '20 days'),
  ('20000000-0000-0000-0000-00000000000b', 'founder-b@example.test', NULL),
  ('20000000-0000-0000-0000-00000000000c', 'member-a@example.test', now()),
  ('20000000-0000-0000-0000-00000000000d', 'staff@example.test', now());

-- The production shapes (reduced).
CREATE TABLE public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, slug text NOT NULL UNIQUE,
  created_at timestamptz DEFAULT now(), created_by uuid REFERENCES auth.users(id), deleted_at timestamptz,
  benchmarks_opt_in boolean NOT NULL DEFAULT false, mcp_show_people_names boolean NOT NULL DEFAULT false);
CREATE TABLE public.organization_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id), role text NOT NULL CHECK (role IN ('admin','member')),
  UNIQUE (organization_id, user_id));
CREATE TABLE public.organization_settings (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE, config jsonb NOT NULL DEFAULT '{}'::jsonb);
CREATE TABLE public.gh_integrations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL UNIQUE);
CREATE TABLE public.super_admins (user_id uuid PRIMARY KEY REFERENCES auth.users(id));
CREATE TABLE public.mcp_client_organizations (
  user_id uuid NOT NULL, client_id text NOT NULL, organization_id uuid NOT NULL,
  PRIMARY KEY (user_id, client_id, organization_id));
CREATE TABLE public.product_analytics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, user_id uuid,
  event_type text NOT NULL, event_properties jsonb DEFAULT '{}'::jsonb, created_at timestamptz DEFAULT now());
-- 115's audit table, as deployed.
CREATE TABLE public.admin_audit (
  id bigserial PRIMARY KEY, user_id uuid NOT NULL, action text NOT NULL, details jsonb, at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON public.admin_audit FROM PUBLIC, anon, authenticated;
-- 133 reads these; clear_org_data is replaced by it.
CREATE TABLE public.users (user_id text PRIMARY KEY, organization_id uuid);
CREATE TABLE public.requisitions (req_id text PRIMARY KEY, organization_id uuid);
CREATE TABLE public.candidates (candidate_id text PRIMARY KEY, organization_id uuid);
CREATE TABLE public.events (event_id text PRIMARY KEY, organization_id uuid);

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

-- 133 first (the example-data column this test sets), then 135's funnel part,
-- twice to prove it reruns. :funnel_sql is 135 without its gh_ready email part
-- (the runner cuts it out; scripts/test-gh-ready-email-db.js proves that part).
SET LOCAL client_min_messages = warning;
\ir ../migrations/133_example_data_flag.sql
\i :funnel_sql
\i :funnel_sql

-- ---- grants ---------------------------------------------------------------------------
DO $$ BEGIN
  IF has_function_privilege('anon', 'public.admin_first_visit_funnel()', 'execute') THEN RAISE EXCEPTION 'anon can call admin_first_visit_funnel'; END IF;
  IF NOT has_function_privilege('authenticated', 'public.admin_first_visit_funnel()', 'execute') THEN RAISE EXCEPTION 'signed-in users cannot reach the gate'; END IF;
  IF has_function_privilege('authenticated', 'public.first_visit_org_excluded(uuid)', 'execute') THEN RAISE EXCEPTION 'signed-in users can call first_visit_org_excluded'; END IF;
  IF has_function_privilege('anon', 'public.first_visit_org_excluded(uuid)', 'execute') THEN RAISE EXCEPTION 'anon can call first_visit_org_excluded'; END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.admin_first_visit_funnel()'::regprocedure) IS NOT TRUE THEN RAISE EXCEPTION 'admin_first_visit_funnel is not SECURITY DEFINER'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'public.admin_first_visit_funnel()'::regprocedure AND proconfig @> ARRAY['search_path=""']) THEN RAISE EXCEPTION 'admin_first_visit_funnel has no fixed search_path'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'public.first_visit_org_excluded(uuid)'::regprocedure AND proconfig @> ARRAY['search_path=""']) THEN RAISE EXCEPTION 'first_visit_org_excluded has no fixed search_path'; END IF;
END $$;

-- ---- the organizations -------------------------------------------------------------------
-- a: a plain new organization in Los Angeles time, created 10 days ago at 22:00 local.
-- b: a new organization that loaded example data (kept: that is a first-visit success), no timezone (UTC).
-- e: an end-to-end test organization (left out).  f: made by staff (left out).
-- g: a new organization with Greenhouse and a timezone that is not a zone (UTC).
-- o: created 120 days ago (left out).
CREATE TEMP TABLE t_day AS SELECT ((now() AT TIME ZONE 'America/Los_Angeles')::date - 10) AS d;
INSERT INTO public.organizations (id, name, slug, created_by, created_at)
SELECT v.id::uuid, v.name, v.slug, v.creator::uuid, v.at FROM t_day, (VALUES
  ('10000000-0000-0000-0000-00000000000a', 'Alder Hiring', 'alder', '20000000-0000-0000-0000-00000000000a',
     ((SELECT d FROM t_day) + time '22:00') AT TIME ZONE 'America/Los_Angeles'),
  ('10000000-0000-0000-0000-00000000000b', 'Birch Talent', 'birch', '20000000-0000-0000-0000-00000000000b', now() - interval '5 days'),
  ('10000000-0000-0000-0000-00000000000e', 'first-run-check-2026-12-21', 'frc', '20000000-0000-0000-0000-00000000000a', now() - interval '1 day'),
  ('10000000-0000-0000-0000-00000000000f', 'Staff Sandbox', 'staff-sandbox', '20000000-0000-0000-0000-00000000000d', now() - interval '2 days'),
  ('10000000-0000-0000-0000-000000000011', 'Cedar Works', 'cedar', NULL, now() - interval '3 days'),
  ('10000000-0000-0000-0000-000000000012', 'Old Grove', 'old-grove', '20000000-0000-0000-0000-00000000000a', now() - interval '120 days')
  ) AS v(id, name, slug, creator, at);
INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'admin'),
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000c', 'member'),
  ('10000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-00000000000b', 'admin');
INSERT INTO public.organization_settings VALUES
  ('10000000-0000-0000-0000-00000000000a', '{"timezone":"America/Los_Angeles"}'),
  ('10000000-0000-0000-0000-000000000011', '{"timezone":"Not/AZone"}');
UPDATE public.organizations SET example_data_at = now() - interval '5 days' WHERE id = '10000000-0000-0000-0000-00000000000b';
INSERT INTO public.gh_integrations (organization_id) VALUES ('10000000-0000-0000-0000-000000000011');
INSERT INTO public.super_admins VALUES ('20000000-0000-0000-0000-00000000000d');
-- Staff connected an app (119); its token is never a super admin.
INSERT INTO public.mcp_client_organizations VALUES ('20000000-0000-0000-0000-00000000000d', 'claude', '10000000-0000-0000-0000-00000000000a');

-- ---- the events ------------------------------------------------------------------------------
-- Local Los Angeles times for organization a; day 0 is the day it was created.
CREATE FUNCTION pg_temp.la(p_days int, p_time time) RETURNS timestamptz LANGUAGE sql AS $$
  SELECT ((SELECT d FROM t_day) + p_days + p_time) AT TIME ZONE 'America/Los_Angeles';
$$;
INSERT INTO public.product_analytics (id, organization_id, user_id, event_type, event_properties, created_at) VALUES
  -- a: first run, a failed load with a known class and one with free text, a load, a CSV import, the panel shown and opened.
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'first_run_shown', '{"role":"admin","greenhouse_offered":true,"session_id":"sess_x"}', pg_temp.la(0, '22:05')),
  ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'sample_data_failed', '{"demo":"basic","error_class":"persist"}', pg_temp.la(0, '22:06')),
  ('30000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'sample_data_failed', '{"demo":"basic","error_class":"Jane Doe could not import"}', pg_temp.la(0, '22:07')),
  ('30000000-0000-0000-0000-900000093004', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'sample_data_loaded', '{"demo":"basic"}', pg_temp.la(0, '22:08')),
  ('30000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'csv_import_succeeded', '{"file_count":2}', pg_temp.la(0, '22:20')),
  ('30000000-0000-0000-0000-000000000006', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'first_value_shown', '{"source":"demo","flagged_count":3,"note":"free text here"}', pg_temp.la(0, '22:09')),
  ('30000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'first_value_opened', '{"kind":"role","path":"/open-req-status/req_1"}', pg_temp.la(0, '22:10')),
  -- a: Greenhouse connected, first sync ready 37 minutes later (a Greenhouse row is not needed for these).
  ('30000000-0000-0000-0000-000000000008', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'gh_connect_succeeded', '{"credential":"v3_oauth"}', pg_temp.la(1, '09:00')),
  ('30000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'gh_first_sync_ready', '{}', pg_temp.la(1, '09:37')),
  -- a: sessions. Day 0 at 23:30 local (UTC: day 1), not a return.
  ('30000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'session_started', '{"viewport":"desktop","path":"/"}', pg_temp.la(0, '23:30')),
  -- Day 1 at 00:30 local: the same UTC day as the 23:30 one, a later local day: a return.
  ('30000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000c', 'session_started', '{"viewport":"mobile"}', pg_temp.la(1, '00:30')),
  -- Day 1 again at 15:30 and 17:30 local (UTC midnight falls between them, in winter and summer time): still the one return day.
  ('30000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'session_started', '{}', pg_temp.la(1, '15:30')),
  ('30000000-0000-0000-0000-000000000013', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'session_started', '{}', pg_temp.la(1, '17:30')),
  -- Day 8: past 7 days, not counted. Day 3 by staff: not counted, nor any staff event.
  ('30000000-0000-0000-0000-000000000014', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'session_started', '{}', pg_temp.la(8, '10:00')),
  ('30000000-0000-0000-0000-000000000015', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000d', 'session_started', '{}', pg_temp.la(3, '10:00')),
  ('30000000-0000-0000-0000-000000000016', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000d', 'first_value_opened', '{"kind":"count"}', pg_temp.la(3, '10:01')),
  -- Not a funnel event.
  ('30000000-0000-0000-0000-000000000017', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'tab_view', '{}', pg_temp.la(1, '10:00')),
  -- b (example data, UTC): first run and a load, and one session the next UTC day.
  ('30000000-0000-0000-0000-000000000020', '10000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-00000000000b', 'first_run_shown', '{}', now() - interval '5 days'),
  ('30000000-0000-0000-0000-000000000021', '10000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-00000000000b', 'sample_data_loaded', '{"demo":"basic","example":true}', now() - interval '5 days'),
  ('30000000-0000-0000-0000-000000000022', '10000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-00000000000b', 'session_started', '{}', (((now() - interval '5 days') AT TIME ZONE 'UTC')::date + 1 + time '12:00') AT TIME ZONE 'UTC'),
  -- Greenhouse org: a first_run_shown that does not count.
  ('30000000-0000-0000-0000-000000000030', '10000000-0000-0000-0000-000000000011', '20000000-0000-0000-0000-00000000000a', 'first_run_shown', '{}', now() - interval '3 days'),
  -- Left-out organizations' events.
  ('30000000-0000-0000-0000-000000000040', '10000000-0000-0000-0000-00000000000e', '20000000-0000-0000-0000-00000000000a', 'sample_data_loaded', '{}', now() - interval '1 day'),
  ('30000000-0000-0000-0000-000000000041', '10000000-0000-0000-0000-00000000000f', '20000000-0000-0000-0000-00000000000d', 'sample_data_loaded', '{}', now() - interval '2 days'),
  ('30000000-0000-0000-0000-000000000042', '10000000-0000-0000-0000-000000000012', '20000000-0000-0000-0000-00000000000a', 'sample_data_loaded', '{}', now() - interval '119 days');

-- ---- who may call it ------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM public.t_as('20000000-0000-0000-0000-00000000000a'); END $$;
DO $$ BEGIN
  IF public.t_try($q$SELECT * FROM public.admin_first_visit_funnel()$q$) <> '42501' THEN RAISE EXCEPTION 'an organization admin read the funnel'; END IF;
  IF public.t_try($q$SELECT public.first_visit_org_excluded('10000000-0000-0000-0000-00000000000a')$q$) <> '42501' THEN RAISE EXCEPTION 'a signed-in user called first_visit_org_excluded'; END IF;
END $$;
DO $$ BEGIN PERFORM public.t_as(NULL); END $$;
DO $$ BEGIN
  IF public.t_try($q$SELECT * FROM public.admin_first_visit_funnel()$q$) <> '42501' THEN RAISE EXCEPTION 'a token with no user read the funnel'; END IF;
END $$;
-- Staff through a connected app is refused (is_super_admin is false for an app token).
DO $$ BEGIN PERFORM public.t_as('20000000-0000-0000-0000-00000000000d', 'claude'); END $$;
DO $$ BEGIN
  IF public.t_try($q$SELECT * FROM public.admin_first_visit_funnel()$q$) <> '42501' THEN RAISE EXCEPTION 'a connected app read the funnel'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $$ BEGIN PERFORM public.t_as(NULL); END $$;
DO $$ BEGIN
  IF public.t_try($q$SELECT * FROM public.admin_first_visit_funnel()$q$) <> '42501' THEN RAISE EXCEPTION 'anon read the funnel'; END IF;
END $$;
DO $$ BEGIN PERFORM public.t_as('20000000-0000-0000-0000-00000000000d'); END $$;
DO $$ BEGIN
  IF public.t_try($q$SELECT * FROM public.admin_first_visit_funnel()$q$) <> '42501' THEN RAISE EXCEPTION 'anon with a staff token read the funnel'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.admin_audit) THEN RAISE EXCEPTION 'a refused call wrote an audit row'; END IF;
END $$;

-- ---- a super admin reads it -------------------------------------------------------------------
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM public.t_as('20000000-0000-0000-0000-00000000000d'); END $$;
CREATE TEMP TABLE t_funnel AS SELECT * FROM public.admin_first_visit_funnel();
RESET ROLE;

DO $$
DECLARE
  a record; b record; g record;
  a_events jsonb;
BEGIN
  -- The audit row.
  IF (SELECT count(*) FROM public.admin_audit WHERE action = 'view_first_visit_funnel' AND user_id = '20000000-0000-0000-0000-00000000000d') <> 1 THEN
    RAISE EXCEPTION 'expected one audit row, got %', (SELECT count(*) FROM public.admin_audit);
  END IF;
  -- Who is in: a, b (example data kept), g. Not the test, staff-made or old organizations.
  IF (SELECT array_agg(name ORDER BY name) FROM t_funnel) <> ARRAY['Alder Hiring', 'Birch Talent', 'Cedar Works'] THEN
    RAISE EXCEPTION 'wrong organizations: %', (SELECT array_agg(name ORDER BY name) FROM t_funnel);
  END IF;
  -- Newest first.
  IF (SELECT array_agg(name) FROM t_funnel) <> ARRAY['Cedar Works', 'Birch Talent', 'Alder Hiring'] THEN
    RAISE EXCEPTION 'not newest first: %', (SELECT array_agg(name) FROM t_funnel);
  END IF;

  SELECT * INTO a FROM t_funnel WHERE organization_id = '10000000-0000-0000-0000-00000000000a';
  IF a.timezone <> 'America/Los_Angeles' THEN RAISE EXCEPTION 'a timezone %', a.timezone; END IF;
  IF a.has_greenhouse THEN RAISE EXCEPTION 'a has no Greenhouse row'; END IF;
  IF a.creator_email_confirmed IS DISTINCT FROM true THEN RAISE EXCEPTION 'a creator confirmed: %', a.creator_email_confirmed; END IF;
  IF a.first_run_shown <> 1 OR a.sample_data_loaded <> 1 OR a.sample_data_failed <> 2 THEN
    RAISE EXCEPTION 'a first run %, loaded %, failed %', a.first_run_shown, a.sample_data_loaded, a.sample_data_failed;
  END IF;
  -- The free-text class is reported as 'other', never as its text.
  IF a.sample_data_failed_classes <> ARRAY['other', 'persist'] THEN RAISE EXCEPTION 'a failed classes %', a.sample_data_failed_classes; END IF;
  IF a.gh_connect_succeeded <> 1 OR a.gh_first_sync_ready <> 1 OR a.gh_first_sync_minutes <> 37 THEN
    RAISE EXCEPTION 'a Greenhouse % % %', a.gh_connect_succeeded, a.gh_first_sync_ready, a.gh_first_sync_minutes;
  END IF;
  IF a.csv_import_succeeded <> 1 THEN RAISE EXCEPTION 'a csv %', a.csv_import_succeeded; END IF;
  -- Staff's first_value_opened is not counted.
  IF a.first_value_shown <> 1 OR a.first_value_opened <> 1 THEN RAISE EXCEPTION 'a first value % %', a.first_value_shown, a.first_value_opened; END IF;
  -- One later local day: 00:30, 15:30 and 17:30 on day 1. Not 23:30 on day 0, not day 8, not staff on day 3.
  IF a.return_days <> 1 THEN RAISE EXCEPTION 'a return days %, expected 1', a.return_days; END IF;

  -- The rows behind the numbers: exactly the counted events, codes only.
  a_events := a.events;
  IF jsonb_array_length(a_events) <> 10 THEN RAISE EXCEPTION 'a events %: %', jsonb_array_length(a_events), a_events; END IF;
  -- Came back is a count of days, so its rows are one per day: the day's first
  -- session (00:30 local), carrying that local day, not 15:30 or 17:30.
  IF (SELECT count(*) FROM jsonb_array_elements(a_events) e WHERE e ->> 'type' = 'session_started') <> a.return_days THEN
    RAISE EXCEPTION 'a session rows % but return days %', (SELECT count(*) FROM jsonb_array_elements(a_events) e WHERE e ->> 'type' = 'session_started'), a.return_days;
  END IF;
  IF (SELECT array_agg(e ->> 'id') FROM jsonb_array_elements(a_events) e WHERE e ->> 'type' = 'session_started') <> ARRAY['30000000-0000-0000-0000-000000000011'] THEN
    RAISE EXCEPTION 'a session rows %', (SELECT array_agg(e ->> 'id') FROM jsonb_array_elements(a_events) e WHERE e ->> 'type' = 'session_started');
  END IF;
  IF (SELECT e -> 'codes' FROM jsonb_array_elements(a_events) e WHERE e ->> 'id' = '30000000-0000-0000-0000-000000000011')
     <> jsonb_build_object('viewport', 'mobile', 'local_day', to_char((SELECT d FROM t_day) + 1, 'YYYY-MM-DD')) THEN
    RAISE EXCEPTION 'a return row codes %', (SELECT e -> 'codes' FROM jsonb_array_elements(a_events) e WHERE e ->> 'id' = '30000000-0000-0000-0000-000000000011');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(a_events) e WHERE e ->> 'id' IN ('30000000-0000-0000-0000-000000000010', '30000000-0000-0000-0000-000000000014', '30000000-0000-0000-0000-000000000015', '30000000-0000-0000-0000-000000000016', '30000000-0000-0000-0000-000000000017')) THEN
    RAISE EXCEPTION 'an uncounted event is in a''s rows';
  END IF;
  -- No free text: no path, no session id, no note, no raw error text.
  IF a_events::text ~ '(path|session_id|note|Jane|free text)' THEN RAISE EXCEPTION 'free text left the function: %', a_events; END IF;
  IF (SELECT e -> 'codes' FROM jsonb_array_elements(a_events) e WHERE e ->> 'id' = '30000000-0000-0000-0000-000000000006') <> '{"source":"demo","flagged_count":3}'::jsonb THEN
    RAISE EXCEPTION 'first_value_shown codes %', (SELECT e -> 'codes' FROM jsonb_array_elements(a_events) e WHERE e ->> 'id' = '30000000-0000-0000-0000-000000000006');
  END IF;
  IF (SELECT e -> 'codes' ->> 'error_class' FROM jsonb_array_elements(a_events) e WHERE e ->> 'id' = '30000000-0000-0000-0000-000000000003') <> 'other' THEN
    RAISE EXCEPTION 'a free-text class was passed on';
  END IF;
  IF (SELECT e -> 'codes' FROM jsonb_array_elements(a_events) e WHERE e ->> 'id' = '30000000-0000-0000-0000-000000000001') <> '{"role":"admin","greenhouse_offered":true}'::jsonb THEN
    RAISE EXCEPTION 'first_run_shown codes wrong';
  END IF;

  -- The example-data organization is kept, in UTC; its creator has not confirmed their email.
  SELECT * INTO b FROM t_funnel WHERE organization_id = '10000000-0000-0000-0000-00000000000b';
  IF b.timezone <> 'UTC' OR b.creator_email_confirmed IS DISTINCT FROM false THEN RAISE EXCEPTION 'b % %', b.timezone, b.creator_email_confirmed; END IF;
  IF b.first_run_shown <> 1 OR b.sample_data_loaded <> 1 OR b.return_days <> 1 THEN
    RAISE EXCEPTION 'b first run %, loaded %, returned %', b.first_run_shown, b.sample_data_loaded, b.return_days;
  END IF;
  IF b.gh_first_sync_minutes IS NOT NULL THEN RAISE EXCEPTION 'b has no Greenhouse minutes'; END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(b.events) e WHERE e ->> 'type' = 'session_started') <> b.return_days THEN
    RAISE EXCEPTION 'b session rows do not match its return days';
  END IF;

  -- The Greenhouse organization: first run not counted (null), no creator, a timezone that is not a zone reads as UTC.
  SELECT * INTO g FROM t_funnel WHERE organization_id = '10000000-0000-0000-0000-000000000011';
  IF NOT g.has_greenhouse OR g.first_run_shown IS NOT NULL OR g.creator_email_confirmed IS NOT NULL OR g.timezone <> 'UTC' THEN
    RAISE EXCEPTION 'g % % % %', g.has_greenhouse, g.first_run_shown, g.creator_email_confirmed, g.timezone;
  END IF;
  IF jsonb_array_length(g.events) <> 0 OR g.sample_data_failed_classes <> ARRAY[]::text[] THEN RAISE EXCEPTION 'g rows %', g.events; END IF;
END $$;

-- The helper answers each rule; example data alone does not leave an organization out.
DO $$ BEGIN
  IF public.first_visit_org_excluded('10000000-0000-0000-0000-00000000000a') THEN RAISE EXCEPTION 'a plain organization was left out'; END IF;
  IF public.first_visit_org_excluded('10000000-0000-0000-0000-00000000000b') THEN RAISE EXCEPTION 'an example-data organization was left out'; END IF;
  IF NOT public.first_visit_org_excluded('10000000-0000-0000-0000-00000000000e') THEN RAISE EXCEPTION 'the test prefix was kept'; END IF;
  IF NOT public.first_visit_org_excluded('10000000-0000-0000-0000-00000000000f') THEN RAISE EXCEPTION 'a staff-made organization was kept'; END IF;
  IF public.first_visit_org_excluded('10000000-0000-0000-0000-000000000011') THEN RAISE EXCEPTION 'an organization with no creator was left out'; END IF;
  -- 133's rule is unchanged: it still leaves the example-data organization out.
  IF NOT public.adoption_excluded('10000000-0000-0000-0000-00000000000b', NULL, NULL) THEN RAISE EXCEPTION '133''s meaning changed'; END IF;
END $$;

ROLLBACK;
