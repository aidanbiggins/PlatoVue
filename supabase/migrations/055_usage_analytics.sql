-- 055: usage reporting for org admins
--
-- product_analytics holds one row per event (session_started, tab_view, …)
-- with the user id. Admins want to see who signs in and what they use. These
-- SECURITY DEFINER functions join auth.users for the email and refuse callers
-- who are not an admin of the organization (or the platform super admin).

CREATE OR REPLACE FUNCTION public.assert_org_admin(p_org_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT (public.is_org_admin(p_org_id) OR public.is_super_admin()) THEN
    RAISE EXCEPTION 'Only organization admins can view usage' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.assert_org_admin(uuid) FROM PUBLIC;

-- One row per person who did anything in the window.
CREATE OR REPLACE FUNCTION public.get_usage_by_user(p_org_id uuid, p_days int DEFAULT 30)
RETURNS TABLE (
  user_id uuid,
  email text,
  first_seen timestamptz,
  last_seen timestamptz,
  sessions bigint,
  screen_views bigint,
  events bigint,
  top_screen text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.assert_org_admin(p_org_id);
  RETURN QUERY
  WITH ev AS (
    SELECT a.user_id, a.event_type, a.event_properties, a.created_at
    FROM public.product_analytics a
    WHERE a.organization_id = p_org_id
      AND a.created_at >= now() - make_interval(days => GREATEST(1, LEAST(p_days, 365)))
      AND a.user_id IS NOT NULL
  ),
  screens AS (
    SELECT e.user_id,
           coalesce(e.event_properties->>'subTab', e.event_properties->>'tab') AS screen,
           count(*) AS n
    FROM ev e
    WHERE e.event_type = 'tab_view'
    GROUP BY 1, 2
  ),
  top AS (
    SELECT DISTINCT ON (s.user_id) s.user_id, s.screen
    FROM screens s
    ORDER BY s.user_id, s.n DESC, s.screen
  )
  SELECT
    e.user_id,
    u.email::text,
    min(e.created_at) AS first_seen,
    max(e.created_at) AS last_seen,
    count(DISTINCT e.event_properties->>'session_id') AS sessions,
    count(*) FILTER (WHERE e.event_type = 'tab_view') AS screen_views,
    count(*) AS events,
    (SELECT t.screen FROM top t WHERE t.user_id = e.user_id) AS top_screen
  FROM ev e
  LEFT JOIN auth.users u ON u.id = e.user_id
  GROUP BY e.user_id, u.email
  ORDER BY max(e.created_at) DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.get_usage_by_user(uuid, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_usage_by_user(uuid, int) TO authenticated;

-- Sessions and active people per day, most recent first.
CREATE OR REPLACE FUNCTION public.get_usage_by_day(p_org_id uuid, p_days int DEFAULT 14)
RETURNS TABLE (day date, active_users bigint, sessions bigint, screen_views bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.assert_org_admin(p_org_id);
  RETURN QUERY
  SELECT (a.created_at AT TIME ZONE 'UTC')::date AS day,
         count(DISTINCT a.user_id) AS active_users,
         count(DISTINCT a.event_properties->>'session_id') AS sessions,
         count(*) FILTER (WHERE a.event_type = 'tab_view') AS screen_views
  FROM public.product_analytics a
  WHERE a.organization_id = p_org_id
    AND a.created_at >= now() - make_interval(days => GREATEST(1, LEAST(p_days, 365)))
  GROUP BY 1
  ORDER BY 1 DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.get_usage_by_day(uuid, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_usage_by_day(uuid, int) TO authenticated;

-- The latest events, newest first, with who did them.
CREATE OR REPLACE FUNCTION public.get_recent_activity(p_org_id uuid, p_limit int DEFAULT 50)
RETURNS TABLE (at timestamptz, email text, event_type text, detail jsonb)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.assert_org_admin(p_org_id);
  RETURN QUERY
  SELECT a.created_at AS at,
         u.email::text,
         a.event_type,
         (a.event_properties - 'session_id') AS detail
  FROM public.product_analytics a
  LEFT JOIN auth.users u ON u.id = a.user_id
  WHERE a.organization_id = p_org_id
  ORDER BY a.created_at DESC
  LIMIT GREATEST(1, LEAST(p_limit, 500));
END;
$$;
REVOKE ALL ON FUNCTION public.get_recent_activity(uuid, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_recent_activity(uuid, int) TO authenticated;
