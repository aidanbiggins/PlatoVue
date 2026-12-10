-- 125: The Claude connector reads Juicebox outreach.
--
-- The connector's get_outreach tool answered "Not in this pack" for
-- everyone: outreach is not in the cached packs. It now reads the stored
-- outreach (089/092) and outreach by company (124) with the member's own
-- connection token, so the same row-level security applies: members of the
-- organization read, nothing is written (those tables grant authenticated
-- SELECT only).
--
-- Here: 122's request gate, plus the four outreach tables. Nothing else
-- changes.

CREATE OR REPLACE FUNCTION public.api_pre_request()
RETURNS void LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE v_path text;
BEGIN
  IF public.jwt_client_id() IS NULL THEN RETURN; END IF;
  v_path := coalesce(current_setting('request.path', true), '');
  IF v_path = ANY (ARRAY[
    '/mcp_pack_cache', '/mcp_row_snapshot_heads', '/mcp_row_snapshot_chunks',
    '/organizations', '/report_shares', '/user_preferences', '/benchmark_snapshots',
    '/member_access',
    '/sourcing_activity_weekly', '/sourcing_activity_weeks',
    '/sourcing_outreach_company_weekly', '/sourcing_outreach_company_weeks',
    '/rpc/benchmark_cohort', '/rpc/mcp_pack_request', '/rpc/mcp_record_call',
    '/rpc/mcp_record_outcome', '/rpc/mcp_user_organizations',
    '/rpc/merge_user_preferences', '/rpc/read_org_structure'
  ]) THEN
    RETURN;
  END IF;
  RAISE EXCEPTION 'A connected app cannot use %', v_path USING ERRCODE = '42501';
END;
$$;
GRANT EXECUTE ON FUNCTION public.api_pre_request() TO PUBLIC;
