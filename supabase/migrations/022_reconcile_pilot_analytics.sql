-- Reconcile migration 020: some environments may have the original VIEW version
-- while others have the function version. This migration is idempotent — it
-- drops the view if it exists, then (re)creates the function.

DROP VIEW IF EXISTS pilot_metrics_summary;

-- CREATE OR REPLACE is idempotent for functions
CREATE OR REPLACE FUNCTION get_pilot_metrics(p_org_id UUID)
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

  FROM product_analytics
  WHERE organization_id = p_org_id
    AND created_at >= NOW() - INTERVAL '90 days';
$$;

GRANT EXECUTE ON FUNCTION get_pilot_metrics(UUID) TO authenticated;
