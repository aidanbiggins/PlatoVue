-- 097: applications deleted in Greenhouse leave PlatoVue's numbers.
--
-- Harvest has no deletion feed. A delta pass (updated_after /
-- last_activity_after) never sees a row that no longer exists, and a full
-- pass only upserts, so an application deleted in Greenhouse kept its row
-- here forever, with its offer, interviews, scorecards and stage events
-- (2026-10-04: a test application deleted from JR900001 still showed as a
-- pending offer on the Command Center).
--
-- greenhouse-backfill now runs a presence sweep once a day (resource
-- 'application_presence' in gh_sync_state): it lists every application id
-- Greenhouse still has (GET /v1/applications, ids only), and after a COMPLETE
-- walk checks each PlatoVue application the walk did not list with
-- GET /v1/applications/{id}. Only a 404 marks the row removed. The mark is
-- soft and reversible: candidates.removed_in_ats_at is set, nothing is
-- deleted, and the next sweep (or the next applications pass that sees the
-- application) clears it again. The app drops marked applications, and
-- every event of theirs, at its data boundary.
--
-- This file:
--   1. candidates.removed_in_ats_at (+ a partial index over the marked rows).
--   2. gh_presence_seen: the ids a sweep has seen so far, one row per Harvest
--      page (an id array), so a sweep survives many 25-second invocations.
--      Greenhouse ids only, never candidate data. Service role only.
--   3. gh_presence_pending / gh_presence_finish: the set-based halves of a
--      sweep, run by the service role from greenhouse-backfill.
--   4. store_open_req_snapshot: the snapshot's active-application count
--      leaves out removed applications (otherwise unchanged from 068).
--
-- Writing removed_in_ats_at changes the row, so trg_touch_synced_at (049)
-- bumps synced_at and every browser's delta cache picks the change up.
--
-- Idempotent. Rerunnable. Not applied automatically.

-- ============================================
-- 1. The mark
-- ============================================

ALTER TABLE public.candidates ADD COLUMN IF NOT EXISTS removed_in_ats_at timestamptz;

COMMENT ON COLUMN public.candidates.removed_in_ats_at IS
  'When a Greenhouse presence sweep found this application deleted in Greenhouse (GET /v1/applications/{id} returned 404). Null = present. Soft and reversible: cleared when Greenhouse lists the application again. The app leaves marked applications and their events out of every number.';

-- Few rows (only the marked ones): the unmark step and the clients'
-- "which applications are removed" reads walk this, never the table.
CREATE INDEX IF NOT EXISTS idx_candidates_org_removed_in_ats
  ON public.candidates (organization_id, candidate_id)
  WHERE removed_in_ats_at IS NOT NULL;

-- ============================================
-- 2. Sweep progress
-- ============================================

CREATE TABLE IF NOT EXISTS public.gh_presence_seen (
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- gh_sync_state.started_at of the 'application_presence' row: one sweep.
  sweep_started_at TIMESTAMPTZ NOT NULL,
  -- 'page-<n>' for the walk's n-th Harvest page, 'verified-<id>' for a batch
  -- the per-application check found present. Rewriting a chunk is harmless,
  -- so a page fetched twice (an invocation cut off mid-page) is idempotent.
  chunk TEXT NOT NULL,
  gh_application_ids BIGINT[] NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, sweep_started_at, chunk)
);

ALTER TABLE public.gh_presence_seen ENABLE ROW LEVEL SECURITY;

-- Take back the default grants first, then grant exactly what is needed.
-- No member reads this table (the sweep's outcome is the mark on candidates),
-- so there is no select policy: RLS with no policy refuses everyone but the
-- service role, which bypasses it.
REVOKE ALL ON public.gh_presence_seen FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.gh_presence_seen TO service_role;

COMMENT ON TABLE public.gh_presence_seen IS
  'Greenhouse application ids a presence sweep has seen so far (ids only). Deleted when the sweep finishes. Service role only.';

-- ============================================
-- 3. Sweep functions (service role only)
-- ============================================

-- The applications a sweep has not seen, i.e. the ones it must check one by
-- one before it may mark any. Rules, mirrored by presenceMayMark in
-- supabase/functions/_shared/greenhousePresence.ts:
--   * only Greenhouse rows: candidate_id 'gh-app-<1-15 digits>' (CSV and demo rows never);
--   * not already marked;
--   * written before the sweep began (synced_at, which an insert sets to
--     now(), and applied_at): an application created during the sweep may sit
--     on a page the walk had already passed, so it is never marked.
-- Returns {"total": Greenhouse applications not marked, "pending": unseen
-- count, "marked": marked by this sweep so far, "ids": first p_limit unseen
-- candidate_ids in id order}.
CREATE OR REPLACE FUNCTION public.gh_presence_pending(p_org uuid, p_sweep_started_at timestamptz, p_limit integer)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH seen AS MATERIALIZED (
    SELECT DISTINCT 'gh-app-' || id::text AS candidate_id
    FROM public.gh_presence_seen s, unnest(s.gh_application_ids) AS id
    WHERE s.organization_id = p_org AND s.sweep_started_at = p_sweep_started_at
  ), apps AS MATERIALIZED (
    SELECT c.candidate_id, c.removed_in_ats_at, c.synced_at, c.applied_at
    FROM public.candidates c
    WHERE c.organization_id = p_org AND c.candidate_id ~ '^gh-app-[0-9]{1,15}$'
  ), missing AS MATERIALIZED (
    SELECT a.candidate_id
    FROM apps a
    WHERE a.removed_in_ats_at IS NULL
      AND a.synced_at < p_sweep_started_at
      AND (a.applied_at IS NULL OR a.applied_at < p_sweep_started_at)
      AND NOT EXISTS (SELECT 1 FROM seen WHERE seen.candidate_id = a.candidate_id)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM apps WHERE removed_in_ats_at IS NULL),
    'pending', (SELECT count(*) FROM missing),
    'marked', (SELECT count(*) FROM apps WHERE removed_in_ats_at >= p_sweep_started_at),
    'ids', coalesce((
      SELECT jsonb_agg(m.candidate_id ORDER BY m.candidate_id)
      FROM (SELECT candidate_id FROM missing ORDER BY candidate_id LIMIT greatest(p_limit, 0)) m
    ), '[]'::jsonb)
  );
$$;

-- The end of a sweep: every marked application the sweep saw is present
-- again and loses its mark; then the sweep's seen ids are deleted. Returns
-- how many marks were cleared.
CREATE OR REPLACE FUNCTION public.gh_presence_finish(p_org uuid, p_sweep_started_at timestamptz)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  cleared integer;
BEGIN
  WITH seen AS MATERIALIZED (
    SELECT DISTINCT 'gh-app-' || id::text AS candidate_id
    FROM public.gh_presence_seen s, unnest(s.gh_application_ids) AS id
    WHERE s.organization_id = p_org AND s.sweep_started_at = p_sweep_started_at
  )
  UPDATE public.candidates c
     SET removed_in_ats_at = NULL
    FROM seen
   WHERE c.organization_id = p_org
     AND c.removed_in_ats_at IS NOT NULL
     AND c.candidate_id ~ '^gh-app-[0-9]{1,15}$'
     AND c.candidate_id = seen.candidate_id;
  GET DIAGNOSTICS cleared = ROW_COUNT;
  DELETE FROM public.gh_presence_seen WHERE organization_id = p_org AND sweep_started_at = p_sweep_started_at;
  RETURN cleared;
END;
$$;

REVOKE ALL ON FUNCTION public.gh_presence_pending(uuid, timestamptz, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gh_presence_finish(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gh_presence_pending(uuid, timestamptz, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.gh_presence_finish(uuid, timestamptz) TO service_role;

-- ============================================
-- 4. Open-req snapshots leave removed applications out
-- ============================================
-- Body as in 068 (verified against the live definition on 2026-10-04); the
-- only change is `AND removed_in_ats_at IS NULL` in the pipeline count.

CREATE OR REPLACE FUNCTION public.store_open_req_snapshot(p_org uuid,p_actor uuid,p_cadence jsonb)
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
    WHERE organization_id=p_org AND disposition='Active' AND (offer_accepted_at IS NULL OR offer_accepted_at>now()) AND removed_in_ats_at IS NULL GROUP BY req_id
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
