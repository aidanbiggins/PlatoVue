-- 054: members use the organization, admins configure it
--
-- Product rule (2026-09-09): a member can use every screen but cannot import,
-- map, set thresholds, configure AI, or manage the organization. The UI now
-- hides those settings from members; this migration makes the server agree,
-- and restores the analytics function whose migrations (017/020/023) were
-- never applied to this database.

-- ============================================
-- 1. Data tables: members read and update, admins insert and delete
-- ============================================
-- INSERT is the CSV import path (admin-only in the UI). UPDATE stays with
-- members: On-Track Plan writes a requisition's target start date and stage
-- fixes write candidates. The Greenhouse sync uses the service role and is
-- unaffected. DELETE by a member is never legitimate from the client.

DROP POLICY IF EXISTS candidates_insert ON public.candidates;
CREATE POLICY candidates_insert ON public.candidates FOR INSERT
  WITH CHECK (((select auth.uid()) IS NOT NULL) AND (public.is_org_admin(organization_id) OR public.is_super_admin()));
DROP POLICY IF EXISTS candidates_delete ON public.candidates;
CREATE POLICY candidates_delete ON public.candidates FOR DELETE
  USING (public.is_org_admin(organization_id) OR public.is_super_admin());

DROP POLICY IF EXISTS events_insert ON public.events;
CREATE POLICY events_insert ON public.events FOR INSERT
  WITH CHECK (((select auth.uid()) IS NOT NULL) AND (public.is_org_admin(organization_id) OR public.is_super_admin()));
DROP POLICY IF EXISTS events_delete ON public.events;
CREATE POLICY events_delete ON public.events FOR DELETE
  USING (public.is_org_admin(organization_id) OR public.is_super_admin());

DROP POLICY IF EXISTS requisitions_insert ON public.requisitions;
CREATE POLICY requisitions_insert ON public.requisitions FOR INSERT
  WITH CHECK (((select auth.uid()) IS NOT NULL) AND (public.is_org_admin(organization_id) OR public.is_super_admin()));
DROP POLICY IF EXISTS requisitions_delete ON public.requisitions;
CREATE POLICY requisitions_delete ON public.requisitions FOR DELETE
  USING (public.is_org_admin(organization_id) OR public.is_super_admin());

DROP POLICY IF EXISTS users_insert ON public.users;
CREATE POLICY users_insert ON public.users FOR INSERT
  WITH CHECK (((select auth.uid()) IS NOT NULL) AND (public.is_org_admin(organization_id) OR public.is_super_admin()));
DROP POLICY IF EXISTS users_delete ON public.users;
CREATE POLICY users_delete ON public.users FOR DELETE
  USING (public.is_org_admin(organization_id) OR public.is_super_admin());

-- ============================================
-- 2. Product analytics (migration 017 never ran here) — org-scoped this time
-- ============================================

CREATE TABLE IF NOT EXISTS public.product_analytics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  event_properties JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_analytics_org_created ON public.product_analytics(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_analytics_event_type ON public.product_analytics(event_type, created_at DESC);

ALTER TABLE public.product_analytics ENABLE ROW LEVEL SECURITY;

-- Any member records their own usage for their own org; only admins read it.
DROP POLICY IF EXISTS "Users can insert analytics" ON public.product_analytics;
DROP POLICY IF EXISTS analytics_insert ON public.product_analytics;
CREATE POLICY analytics_insert ON public.product_analytics FOR INSERT
  WITH CHECK (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

DROP POLICY IF EXISTS "Users can view their org analytics" ON public.product_analytics;
DROP POLICY IF EXISTS analytics_select ON public.product_analytics;
CREATE POLICY analytics_select ON public.product_analytics FOR SELECT
  USING (public.is_org_admin(organization_id) OR public.is_super_admin());

REVOKE ALL ON public.product_analytics FROM PUBLIC;
REVOKE ALL ON public.product_analytics FROM anon;
GRANT SELECT, INSERT ON public.product_analytics TO authenticated;

-- SECURITY INVOKER: the select policy above decides who sees what.
CREATE OR REPLACE FUNCTION public.get_pilot_metrics(p_org_id UUID)
RETURNS TABLE (
  total_planning_sessions BIGINT,
  avg_session_minutes NUMERIC,
  avg_decisions_per_session NUMERIC,
  avg_spread_improvement_pct NUMERIC,
  total_decisions BIGINT,
  accepted_decisions BIGINT,
  unique_planning_sessions BIGINT,
  unique_planning_users BIGINT,
  follow_through_updates BIGINT
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    COUNT(*) FILTER (WHERE event_type = 'planning_session_completed'),
    AVG(
      CASE WHEN event_properties->>'duration_minutes' ~ '^\d+\.?\d*$'
           THEN (event_properties->>'duration_minutes')::numeric END
    ) FILTER (WHERE event_type = 'planning_session_completed'),
    AVG(
      CASE WHEN event_properties->>'decisions_made' ~ '^\d+$'
           THEN (event_properties->>'decisions_made')::int END
    ) FILTER (WHERE event_type = 'planning_session_completed'),
    AVG(
      CASE WHEN event_properties->>'spread_improvement_pct' ~ '^-?\d+\.?\d*$'
           THEN (event_properties->>'spread_improvement_pct')::numeric END
    ) FILTER (WHERE event_type = 'planning_session_completed'
              AND event_properties->>'spread_improvement_pct' IS NOT NULL),
    COUNT(*) FILTER (WHERE event_type = 'rebalance_decision'),
    COUNT(*) FILTER (WHERE event_type = 'rebalance_decision'
                     AND event_properties->>'status' = 'ACCEPTED'),
    COUNT(DISTINCT event_properties->>'session_id')
      FILTER (WHERE event_type = 'capacity_planning_started'),
    COUNT(DISTINCT user_id)
      FILTER (WHERE event_type = 'capacity_planning_started'),
    COUNT(*) FILTER (WHERE event_type = 'follow_through_updated')
  FROM public.product_analytics
  WHERE organization_id = p_org_id
    AND created_at >= NOW() - INTERVAL '90 days';
$$;

REVOKE ALL ON FUNCTION public.get_pilot_metrics(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_pilot_metrics(UUID) TO authenticated;
