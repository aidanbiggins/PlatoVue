\set ON_ERROR_STOP on
RESET ROLE;
ALTER TABLE public.requisitions ADD COLUMN openings_count integer;
UPDATE public.open_req_snapshots SET captured_at = now() - interval '2 minutes';
CREATE TEMP TABLE original_captures AS SELECT id, records, rule_version FROM public.open_req_snapshots;
\ir ../supabase/migrations/066_open_req_opening_evidence.sql

DO $$
DECLARE fixture record;
BEGIN
  FOR fixture IN SELECT * FROM (VALUES
    ('gh-job-missing', '{}'::jsonb, NULL::integer, NULL::bigint),
    ('gh-job-legacy-empty', '{"openings":[]}', NULL, NULL),
    ('gh-job-reported-empty', '{"openings":[]}', 0, 0),
    ('gh-job-confirmed-empty', '{"openings":[],"openings_observed":true}', NULL, 0),
    ('gh-job-unobserved', '{"openings":[],"openings_observed":false}', 0, NULL),
    ('gh-job-disagrees', '{"openings":[{"id":1,"status":"open"}]}', 2, NULL),
    ('gh-job-complete', '{"openings":[{"id":1,"status":"open"},{"id":2,"status":"closed","application_id":123}]}', 2, 1),
    ('gh-job-old-complete', '{"openings":[{"id":1,"status":"open"}]}', NULL, 1),
    ('gh-job-duplicate', '{"openings":[{"id":1,"status":"open"},{"id":1,"status":"open"}]}', 2, NULL),
    ('gh-job-malformed', '{"openings":[null,{"id":1,"status":"open"}]}', 2, NULL),
    ('csv-empty', '{"openings":[]}', NULL, 0)
  ) AS cases(req_id, raw_data, capacity, expected)
  LOOP
    IF public.open_req_remaining_openings(fixture.req_id,fixture.raw_data,fixture.capacity) IS DISTINCT FROM fixture.expected THEN
      RAISE EXCEPTION 'Opening evidence count differs for %', fixture.req_id;
    END IF;
  END LOOP;
END;
$$;

INSERT INTO public.requisitions(organization_id,req_id,req_title,status,raw_data,openings_count) VALUES
  ('00000000-0000-0000-0000-000000000001','gh-job-legacy-empty','Missing source evidence','Open','{"openings":[]}',NULL),
  ('00000000-0000-0000-0000-000000000001','gh-job-confirmed-empty','Confirmed zero','Open','{"openings":[],"openings_observed":true}',0),
  ('00000000-0000-0000-0000-000000000001','gh-job-disagrees','Incomplete records','Open','{"openings":[{"id":1,"status":"open"}]}',2);
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',false);
SELECT public.capture_open_req_snapshot('00000000-0000-0000-0000-000000000001');
DO $$
DECLARE evidence jsonb;
BEGIN
  SELECT records INTO evidence FROM public.open_req_snapshots WHERE rule_version='open-req-inventory-v2';
  IF jsonb_array_length(evidence) <> 4 THEN RAISE EXCEPTION 'New capture lost requisitions'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(evidence) item WHERE item->>'reqId' IN ('gh-job-legacy-empty','gh-job-disagrees') AND item->'remaining' <> 'null'::jsonb) THEN
    RAISE EXCEPTION 'Unknown opening demand was captured as a known number';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(evidence) item WHERE item->>'reqId'='gh-job-confirmed-empty' AND item->>'remaining'='0') THEN
    RAISE EXCEPTION 'Confirmed zero was lost';
  END IF;
END;
$$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',false);
DO $$ BEGIN
  BEGIN
    PERFORM public.capture_open_req_snapshot('00000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'Expected member capture rejection after migration';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',false);
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM public.open_req_snapshots) THEN RAISE EXCEPTION 'Cross-org capture evidence leaked'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM original_captures original JOIN public.open_req_snapshots current USING(id) WHERE original.records IS DISTINCT FROM current.records OR original.rule_version IS DISTINCT FROM current.rule_version) THEN
    RAISE EXCEPTION 'Historical capture evidence was rewritten';
  END IF;
END $$;
SELECT 'Opening evidence v2: unknown versus zero, capacity conflicts, legacy preservation and permissions passed' AS result;

INSERT INTO public.requisitions(organization_id,req_id,req_title,status,raw_data,openings_count)
SELECT '00000000-0000-0000-0000-000000000002', 'gh-job-scale-' || series, 'Synthetic scale role', 'Open', '{"openings":[{"id":1,"status":"open"}],"openings_observed":true}'::jsonb, 1
FROM generate_series(1,10000) series;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',false);
SET statement_timeout = '5s';
SELECT public.capture_open_req_snapshot('00000000-0000-0000-0000-000000000002');
RESET statement_timeout;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.open_req_snapshots WHERE organization_id='00000000-0000-0000-0000-000000000002' AND jsonb_array_length(records)=10000 AND rule_version='open-req-inventory-v2') THEN
    RAISE EXCEPTION 'Large capture was truncated';
  END IF;
END $$;
SELECT 'Opening evidence v2: 10000-role capture within five-second statement budget passed' AS result;
