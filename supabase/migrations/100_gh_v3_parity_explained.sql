-- 100: Harvest v3 parity report, step 4: name the differences already explained.
--
-- The first shadow run left
-- thousands of parity rows whose causes are now known (docs/integrations/
-- greenhouse.md, "Shadow parity findings"). Most are not v3 at all: the live
-- tables keep what the v1 sync wrote long ago (it never deletes a superseded
-- event, never re-reads a closed job's openings, keeps the earliest stage
-- entry). Adapter bugs were fixed in code; this file only changes how the
-- report counts, so the rows that still say "missing" or "mismatch" are the
-- ones nobody has explained yet.
--
-- Same signature, same callers, same guard as 099. Changes:
--   * 'missing_in_shadow', 'missing_in_shadow:<type>' and 'mismatch:<field>'
--     now count only UNEXPLAINED rows. Each explained group gets its own
--     'explained:<reason>' (or 'excluded:<reason>') row with a count and up to
--     10 sample ids, so nothing is hidden.
--   * Timing: a live row the live sync wrote after the shadow run started
--     (synced_at >= shadow:run.started_at) is not compared or called missing;
--     counted as 'excluded:live_synced_after_shadow_start'.
--   * users: a live Greenhouse user with an empty email is a service account
--     (the "[HARVEST] …" key users and the like), which v3 hides by default:
--     'explained:service_account_hidden_in_v3'.
--   * requisitions: 'explained:hiring_manager_order' when live and shadow hold
--     the same hiring-manager set in another order (v1's order is undocumented
--     and persist takes the first; v3 lists oldest assignment first);
--     'explained:hiring_manager_follows_recruiter' when neither side has a
--     hiring manager and persist fell back to the recruiter (the recruiter
--     difference is reported under recruiter_id);
--     'explained:live_openings_stale' when the shadow's openings include one
--     opened or closed after the live row was last written (v1 delta passes
--     do not see opening changes).
--   * candidates: 'explained:live_stage_predates_mapping_change' when the
--     live row was last written before its job's stage filing changed
--     (gh_stage_mapping.updated_at; the shadow files stages with today's
--     mapping, e.g. "Hiring Manager Review" HM_SCREEN → APPLIED on
--     2026-09-24); 'explained:offer_not_listed_by_v3' (live holds offer facts,
--     v3 lists no offer on the application now, e.g. offers dropped when the
--     person moved to another job) for the offer fields;
--     'explained:offer_extended_at_moved_by_live_delta' when the shadow's
--     first-sent date is earlier and the live table already holds an
--     OFFER_EXTENDED event on that date (a live delta pass saw only the
--     re-issued version and moved the date forward).
--   * events: a live event missing from the shadow that records a state the
--     application no longer has in v3 (a rejection, withdrawal, acceptance,
--     extension, decline or applied date the shadow candidate does not carry)
--     is 'explained:not_current_in_v3:<type>'; a stage-entry row
--     (gh-evt-<app>-stage-<STAGE>) at a stage where v3 holds no interview is
--     'explained:stage_entry_without_v3_interview'. A missing interview is
--     'explained:interview_stage_no_longer_an_interview_stage' (its step's
--     job stage now files outside SCREEN..FINAL, so today's sync skips it;
--     v3 still returns it), 'explained:interview_on_retired_step' (a step v1
--     never listed; sampled: v3 no longer returns these interviews) or
--     'explained:stale_scheduled_in_live' (still scheduled after its start:
--     cancelled or rebooked; sampled: v3 does not return them). Pairs:
--     'explained:stage_entry_keeps_earliest' (live entry earlier: persist
--     keeps the earliest time across re-pulls) and
--     'explained:live_never_downgrades_completed' (live completed, v3
--     rescheduled). Unexplained event_at mismatches are also broken down per
--     event type ('mismatch:event_at:<type>').
--   * gh_interview_steps: an extra step whose stage the live mapping already
--     holds is 'explained:step_v1_did_not_list' (v3 lists retired interview
--     steps; v1 /job_stages listed the current plan).
--
-- Idempotent (CREATE OR REPLACE). Not applied automatically.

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
  v_window timestamptz;
  v_started timestamptz;
  v_role text := coalesce((SELECT auth.role()), '');
BEGIN
  IF p_org IS NULL THEN RAISE EXCEPTION 'Organization required' USING ERRCODE = '22023'; END IF;
  IF v_role = 'service_role' THEN
    NULL;
  ELSIF (SELECT auth.uid()) IS NOT NULL THEN
    IF NOT public.is_org_admin(p_org) THEN
      RAISE EXCEPTION 'Only organization admins can read the Harvest v3 parity report' USING ERRCODE = '42501';
    END IF;
  ELSIF v_role <> '' THEN
    RAISE EXCEPTION 'Only organization admins can read the Harvest v3 parity report' USING ERRCODE = '42501';
  END IF;

  SELECT s.last_activity_after, s.started_at INTO v_window, v_started
  FROM public.gh_sync_state s
  WHERE s.organization_id = p_org AND s.resource = 'shadow:run';
  v_since := coalesce(v_since, v_window, now() - interval '120 days');

  -- ---- users -------------------------------------------------------------
  RETURN QUERY
  WITH l AS (SELECT u.user_id AS id, to_jsonb(u) AS j, coalesce(u.email, 'x') = '' AS service FROM public.users u
             WHERE u.organization_id = p_org AND u.user_id ~ '^gh-(recruiter|hm)-[0-9]+$'),
       s AS (SELECT u.user_id AS id, to_jsonb(u) AS j FROM public.gh_shadow_users u
             WHERE u.organization_id = p_org AND u.user_id ~ '^gh-(recruiter|hm)-[0-9]+$'),
       pairs AS (SELECT l.id, l.j AS a, s.j AS b FROM l JOIN s USING (id)),
       missing AS (SELECT l.id, l.service FROM l WHERE NOT EXISTS (SELECT 1 FROM s WHERE s.id = l.id))
  SELECT 'users', 'in_shadow', (SELECT count(*) FROM s), '{}'::text[]
  UNION ALL SELECT 'users', 'compared', (SELECT count(*) FROM pairs), '{}'::text[]
  UNION ALL SELECT 'users', 'missing_in_shadow', count(*) FILTER (WHERE NOT m.service),
    coalesce((array_agg(m.id ORDER BY m.id) FILTER (WHERE NOT m.service))[1:10], '{}') FROM missing m
  UNION ALL SELECT 'users', 'explained:service_account_hidden_in_v3', count(*) FILTER (WHERE m.service),
    coalesce((array_agg(m.id ORDER BY m.id) FILTER (WHERE m.service))[1:10], '{}') FROM missing m
  UNION ALL SELECT 'users', 'extra_in_shadow', count(*), coalesce((array_agg(s.id ORDER BY s.id))[1:10], '{}')
    FROM s WHERE NOT EXISTS (SELECT 1 FROM l WHERE l.id = s.id)
  UNION ALL SELECT 'users', 'mismatch:' || f, count(p.id), coalesce((array_agg(p.id ORDER BY p.id) FILTER (WHERE p.id IS NOT NULL))[1:10], '{}')
    FROM unnest(ARRAY['name', 'email', 'recruiter_status', 'ats_created_at']) AS f
    LEFT JOIN pairs p ON (p.a -> f) IS DISTINCT FROM (p.b -> f)
    GROUP BY f;

  -- ---- requisitions ----------------------------------------------------------
  RETURN QUERY
  WITH l AS (SELECT r.req_id AS id, to_jsonb(r) - 'raw_data' AS j, r.raw_data AS raw, coalesce(r.synced_at >= v_started, false) AS late
             FROM public.requisitions r WHERE r.organization_id = p_org AND r.req_id LIKE 'gh-job-%'),
       s AS (SELECT r.req_id AS id, to_jsonb(r) - 'raw_data' AS j, r.raw_data AS raw FROM public.gh_shadow_requisitions r
             WHERE r.organization_id = p_org AND r.req_id LIKE 'gh-job-%'),
       pairs AS (
         SELECT l.id, l.j AS a, s.j AS b, l.late,
                -- Same hiring managers, another order.
                coalesce(jsonb_typeof(l.raw -> 'hiring_manager_ids') = 'array' AND jsonb_typeof(s.raw -> 'hiring_manager_ids') = 'array'
                 AND jsonb_array_length(l.raw -> 'hiring_manager_ids') > 0
                 AND (SELECT jsonb_agg(v ORDER BY v) FROM jsonb_array_elements(l.raw -> 'hiring_manager_ids') v)
                     = (SELECT jsonb_agg(v ORDER BY v) FROM jsonb_array_elements(s.raw -> 'hiring_manager_ids') v), false) AS hm_order_only,
                -- No hiring manager on either side: persist fell back to the recruiter, whose difference recruiter_id reports.
                coalesce(l.j ->> 'hiring_manager_id' = l.j ->> 'recruiter_id' AND s.j ->> 'hiring_manager_id' = s.j ->> 'recruiter_id', false) AS hm_is_recruiter,
                -- The shadow's openings changed after the live row was written.
                coalesce((SELECT bool_or(greatest(o ->> 'opened_at', o ->> 'closed_at')::timestamptz > (l.j ->> 'synced_at')::timestamptz)
                          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s.raw -> 'openings') = 'array' THEN s.raw -> 'openings' ELSE '[]'::jsonb END) o), false) AS openings_stale
         FROM l JOIN s USING (id))
  SELECT 'requisitions', 'in_shadow', (SELECT count(*) FROM s), '{}'::text[]
  UNION ALL SELECT 'requisitions', 'compared', (SELECT count(*) FROM pairs WHERE NOT pairs.late), '{}'::text[]
  UNION ALL SELECT 'requisitions', 'excluded:live_synced_after_shadow_start', count(*) FILTER (WHERE p.late),
    coalesce((array_agg(p.id ORDER BY p.id) FILTER (WHERE p.late))[1:10], '{}') FROM pairs p
  UNION ALL SELECT 'requisitions', 'missing_in_shadow', count(*), coalesce((array_agg(l.id ORDER BY l.id))[1:10], '{}')
    FROM l WHERE NOT l.late AND NOT EXISTS (SELECT 1 FROM s WHERE s.id = l.id)
  UNION ALL SELECT 'requisitions', 'extra_in_shadow', count(*), coalesce((array_agg(s.id ORDER BY s.id))[1:10], '{}')
    FROM s WHERE NOT EXISTS (SELECT 1 FROM l WHERE l.id = s.id)
  UNION ALL SELECT 'requisitions', 'mismatch:' || f, count(p.id), coalesce((array_agg(p.id ORDER BY p.id) FILTER (WHERE p.id IS NOT NULL))[1:10], '{}')
    FROM unnest(ARRAY['req_title', 'status', 'opened_at', 'closed_at', 'recruiter_id', 'hiring_manager_id', 'business_unit', 'cost_center',
                      'function', 'openings_count', 'first_opening_opened_at', 'req_number', 'posted_external_at', 'posted_internal_at']) AS f
    LEFT JOIN pairs p ON NOT p.late AND (p.a -> f) IS DISTINCT FROM (p.b -> f)
      AND NOT (f = 'hiring_manager_id' AND (p.hm_order_only OR p.hm_is_recruiter))
      AND NOT (f = 'openings_count' AND p.openings_stale)
    GROUP BY f
  UNION ALL SELECT 'requisitions', 'explained:hiring_manager_order', count(*), coalesce((array_agg(p.id ORDER BY p.id))[1:10], '{}')
    FROM pairs p WHERE NOT p.late AND p.hm_order_only AND (p.a -> 'hiring_manager_id') IS DISTINCT FROM (p.b -> 'hiring_manager_id')
  UNION ALL SELECT 'requisitions', 'explained:hiring_manager_follows_recruiter', count(*), coalesce((array_agg(p.id ORDER BY p.id))[1:10], '{}')
    FROM pairs p WHERE NOT p.late AND NOT p.hm_order_only AND p.hm_is_recruiter AND (p.a -> 'hiring_manager_id') IS DISTINCT FROM (p.b -> 'hiring_manager_id')
  UNION ALL SELECT 'requisitions', 'explained:live_openings_stale', count(*), coalesce((array_agg(p.id ORDER BY p.id))[1:10], '{}')
    FROM pairs p WHERE NOT p.late AND p.openings_stale AND (p.a -> 'openings_count') IS DISTINCT FROM (p.b -> 'openings_count');

  -- ---- candidates (applications + offers) --------------------------------------
  RETURN QUERY
  WITH s AS (SELECT c.candidate_id AS id, to_jsonb(c) - 'raw_data' AS j, c.raw_data AS raw FROM public.gh_shadow_candidates c
             WHERE c.organization_id = p_org),
       active AS (SELECT DISTINCT e.candidate_id FROM public.events e
                  WHERE e.organization_id = p_org AND e.event_at >= v_since AND e.event_id LIKE 'gh-%'),
       l_scope AS (SELECT c.candidate_id AS id, coalesce(c.synced_at >= v_started, false) AS late FROM public.candidates c
                   WHERE c.organization_id = p_org AND c.candidate_id ~ '^gh-app-[0-9]+$' AND c.removed_in_ats_at IS NULL
                     AND (greatest(c.applied_at, c.rejected_at, c.withdrawn_at, c.transferred_at, c.hired_at,
                                   c.offer_extended_at, c.offer_accepted_at, c.offer_rejected_at) >= v_since
                          OR c.candidate_id IN (SELECT a.candidate_id FROM active a))),
       -- When each job's stage filing last changed.
       mapping_changed AS (SELECT 'gh-job-' || m.job_id AS req_id, max(m.updated_at) AS changed_at FROM public.gh_stage_mapping m
                           WHERE m.organization_id = p_org GROUP BY 1),
       pairs AS (
         SELECT s.id, to_jsonb(c) - 'raw_data' AS a, s.j AS b, coalesce(c.synced_at >= v_started, false) AS late,
                coalesce(c.synced_at < mc.changed_at, false) AS stage_predates_mapping,
                coalesce(c.raw_data ? 'offer_custom_field_keys', false) AND NOT coalesce(s.raw ? 'offer_custom_field_keys', false) AS offer_gone,
                coalesce((s.j ->> 'offer_extended_at')::timestamptz < c.offer_extended_at
                  AND EXISTS (SELECT 1 FROM public.events e
                              WHERE e.organization_id = p_org AND e.candidate_id = s.id AND e.event_type = 'OFFER_EXTENDED'
                                AND e.event_at = (s.j ->> 'offer_extended_at')::timestamptz), false) AS extended_moved
         FROM s JOIN public.candidates c ON c.organization_id = p_org AND c.candidate_id = s.id
         LEFT JOIN mapping_changed mc ON mc.req_id = c.req_id),
       offer_fields AS (SELECT unnest(ARRAY['offer_extended_at', 'offer_accepted_at', 'offer_rejected_at', 'offer_expires_at', 'hired_at',
                                            'planned_start_at', 'offer_base_salary', 'offer_equity_type', 'offer_equity_amount',
                                            'offer_sign_on_bonus', 'offer_sign_on_bonus_amount']) AS f)
  SELECT 'candidates', 'in_shadow', (SELECT count(*) FROM s), '{}'::text[]
  UNION ALL SELECT 'candidates', 'compared', (SELECT count(*) FROM pairs WHERE NOT pairs.late), '{}'::text[]
  UNION ALL SELECT 'candidates', 'excluded:live_synced_after_shadow_start', count(*) FILTER (WHERE p.late),
    coalesce((array_agg(p.id ORDER BY p.id) FILTER (WHERE p.late))[1:10], '{}') FROM pairs p
  UNION ALL SELECT 'candidates', 'missing_in_shadow', count(*), coalesce((array_agg(l.id ORDER BY l.id))[1:10], '{}')
    FROM l_scope l WHERE NOT l.late AND NOT EXISTS (SELECT 1 FROM s WHERE s.id = l.id)
  UNION ALL SELECT 'candidates', 'extra_in_shadow', count(*), coalesce((array_agg(s.id ORDER BY s.id))[1:10], '{}')
    FROM s WHERE NOT EXISTS (SELECT 1 FROM public.candidates c WHERE c.organization_id = p_org AND c.candidate_id = s.id)
  UNION ALL SELECT 'candidates', 'mismatch:' || f, count(p.id), coalesce((array_agg(p.id ORDER BY p.id) FILTER (WHERE p.id IS NOT NULL))[1:10], '{}')
    FROM unnest(ARRAY['ats_candidate_id', 'req_id', 'current_stage', 'disposition', 'applied_at', 'rejected_at', 'withdrawn_at', 'transferred_at',
                      'source', 'source_type', 'sourced_by_id', 'is_prospect', 'raw_status', 'rejection_reason',
                      'offer_extended_at', 'offer_accepted_at', 'offer_rejected_at', 'offer_expires_at', 'hired_at', 'planned_start_at',
                      'offer_base_salary', 'offer_equity_type', 'offer_equity_amount', 'offer_sign_on_bonus', 'offer_sign_on_bonus_amount']) AS f
    LEFT JOIN pairs p ON NOT p.late AND (p.a -> f) IS DISTINCT FROM (p.b -> f)
      AND NOT (p.offer_gone AND f IN (SELECT o.f FROM offer_fields o))
      AND NOT (p.extended_moved AND f = 'offer_extended_at')
      AND NOT (p.stage_predates_mapping AND f = 'current_stage')
    GROUP BY f
  UNION ALL SELECT 'candidates', 'explained:live_stage_predates_mapping_change', count(*), coalesce((array_agg(p.id ORDER BY p.id))[1:10], '{}')
    FROM pairs p WHERE NOT p.late AND p.stage_predates_mapping AND (p.a -> 'current_stage') IS DISTINCT FROM (p.b -> 'current_stage')
  UNION ALL SELECT 'candidates', 'explained:offer_not_listed_by_v3', count(*), coalesce((array_agg(p.id ORDER BY p.id))[1:10], '{}')
    FROM pairs p WHERE NOT p.late AND p.offer_gone
      AND EXISTS (SELECT 1 FROM offer_fields o WHERE (p.a -> o.f) IS DISTINCT FROM (p.b -> o.f))
  UNION ALL SELECT 'candidates', 'explained:offer_extended_at_moved_by_live_delta', count(*), coalesce((array_agg(p.id ORDER BY p.id))[1:10], '{}')
    FROM pairs p WHERE NOT p.late AND NOT p.offer_gone AND p.extended_moved;

  -- ---- events -------------------------------------------------------------------
  RETURN QUERY
  WITH sc AS (SELECT c.* FROM public.gh_shadow_candidates c WHERE c.organization_id = p_org),
       s AS (SELECT e.event_id AS id, e.event_type, e.to_stage, e.event_at, e.metadata FROM public.gh_shadow_events e
             WHERE e.organization_id = p_org AND e.event_id LIKE 'gh-evt-%'),
       l AS (SELECT e.event_id AS id, e.candidate_id, e.event_type, e.to_stage, e.event_at, e.metadata,
                    coalesce(e.synced_at >= v_started, false) AS late
             FROM public.events e
             WHERE e.organization_id = p_org AND e.event_id LIKE 'gh-evt-%' AND e.candidate_id IN (SELECT sc.candidate_id FROM sc)),
       missing0 AS (SELECT l.* FROM l WHERE l.event_at >= v_since AND NOT EXISTS (SELECT 1 FROM s WHERE s.id = l.id)),
       missing AS (
         SELECT m.id, m.event_type,
                CASE
                  WHEN m.late THEN 'excluded:live_synced_after_shadow_start'
                  WHEN (m.event_type = 'REJECTION_SENT' AND m.id LIKE '%-rejected-%'
                          AND (c.disposition IS DISTINCT FROM 'Rejected' OR c.rejected_at IS DISTINCT FROM m.event_at))
                    OR (m.event_type = 'CANDIDATE_WITHDREW' AND m.id LIKE '%-withdrew-%'
                          AND (c.disposition IS DISTINCT FROM 'Withdrawn' OR c.withdrawn_at IS DISTINCT FROM m.event_at))
                    OR (m.event_type = 'OFFER_ACCEPTED' AND c.offer_accepted_at IS DISTINCT FROM m.event_at)
                    OR (m.event_type = 'OFFER_EXTENDED' AND c.offer_extended_at IS DISTINCT FROM m.event_at)
                    OR (m.event_type = 'OFFER_DECLINED' AND c.offer_rejected_at IS DISTINCT FROM m.event_at)
                    OR (m.id LIKE '%-applied-%' AND c.applied_at IS DISTINCT FROM m.event_at)
                    THEN 'explained:not_current_in_v3'
                  -- Stage entries come only from interviews: v3 has none at this stage for the application.
                  WHEN m.id LIKE 'gh-evt-%-stage-%' AND NOT EXISTS (
                         SELECT 1 FROM public.gh_shadow_events i
                         WHERE i.organization_id = p_org AND i.candidate_id = m.candidate_id AND i.event_id LIKE 'gh-evt-%-int-%' AND i.to_stage = m.to_stage)
                    THEN 'explained:stage_entry_without_v3_interview'
                  -- The interview's step sits in a job stage that no longer files as an interview stage
                  -- (e.g. "Hiring Manager Review" → APPLIED on 2026-09-24): today's sync skips it, v1 or v3.
                  WHEN m.id LIKE 'gh-evt-%-int-%' AND step.gh_stage_id IS NOT NULL
                       AND coalesce(mp.canonical_stage, '') NOT IN ('SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL')
                    THEN 'explained:interview_stage_no_longer_an_interview_stage'
                  -- A step v1 /job_stages never listed (retired); v3 no longer returns its interviews.
                  WHEN m.id LIKE 'gh-evt-%-int-%' AND m.metadata ? 'gh_interview_id' AND step.gh_stage_id IS NULL
                    THEN 'explained:interview_on_retired_step'
                  -- Still "scheduled" in live after its start passed: cancelled or rebooked in Greenhouse,
                  -- which v1 delta passes never see.
                  WHEN m.event_type = 'INTERVIEW_SCHEDULED' AND m.event_at < coalesce(v_started, now())
                    THEN 'explained:stale_scheduled_in_live'
                END AS why
         FROM missing0 m
         LEFT JOIN sc c ON c.candidate_id = m.candidate_id
         LEFT JOIN public.gh_interview_steps step
           ON step.organization_id = p_org AND m.id LIKE 'gh-evt-%-int-%' AND step.gh_interview_id::text = m.metadata ->> 'gh_interview_id'
         LEFT JOIN public.gh_stage_mapping mp ON mp.organization_id = p_org AND mp.gh_stage_id = step.gh_stage_id::text),
       extra AS (SELECT s.id, s.event_type FROM s
                 WHERE NOT EXISTS (SELECT 1 FROM public.events e WHERE e.organization_id = p_org AND e.event_id = s.id)),
       pairs AS (
         SELECT l.id, l.event_type AS l_type, l.late,
                l.id LIKE 'gh-evt-%-stage-%' AND l.event_at < s.event_at AS entry_kept_earliest,
                l.event_type IN ('INTERVIEW_COMPLETED', 'SCREEN_COMPLETED') AND s.event_type = 'INTERVIEW_SCHEDULED' AS not_downgraded,
                jsonb_build_object('event_type', l.event_type, 'to_stage', l.to_stage, 'event_at', l.event_at,
                  'gh_interview_id', l.metadata -> 'gh_interview_id',
                  'interviewer_ids', (SELECT jsonb_agg(v ORDER BY v) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(l.metadata -> 'interviewer_ids') = 'array' THEN l.metadata -> 'interviewer_ids' END) v),
                  'overall_recommendation', l.metadata -> 'overall_recommendation') AS a,
                jsonb_build_object('event_type', s.event_type, 'to_stage', s.to_stage, 'event_at', s.event_at,
                  'gh_interview_id', s.metadata -> 'gh_interview_id',
                  'interviewer_ids', (SELECT jsonb_agg(v ORDER BY v) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s.metadata -> 'interviewer_ids') = 'array' THEN s.metadata -> 'interviewer_ids' END) v),
                  'overall_recommendation', s.metadata -> 'overall_recommendation') AS b
         FROM l JOIN s USING (id)
         WHERE l.event_at >= v_since),
       live_pairs AS (SELECT * FROM pairs WHERE NOT pairs.late),
       -- One row per (pair, field) that differs, with the reason when one is known.
       diffs AS (
         SELECT p.id, p.l_type, f,
                CASE
                  WHEN p.not_downgraded THEN 'explained:live_never_downgrades_completed'
                  WHEN f = 'event_at' AND p.entry_kept_earliest THEN 'explained:stage_entry_keeps_earliest'
                END AS why
         FROM live_pairs p
         CROSS JOIN unnest(ARRAY['event_type', 'to_stage', 'event_at', 'gh_interview_id', 'interviewer_ids', 'overall_recommendation']) AS f
         WHERE (p.a -> f) IS DISTINCT FROM (p.b -> f))
  SELECT 'events', 'in_shadow', (SELECT count(*) FROM s), '{}'::text[]
  UNION ALL SELECT 'events', 'compared', (SELECT count(*) FROM live_pairs), '{}'::text[]
  UNION ALL SELECT 'events', 'excluded:live_synced_after_shadow_start',
    (SELECT count(*) FROM pairs WHERE pairs.late) + (SELECT count(*) FROM missing WHERE missing.why = 'excluded:live_synced_after_shadow_start'),
    coalesce((SELECT (array_agg(x.id ORDER BY x.id))[1:10] FROM (SELECT pairs.id FROM pairs WHERE pairs.late
      UNION ALL SELECT missing.id FROM missing WHERE missing.why = 'excluded:live_synced_after_shadow_start') x), '{}')
  UNION ALL SELECT 'events', 'missing_in_shadow', (SELECT count(*) FROM missing WHERE missing.why IS NULL),
    coalesce((SELECT (array_agg(m.id ORDER BY m.id))[1:10] FROM missing m WHERE m.why IS NULL), '{}')
  UNION ALL SELECT 'events', 'extra_in_shadow', (SELECT count(*) FROM extra), coalesce((SELECT (array_agg(x.id ORDER BY x.id))[1:10] FROM extra x), '{}')
  UNION ALL SELECT 'events', 'missing_in_shadow:' || m.event_type, count(*), (array_agg(m.id ORDER BY m.id))[1:10]
    FROM missing m WHERE m.why IS NULL GROUP BY m.event_type
  UNION ALL SELECT 'events', m.why || ':' || m.event_type, count(*), (array_agg(m.id ORDER BY m.id))[1:10]
    FROM missing m WHERE m.why IS NOT NULL AND m.why <> 'excluded:live_synced_after_shadow_start' GROUP BY m.why, m.event_type
  UNION ALL SELECT 'events', 'extra_in_shadow:' || x.event_type, count(*), (array_agg(x.id ORDER BY x.id))[1:10]
    FROM extra x GROUP BY x.event_type
  UNION ALL SELECT 'events', 'mismatch:' || f.f, count(DISTINCT d.id), coalesce((array_agg(DISTINCT d.id ORDER BY d.id) FILTER (WHERE d.id IS NOT NULL))[1:10], '{}')
    FROM unnest(ARRAY['event_type', 'to_stage', 'event_at', 'gh_interview_id', 'interviewer_ids', 'overall_recommendation']) AS f(f)
    LEFT JOIN diffs d ON d.f = f.f AND d.why IS NULL
    GROUP BY f.f
  UNION ALL SELECT 'events', 'mismatch:event_at:' || d.l_type, count(*), (array_agg(d.id ORDER BY d.id))[1:10]
    FROM diffs d WHERE d.f = 'event_at' AND d.why IS NULL GROUP BY d.l_type
  UNION ALL SELECT 'events', d.why, count(DISTINCT d.id), (array_agg(DISTINCT d.id ORDER BY d.id))[1:10]
    FROM diffs d WHERE d.why IS NOT NULL GROUP BY d.why;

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
       s AS (SELECT st.gh_interview_id::text AS id, st.gh_stage_id::text AS stage_id,
                    jsonb_build_object('gh_stage_id', st.gh_stage_id, 'job_id', st.job_id, 'name', st.name) AS j
             FROM public.gh_shadow_gh_interview_steps st WHERE st.organization_id = p_org),
       pairs AS (SELECT l.id, l.j AS a, s.j AS b FROM l JOIN s USING (id)),
       extra AS (SELECT s.id, EXISTS (SELECT 1 FROM public.gh_stage_mapping m WHERE m.organization_id = p_org AND m.gh_stage_id = s.stage_id) AS stage_known
                 FROM s WHERE NOT EXISTS (SELECT 1 FROM l WHERE l.id = s.id))
  SELECT 'gh_interview_steps', 'in_shadow', (SELECT count(*) FROM s), '{}'::text[]
  UNION ALL SELECT 'gh_interview_steps', 'compared', (SELECT count(*) FROM pairs), '{}'::text[]
  UNION ALL SELECT 'gh_interview_steps', 'missing_in_shadow', count(*), coalesce((array_agg(l.id ORDER BY l.id))[1:10], '{}')
    FROM l WHERE NOT EXISTS (SELECT 1 FROM s WHERE s.id = l.id)
  UNION ALL SELECT 'gh_interview_steps', 'extra_in_shadow', count(*) FILTER (WHERE NOT x.stage_known),
    coalesce((array_agg(x.id ORDER BY x.id) FILTER (WHERE NOT x.stage_known))[1:10], '{}') FROM extra x
  UNION ALL SELECT 'gh_interview_steps', 'explained:step_v1_did_not_list', count(*) FILTER (WHERE x.stage_known),
    coalesce((array_agg(x.id ORDER BY x.id) FILTER (WHERE x.stage_known))[1:10], '{}') FROM extra x
  UNION ALL SELECT 'gh_interview_steps', 'mismatch:' || f, count(p.id), coalesce((array_agg(p.id ORDER BY p.id) FILTER (WHERE p.id IS NOT NULL))[1:10], '{}')
    FROM unnest(ARRAY['gh_stage_id', 'job_id', 'name']) AS f
    LEFT JOIN pairs p ON (p.a -> f) IS DISTINCT FROM (p.b -> f)
    GROUP BY f;
END;
$$;

REVOKE ALL ON FUNCTION public.gh_v3_parity(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gh_v3_parity(uuid, timestamptz) TO authenticated, service_role;

COMMENT ON FUNCTION public.gh_v3_parity(uuid, timestamptz) IS
  'Harvest v3 shadow vs live: per resource and check, a count and up to 10 sample ids (no names). missing/mismatch rows are unexplained only; explained:/excluded: rows name the known causes (migration 100). Service role, org admins, or a direct database session.';

NOTIFY pgrst, 'reload schema';
