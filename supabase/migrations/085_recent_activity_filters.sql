-- Member activity log filters (Settings → Analytics → Member activity).
-- get_recent_activity gains a person, a set of event types to include or
-- exclude, and a "before" cursor so the log can page back past its first 50
-- rows. It also returns user_id so the screen can filter by person. The old
-- two-argument calls keep working: every new parameter defaults to null.

DROP FUNCTION IF EXISTS public.get_recent_activity(uuid, int);

CREATE OR REPLACE FUNCTION public.get_recent_activity(
  p_org_id uuid,
  p_limit int DEFAULT 50,
  p_user_id uuid DEFAULT NULL,
  p_event_types text[] DEFAULT NULL,
  p_exclude_types text[] DEFAULT NULL,
  p_before timestamptz DEFAULT NULL
)
RETURNS TABLE (at timestamptz, user_id uuid, email text, event_type text, detail jsonb)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.assert_org_admin(p_org_id);
  RETURN QUERY
  SELECT a.created_at AS at,
         a.user_id,
         u.email::text,
         a.event_type,
         (a.event_properties - 'session_id') AS detail
  FROM public.product_analytics a
  LEFT JOIN auth.users u ON u.id = a.user_id
  WHERE a.organization_id = p_org_id
    AND (p_user_id IS NULL OR a.user_id = p_user_id)
    AND (p_event_types IS NULL OR a.event_type = ANY (p_event_types))
    AND (p_exclude_types IS NULL OR NOT (a.event_type = ANY (p_exclude_types)))
    AND (p_before IS NULL OR a.created_at < p_before)
  ORDER BY a.created_at DESC
  LIMIT GREATEST(1, LEAST(p_limit, 500));
END;
$$;
REVOKE ALL ON FUNCTION public.get_recent_activity(uuid, int, uuid, text[], text[], timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_recent_activity(uuid, int, uuid, text[], text[], timestamptz) TO authenticated;
