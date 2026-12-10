\set ON_ERROR_STOP on
BEGIN;
\ir ../supabase/migrations/069_open_req_targets.sql
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',false);
DO $$ DECLARE saved public.open_req_target_versions; BEGIN
  saved := public.save_open_req_target('00000000-0000-0000-0000-000000000001','req-1',0,'2026-10-01');
  IF saved.revision <> 1 OR saved.updated_by <> auth.uid() THEN RAISE EXCEPTION 'Member save or actor attribution failed'; END IF;
  BEGIN
    PERFORM public.save_open_req_target('00000000-0000-0000-0000-000000000001','req-1',0,'2026-10-02');
    RAISE EXCEPTION 'Stale write accepted';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  BEGIN
    PERFORM public.save_open_req_target('00000000-0000-0000-0000-000000000002','req-2',0,'2026-10-01');
    RAISE EXCEPTION 'Cross-workspace write accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.save_open_req_target('00000000-0000-0000-0000-000000000001','missing',0,'2026-10-01');
    RAISE EXCEPTION 'Unknown requisition accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.save_open_req_target('00000000-0000-0000-0000-000000000001','req-1',1,'infinity');
    RAISE EXCEPTION 'Invalid date accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    DELETE FROM public.open_req_target_versions;
    RAISE EXCEPTION 'History deletion permitted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',false);
DO $$ DECLARE saved public.open_req_target_versions; BEGIN
  SELECT * INTO saved FROM public.read_open_req_targets('00000000-0000-0000-0000-000000000001',ARRAY['req-1']);
  IF saved.target_date IS DISTINCT FROM date '2026-10-01' THEN RAISE EXCEPTION 'Another user cannot see target'; END IF;
  PERFORM public.save_open_req_target('00000000-0000-0000-0000-000000000001','req-1',1,null);
  IF (SELECT count(*) FROM public.open_req_target_versions) <> 2 THEN RAISE EXCEPTION 'Reset erased history'; END IF;
  SELECT * INTO saved FROM public.read_open_req_targets('00000000-0000-0000-0000-000000000001',ARRAY['req-1']);
  IF saved.revision <> 2 OR saved.target_date IS NOT NULL THEN RAISE EXCEPTION 'Reset not shared'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',false);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.open_req_target_versions) <> 0 THEN RAISE EXCEPTION 'RLS leaked another workspace'; END IF;
  BEGIN
    PERFORM public.read_open_req_targets('00000000-0000-0000-0000-000000000001',ARRAY['req-1']);
    RAISE EXCEPTION 'Cross-workspace RPC read permitted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
