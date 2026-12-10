-- Tests for migration 097 (applications deleted in Greenhouse) on a disposable database.
-- Run with: node scripts/test-gh-removed-in-ats-db.js
\set ON_ERROR_STOP on
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
GRANT USAGE ON SCHEMA public TO authenticated, anon, service_role;

-- The production shapes the migration touches, reduced to the columns it uses.
CREATE TABLE public.organizations (id uuid PRIMARY KEY);
CREATE TABLE public.candidates (
  candidate_id text PRIMARY KEY,
  organization_id uuid,
  req_id text,
  disposition text,
  applied_at timestamptz,
  offer_accepted_at timestamptz,
  updated_at timestamptz DEFAULT now(),
  synced_at timestamptz NOT NULL DEFAULT now()
);
-- 049's touch trigger: a real change moves synced_at, a no-op upsert does not.
CREATE FUNCTION public.touch_synced_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN NEW.synced_at := now(); RETURN NEW; END IF;
  IF (to_jsonb(NEW) - 'synced_at' - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'synced_at' - 'updated_at') THEN
    NEW.synced_at := now();
  ELSE
    NEW.synced_at := OLD.synced_at;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_touch_synced_at BEFORE INSERT OR UPDATE ON public.candidates FOR EACH ROW EXECUTE FUNCTION public.touch_synced_at();
-- Supabase's grants on the data tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.candidates TO authenticated, service_role;
-- Supabase's default: new tables and functions are granted to anon and authenticated by name.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;

\ir ../migrations/097_gh_removed_in_ats.sql
-- Rerunnable.
\ir ../migrations/097_gh_removed_in_ats.sql

INSERT INTO public.organizations VALUES ('10000000-0000-0000-0000-00000000000a'), ('10000000-0000-0000-0000-00000000000b');

-- Rows written before the sweep (the trigger stamps synced_at = now(), so backdate it with the trigger off).
ALTER TABLE public.candidates DISABLE TRIGGER trg_touch_synced_at;
INSERT INTO public.candidates (candidate_id, organization_id, req_id, disposition, applied_at, synced_at) VALUES
  ('gh-app-1',            '10000000-0000-0000-0000-00000000000a', 'gh-job-1', 'Active',   '2026-09-01', '2026-10-01'), -- listed by the walk
  ('gh-app-900000094004', '10000000-0000-0000-0000-00000000000a', 'gh-job-1', 'Active',   '2026-09-20', '2026-10-02'), -- not listed: pending
  ('gh-app-3',            '10000000-0000-0000-0000-00000000000a', 'gh-job-1', 'Active',   '2026-09-01', '2026-10-04 07:00+00'), -- re-synced after the sweep began
  ('gh-app-4',            '10000000-0000-0000-0000-00000000000a', 'gh-job-1', 'Active',   '2026-10-04 07:00+00', '2026-10-01'), -- applied after the sweep began
  ('gh-app-5',            '10000000-0000-0000-0000-00000000000a', 'gh-job-1', 'Rejected', '2026-09-01', '2026-10-01'), -- marked earlier, listed again
  ('gh-app-6',            '10000000-0000-0000-0000-00000000000a', 'gh-job-1', 'Rejected', '2026-09-01', '2026-10-01'), -- marked earlier, still gone
  ('csv-cand-1',          '10000000-0000-0000-0000-00000000000a', 'csv-1',    'Active',   '2026-09-01', '2026-10-01'), -- not a Greenhouse row
  ('gh-app-12a',          '10000000-0000-0000-0000-00000000000a', 'gh-job-1', 'Active',   '2026-09-01', '2026-10-01'), -- not a Greenhouse id
  ('gh-app-1234567890123456', '10000000-0000-0000-0000-00000000000a', 'gh-job-1', 'Active', '2026-09-01', '2026-10-01'), -- too long to be one
  ('gh-app-9',            '10000000-0000-0000-0000-00000000000b', 'gh-job-9', 'Active',   '2026-09-01', '2026-10-01'); -- another org
UPDATE public.candidates SET removed_in_ats_at = '2026-10-01' WHERE candidate_id IN ('gh-app-5', 'gh-app-6');
UPDATE public.candidates SET removed_in_ats_at = '2026-10-01' WHERE candidate_id = 'gh-app-9';
ALTER TABLE public.candidates ENABLE TRIGGER trg_touch_synced_at;

-- ---- the column ----------------------------------------------------------------
DO $$ BEGIN
  IF (SELECT data_type FROM information_schema.columns WHERE table_name = 'candidates' AND column_name = 'removed_in_ats_at') <> 'timestamp with time zone' THEN
    RAISE EXCEPTION 'removed_in_ats_at is not timestamptz';
  END IF;
  IF (SELECT count(*) FROM pg_indexes WHERE indexname = 'idx_candidates_org_removed_in_ats') <> 1 THEN RAISE EXCEPTION 'partial index missing'; END IF;
END $$;

-- ---- a sweep, as the service role -------------------------------------------------
SET LOCAL ROLE service_role;
INSERT INTO public.gh_presence_seen (organization_id, sweep_started_at, chunk, gh_application_ids) VALUES
  ('10000000-0000-0000-0000-00000000000a', '2026-10-04 06:00+00', 'page-1', ARRAY[1, 5]::bigint[]),
  -- the other org's sweep saw gh-app-9 at the same instant: it must not leak
  ('10000000-0000-0000-0000-00000000000b', '2026-10-04 06:00+00', 'page-1', ARRAY[9]::bigint[]),
  -- an older sweep of org A: not this sweep's
  ('10000000-0000-0000-0000-00000000000a', '2026-10-03 06:00+00', 'page-1', ARRAY[900000094004, 6]::bigint[]);
-- Rewriting a chunk is harmless (a page fetched twice).
INSERT INTO public.gh_presence_seen (organization_id, sweep_started_at, chunk, gh_application_ids)
  VALUES ('10000000-0000-0000-0000-00000000000a', '2026-10-04 06:00+00', 'page-1', ARRAY[1, 5]::bigint[])
  ON CONFLICT (organization_id, sweep_started_at, chunk) DO UPDATE SET gh_application_ids = EXCLUDED.gh_application_ids;

DO $$
DECLARE r jsonb;
BEGIN
  r := public.gh_presence_pending('10000000-0000-0000-0000-00000000000a', '2026-10-04 06:00+00', 50);
  -- Only the old, unseen, unmarked Greenhouse application: not gh-app-3 / gh-app-4
  -- (written after the sweep began), not the marked ones, never a non-Greenhouse row.
  IF r->'ids' <> '["gh-app-900000094004"]'::jsonb THEN RAISE EXCEPTION 'pending ids %', r; END IF;
  IF (r->>'pending')::int <> 1 THEN RAISE EXCEPTION 'pending count %', r; END IF;
  -- total: Greenhouse applications of the org not marked (1, 900000094004, 3, 4).
  IF (r->>'total')::int <> 4 THEN RAISE EXCEPTION 'total %', r; END IF;
  IF (r->>'marked')::int <> 0 THEN RAISE EXCEPTION 'marked %', r; END IF;
  -- The limit is honoured.
  IF jsonb_array_length(public.gh_presence_pending('10000000-0000-0000-0000-00000000000a', '2026-10-04 06:00+00', 0)->'ids') <> 0 THEN RAISE EXCEPTION 'limit ignored'; END IF;
END $$;

-- The edge function marks a 404'd application (PostgREST update) ...
UPDATE public.candidates SET removed_in_ats_at = '2026-10-04 08:00+00'
 WHERE organization_id = '10000000-0000-0000-0000-00000000000a' AND candidate_id IN ('gh-app-900000094004') AND removed_in_ats_at IS NULL;
DO $$
DECLARE r jsonb;
BEGIN
  -- ... which moves synced_at, so browsers' delta caches pick it up.
  IF (SELECT synced_at FROM public.candidates WHERE candidate_id = 'gh-app-900000094004') < now() - interval '1 minute' THEN
    RAISE EXCEPTION 'marking did not bump synced_at';
  END IF;
  r := public.gh_presence_pending('10000000-0000-0000-0000-00000000000a', '2026-10-04 06:00+00', 50);
  IF r->'ids' <> '[]'::jsonb OR (r->>'marked')::int <> 1 THEN RAISE EXCEPTION 'after marking %', r; END IF;
END $$;

DO $$
DECLARE cleared int;
BEGIN
  cleared := public.gh_presence_finish('10000000-0000-0000-0000-00000000000a', '2026-10-04 06:00+00');
  -- gh-app-5 was listed again: unmarked. gh-app-6 still gone: stays marked.
  IF cleared <> 1 THEN RAISE EXCEPTION 'cleared %', cleared; END IF;
  IF (SELECT removed_in_ats_at FROM public.candidates WHERE candidate_id = 'gh-app-5') IS NOT NULL THEN RAISE EXCEPTION 'gh-app-5 still marked'; END IF;
  IF (SELECT synced_at FROM public.candidates WHERE candidate_id = 'gh-app-5') < now() - interval '1 minute' THEN RAISE EXCEPTION 'unmarking did not bump synced_at'; END IF;
  IF (SELECT removed_in_ats_at FROM public.candidates WHERE candidate_id = 'gh-app-6') IS NULL THEN RAISE EXCEPTION 'gh-app-6 unmarked'; END IF;
  IF (SELECT removed_in_ats_at FROM public.candidates WHERE candidate_id = 'gh-app-900000094004') IS NULL THEN RAISE EXCEPTION 'the deleted application lost its mark'; END IF;
  -- The other org is untouched, and its sweep's seen ids remain.
  IF (SELECT removed_in_ats_at FROM public.candidates WHERE candidate_id = 'gh-app-9') IS NULL THEN RAISE EXCEPTION 'other org unmarked'; END IF;
  IF (SELECT count(*) FROM public.gh_presence_seen WHERE organization_id = '10000000-0000-0000-0000-00000000000b') <> 1 THEN RAISE EXCEPTION 'other org seen ids deleted'; END IF;
  -- This sweep's seen ids are gone; another sweep's are not this function's business.
  IF (SELECT count(*) FROM public.gh_presence_seen WHERE organization_id = '10000000-0000-0000-0000-00000000000a' AND sweep_started_at = '2026-10-04 06:00+00') <> 0 THEN RAISE EXCEPTION 'seen ids kept'; END IF;
  -- Non-Greenhouse rows were never touched.
  IF EXISTS (SELECT 1 FROM public.candidates WHERE candidate_id IN ('csv-cand-1', 'gh-app-12a', 'gh-app-1234567890123456') AND removed_in_ats_at IS NOT NULL) THEN RAISE EXCEPTION 'a non-Greenhouse row was marked'; END IF;
END $$;
RESET ROLE;

-- ---- access: only the service role ---------------------------------------------------
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM 1 FROM public.gh_presence_seen;
    RAISE EXCEPTION 'authenticated read gh_presence_seen';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.gh_presence_pending('10000000-0000-0000-0000-00000000000a', now(), 1);
    RAISE EXCEPTION 'authenticated called gh_presence_pending';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.gh_presence_finish('10000000-0000-0000-0000-00000000000a', now());
    RAISE EXCEPTION 'authenticated called gh_presence_finish';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

DO $$ BEGIN
  IF has_table_privilege('anon', 'public.gh_presence_seen', 'SELECT') OR has_table_privilege('authenticated', 'public.gh_presence_seen', 'SELECT') THEN RAISE EXCEPTION 'a client role holds SELECT'; END IF;
  IF has_table_privilege('authenticated', 'public.gh_presence_seen', 'INSERT') THEN RAISE EXCEPTION 'authenticated holds INSERT'; END IF;
  IF NOT has_table_privilege('service_role', 'public.gh_presence_seen', 'INSERT') THEN RAISE EXCEPTION 'service_role lacks INSERT'; END IF;
  IF has_function_privilege('anon', 'public.gh_presence_pending(uuid, timestamptz, integer)', 'execute') THEN RAISE EXCEPTION 'anon holds EXECUTE'; END IF;
  IF NOT has_function_privilege('service_role', 'public.gh_presence_finish(uuid, timestamptz)', 'execute') THEN RAISE EXCEPTION 'service_role lacks EXECUTE'; END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.gh_presence_seen'::regclass) THEN RAISE EXCEPTION 'RLS is off'; END IF;
  -- The snapshot count leaves removed applications out.
  IF position('removed_in_ats_at IS NULL' in pg_get_functiondef('public.store_open_req_snapshot(uuid,uuid,jsonb)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'store_open_req_snapshot still counts removed applications';
  END IF;
  IF has_function_privilege('authenticated', 'public.store_open_req_snapshot(uuid,uuid,jsonb)', 'execute') THEN RAISE EXCEPTION 'authenticated can store snapshots directly'; END IF;
END $$;
ROLLBACK;
