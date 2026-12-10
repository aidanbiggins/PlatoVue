-- Tests for migration 094 (team goals) on a disposable database.
-- Run with: node scripts/test-team-goals-db.js
\set ON_ERROR_STOP on
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;

CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
GRANT USAGE ON SCHEMA auth TO authenticated, anon;
GRANT USAGE ON SCHEMA public TO authenticated, anon;

-- The production shapes the migration touches, reduced to the columns it uses.
CREATE TABLE public.organizations (id uuid PRIMARY KEY);
CREATE TABLE public.organization_members (organization_id uuid NOT NULL, user_id uuid NOT NULL, role text NOT NULL);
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
-- Supabase's default: new tables and functions are granted to anon and authenticated by name.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;

-- Org A (Contoso): an admin and a member. Org B: an outsider (its admin). A super admin in no org.
INSERT INTO public.organizations VALUES ('10000000-0000-0000-0000-00000000000a'), ('10000000-0000-0000-0000-00000000000b');
INSERT INTO public.organization_members VALUES
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'admin'),
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000002', 'member'),
  ('10000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-000000000003', 'admin');
INSERT INTO public.super_admins VALUES ('20000000-0000-0000-0000-000000000009');

\ir ../migrations/094_team_goals.sql

-- ---- Admin of A saves revision 1 (from nothing) -------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
DO $$ DECLARE saved bigint; n int; r record; BEGIN
  saved := public.save_team_goals('10000000-0000-0000-0000-00000000000a', 0, date '2026-09-28', date '2026-12-27', '  Q4 2026 ',
    '{"outreach":{"weekly_target":550},"screens":{"weekly_target":80,"weekly_weighted_target":92.5},"hires":{"weekly_target":3}}'::jsonb);
  IF saved <> 1 THEN RAISE EXCEPTION 'first save returned %, expected 1', saved; END IF;
  SELECT count(*) INTO n FROM public.team_goal_versions WHERE organization_id = '10000000-0000-0000-0000-00000000000a';
  IF n <> 6 THEN RAISE EXCEPTION 'first save wrote % rows, expected all six measures', n; END IF;
  SELECT * INTO r FROM public.team_goal_versions WHERE measure = 'screens';
  IF r.weekly_target <> 80 OR r.weekly_weighted_target <> 92.5 OR r.label <> 'Q4 2026' OR r.effective_to <> date '2026-12-27'
    OR r.updated_by <> '20000000-0000-0000-0000-000000000001' THEN RAISE EXCEPTION 'screens row wrong: %', r; END IF;
  -- A measure left out is "no goal set" (null), never 0.
  SELECT * INTO r FROM public.team_goal_versions WHERE measure = 'offers';
  IF r.weekly_target IS NOT NULL OR r.weekly_weighted_target IS NOT NULL THEN RAISE EXCEPTION 'missing measure not null: %', r; END IF;
  SELECT * INTO r FROM public.team_goal_versions WHERE measure = 'outreach';
  IF r.weekly_target <> 550 OR r.weekly_weighted_target IS NOT NULL THEN RAISE EXCEPTION 'outreach row wrong: %', r; END IF;

  -- A stale revision is rejected, and nothing is written.
  BEGIN
    PERFORM public.save_team_goals('10000000-0000-0000-0000-00000000000a', 0, date '2026-09-28', NULL, NULL, '{}'::jsonb);
    RAISE EXCEPTION 'stale save accepted';
  EXCEPTION WHEN SQLSTATE '40001' THEN NULL;
  END;
  SELECT count(*) INTO n FROM public.team_goal_versions;
  IF n <> 6 THEN RAISE EXCEPTION 'stale save wrote rows (% rows)', n; END IF;

  -- The current revision saves as revision + 1: "clear from this week" (every target null, open-ended).
  saved := public.save_team_goals('10000000-0000-0000-0000-00000000000a', 1, date '2026-10-05', NULL, NULL, '{}'::jsonb);
  IF saved <> 2 THEN RAISE EXCEPTION 'second save returned %, expected 2', saved; END IF;
  SELECT count(*) INTO n FROM public.team_goal_versions WHERE revision = 2 AND weekly_target IS NULL AND effective_to IS NULL AND label IS NULL;
  IF n <> 6 THEN RAISE EXCEPTION 'clear revision wrong (% null rows)', n; END IF;

  -- Bad input: weighted outreach, unknown measure, a string target, a long label, a Tuesday start, a negative target.
  BEGIN PERFORM public.save_team_goals('10000000-0000-0000-0000-00000000000a', 2, date '2026-10-05', NULL, NULL, '{"outreach":{"weekly_weighted_target":5}}');
    RAISE EXCEPTION 'weighted outreach accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN PERFORM public.save_team_goals('10000000-0000-0000-0000-00000000000a', 2, date '2026-10-05', NULL, NULL, '{"finals":{"weekly_target":5}}');
    RAISE EXCEPTION 'unknown measure accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN PERFORM public.save_team_goals('10000000-0000-0000-0000-00000000000a', 2, date '2026-10-05', NULL, NULL, '{"screens":{"weekly_target":"80"}}');
    RAISE EXCEPTION 'string target accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN PERFORM public.save_team_goals('10000000-0000-0000-0000-00000000000a', 2, date '2026-10-05', NULL, repeat('x', 41), '{}');
    RAISE EXCEPTION 'long label accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN PERFORM public.save_team_goals('10000000-0000-0000-0000-00000000000a', 2, date '2026-10-06', NULL, NULL, '{}');
    RAISE EXCEPTION 'Tuesday start accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN PERFORM public.save_team_goals('10000000-0000-0000-0000-00000000000a', 2, date '2026-10-05', date '2026-10-10', NULL, '{}');
    RAISE EXCEPTION 'Saturday end accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN PERFORM public.save_team_goals('10000000-0000-0000-0000-00000000000a', 2, date '2026-10-05', NULL, NULL, '{"hires":{"weekly_target":-1}}');
    RAISE EXCEPTION 'negative target accepted'; EXCEPTION WHEN check_violation THEN NULL; END;

  -- No client writes, even for an admin.
  BEGIN
    INSERT INTO public.team_goal_versions (organization_id, revision, measure, effective_from, updated_by)
      VALUES ('10000000-0000-0000-0000-00000000000a', 9, 'hires', date '2026-10-05', auth.uid());
    RAISE EXCEPTION 'admin inserted directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.team_goal_versions SET weekly_target = 1;
    RAISE EXCEPTION 'admin updated directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM public.team_goal_versions;
    RAISE EXCEPTION 'admin deleted directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

-- ---- A member reads every revision, and cannot save ---------------------------
SET LOCAL request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.team_goal_versions;
  IF n <> 12 THEN RAISE EXCEPTION 'member reads % rows, expected 12', n; END IF;
  BEGIN
    PERFORM public.save_team_goals('10000000-0000-0000-0000-00000000000a', 2, date '2026-10-05', NULL, NULL, '{"hires":{"weekly_target":4}}');
    RAISE EXCEPTION 'member saved goals';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
END $$;

-- ---- An outsider reads nothing and cannot save into another organization -------
SET LOCAL request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.team_goal_versions;
  IF n <> 0 THEN RAISE EXCEPTION 'outsider reads % rows, expected 0', n; END IF;
  BEGIN
    PERFORM public.save_team_goals('10000000-0000-0000-0000-00000000000a', 2, date '2026-10-05', NULL, NULL, '{}');
    RAISE EXCEPTION 'outsider saved into another organization';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
END $$;

-- ---- Signed out (no user) cannot save -------------------------------------------
SET LOCAL request.jwt.claim.sub = '';
DO $$ BEGIN
  BEGIN
    PERFORM public.save_team_goals('10000000-0000-0000-0000-00000000000a', 2, date '2026-10-05', NULL, NULL, '{}');
    RAISE EXCEPTION 'no user saved goals';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
END $$;

-- ---- A super admin (in no organization) may save --------------------------------
SET LOCAL request.jwt.claim.sub = '20000000-0000-0000-0000-000000000009';
DO $$ BEGIN
  IF public.save_team_goals('10000000-0000-0000-0000-00000000000a', 2, date '2026-10-05', NULL, 'H2', '{"hires":{"weekly_target":4}}') <> 3 THEN
    RAISE EXCEPTION 'super admin save did not return revision 3';
  END IF;
END $$;
RESET ROLE;

-- ---- anon: no table access and no function access -------------------------------
SET LOCAL ROLE anon;
DO $$ BEGIN
  BEGIN
    PERFORM 1 FROM public.team_goal_versions;
    RAISE EXCEPTION 'anon read team goals';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.save_team_goals('10000000-0000-0000-0000-00000000000a', 3, date '2026-10-05', NULL, NULL, '{}');
    RAISE EXCEPTION 'anon called save_team_goals';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

DO $$ BEGIN
  IF has_table_privilege('anon', 'public.team_goal_versions', 'SELECT') THEN RAISE EXCEPTION 'anon holds SELECT'; END IF;
  IF has_table_privilege('authenticated', 'public.team_goal_versions', 'INSERT')
    OR has_table_privilege('authenticated', 'public.team_goal_versions', 'UPDATE')
    OR has_table_privilege('authenticated', 'public.team_goal_versions', 'DELETE') THEN RAISE EXCEPTION 'authenticated holds a write grant'; END IF;
  IF has_function_privilege('anon', 'public.save_team_goals(uuid, bigint, date, date, text, jsonb)', 'execute') THEN RAISE EXCEPTION 'anon holds EXECUTE'; END IF;
  IF NOT has_function_privilege('authenticated', 'public.save_team_goals(uuid, bigint, date, date, text, jsonb)', 'execute') THEN RAISE EXCEPTION 'authenticated lacks EXECUTE'; END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.team_goal_versions'::regclass) THEN RAISE EXCEPTION 'RLS is off'; END IF;
END $$;
ROLLBACK;
