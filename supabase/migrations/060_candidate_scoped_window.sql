-- 060: the data window is a set of candidates, not a date on events
--
-- A window loads every candidate active inside it (or on an open req) with
-- their COMPLETE history. Cutting a candidate's events at the window date
-- was measured to bend the forecasting benchmarks: OFFER→hire and
-- HM_SCREEN conversion moved materially, because the early stages of
-- straddling candidates fell outside the cut. Three pieces:
--
-- (a) data_window_events: the pre-cutoff events of named candidates. The
--     client already knows which candidates straddle the cutoff (applied
--     before it, active after it); it asks for their older events by id in
--     one POST per few thousand ids. Per-candidate index lookups run at
--     ~1 ms each; the join-based alternative scanned every pre-cutoff event
--     (close to the limit per page on a large tenant, against a 20 s statement
--     timeout for the authenticated role).
--
-- (b) org_data_window_profile: the counts behind the admin's data-window
--     advice, computed nightly by pg_cron. Counting events per candidate for
--     a large tenant takes most of a minute cold — far past the statement
--     timeout — so it is precomputed like org_key_boundaries (051). The
--     stored counts are candidate-scoped, i.e. what the client now loads.
--
-- (c) data_window_profile(p_org): same call the client already makes; it
--     returns the stored profile with its computed_at, or computes it live
--     for an org that has none yet (small tenants, new tenants).

-- ── (a) pre-cutoff events by candidate ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.data_window_events(p_org uuid, p_candidate_ids text[], p_before timestamptz)
RETURNS SETOF public.events
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
ROWS 5000
AS $$
  SELECT e.*
  FROM public.events e
  WHERE e.organization_id = p_org
    AND e.candidate_id = ANY (p_candidate_ids)
    AND e.event_at < p_before
  ORDER BY e.event_id;
$$;

REVOKE ALL ON FUNCTION public.data_window_events(uuid, text[], timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.data_window_events(uuid, text[], timestamptz) FROM anon;
GRANT EXECUTE ON FUNCTION public.data_window_events(uuid, text[], timestamptz) TO authenticated;

-- ── (b) stored profile, refreshed nightly ─────────────────────────────────
CREATE TABLE IF NOT EXISTS public.org_data_window_profile (
  organization_id   uuid NOT NULL,
  window_days       int NOT NULL,          -- 0 = everything
  events            bigint NOT NULL,
  candidates        bigint NOT NULL,
  oldest_event      date,
  oldest_application date,
  computed_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, window_days)
);

ALTER TABLE public.org_data_window_profile ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS org_data_window_profile_select ON public.org_data_window_profile;
CREATE POLICY org_data_window_profile_select ON public.org_data_window_profile FOR SELECT
  USING (organization_id IN (SELECT public.user_org_ids()));

REVOKE ALL ON public.org_data_window_profile FROM PUBLIC;
REVOKE ALL ON public.org_data_window_profile FROM anon;
REVOKE ALL ON public.org_data_window_profile FROM authenticated;
GRANT SELECT ON public.org_data_window_profile TO authenticated;

-- The live count. Candidate-scoped: a window's events are every event of
-- every candidate the window keeps. Security invoker so that, called
-- directly, a member counts only what RLS lets them see; the nightly
-- refresh calls it as the definer.
CREATE OR REPLACE FUNCTION public.data_window_profile_live(p_org uuid)
RETURNS TABLE (window_days int, events bigint, candidates bigint, oldest_event date, oldest_application date)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH open_reqs AS (
    SELECT req_id FROM public.requisitions WHERE organization_id = p_org AND status = 'Open'
  ),
  ca AS (
    SELECT candidate_id,
           greatest(applied_at, hired_at, current_stage_entered_at, rejected_at, withdrawn_at) AS last_at,
           req_id IN (SELECT req_id FROM open_reqs) AS on_open
    FROM public.candidates WHERE organization_id = p_org
  ),
  ev AS (
    SELECT candidate_id, count(*) AS n
    FROM public.events WHERE organization_id = p_org GROUP BY 1
  ),
  cj AS (
    SELECT ca.last_at, ca.on_open, coalesce(ev.n, 0) AS n
    FROM ca LEFT JOIN ev USING (candidate_id)
  )
  SELECT w.d,
         coalesce((SELECT sum(n) FROM cj WHERE cj.on_open OR cj.last_at >= now() - make_interval(days => w.d)), 0)::bigint,
         (SELECT count(*) FROM cj WHERE cj.on_open OR cj.last_at >= now() - make_interval(days => w.d)),
         NULL::date, NULL::date
  FROM (VALUES (180), (400), (548), (730)) AS w(d)
  UNION ALL
  SELECT NULL,
         (SELECT count(*) FROM public.events WHERE organization_id = p_org),
         (SELECT count(*) FROM ca),
         (SELECT min(event_at)::date FROM public.events WHERE organization_id = p_org),
         (SELECT min(last_at)::date FROM ca)
  ORDER BY 1 NULLS LAST;
$$;

REVOKE ALL ON FUNCTION public.data_window_profile_live(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.data_window_profile_live(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.data_window_profile_live(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.refresh_data_window_profiles()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  org record;
BEGIN
  FOR org IN SELECT id FROM public.organizations LOOP
    INSERT INTO public.org_data_window_profile
      (organization_id, window_days, events, candidates, oldest_event, oldest_application, computed_at)
    SELECT org.id, coalesce(p.window_days, 0), p.events, p.candidates, p.oldest_event, p.oldest_application, now()
    FROM public.data_window_profile_live(org.id) AS p
    ON CONFLICT (organization_id, window_days) DO UPDATE
      SET events = EXCLUDED.events,
          candidates = EXCLUDED.candidates,
          oldest_event = EXCLUDED.oldest_event,
          oldest_application = EXCLUDED.oldest_application,
          computed_at = EXCLUDED.computed_at;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_data_window_profiles() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'refresh-data-window-profiles') THEN
    PERFORM cron.unschedule('refresh-data-window-profiles');
  END IF;
  PERFORM cron.schedule('refresh-data-window-profiles', '50 3 * * *', 'select public.refresh_data_window_profiles()');
END;
$$;

-- ── (c) what the client calls ─────────────────────────────────────────────
-- The return type gains computed_at, so the old signature is dropped.
DROP FUNCTION IF EXISTS public.data_window_profile(uuid);

CREATE FUNCTION public.data_window_profile(p_org uuid)
RETURNS TABLE (window_days int, events bigint, candidates bigint, oldest_event date, oldest_application date, computed_at timestamptz)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT nullif(s.window_days, 0), s.events, s.candidates, s.oldest_event, s.oldest_application, s.computed_at
  FROM public.org_data_window_profile s
  WHERE s.organization_id = p_org
  UNION ALL
  SELECT l.window_days, l.events, l.candidates, l.oldest_event, l.oldest_application, NULL::timestamptz
  FROM public.data_window_profile_live(p_org) AS l
  WHERE NOT EXISTS (SELECT 1 FROM public.org_data_window_profile s WHERE s.organization_id = p_org)
  ORDER BY 1 NULLS LAST;
$$;

REVOKE ALL ON FUNCTION public.data_window_profile(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.data_window_profile(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.data_window_profile(uuid) TO authenticated;
