-- 099: Harvest v3 cutover support: per-pass API version, shadow tables, parity report.
--
-- Greenhouse turns Harvest v1 keys off after 2026-10-31. greenhouse-backfill
-- now reads each resource from v1 or v3 per gh_integrations.harvest_api_version
-- (098). Before a resource is switched, a SHADOW run pulls it from v3 through
-- the same process/persist code into structural copies of the tables that
-- code writes, and public.gh_v3_parity compares the copies with the live
-- tables. See docs/integrations/greenhouse.md ("Harvest v3 cutover").
--
-- This file:
--   1. gh_sync_state.api_version: the Harvest version a resource's last pass
--      ran on ('v1' / 'v3'). A record for operators; the backfill decides
--      what an in-flight cursor belongs to from the cursor URL itself.
--   2. gh_shadow_<table> for every table the persist code writes:
--      requisitions, candidates, events, users, gh_stage_mapping,
--      gh_interview_steps, gh_interview_names. Columns, defaults, identity,
--      generated columns and CHECKs are copied (LIKE); the primary key is the
--      upsert target the persist code uses. No triggers (a shadow write never
--      bumps synced_at or any client cache), no client grants, RLS on with no
--      policy: service role only. Rows are Greenhouse ids, stage labels and
--      dates, exactly as in the live tables; never names.
--   3. public.gh_v3_parity(p_org, p_since): one row per (resource, check)
--      with a count and at most 10 sample ids (ids only, never names).
--      Security definer; callable by the service role, an org admin, or a
--      direct database session (operator), and nobody else.
--
-- If a live table gains a column after this runs, the shadow copy lacks it:
-- the persist code's resilient upsert drops the column for the shadow with a
-- warning. Drop the gh_shadow_* tables and rerun this file to re-copy.
--
-- Idempotent. Rerunnable. Not applied automatically.

-- ============================================
-- 1. Which API version a pass ran on
-- ============================================

ALTER TABLE public.gh_sync_state
  ADD COLUMN IF NOT EXISTS api_version text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'gh_sync_state_api_version_check' AND conrelid = 'public.gh_sync_state'::regclass
  ) THEN
    ALTER TABLE public.gh_sync_state
      ADD CONSTRAINT gh_sync_state_api_version_check CHECK (api_version IS NULL OR api_version IN ('v1', 'v3'));
  END IF;
END $$;

COMMENT ON COLUMN public.gh_sync_state.api_version IS
  'Harvest API version (v1 or v3) the resource''s current/last pass ran on. Null = v1 (rows written before 099). Shadow-run rows use resource names prefixed shadow:.';

-- ============================================
-- 2. Shadow tables (service role only)
-- ============================================

DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT * FROM (VALUES
      ('requisitions',       'req_id'),
      ('candidates',         'candidate_id'),
      ('events',             'event_id'),
      ('users',              'user_id'),
      ('gh_stage_mapping',   'gh_stage_id'),
      ('gh_interview_steps', 'gh_interview_id'),
      ('gh_interview_names', 'name')
    ) AS v(live, key_col)
  LOOP
    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS public.%I (LIKE public.%I INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING IDENTITY INCLUDING GENERATED)',
      'gh_shadow_' || t.live, t.live);
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = format('public.%I', 'gh_shadow_' || t.live)::regclass AND contype = 'p'
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ADD PRIMARY KEY (organization_id, %I)', 'gh_shadow_' || t.live, t.key_col);
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = format('public.%I', 'gh_shadow_' || t.live)::regclass AND contype = 'f'
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ADD FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON DELETE CASCADE', 'gh_shadow_' || t.live);
    END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', 'gh_shadow_' || t.live);
    -- Take back Supabase's default grants, then grant exactly what is needed.
    -- No policy: RLS refuses everyone but the service role, which bypasses it.
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', 'gh_shadow_' || t.live);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', 'gh_shadow_' || t.live);
    EXECUTE format(
      'COMMENT ON TABLE public.%I IS %L',
      'gh_shadow_' || t.live,
      'Harvest v3 shadow copy of public.' || t.live || ', written only by a greenhouse-backfill shadow run and read by public.gh_v3_parity. Service role only. Safe to empty at any time.');
  END LOOP;
END $$;

-- The parity report joins shadow events by candidate.
CREATE INDEX IF NOT EXISTS idx_gh_shadow_events_org_candidate ON public.gh_shadow_events (organization_id, candidate_id);

-- ============================================
-- 3. Parity report
-- ============================================
--
-- Scope (p_since; null = the shadow run's window, from gh_sync_state
-- 'shadow:run'.last_activity_after, else 120 days):
--   users, requisitions, gh_stage_mapping, gh_interview_steps: every
--     Greenhouse row of the org (the shadow pulls them in full).
--   candidates: missing = live Greenhouse applications, not marked removed,
--     with a dated fact or a Greenhouse event on/after p_since (so Greenhouse
--     shows activity in the window) that the shadow lacks. extra = shadow
--     rows with no live row at all. Fields: every row in both.
--   events: Greenhouse backfill events (gh-evt-*) of applications in the
--     shadow. missing = live events on/after p_since the shadow lacks, per
--     event type. extra = shadow events with no live row, per type. Fields:
--     pairs whose live event_at is on/after p_since. interviewer_ids compare
--     as sets (v1 and v3 list panels in different orders).
-- Every check is listed, with 0 when clean. Also: 'compared' / 'in_shadow'
-- counts so an empty shadow cannot read as "no differences".

CREATE OR REPLACE FUNCTION public.gh_v3_parity(p_org uuid, p_since timestamptz DEFAULT NULL)
RETURNS TABLE (resource text, check_name text, row_count bigint, sample_ids text[])
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_since timestamptz := p_since;
  v_role text := coalesce((SELECT auth.role()), '');
BEGIN
  IF p_org IS NULL THEN RAISE EXCEPTION 'Organization required' USING ERRCODE = '22023'; END IF;
  -- The service role, or a signed-in org admin. A session with no request
  -- claims at all is a direct database connection (an operator).
  IF v_role = 'service_role' THEN
    NULL;
  ELSIF (SELECT auth.uid()) IS NOT NULL THEN
    IF NOT public.is_org_admin(p_org) THEN
      RAISE EXCEPTION 'Only organization admins can read the Harvest v3 parity report' USING ERRCODE = '42501';
    END IF;
  ELSIF v_role <> '' THEN
    RAISE EXCEPTION 'Only organization admins can read the Harvest v3 parity report' USING ERRCODE = '42501';
  END IF;

  IF v_since IS NULL THEN
    SELECT s.last_activity_after INTO v_since
    FROM public.gh_sync_state s
    WHERE s.organization_id = p_org AND s.resource = 'shadow:run';
  END IF;
  v_since := coalesce(v_since, now() - interval '120 days');

  -- ---- users -------------------------------------------------------------
  RETURN QUERY
  WITH l AS (SELECT u.user_id AS id, to_jsonb(u) AS j FROM public.users u
             WHERE u.organization_id = p_org AND u.user_id ~ '^gh-(recruiter|hm)-[0-9]+$'),
       s AS (SELECT u.user_id AS id, to_jsonb(u) AS j FROM public.gh_shadow_users u
             WHERE u.organization_id = p_org AND u.user_id ~ '^gh-(recruiter|hm)-[0-9]+$'),
       pairs AS (SELECT l.id, l.j AS a, s.j AS b FROM l JOIN s USING (id))
  SELECT 'users', 'in_shadow', (SELECT count(*) FROM s), '{}'::text[]
  UNION ALL SELECT 'users', 'compared', (SELECT count(*) FROM pairs), '{}'::text[]
  UNION ALL SELECT 'users', 'missing_in_shadow', count(*), coalesce((array_agg(l.id ORDER BY l.id))[1:10], '{}')
    FROM l WHERE NOT EXISTS (SELECT 1 FROM s WHERE s.id = l.id)
  UNION ALL SELECT 'users', 'extra_in_shadow', count(*), coalesce((array_agg(s.id ORDER BY s.id))[1:10], '{}')
    FROM s WHERE NOT EXISTS (SELECT 1 FROM l WHERE l.id = s.id)
  UNION ALL SELECT 'users', 'mismatch:' || f, count(p.id), coalesce((array_agg(p.id ORDER BY p.id) FILTER (WHERE p.id IS NOT NULL))[1:10], '{}')
    FROM unnest(ARRAY['name', 'email', 'recruiter_status', 'ats_created_at']) AS f
    LEFT JOIN pairs p ON (p.a -> f) IS DISTINCT FROM (p.b -> f)
    GROUP BY f;

  -- ---- requisitions ----------------------------------------------------------
  RETURN QUERY
  WITH l AS (SELECT r.req_id AS id, to_jsonb(r) - 'raw_data' AS j FROM public.requisitions r
             WHERE r.organization_id = p_org AND r.req_id LIKE 'gh-job-%'),
       s AS (SELECT r.req_id AS id, to_jsonb(r) - 'raw_data' AS j FROM public.gh_shadow_requisitions r
             WHERE r.organization_id = p_org AND r.req_id LIKE 'gh-job-%'),
       pairs AS (SELECT l.id, l.j AS a, s.j AS b FROM l JOIN s USING (id))
  SELECT 'requisitions', 'in_shadow', (SELECT count(*) FROM s), '{}'::text[]
  UNION ALL SELECT 'requisitions', 'compared', (SELECT count(*) FROM pairs), '{}'::text[]
  UNION ALL SELECT 'requisitions', 'missing_in_shadow', count(*), coalesce((array_agg(l.id ORDER BY l.id))[1:10], '{}')
    FROM l WHERE NOT EXISTS (SELECT 1 FROM s WHERE s.id = l.id)
  UNION ALL SELECT 'requisitions', 'extra_in_shadow', count(*), coalesce((array_agg(s.id ORDER BY s.id))[1:10], '{}')
    FROM s WHERE NOT EXISTS (SELECT 1 FROM l WHERE l.id = s.id)
  UNION ALL SELECT 'requisitions', 'mismatch:' || f, count(p.id), coalesce((array_agg(p.id ORDER BY p.id) FILTER (WHERE p.id IS NOT NULL))[1:10], '{}')
    FROM unnest(ARRAY['req_title', 'status', 'opened_at', 'closed_at', 'recruiter_id', 'hiring_manager_id', 'business_unit', 'cost_center',
                      'function', 'openings_count', 'first_opening_opened_at', 'req_number', 'posted_external_at', 'posted_internal_at']) AS f
    LEFT JOIN pairs p ON (p.a -> f) IS DISTINCT FROM (p.b -> f)
    GROUP BY f;

  -- ---- candidates (applications + offers) --------------------------------------
  RETURN QUERY
  WITH s AS (SELECT c.candidate_id AS id, to_jsonb(c) - 'raw_data' AS j FROM public.gh_shadow_candidates c
             WHERE c.organization_id = p_org),
       active AS (SELECT DISTINCT e.candidate_id FROM public.events e
                  WHERE e.organization_id = p_org AND e.event_at >= v_since AND e.event_id LIKE 'gh-%'),
       l_scope AS (SELECT c.candidate_id AS id FROM public.candidates c
                   WHERE c.organization_id = p_org AND c.candidate_id ~ '^gh-app-[0-9]+$' AND c.removed_in_ats_at IS NULL
                     AND (greatest(c.applied_at, c.rejected_at, c.withdrawn_at, c.transferred_at, c.hired_at,
                                   c.offer_extended_at, c.offer_accepted_at, c.offer_rejected_at) >= v_since
                          OR c.candidate_id IN (SELECT a.candidate_id FROM active a))),
       pairs AS (SELECT s.id, to_jsonb(c) - 'raw_data' AS a, s.j AS b
                 FROM s JOIN public.candidates c ON c.organization_id = p_org AND c.candidate_id = s.id)
  SELECT 'candidates', 'in_shadow', (SELECT count(*) FROM s), '{}'::text[]
  UNION ALL SELECT 'candidates', 'compared', (SELECT count(*) FROM pairs), '{}'::text[]
  UNION ALL SELECT 'candidates', 'missing_in_shadow', count(*), coalesce((array_agg(l.id ORDER BY l.id))[1:10], '{}')
    FROM l_scope l WHERE NOT EXISTS (SELECT 1 FROM s WHERE s.id = l.id)
  UNION ALL SELECT 'candidates', 'extra_in_shadow', count(*), coalesce((array_agg(s.id ORDER BY s.id))[1:10], '{}')
    FROM s WHERE NOT EXISTS (SELECT 1 FROM public.candidates c WHERE c.organization_id = p_org AND c.candidate_id = s.id)
  UNION ALL SELECT 'candidates', 'mismatch:' || f, count(p.id), coalesce((array_agg(p.id ORDER BY p.id) FILTER (WHERE p.id IS NOT NULL))[1:10], '{}')
    FROM unnest(ARRAY['ats_candidate_id', 'req_id', 'current_stage', 'disposition', 'applied_at', 'rejected_at', 'withdrawn_at', 'transferred_at',
                      'source', 'source_type', 'sourced_by_id', 'is_prospect', 'raw_status', 'rejection_reason',
                      'offer_extended_at', 'offer_accepted_at', 'offer_rejected_at', 'offer_expires_at', 'hired_at', 'planned_start_at',
                      'offer_base_salary', 'offer_equity_type', 'offer_equity_amount', 'offer_sign_on_bonus', 'offer_sign_on_bonus_amount']) AS f
    LEFT JOIN pairs p ON (p.a -> f) IS DISTINCT FROM (p.b -> f)
    GROUP BY f;

  -- ---- events -------------------------------------------------------------------
  RETURN QUERY
  WITH sc AS (SELECT c.candidate_id FROM public.gh_shadow_candidates c WHERE c.organization_id = p_org),
       s AS (SELECT e.event_id AS id, e.event_type, e.to_stage, e.event_at, e.metadata FROM public.gh_shadow_events e
             WHERE e.organization_id = p_org AND e.event_id LIKE 'gh-evt-%'),
       l AS (SELECT e.event_id AS id, e.event_type, e.to_stage, e.event_at, e.metadata FROM public.events e
             WHERE e.organization_id = p_org AND e.event_id LIKE 'gh-evt-%' AND e.candidate_id IN (SELECT sc.candidate_id FROM sc)),
       missing AS (SELECT l.id, l.event_type FROM l WHERE l.event_at >= v_since AND NOT EXISTS (SELECT 1 FROM s WHERE s.id = l.id)),
       extra AS (SELECT s.id, s.event_type FROM s
                 WHERE NOT EXISTS (SELECT 1 FROM public.events e WHERE e.organization_id = p_org AND e.event_id = s.id)),
       pairs AS (
         SELECT l.id,
                jsonb_build_object('event_type', l.event_type, 'to_stage', l.to_stage, 'event_at', l.event_at,
                  'gh_interview_id', l.metadata -> 'gh_interview_id',
                  'interviewer_ids', (SELECT jsonb_agg(v ORDER BY v) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(l.metadata -> 'interviewer_ids') = 'array' THEN l.metadata -> 'interviewer_ids' END) v),
                  'overall_recommendation', l.metadata -> 'overall_recommendation') AS a,
                jsonb_build_object('event_type', s.event_type, 'to_stage', s.to_stage, 'event_at', s.event_at,
                  'gh_interview_id', s.metadata -> 'gh_interview_id',
                  'interviewer_ids', (SELECT jsonb_agg(v ORDER BY v) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s.metadata -> 'interviewer_ids') = 'array' THEN s.metadata -> 'interviewer_ids' END) v),
                  'overall_recommendation', s.metadata -> 'overall_recommendation') AS b
         FROM l JOIN s USING (id)
         WHERE l.event_at >= v_since)
  SELECT 'events', 'in_shadow', (SELECT count(*) FROM s), '{}'::text[]
  UNION ALL SELECT 'events', 'compared', (SELECT count(*) FROM pairs), '{}'::text[]
  UNION ALL SELECT 'events', 'missing_in_shadow', (SELECT count(*) FROM missing), coalesce((SELECT (array_agg(m.id ORDER BY m.id))[1:10] FROM missing m), '{}')
  UNION ALL SELECT 'events', 'extra_in_shadow', (SELECT count(*) FROM extra), coalesce((SELECT (array_agg(x.id ORDER BY x.id))[1:10] FROM extra x), '{}')
  UNION ALL SELECT 'events', 'missing_in_shadow:' || m.event_type, count(*), (array_agg(m.id ORDER BY m.id))[1:10]
    FROM missing m GROUP BY m.event_type
  UNION ALL SELECT 'events', 'extra_in_shadow:' || x.event_type, count(*), (array_agg(x.id ORDER BY x.id))[1:10]
    FROM extra x GROUP BY x.event_type
  UNION ALL SELECT 'events', 'mismatch:' || f, count(p.id), coalesce((array_agg(p.id ORDER BY p.id) FILTER (WHERE p.id IS NOT NULL))[1:10], '{}')
    FROM unnest(ARRAY['event_type', 'to_stage', 'event_at', 'gh_interview_id', 'interviewer_ids', 'overall_recommendation']) AS f
    LEFT JOIN pairs p ON (p.a -> f) IS DISTINCT FROM (p.b -> f)
    GROUP BY f;

  -- ---- gh_stage_mapping: v3 stage ids must be the v1 job_stage ids --------------
  RETURN QUERY
  WITH l AS (SELECT m.gh_stage_id AS id, jsonb_build_object('job_id', m.job_id, 'gh_stage_name', m.gh_stage_name) AS j
             FROM public.gh_stage_mapping m WHERE m.organization_id = p_org),
       s AS (SELECT m.gh_stage_id AS id, jsonb_build_object('job_id', m.job_id, 'gh_stage_name', m.gh_stage_name) AS j
             FROM public.gh_shadow_gh_stage_mapping m WHERE m.organization_id = p_org),
       pairs AS (SELECT l.id, l.j AS a, s.j AS b FROM l JOIN s USING (id))
  SELECT 'gh_stage_mapping', 'in_shadow', (SELECT count(*) FROM s), '{}'::text[]
  UNION ALL SELECT 'gh_stage_mapping', 'compared', (SELECT count(*) FROM pairs), '{}'::text[]
  UNION ALL SELECT 'gh_stage_mapping', 'missing_in_shadow', count(*), coalesce((array_agg(l.id ORDER BY l.id))[1:10], '{}')
    FROM l WHERE NOT EXISTS (SELECT 1 FROM s WHERE s.id = l.id)
  UNION ALL SELECT 'gh_stage_mapping', 'extra_in_shadow', count(*), coalesce((array_agg(s.id ORDER BY s.id))[1:10], '{}')
    FROM s WHERE NOT EXISTS (SELECT 1 FROM l WHERE l.id = s.id)
  UNION ALL SELECT 'gh_stage_mapping', 'mismatch:' || f, count(p.id), coalesce((array_agg(p.id ORDER BY p.id) FILTER (WHERE p.id IS NOT NULL))[1:10], '{}')
    FROM unnest(ARRAY['job_id', 'gh_stage_name']) AS f
    LEFT JOIN pairs p ON (p.a -> f) IS DISTINCT FROM (p.b -> f)
    GROUP BY f;

  -- ---- gh_interview_steps: v3 job_interview ids must be the v1 interview ids ----
  RETURN QUERY
  WITH l AS (SELECT st.gh_interview_id::text AS id, jsonb_build_object('gh_stage_id', st.gh_stage_id, 'job_id', st.job_id, 'name', st.name) AS j
             FROM public.gh_interview_steps st WHERE st.organization_id = p_org),
       s AS (SELECT st.gh_interview_id::text AS id, jsonb_build_object('gh_stage_id', st.gh_stage_id, 'job_id', st.job_id, 'name', st.name) AS j
             FROM public.gh_shadow_gh_interview_steps st WHERE st.organization_id = p_org),
       pairs AS (SELECT l.id, l.j AS a, s.j AS b FROM l JOIN s USING (id))
  SELECT 'gh_interview_steps', 'in_shadow', (SELECT count(*) FROM s), '{}'::text[]
  UNION ALL SELECT 'gh_interview_steps', 'compared', (SELECT count(*) FROM pairs), '{}'::text[]
  UNION ALL SELECT 'gh_interview_steps', 'missing_in_shadow', count(*), coalesce((array_agg(l.id ORDER BY l.id))[1:10], '{}')
    FROM l WHERE NOT EXISTS (SELECT 1 FROM s WHERE s.id = l.id)
  UNION ALL SELECT 'gh_interview_steps', 'extra_in_shadow', count(*), coalesce((array_agg(s.id ORDER BY s.id))[1:10], '{}')
    FROM s WHERE NOT EXISTS (SELECT 1 FROM l WHERE l.id = s.id)
  UNION ALL SELECT 'gh_interview_steps', 'mismatch:' || f, count(p.id), coalesce((array_agg(p.id ORDER BY p.id) FILTER (WHERE p.id IS NOT NULL))[1:10], '{}')
    FROM unnest(ARRAY['gh_stage_id', 'job_id', 'name']) AS f
    LEFT JOIN pairs p ON (p.a -> f) IS DISTINCT FROM (p.b -> f)
    GROUP BY f;
END;
$$;

REVOKE ALL ON FUNCTION public.gh_v3_parity(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gh_v3_parity(uuid, timestamptz) TO authenticated, service_role;

COMMENT ON FUNCTION public.gh_v3_parity(uuid, timestamptz) IS
  'Harvest v3 shadow vs live: per resource and check, a count and up to 10 sample ids (no names). Service role, org admins, or a direct database session.';

NOTIFY pgrst, 'reload schema';
