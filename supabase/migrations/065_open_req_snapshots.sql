CREATE TABLE IF NOT EXISTS public.open_req_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  captured_at timestamptz NOT NULL DEFAULT now(),
  captured_by uuid NOT NULL,
  structure_revision bigint,
  rule_version text NOT NULL DEFAULT 'open-req-inventory-v1',
  scope_definition jsonb NOT NULL,
  records jsonb NOT NULL,
  source_state jsonb NOT NULL,
  mapping_config jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS open_req_snapshots_org_time ON public.open_req_snapshots(organization_id, captured_at DESC);
ALTER TABLE public.open_req_snapshots ENABLE ROW LEVEL SECURITY;
CREATE POLICY open_req_snapshots_read ON public.open_req_snapshots FOR SELECT
  USING ((select auth.uid()) IS NOT NULL AND organization_id IN (SELECT public.user_org_ids()));
REVOKE ALL ON public.open_req_snapshots FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.open_req_snapshots TO authenticated;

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
  ), inventory AS (
    SELECT req.*, coalesce(pipeline.active_applications,0) AS active_applications,
      CASE WHEN jsonb_typeof(req.raw_data->'openings')='array' THEN req.raw_data->'openings' ELSE '[]'::jsonb END AS opening_rows,
      jsonb_typeof(req.raw_data->'openings')='array' AS has_openings
    FROM public.requisitions req LEFT JOIN pipeline USING(req_id)
    WHERE req.organization_id = p_org AND req.status IN ('Open','OnHold') AND lower(coalesce(req.raw_status,'')) <> 'draft'
  ), counted AS (
    SELECT inventory.*, stats.total, stats.valid_ids, stats.known_states, stats.remaining
    FROM inventory CROSS JOIN LATERAL (
      SELECT count(*) AS total, count(DISTINCT nullif(item->>'id','')) AS valid_ids,
        count(*) FILTER (WHERE lower(item->>'status') IN ('open','closed')) AS known_states,
        count(*) FILTER (WHERE lower(item->>'status')='open' AND nullif(item->>'application_id','') IS NULL) AS remaining
      FROM jsonb_array_elements(opening_rows) item
    ) stats
  ) SELECT coalesce(jsonb_agg(jsonb_build_object(
    'reqId',req_id,'title',req_title,'status',status,'hiringManagerId',hiring_manager_id,
    'managerIds',coalesce(raw_data->'hiring_manager_ids','null'::jsonb),
    'function',function,'businessUnit',business_unit,'costCenter',cost_center,'level',level,'region',location_region,
    'remaining',CASE WHEN has_openings AND total=valid_ids AND total=known_states THEN remaining ELSE NULL END,
    'activeApplications',active_applications,'targetStart',target_start_date,'sourceSyncedAt',synced_at
  ) ORDER BY req_id),'[]'::jsonb) INTO stored_records FROM counted;
  INSERT INTO public.open_req_snapshots(organization_id,captured_by,structure_revision,scope_definition,records,source_state,mapping_config)
    VALUES (p_org,auth.uid(),current_structure,'{"inventory":"Open and paused requisitions, excluding drafts","scope":"All organization-authorized records at capture","timeBasis":"Stored-data snapshot, not simultaneous source-system state"}',stored_records,sync_state,coalesce(mapping,'{}'))
    RETURNING id INTO snapshot_id;
  RETURN jsonb_build_object('id',snapshot_id,'recordCount',jsonb_array_length(stored_records));
END;
$$;

CREATE OR REPLACE FUNCTION public.list_open_req_snapshots(p_org uuid)
RETURNS TABLE(id uuid,captured_at timestamptz,structure_revision bigint,rule_version text,record_count integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT id,captured_at,structure_revision,rule_version,jsonb_array_length(records)
  FROM public.open_req_snapshots WHERE organization_id=p_org ORDER BY captured_at DESC LIMIT 20;
$$;
REVOKE ALL ON FUNCTION public.capture_open_req_snapshot(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_open_req_snapshots(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.capture_open_req_snapshot(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_open_req_snapshots(uuid) TO authenticated;
