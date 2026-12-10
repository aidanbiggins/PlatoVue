-- 106: close two paths anyone holding the public anon key could use.
--
-- Both predate self-serve sign-up, but open sign-up puts them in front of
-- more strangers. Found by reading production (2026-10-08); neither is in an
-- earlier migration (drift).
--
-- 1. Snapshot tables accept anyone's writes. data_snapshots and
--    snapshot_requisitions carry INSERT policies WITH CHECK (true) and UPDATE
--    policies USING (true) for every role, beside the scoped ones from 008.
--    Policies are OR-ed, so anon could insert rows tagged with any
--    organization_id (snapshotService reads them inside that org's
--    workspace) or rewrite every org's rows with one unfiltered PATCH.
--    public.snapshots (no organization column, unused by the app) let any
--    signed-in user read and write every row. All three tables are empty.
--    After: only the scoped policies remain (snapshots_* and snap_req_*,
--    member of the row's organization); public.snapshots has none, so only
--    the service role reaches it; anon keeps no write grant on any of them.
--
-- 2. refresh_data_window_profiles() and refresh_key_boundaries() are the
--    nightly whole-database refreshes (every organization; hundreds of thousands of events for a large org). They are SECURITY DEFINER and anon and authenticated could
--    call them through /rest/v1/rpc, a cheap way to load a database that has
--    already hit statement timeouts and IO limits. pg_cron runs them as
--    postgres, which keeps EXECUTE; so does service_role.
--
-- Verify after applying: as anon and as a signed-in non-member, an insert
-- naming another organization fails and an unfiltered update touches 0 rows;
-- as a member it succeeds (supabase/tests/close_anon_write_paths.sql proves
-- the same on a disposable database).
--
-- Idempotent; skips objects an environment does not have. Not applied
-- automatically.

DO $$
BEGIN
  IF to_regclass('public.data_snapshots') IS NOT NULL THEN
    DROP POLICY IF EXISTS data_snapshots_insert_policy ON public.data_snapshots;
    DROP POLICY IF EXISTS data_snapshots_update_policy ON public.data_snapshots;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.data_snapshots FROM anon;
  END IF;

  IF to_regclass('public.snapshot_requisitions') IS NOT NULL THEN
    DROP POLICY IF EXISTS snapshot_requisitions_insert_policy ON public.snapshot_requisitions;
    DROP POLICY IF EXISTS snapshot_requisitions_update_policy ON public.snapshot_requisitions;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.snapshot_requisitions FROM anon;
  END IF;

  IF to_regclass('public.snapshots') IS NOT NULL THEN
    DROP POLICY IF EXISTS snapshots_insert_policy ON public.snapshots;
    DROP POLICY IF EXISTS snapshots_update_policy ON public.snapshots;
    DROP POLICY IF EXISTS "Authenticated users can insert snapshots." ON public.snapshots;
    DROP POLICY IF EXISTS "Authenticated users can view snapshots." ON public.snapshots;
    REVOKE ALL ON public.snapshots FROM anon, authenticated;
  END IF;

  IF to_regprocedure('public.refresh_data_window_profiles()') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.refresh_data_window_profiles() FROM PUBLIC, anon, authenticated;
  END IF;
  IF to_regprocedure('public.refresh_key_boundaries()') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.refresh_key_boundaries() FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
