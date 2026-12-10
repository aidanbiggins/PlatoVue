CREATE TABLE public.open_req_snapshot_schedules (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  timezone text NOT NULL DEFAULT 'UTC',
  weekday integer NOT NULL DEFAULT 1 CHECK (weekday BETWEEN 0 AND 6),
  hour integer NOT NULL DEFAULT 9 CHECK (hour BETWEEN 0 AND 23),
  revision bigint NOT NULL DEFAULT 1,
  updated_by uuid NOT NULL,
  next_run_at timestamptz,
  retry_after timestamptz,
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_error text
);
ALTER TABLE public.open_req_snapshot_schedules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.open_req_snapshot_schedules FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.next_open_req_weekly_capture(p_after timestamptz,p_timezone text,p_weekday integer,p_hour integer)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE local_due timestamp; due timestamptz;
BEGIN
  IF p_after IS NULL OR p_timezone IS NULL OR p_weekday IS NULL OR p_hour IS NULL OR p_weekday NOT BETWEEN 0 AND 6 OR p_hour NOT BETWEEN 0 AND 23
    OR NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name=p_timezone) THEN
    RAISE EXCEPTION 'Invalid weekly capture schedule' USING ERRCODE='22023';
  END IF;
  local_due := date_trunc('week',p_after AT TIME ZONE p_timezone) + make_interval(days => (p_weekday+6)%7,hours => p_hour);
  due := local_due AT TIME ZONE p_timezone;
  IF due <= p_after THEN due := (local_due + interval '7 days') AT TIME ZONE p_timezone; END IF;
  RETURN due;
END;
$$;
REVOKE ALL ON FUNCTION public.next_open_req_weekly_capture(timestamptz,text,integer,integer) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.store_open_req_snapshot(p_org uuid,p_actor uuid,p_cadence jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE snapshot_id uuid; stored_records jsonb; current_structure bigint; mapping jsonb; sync_state jsonb;
BEGIN
  IF p_actor IS NULL THEN RAISE EXCEPTION 'Capture authorization is missing' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text,651));
  IF (SELECT count(*) FROM public.open_req_snapshots WHERE organization_id=p_org) >= 365 THEN
    RAISE EXCEPTION 'Snapshot retention limit reached' USING ERRCODE='54000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.open_req_snapshots WHERE organization_id=p_org AND captured_at > now()-interval '1 minute') THEN
    RAISE EXCEPTION 'A snapshot was captured recently' USING ERRCODE='55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.gh_sync_state WHERE organization_id=p_org AND resource IN ('jobs','applications','offers') AND status IN ('running','paused','pending','error','failed')) THEN
    RAISE EXCEPTION 'Wait for the recruiting data sync to complete' USING ERRCODE='55000';
  END IF;
  IF (SELECT count(*) FROM public.requisitions WHERE organization_id=p_org AND status IN ('Open','OnHold')) > 10000 THEN
    RAISE EXCEPTION 'Snapshot exceeds the 10000 requisition limit' USING ERRCODE='54000';
  END IF;
  SELECT max(revision) INTO current_structure FROM public.org_structure_versions WHERE organization_id=p_org;
  SELECT coalesce(config->'stageMapping','{}'::jsonb) INTO mapping FROM public.organization_settings WHERE organization_id=p_org;
  SELECT coalesce(jsonb_agg(jsonb_build_object('resource',resource,'status',status,'completedAt',completed_at)),'[]'::jsonb) INTO sync_state FROM public.gh_sync_state WHERE organization_id=p_org;
  WITH pipeline AS (
    SELECT req_id,count(DISTINCT candidate_id) AS active_applications FROM public.candidates
    WHERE organization_id=p_org AND disposition='Active' AND (offer_accepted_at IS NULL OR offer_accepted_at>now()) GROUP BY req_id
  ) SELECT coalesce(jsonb_agg(jsonb_build_object(
    'reqId',req.req_id,'title',req.req_title,'status',req.status,'hiringManagerId',req.hiring_manager_id,
    'managerIds',coalesce(req.raw_data->'hiring_manager_ids','null'::jsonb),
    'function',req.function,'businessUnit',req.business_unit,'costCenter',req.cost_center,'level',req.level,'region',req.location_region,
    'remaining',public.open_req_remaining_openings(req.req_id,req.raw_data,req.openings_count),
    'activeApplications',coalesce(pipeline.active_applications,0),'targetStart',req.target_start_date,'sourceSyncedAt',req.synced_at
  ) ORDER BY req.req_id),'[]'::jsonb) INTO stored_records
  FROM public.requisitions req LEFT JOIN pipeline USING(req_id)
  WHERE req.organization_id=p_org AND req.status IN ('Open','OnHold') AND lower(coalesce(req.raw_status,''))<>'draft';
  INSERT INTO public.open_req_snapshots(organization_id,captured_by,structure_revision,rule_version,scope_definition,records,source_state,mapping_config)
  VALUES(p_org,p_actor,current_structure,'open-req-inventory-v2',jsonb_build_object('inventory','Open and paused requisitions, excluding drafts','scope','All organization-authorized records at capture','timeBasis','Stored-data snapshot, not simultaneous source-system state','cadence',p_cadence),stored_records,sync_state,coalesce(mapping,'{}')) RETURNING id INTO snapshot_id;
  RETURN jsonb_build_object('id',snapshot_id,'recordCount',jsonb_array_length(stored_records));
END;
$$;
REVOKE ALL ON FUNCTION public.store_open_req_snapshot(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.capture_open_req_snapshot(p_org uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT (public.is_org_admin(p_org) OR public.is_super_admin()) THEN RAISE EXCEPTION 'Organization administrator required' USING ERRCODE='42501'; END IF;
  RETURN public.store_open_req_snapshot(p_org,auth.uid(),'{"mode":"manual"}');
END;
$$;
REVOKE ALL ON FUNCTION public.capture_open_req_snapshot(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.capture_open_req_snapshot(uuid) TO authenticated;

CREATE FUNCTION public.open_req_schedule_worker_available()
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE installed boolean := false;
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM cron.job WHERE jobname=''open-req-weekly-snapshots'' AND active)' INTO installed;
  END IF;
  RETURN installed;
END;
$$;
REVOKE ALL ON FUNCTION public.open_req_schedule_worker_available() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.read_open_req_schedule(p_org uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE settings jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.user_org_ids() AS allowed(id) WHERE allowed.id=p_org) THEN RAISE EXCEPTION 'Workspace access required' USING ERRCODE='42501'; END IF;
  SELECT jsonb_build_object('enabled',enabled,'timezone',timezone,'weekday',weekday,'hour',hour,'revision',revision,'nextRunAt',next_run_at,'lastAttemptAt',last_attempt_at,'lastSuccessAt',last_success_at,'lastError',last_error)
  INTO settings FROM public.open_req_snapshot_schedules WHERE organization_id=p_org;
  RETURN coalesce(settings,'{"enabled":false,"timezone":"UTC","weekday":1,"hour":9,"revision":0,"nextRunAt":null,"lastAttemptAt":null,"lastSuccessAt":null,"lastError":null}'::jsonb)
    || jsonb_build_object('workerAvailable',public.open_req_schedule_worker_available());
END;
$$;
REVOKE ALL ON FUNCTION public.read_open_req_schedule(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.read_open_req_schedule(uuid) TO authenticated;

CREATE FUNCTION public.save_open_req_schedule(p_org uuid,p_expected_revision bigint,p_enabled boolean,p_timezone text,p_weekday integer,p_hour integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE current_revision bigint; next_due timestamptz;
BEGIN
  IF auth.uid() IS NULL OR NOT (public.is_org_admin(p_org) OR public.is_super_admin()) THEN RAISE EXCEPTION 'Organization administrator required' USING ERRCODE='42501'; END IF;
  IF p_enabled IS NULL OR p_expected_revision IS NULL OR p_expected_revision<0 THEN RAISE EXCEPTION 'Invalid schedule settings' USING ERRCODE='22023'; END IF;
  next_due := public.next_open_req_weekly_capture(now(),p_timezone,p_weekday,p_hour);
  IF p_enabled AND NOT public.open_req_schedule_worker_available() THEN RAISE EXCEPTION 'Weekly capture worker is not installed' USING ERRCODE='55000'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text,681));
  SELECT revision INTO current_revision FROM public.open_req_snapshot_schedules WHERE organization_id=p_org;
  IF coalesce(current_revision,0)<>p_expected_revision THEN RAISE EXCEPTION 'Schedule changed; reload before saving' USING ERRCODE='40001'; END IF;
  INSERT INTO public.open_req_snapshot_schedules(organization_id,enabled,timezone,weekday,hour,revision,updated_by,next_run_at)
  VALUES(p_org,p_enabled,p_timezone,p_weekday,p_hour,1,auth.uid(),CASE WHEN p_enabled THEN next_due END)
  ON CONFLICT(organization_id) DO UPDATE SET enabled=excluded.enabled,timezone=excluded.timezone,weekday=excluded.weekday,hour=excluded.hour,revision=open_req_snapshot_schedules.revision+1,updated_by=excluded.updated_by,next_run_at=excluded.next_run_at,retry_after=NULL,last_error=NULL;
  RETURN public.read_open_req_schedule(p_org);
END;
$$;
REVOKE ALL ON FUNCTION public.save_open_req_schedule(uuid,bigint,boolean,text,integer,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_open_req_schedule(uuid,bigint,boolean,text,integer,integer) TO authenticated;

CREATE FUNCTION public.run_open_req_weekly_captures()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE schedule record; captured integer := 0;
BEGIN
  FOR schedule IN SELECT * FROM public.open_req_snapshot_schedules WHERE enabled AND next_run_at<=now() AND (retry_after IS NULL OR retry_after<=now()) ORDER BY next_run_at LIMIT 20 FOR UPDATE SKIP LOCKED LOOP
    BEGIN
      PERFORM public.store_open_req_snapshot(schedule.organization_id,schedule.updated_by,jsonb_build_object('mode','weekly','timezone',schedule.timezone,'scheduledFor',schedule.next_run_at,'missedRunPolicy','Capture current state once; never reconstruct missed weeks'));
      UPDATE public.open_req_snapshot_schedules SET last_attempt_at=now(),last_success_at=now(),last_error=NULL,retry_after=NULL,next_run_at=public.next_open_req_weekly_capture(now(),schedule.timezone,schedule.weekday,schedule.hour) WHERE organization_id=schedule.organization_id;
      captured := captured+1;
    EXCEPTION
      WHEN program_limit_exceeded THEN
        UPDATE public.open_req_snapshot_schedules SET enabled=false,next_run_at=NULL,last_attempt_at=now(),last_error='Capture paused: retention or inventory size limit reached. An administrator must review it; nothing was deleted.',revision=revision+1 WHERE organization_id=schedule.organization_id;
      WHEN OTHERS THEN
        UPDATE public.open_req_snapshot_schedules SET last_attempt_at=now(),retry_after=now()+interval '1 hour',last_error='Capture did not complete. The worker will retry after one hour; no historical state was invented.' WHERE organization_id=schedule.organization_id;
    END;
  END LOOP;
  RETURN captured;
END;
$$;
REVOKE ALL ON FUNCTION public.run_open_req_weekly_captures() FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
  IF to_regnamespace('cron') IS NOT NULL THEN
    PERFORM cron.schedule('open-req-weekly-snapshots','*/10 * * * *','select public.run_open_req_weekly_captures()');
  END IF;
END $$;
