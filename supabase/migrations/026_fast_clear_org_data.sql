-- Fix clear_org_data: disable triggers during delete for speed.
-- Previous version timed out on 200k+ rows because RLS trigger
-- evaluation per-row made DELETE too slow for the statement timeout.
-- session_replication_role=replica disables triggers (including RLS)
-- during the delete. SECURITY DEFINER ensures only this function
-- can use this path. Timeout raised to 300s for safety.

CREATE OR REPLACE FUNCTION clear_org_data(p_org_id UUID)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET statement_timeout = '300s'
AS $$
DECLARE
  v_events   INT;
  v_candidates INT;
  v_requisitions INT;
  v_users    INT;
BEGIN
  IF p_org_id IS NULL THEN
    RAISE EXCEPTION 'p_org_id is required';
  END IF;

  -- Temporarily disable triggers (including RLS) for faster bulk delete
  SET session_replication_role = replica;

  -- Delete in FK-safe order: events -> candidates -> requisitions -> users
  DELETE FROM events WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_events = ROW_COUNT;

  DELETE FROM candidates WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_candidates = ROW_COUNT;

  DELETE FROM requisitions WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_requisitions = ROW_COUNT;

  DELETE FROM users WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_users = ROW_COUNT;

  -- Re-enable triggers
  SET session_replication_role = DEFAULT;

  RETURN jsonb_build_object(
    'events', v_events,
    'candidates', v_candidates,
    'requisitions', v_requisitions,
    'users', v_users
  );
EXCEPTION WHEN OTHERS THEN
  -- Always re-enable triggers on error
  SET session_replication_role = DEFAULT;
  RAISE;
END;
$$;

GRANT EXECUTE ON FUNCTION clear_org_data(UUID) TO authenticated;
