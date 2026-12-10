-- RPC function for clearing organization data with a longer statement timeout.
-- The REST API default timeout (8s) is too short for bulk deletes on large datasets.
-- This function runs server-side with a 120s timeout and deletes in FK-safe order.

CREATE OR REPLACE FUNCTION clear_org_data(p_org_id UUID)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET statement_timeout = '120s'
AS $$
DECLARE
  v_events   INT;
  v_candidates INT;
  v_requisitions INT;
  v_users    INT;
BEGIN
  -- Delete in FK-safe order: events -> candidates -> requisitions -> users
  DELETE FROM events WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_events = ROW_COUNT;

  DELETE FROM candidates WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_candidates = ROW_COUNT;

  DELETE FROM requisitions WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_requisitions = ROW_COUNT;

  DELETE FROM users WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_users = ROW_COUNT;

  -- Also clean up rows with NULL organization_id (legacy data)
  DELETE FROM events WHERE organization_id IS NULL;
  DELETE FROM candidates WHERE organization_id IS NULL;
  DELETE FROM requisitions WHERE organization_id IS NULL;
  DELETE FROM users WHERE organization_id IS NULL;

  RETURN jsonb_build_object(
    'events', v_events,
    'candidates', v_candidates,
    'requisitions', v_requisitions,
    'users', v_users
  );
END;
$$;
