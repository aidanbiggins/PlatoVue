CREATE OR REPLACE FUNCTION public.open_req_remaining_openings(p_req_id text, p_raw_data jsonb, p_reported_capacity integer)
RETURNS bigint LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
  opening_rows jsonb := p_raw_data->'openings';
  total bigint;
  valid_ids bigint;
  known_states bigint;
  remaining bigint;
BEGIN
  IF jsonb_typeof(opening_rows) IS DISTINCT FROM 'array' OR p_raw_data->'openings_observed' = 'false'::jsonb THEN
    RETURN NULL;
  END IF;
  IF p_req_id LIKE 'gh-job-%' THEN
    IF jsonb_array_length(opening_rows) = 0 AND p_raw_data->'openings_observed' IS DISTINCT FROM 'true'::jsonb AND p_reported_capacity IS DISTINCT FROM 0 THEN
      RETURN NULL;
    END IF;
    IF p_reported_capacity IS NOT NULL AND p_reported_capacity <> jsonb_array_length(opening_rows) THEN
      RETURN NULL;
    END IF;
  END IF;
  SELECT count(*), count(DISTINCT nullif(item->>'id','')),
    count(*) FILTER (WHERE lower(item->>'status') IN ('open','closed')),
    count(*) FILTER (WHERE lower(item->>'status')='open' AND nullif(item->>'application_id','') IS NULL)
  INTO total, valid_ids, known_states, remaining
  FROM jsonb_array_elements(opening_rows) item;
  RETURN CASE WHEN total=valid_ids AND total=known_states THEN remaining ELSE NULL END;
END;
$$;
REVOKE ALL ON FUNCTION public.open_req_remaining_openings(text,jsonb,integer) FROM PUBLIC, anon, authenticated;

ALTER TABLE public.open_req_snapshots ALTER COLUMN rule_version SET DEFAULT 'open-req-inventory-v2';

CREATE OR REPLACE FUNCTION public.capture_open_req_snapshot(p_org uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  snapshot_id uuid;
  stored_records jsonb;
  current_structure bigint;
  mapping jsonb;
  sync_state jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT (public.is_org_admin(p_org) OR public.is_super_admin()) THEN
    RAISE EXCEPTION 'Organization administrator required' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text, 651));
  IF (SELECT count(*) FROM public.open_req_snapshots WHERE organization_id = p_org) >= 365 THEN
    RAISE EXCEPTION 'Snapshot retention limit reached; review retention before adding another snapshot' USING ERRCODE = '54000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.open_req_snapshots WHERE organization_id = p_org AND captured_at > now() - interval '1 minute') THEN
    RAISE EXCEPTION 'A snapshot was captured recently. Reload the history before capturing another.' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.gh_sync_state WHERE organization_id = p_org
    AND resource IN ('jobs','applications','offers') AND status IN ('running','paused','pending','error','failed')) THEN
    RAISE EXCEPTION 'Wait for the recruiting data sync to complete before capturing a snapshot' USING ERRCODE = '55000';
  END IF;
  IF (SELECT count(*) FROM public.requisitions WHERE organization_id = p_org AND status IN ('Open','OnHold')) > 10000 THEN
    RAISE EXCEPTION 'The snapshot exceeds the 10000 requisition limit' USING ERRCODE = '54000';
  END IF;
  SELECT max(revision) INTO current_structure FROM public.org_structure_versions WHERE organization_id = p_org;
  SELECT coalesce(config->'stageMapping','{}'::jsonb) INTO mapping FROM public.organization_settings WHERE organization_id = p_org;
  SELECT coalesce(jsonb_agg(jsonb_build_object('resource',resource,'status',status,'completedAt',completed_at)),'[]'::jsonb)
    INTO sync_state FROM public.gh_sync_state WHERE organization_id = p_org;
  WITH pipeline AS (
    SELECT req_id, count(DISTINCT candidate_id) AS active_applications FROM public.candidates
    WHERE organization_id = p_org AND disposition = 'Active' AND (offer_accepted_at IS NULL OR offer_accepted_at > now()) GROUP BY req_id
  ) SELECT coalesce(jsonb_agg(jsonb_build_object(
    'reqId',req.req_id,'title',req.req_title,'status',req.status,'hiringManagerId',req.hiring_manager_id,
    'managerIds',coalesce(req.raw_data->'hiring_manager_ids','null'::jsonb),
    'function',req.function,'businessUnit',req.business_unit,'costCenter',req.cost_center,'level',req.level,'region',req.location_region,
    'remaining',public.open_req_remaining_openings(req.req_id,req.raw_data,req.openings_count),
    'activeApplications',coalesce(pipeline.active_applications,0),'targetStart',req.target_start_date,'sourceSyncedAt',req.synced_at
  ) ORDER BY req.req_id),'[]'::jsonb) INTO stored_records
  FROM public.requisitions req LEFT JOIN pipeline USING(req_id)
  WHERE req.organization_id=p_org AND req.status IN ('Open','OnHold') AND lower(coalesce(req.raw_status,'')) <> 'draft';
  INSERT INTO public.open_req_snapshots(organization_id,captured_by,structure_revision,rule_version,scope_definition,records,source_state,mapping_config)
    VALUES (p_org,auth.uid(),current_structure,'open-req-inventory-v2','{"inventory":"Open and paused requisitions, excluding drafts","scope":"All organization-authorized records at capture","timeBasis":"Stored-data snapshot, not simultaneous source-system state"}',stored_records,sync_state,coalesce(mapping,'{}'))
    RETURNING id INTO snapshot_id;
  RETURN jsonb_build_object('id',snapshot_id,'recordCount',jsonb_array_length(stored_records));
END;
$$;
REVOKE ALL ON FUNCTION public.capture_open_req_snapshot(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.capture_open_req_snapshot(uuid) TO authenticated;
