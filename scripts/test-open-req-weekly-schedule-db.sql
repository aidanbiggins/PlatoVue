\set ON_ERROR_STOP on
RESET ROLE;
CREATE SCHEMA cron;
CREATE TABLE cron.job(jobname text PRIMARY KEY,active boolean NOT NULL,expression text,command text);
CREATE FUNCTION cron.schedule(p_name text,p_expression text,p_command text) RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN
  INSERT INTO cron.job VALUES(p_name,true,p_expression,p_command) ON CONFLICT(jobname) DO UPDATE SET active=true,expression=excluded.expression,command=excluded.command;
  RETURN 1;
END $$;
\ir ../supabase/migrations/068_open_req_weekly_schedule.sql
BEGIN;
DELETE FROM public.open_req_snapshots;
DELETE FROM public.gh_sync_state;
DELETE FROM public.requisitions WHERE req_id LIKE 'perf-%';
DO $$ BEGIN
  IF public.next_open_req_weekly_capture('2026-03-01 18:00Z','America/Los_Angeles',1,9) <> '2026-03-02 17:00Z'::timestamptz THEN RAISE EXCEPTION 'Winter schedule drift'; END IF;
  IF public.next_open_req_weekly_capture('2026-03-07 18:00Z','America/Los_Angeles',1,9) <> '2026-03-09 16:00Z'::timestamptz THEN RAISE EXCEPTION 'DST schedule drift'; END IF;
  IF public.next_open_req_weekly_capture('2026-03-09 16:00Z','America/Los_Angeles',1,9) <> '2026-03-16 16:00Z'::timestamptz THEN RAISE EXCEPTION 'Same slot must advance'; END IF;
  BEGIN PERFORM public.next_open_req_weekly_capture(now(),'invented',1,9); RAISE EXCEPTION 'Invalid timezone accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',false);
DO $$ BEGIN
  IF (public.read_open_req_schedule('00000000-0000-0000-0000-000000000001')->>'enabled')::boolean THEN RAISE EXCEPTION 'Schedules must default off'; END IF;
  BEGIN PERFORM public.save_open_req_schedule('00000000-0000-0000-0000-000000000001',0,true,'UTC',1,9); RAISE EXCEPTION 'Member changed schedule'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.store_open_req_snapshot('00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','{}'); RAISE EXCEPTION 'Member called internal capture'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.run_open_req_weekly_captures(); RAISE EXCEPTION 'Member ran scheduler'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',false);
DO $$ BEGIN
  BEGIN PERFORM public.read_open_req_schedule('00000000-0000-0000-0000-000000000001'); RAISE EXCEPTION 'Cross-workspace schedule leak'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',false);
SELECT public.save_open_req_schedule('00000000-0000-0000-0000-000000000001',0,true,'America/Los_Angeles',1,9);
DO $$ BEGIN
  BEGIN PERFORM public.save_open_req_schedule('00000000-0000-0000-0000-000000000001',0,false,'UTC',1,9); RAISE EXCEPTION 'Stale revision overwrote schedule'; EXCEPTION WHEN serialization_failure THEN NULL; END;
END $$;
RESET ROLE;
UPDATE public.open_req_snapshot_schedules SET next_run_at=now()-interval '3 weeks';
DO $$ BEGIN
  IF public.run_open_req_weekly_captures()<>1 THEN RAISE EXCEPTION 'Missed run not captured'; END IF;
  IF (SELECT count(*) FROM open_req_snapshots)<>1 THEN RAISE EXCEPTION 'Missed weeks were fabricated'; END IF;
  IF NOT EXISTS(SELECT 1 FROM open_req_snapshots WHERE captured_at=now() AND scope_definition->'cadence'->>'timezone'='America/Los_Angeles') THEN RAISE EXCEPTION 'Missing actual-time provenance'; END IF;
  IF public.run_open_req_weekly_captures()<>0 THEN RAISE EXCEPTION 'Duplicate scheduled capture'; END IF;
END $$;
UPDATE public.open_req_snapshots SET captured_at=now()-interval '2 minutes';
UPDATE public.open_req_snapshot_schedules SET next_run_at=now()-interval '1 hour';
INSERT INTO public.gh_sync_state VALUES('00000000-0000-0000-0000-000000000001','jobs','running',NULL);
DO $$ BEGIN
  IF public.run_open_req_weekly_captures()<>0 THEN RAISE EXCEPTION 'Captured during sync'; END IF;
  IF NOT EXISTS(SELECT 1 FROM open_req_snapshot_schedules WHERE retry_after>now() AND last_error IS NOT NULL AND last_success_at=now()) THEN RAISE EXCEPTION 'Retry did not preserve prior success'; END IF;
END $$;
DELETE FROM public.gh_sync_state;
UPDATE public.open_req_snapshot_schedules SET retry_after=now()-interval '1 minute';
DO $$ BEGIN IF public.run_open_req_weekly_captures()<>1 THEN RAISE EXCEPTION 'Retry did not recover'; END IF; END $$;
DELETE FROM public.open_req_snapshots;
INSERT INTO public.open_req_snapshots(organization_id,captured_by,captured_at,scope_definition,records,source_state,mapping_config)
SELECT '00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',now()-interval '1 day','{}','[]','{}','{}' FROM generate_series(1,365);
UPDATE public.open_req_snapshot_schedules SET next_run_at=now()-interval '1 hour';
DO $$ BEGIN
  IF public.run_open_req_weekly_captures()<>0 THEN RAISE EXCEPTION 'Retention cap exceeded'; END IF;
  IF (SELECT count(*) FROM open_req_snapshots)<>365 OR EXISTS(SELECT 1 FROM open_req_snapshot_schedules WHERE enabled) THEN RAISE EXCEPTION 'Retention did not preserve history and pause scheduling'; END IF;
END $$;
UPDATE cron.job SET active=false;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',false);
DO $$ BEGIN
  IF (public.read_open_req_schedule('00000000-0000-0000-0000-000000000001')->>'workerAvailable')::boolean THEN RAISE EXCEPTION 'Disabled worker claimed available'; END IF;
  BEGIN PERFORM public.save_open_req_schedule('00000000-0000-0000-0000-000000000001',2,true,'UTC',1,9); RAISE EXCEPTION 'Enabled without a worker'; EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
