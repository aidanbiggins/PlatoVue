\set ON_ERROR_STOP on
RESET ROLE;
\ir ../supabase/migrations/067_open_req_history_listing.sql
BEGIN;
DELETE FROM public.open_req_snapshots;
INSERT INTO public.open_req_snapshots (organization_id,captured_by,captured_at,scope_definition,records,source_state,mapping_config)
SELECT '00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',now() - sequence.day * interval '1 day','{}','[]','{}','{}'
FROM generate_series(1,365) AS sequence(day);
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',false);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.list_open_req_snapshots('00000000-0000-0000-0000-000000000001')) <> 365 THEN RAISE EXCEPTION 'Older captures are inaccessible'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',false);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.list_open_req_snapshots('00000000-0000-0000-0000-000000000001')) THEN RAISE EXCEPTION 'History listing crossed workspace boundary'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
