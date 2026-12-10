\set ON_ERROR_STOP on
CREATE TABLE public.requisitions(organization_id uuid,req_id text,req_title text,status text,raw_status text,hiring_manager_id text,raw_data jsonb,function text,business_unit text,cost_center text,level text,location_region text,target_start_date timestamptz,synced_at timestamptz);
CREATE TABLE public.candidates(organization_id uuid,req_id text,candidate_id text,disposition text,offer_accepted_at timestamptz);
CREATE TABLE public.organization_settings(organization_id uuid,config jsonb);
CREATE TABLE public.gh_sync_state(organization_id uuid,resource text,status text,completed_at timestamptz);
INSERT INTO requisitions VALUES ('00000000-0000-0000-0000-000000000001','req-1','Synthetic Engineer','Open','open','gh-hm-1','{"openings":[{"id":1,"status":"open"},{"id":2,"status":"open"},{"id":3,"status":"closed","application_id":42}]}','Engineering',null,null,null,null,null,now());
INSERT INTO candidates VALUES
  ('00000000-0000-0000-0000-000000000001','req-1','application-1','Active',null),
  ('00000000-0000-0000-0000-000000000001','req-1','application-2','Active',now()),
  ('00000000-0000-0000-0000-000000000002','req-2','application-3','Active',null);
\ir ../supabase/migrations/065_open_req_snapshots.sql
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',false);
SELECT public.capture_open_req_snapshot('00000000-0000-0000-0000-000000000001');
DO $$ DECLARE evidence jsonb; BEGIN
  SELECT records INTO evidence FROM open_req_snapshots LIMIT 1;
  IF jsonb_array_length(evidence) <> 1 OR evidence->0->>'remaining' <> '2' OR evidence->0->>'activeApplications' <> '1' THEN RAISE EXCEPTION 'Snapshot counts do not reconcile'; END IF;
  IF evidence::text LIKE '%application-1%' THEN RAISE EXCEPTION 'Application-level identity persisted'; END IF;
  BEGIN
    PERFORM public.capture_open_req_snapshot('00000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'Expected rapid duplicate capture rejection';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',false);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.list_open_req_snapshots('00000000-0000-0000-0000-000000000001')) <> 1 THEN RAISE EXCEPTION 'Member history read failed'; END IF;
  BEGIN
    PERFORM public.capture_open_req_snapshot('00000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'Expected member capture rejection';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',false);
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM public.list_open_req_snapshots('00000000-0000-0000-0000-000000000001')) THEN RAISE EXCEPTION 'Cross-org snapshot metadata leak'; END IF;
  IF EXISTS(SELECT 1 FROM public.open_req_snapshots) THEN RAISE EXCEPTION 'Cross-org snapshot record leak'; END IF;
  BEGIN
    PERFORM public.capture_open_req_snapshot('00000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'Expected cross-org capture rejection';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT 'Open Req snapshots: counts, privacy, authorization and duplicate-capture checks passed' AS result;
