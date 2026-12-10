-- 059: profile a tenant's data by age, so an admin can choose a data window
-- with real numbers in front of them.
--
-- The client holds every event and candidate an org has ever synced. On a
-- large tenant that is ~350 MB of objects in the page and again in the
-- metrics worker, which is past what a phone's tab is allowed. The window is
-- the admin's decision; this function gives them the counts each option
-- keeps. Security invoker: a member sees only their own org through RLS.

CREATE INDEX IF NOT EXISTS idx_events_org_event_at
  ON public.events (organization_id, event_at);
CREATE INDEX IF NOT EXISTS idx_candidates_org_applied_at
  ON public.candidates (organization_id, applied_at);

CREATE OR REPLACE FUNCTION public.data_window_profile(p_org uuid)
RETURNS TABLE (window_days int, events bigint, candidates bigint, oldest_event date, oldest_application date)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH w(d) AS (VALUES (180), (400), (548), (730)),
  open_reqs AS (
    SELECT req_id FROM public.requisitions WHERE organization_id = p_org AND status = 'Open'
  ),
  ev AS (
    SELECT event_at::date AS d, count(*) AS n
    FROM public.events WHERE organization_id = p_org GROUP BY 1
  ),
  ca AS (
    SELECT greatest(applied_at, hired_at, current_stage_entered_at, rejected_at, withdrawn_at) AS last_at,
           req_id
    FROM public.candidates WHERE organization_id = p_org
  )
  SELECT w.d,
         (SELECT coalesce(sum(n), 0) FROM ev WHERE ev.d >= current_date - w.d),
         (SELECT count(*) FROM ca WHERE ca.last_at >= now() - (w.d || ' days')::interval
                                    OR ca.req_id IN (SELECT req_id FROM open_reqs)),
         NULL::date, NULL::date
  FROM w
  UNION ALL
  SELECT NULL,
         (SELECT coalesce(sum(n), 0) FROM ev),
         (SELECT count(*) FROM ca),
         (SELECT min(d) FROM ev),
         (SELECT min(last_at)::date FROM ca)
  ORDER BY 1 NULLS LAST;
$$;

REVOKE ALL ON FUNCTION public.data_window_profile(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.data_window_profile(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.data_window_profile(uuid) TO authenticated;
