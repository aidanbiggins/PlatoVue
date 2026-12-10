-- 122: a restricted member's Claude connection sees what they see in the app.
--
-- 121 blocked a restricted member from connecting an app to the
-- organization. The owner's actual rule (2026-10-14): someone using PlatoVue
-- through Claude gets the same access as in the app, not none. So the block
-- comes out, and the connector server applies the member's access to every
-- tool instead (server/mcpAccess.mjs): closed pages close their tools, fixed
-- filters are forced onto every answer, and offer pay is never returned.
--
-- Here: 119's definitions of delegated_org_allowed, mcp_set_client_organizations
-- and mcp_user_organizations come back unchanged; 121's restrictive grant
-- policy and member_access_restricted() are dropped; and a connection token
-- may read member_access (its own row only, by 121's policy) through the
-- request gate, so the server can read the restrictions with the member's
-- own token.

DROP POLICY IF EXISTS mcp_client_organizations_not_restricted ON public.mcp_client_organizations;

CREATE OR REPLACE FUNCTION public.delegated_org_allowed(org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.jwt_client_id() IS NULL
      OR EXISTS (
        SELECT 1 FROM public.mcp_client_organizations c
         WHERE c.user_id = auth.uid()
           AND c.client_id = public.jwt_client_id()
           AND c.organization_id = org_id
      );
$$;
GRANT EXECUTE ON FUNCTION public.delegated_org_allowed(uuid) TO PUBLIC;

CREATE OR REPLACE FUNCTION public.mcp_set_client_organizations(p_client_id text, p_org_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE v_user uuid := (SELECT auth.uid());
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501'; END IF;
  IF public.jwt_client_id() IS NOT NULL THEN
    RAISE EXCEPTION 'A connected app cannot change its own access' USING ERRCODE = '42501';
  END IF;
  IF p_client_id IS NULL OR btrim(p_client_id) = '' THEN RAISE EXCEPTION 'Client id required' USING ERRCODE = '22023'; END IF;
  IF p_org_ids IS NULL OR coalesce(array_length(p_org_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Choose at least one organization' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_org_ids) AS o(id) WHERE o.id IS NULL OR o.id NOT IN (SELECT public.user_org_ids())) THEN
    RAISE EXCEPTION 'Not a member of one of those organizations' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.mcp_client_organizations WHERE user_id = v_user AND client_id = p_client_id;
  INSERT INTO public.mcp_client_organizations (user_id, client_id, organization_id)
    SELECT DISTINCT v_user, p_client_id, o.id FROM unnest(p_org_ids) AS o(id);
END;
$$;

CREATE OR REPLACE FUNCTION public.mcp_user_organizations(p_client_id text)
RETURNS TABLE (organization_id uuid, name text, role text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT o.id, o.name, m.role
    FROM public.organization_members m
    JOIN public.organizations o ON o.id = m.organization_id
   WHERE m.user_id = (SELECT auth.uid())
     AND o.deleted_at IS NULL
     AND public.delegated_org_allowed(o.id)
     AND (
       public.jwt_client_id() IS NOT NULL
       OR NOT EXISTS (SELECT 1 FROM public.mcp_client_organizations c
                       WHERE c.user_id = (SELECT auth.uid()) AND c.client_id = p_client_id)
       OR EXISTS (SELECT 1 FROM public.mcp_client_organizations c
                   WHERE c.user_id = (SELECT auth.uid()) AND c.client_id = p_client_id AND c.organization_id = o.id)
     )
   ORDER BY o.name, o.id;
$$;

DROP FUNCTION IF EXISTS public.member_access_restricted(uuid);

-- 119/120's gate, plus /member_access (read-only in practice: 121's policies
-- let a member write no row, and show them only their own).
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
