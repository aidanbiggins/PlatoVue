-- Tests for migration 106 on a disposable database.
-- Run with: node scripts/test-close-anon-write-paths-db.js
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
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon');
$$;
GRANT USAGE ON SCHEMA auth TO authenticated, anon;
GRANT USAGE ON SCHEMA public TO authenticated, anon;
-- Supabase's defaults: new tables and functions are granted to anon and authenticated.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;

-- Production shapes (reduced), with the policies production carries today.
CREATE TABLE public.organization_members (organization_id uuid NOT NULL, user_id uuid NOT NULL, PRIMARY KEY (organization_id, user_id));
INSERT INTO public.organization_members VALUES
  ('a0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000001'),  -- member of A
  ('b0000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-000000000002');  -- member of B (the victim org)
CREATE FUNCTION public.user_org_ids() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT organization_id FROM public.organization_members WHERE user_id = auth.uid()
$$;

CREATE TABLE public.data_snapshots (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, snapshot_date date NOT NULL DEFAULT current_date, status text NOT NULL DEFAULT 'pending');
CREATE TABLE public.snapshot_requisitions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), snapshot_id uuid NOT NULL REFERENCES public.data_snapshots(id) ON DELETE CASCADE, organization_id uuid NOT NULL, req_id text NOT NULL, status text);
CREATE TABLE public.snapshots (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), metrics jsonb, created_at timestamptz DEFAULT now());
ALTER TABLE public.data_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.snapshot_requisitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.snapshots ENABLE ROW LEVEL SECURITY;

CREATE POLICY snapshots_select ON public.data_snapshots FOR SELECT USING (((SELECT auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));
CREATE POLICY snapshots_insert ON public.data_snapshots FOR INSERT WITH CHECK (((SELECT auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));
CREATE POLICY snapshots_update ON public.data_snapshots FOR UPDATE USING (organization_id IN (SELECT public.user_org_ids()));
CREATE POLICY snapshots_delete ON public.data_snapshots FOR DELETE USING (organization_id IN (SELECT public.user_org_ids()));
CREATE POLICY data_snapshots_insert_policy ON public.data_snapshots FOR INSERT WITH CHECK (true);
CREATE POLICY data_snapshots_update_policy ON public.data_snapshots FOR UPDATE USING (true);

CREATE POLICY snap_req_select ON public.snapshot_requisitions FOR SELECT USING (((SELECT auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));
CREATE POLICY snap_req_insert ON public.snapshot_requisitions FOR INSERT WITH CHECK (((SELECT auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));
CREATE POLICY snap_req_update ON public.snapshot_requisitions FOR UPDATE USING (organization_id IN (SELECT public.user_org_ids()));
CREATE POLICY snap_req_delete ON public.snapshot_requisitions FOR DELETE USING (organization_id IN (SELECT public.user_org_ids()));
CREATE POLICY snapshot_requisitions_insert_policy ON public.snapshot_requisitions FOR INSERT WITH CHECK (true);
CREATE POLICY snapshot_requisitions_update_policy ON public.snapshot_requisitions FOR UPDATE USING (true);

CREATE POLICY "Authenticated users can insert snapshots." ON public.snapshots FOR INSERT WITH CHECK (auth.role() = 'authenticated');
CREATE POLICY "Authenticated users can view snapshots." ON public.snapshots FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY snapshots_insert_policy ON public.snapshots FOR INSERT WITH CHECK (true);
CREATE POLICY snapshots_update_policy ON public.snapshots FOR UPDATE USING (true);

CREATE TABLE public.refresh_runs (n int);
CREATE FUNCTION public.refresh_data_window_profiles() RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ INSERT INTO public.refresh_runs VALUES (1) $$;
CREATE FUNCTION public.refresh_key_boundaries() RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ INSERT INTO public.refresh_runs VALUES (2) $$;

-- Org B's existing row, written by the service role.
INSERT INTO public.data_snapshots (id, organization_id, status) VALUES ('5b000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-00000000000b', 'complete');
INSERT INTO public.snapshot_requisitions (snapshot_id, organization_id, req_id, status) VALUES ('5b000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-00000000000b', 'REQ-B', 'open');

-- The fixture reproduces the hole: anon writes into org B and rewrites its rows.
SET LOCAL ROLE anon;
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', '', true); PERFORM set_config('request.jwt.claim.role', 'anon', true); END $$;
DO $$
DECLARE n int;
BEGIN
  INSERT INTO public.data_snapshots (organization_id, status) VALUES ('b0000000-0000-0000-0000-00000000000b', 'planted');
  UPDATE public.snapshot_requisitions SET status = 'tampered';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION 'fixture does not reproduce the open update (% rows)', n; END IF;
  PERFORM public.refresh_key_boundaries();
END $$;
RESET ROLE;
DELETE FROM public.data_snapshots WHERE status = 'planted';
UPDATE public.snapshot_requisitions SET status = 'open';

\ir ../migrations/106_close_anon_write_paths.sql
-- Rerunnable.
\ir ../migrations/106_close_anon_write_paths.sql

-- ---- anon: no writes, no refreshes ---------------------------------------------------
SET LOCAL ROLE anon;
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', '', true); PERFORM set_config('request.jwt.claim.role', 'anon', true); END $$;
DO $$ BEGIN
  BEGIN
    INSERT INTO public.data_snapshots (organization_id, status) VALUES ('b0000000-0000-0000-0000-00000000000b', 'planted');
    RAISE EXCEPTION 'anon still inserts into data_snapshots';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE public.snapshot_requisitions SET status = 'tampered';
    RAISE EXCEPTION 'anon still updates snapshot_requisitions';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.snapshots (metrics) VALUES ('{}');
    RAISE EXCEPTION 'anon still inserts into snapshots';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.refresh_data_window_profiles();
    RAISE EXCEPTION 'anon still runs refresh_data_window_profiles';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.refresh_key_boundaries();
    RAISE EXCEPTION 'anon still runs refresh_key_boundaries';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- ---- a signed-in outsider (member of A only): nothing in B ------------------------------
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', true); PERFORM set_config('request.jwt.claim.role', 'authenticated', true); END $$;
DO $$
DECLARE n int;
BEGIN
  BEGIN
    INSERT INTO public.data_snapshots (organization_id, status) VALUES ('b0000000-0000-0000-0000-00000000000b', 'planted');
    RAISE EXCEPTION 'an outsider inserts into another org''s data_snapshots';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.snapshot_requisitions (snapshot_id, organization_id, req_id) VALUES ('5b000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-00000000000b', 'REQ-X');
    RAISE EXCEPTION 'an outsider inserts into another org''s snapshot_requisitions';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE public.data_snapshots SET status = 'tampered';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'outsider update touched % data_snapshots rows', n; END IF;
  UPDATE public.snapshot_requisitions SET status = 'tampered';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'outsider update touched % snapshot_requisitions rows', n; END IF;
  BEGIN
    PERFORM count(*) FROM public.snapshots;
    RAISE EXCEPTION 'a signed-in user still reads snapshots';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.refresh_data_window_profiles();
    RAISE EXCEPTION 'a signed-in user still runs refresh_data_window_profiles';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- Their own organization still works.
  INSERT INTO public.data_snapshots (organization_id, status) VALUES ('a0000000-0000-0000-0000-00000000000a', 'pending');
END $$;
RESET ROLE;

-- ---- a member of B: reads and writes B as before ----------------------------------------
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000002', true); PERFORM set_config('request.jwt.claim.role', 'authenticated', true); END $$;
DO $$
DECLARE n int;
BEGIN
  INSERT INTO public.data_snapshots (organization_id, status) VALUES ('b0000000-0000-0000-0000-00000000000b', 'pending');
  INSERT INTO public.snapshot_requisitions (snapshot_id, organization_id, req_id) VALUES ('5b000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-00000000000b', 'REQ-B2');
  UPDATE public.snapshot_requisitions SET status = 'closed' WHERE req_id = 'REQ-B';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION 'member update touched % rows, expected 1', n; END IF;
  SELECT count(*) INTO n FROM public.data_snapshots;
  IF n <> 2 THEN RAISE EXCEPTION 'member sees % data_snapshots rows, expected 2 (B only)', n; END IF;
END $$;
RESET ROLE;

-- ---- the cron owner keeps the refreshes; the outsider wrote nothing into B ---------------
DO $$ BEGIN
  PERFORM public.refresh_data_window_profiles();
  PERFORM public.refresh_key_boundaries();
  IF EXISTS (SELECT 1 FROM public.data_snapshots WHERE status IN ('planted', 'tampered')) THEN RAISE EXCEPTION 'a planted or tampered snapshot survived'; END IF;
  IF EXISTS (SELECT 1 FROM public.snapshot_requisitions WHERE status = 'tampered' OR req_id = 'REQ-X') THEN RAISE EXCEPTION 'a tampered requisition survived'; END IF;
  IF EXISTS (SELECT 1 FROM pg_policy WHERE polname IN ('data_snapshots_insert_policy', 'data_snapshots_update_policy', 'snapshot_requisitions_insert_policy', 'snapshot_requisitions_update_policy', 'snapshots_insert_policy', 'snapshots_update_policy', 'Authenticated users can insert snapshots.', 'Authenticated users can view snapshots.')) THEN
    RAISE EXCEPTION 'an open policy is still there';
  END IF;
END $$;

ROLLBACK;
