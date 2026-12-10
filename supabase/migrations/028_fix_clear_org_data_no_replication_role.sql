-- Fix clear_org_data: remove session_replication_role which requires SUPERUSER.
-- Supabase hosted does not grant SUPERUSER to the postgres role, so the
-- previous version fails with "permission denied to set parameter".
-- SECURITY DEFINER already bypasses RLS. Plain DELETE is fast enough
-- with the 300s timeout.

CREATE OR REPLACE FUNCTION clear_org_data(p_org_id UUID)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET statement_timeout = '300s'
AS $$
DECLARE
  v_events       INT;
  v_candidates   INT;
  v_requisitions INT;
  v_users        INT;
  v_enrichment   INT;
BEGIN
  IF p_org_id IS NULL THEN
    RAISE EXCEPTION 'p_org_id is required';
  END IF;

  -- Delete in FK-safe order
  DELETE FROM events WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_events = ROW_COUNT;

  DELETE FROM candidates WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_candidates = ROW_COUNT;

  DELETE FROM requisitions WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_requisitions = ROW_COUNT;

  DELETE FROM users WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_users = ROW_COUNT;

  -- Clean up enrichment metadata if table exists
  BEGIN
    DELETE FROM enrichment_metadata WHERE organization_id = p_org_id;
    GET DIAGNOSTICS v_enrichment = ROW_COUNT;
  EXCEPTION WHEN undefined_table THEN
    v_enrichment := 0;
  END;

  RETURN jsonb_build_object(
    'events', v_events,
    'candidates', v_candidates,
    'requisitions', v_requisitions,
    'users', v_users,
    'enrichment_metadata', v_enrichment
  );
END;
$$;

GRANT EXECUTE ON FUNCTION clear_org_data(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION clear_org_data(UUID) TO service_role;
