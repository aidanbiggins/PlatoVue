-- Fix clear_org_data RPC: remove NULL-org cleanup.
-- The previous version (018) deleted ALL rows with NULL organization_id
-- for any authenticated caller, which is a cross-org contamination risk.
-- Now it only deletes rows matching the provided org_id.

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
  -- Validate org_id is not null
  IF p_org_id IS NULL THEN
    RAISE EXCEPTION 'p_org_id is required — refusing to clear without org scope';
  END IF;

  -- Delete in FK-safe order: events -> candidates -> requisitions -> users
  DELETE FROM events WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_events = ROW_COUNT;

  DELETE FROM candidates WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_candidates = ROW_COUNT;

  DELETE FROM requisitions WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_requisitions = ROW_COUNT;

  DELETE FROM users WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_users = ROW_COUNT;

  RETURN jsonb_build_object(
    'events', v_events,
    'candidates', v_candidates,
    'requisitions', v_requisitions,
    'users', v_users
  );
END;
$$;
