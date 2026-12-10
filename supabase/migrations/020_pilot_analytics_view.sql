-- Pilot metrics aggregation function.
-- Returns aggregate pilot metrics for a single organization.
-- Uses explicit org_id parameter (no cross-org data leakage).
-- Safe casts via regex guards to handle malformed JSONB values.
--
-- Usage: SELECT * FROM get_pilot_metrics('org-uuid-here');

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
    -- Planning sessions
    COUNT(*) FILTER (WHERE event_type = 'planning_session_completed'),

    AVG(
      CASE WHEN event_properties->>'duration_minutes' ~ '^\d+\.?\d*$'
           THEN (event_properties->>'duration_minutes')::numeric END
    ) FILTER (WHERE event_type = 'planning_session_completed'),

    AVG(
      CASE WHEN event_properties->>'decisions_made' ~ '^\d+$'
           THEN (event_properties->>'decisions_made')::int END
    ) FILTER (WHERE event_type = 'planning_session_completed'),

    -- Load balance improvement
    AVG(
      CASE WHEN event_properties->>'spread_improvement_pct' ~ '^-?\d+\.?\d*$'
           THEN (event_properties->>'spread_improvement_pct')::numeric END
    ) FILTER (WHERE event_type = 'planning_session_completed'
              AND event_properties->>'spread_improvement_pct' IS NOT NULL),

    -- Decision stats
    COUNT(*) FILTER (WHERE event_type = 'rebalance_decision'),

    COUNT(*) FILTER (WHERE event_type = 'rebalance_decision'
                     AND event_properties->>'status' = 'ACCEPTED'),

    -- Adoption
    COUNT(DISTINCT event_properties->>'session_id')
      FILTER (WHERE event_type = 'capacity_planning_started'),

    COUNT(DISTINCT user_id)
      FILTER (WHERE event_type = 'capacity_planning_started'),

    -- Follow-through
    COUNT(*) FILTER (WHERE event_type = 'follow_through_updated')

  FROM product_analytics
  WHERE organization_id = p_org_id
    AND created_at >= NOW() - INTERVAL '90 days';
$$;

GRANT EXECUTE ON FUNCTION get_pilot_metrics(UUID) TO authenticated;
