-- Weekly active users, the adoption number, on the one exclusion rule.
--
-- Run by an operator (read-only) through the SQL editor or the Management
-- API. public.adoption_excluded (migration 133) leaves out staff (super
-- admins), the end-to-end test organizations ('first-run-check-' names),
-- organizations a super admin created, events recorded on example data and
-- organizations that hold example data now. Every adoption readout should
-- call it rather than repeat the rule.
--
-- A week is date_trunc('week', ...) in UTC: Monday 00:00 UTC to the next
-- Monday. Weeks are not shifted to each organization's timezone; for a
-- weekly count of distinct people the few hours either side do not change
-- the trend, and one fixed week keeps organizations comparable.
--
-- An active user is anyone with at least one product_analytics row (a
-- session start, a page view, any event) in the week. Columns:
--   week_start           the Monday the week starts (UTC)
--   weekly_active_users  distinct people
--   active_orgs          distinct organizations they used
-- The last 12 weeks, the current (partial) week included, newest first.

SELECT (date_trunc('week', a.created_at AT TIME ZONE 'UTC'))::date AS week_start,
       count(DISTINCT a.user_id)                                   AS weekly_active_users,
       count(DISTINCT a.organization_id)                           AS active_orgs
  FROM public.product_analytics a
 WHERE a.user_id IS NOT NULL
   AND a.created_at >= (date_trunc('week', now() AT TIME ZONE 'UTC') - interval '11 weeks') AT TIME ZONE 'UTC'
   AND NOT public.adoption_excluded(a.organization_id, a.user_id, a.event_properties)
 GROUP BY 1
 ORDER BY 1 DESC;
