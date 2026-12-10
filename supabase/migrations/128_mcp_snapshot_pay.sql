-- 128: pay in the Claude connector's row snapshot, shown only to people who may see pay.
--
-- Owner decision 2026-10-18: the connector shares each req's pay band and each
-- offer's pay (base, sign-on, equity), but only with a caller who may see pay
-- in the app. The snapshot builder (api/mcp-build.mjs) now writes the pay as a
-- stream of its own in mcp_row_snapshot_chunks (table_name = 'pay'); the other
-- streams carry none, and neither do the packs in mcp_pack_cache.
--
-- 113 let every organization member read every chunk. A pay chunk must not be
-- readable by a member whose access row hides offer pay (121 hide_offer_pay),
-- not even through their own connection token or a direct API call. Same rule
-- as the app and as server/mcpAccess.mjs maySeePay: an organization admin may;
-- anyone else may unless their member_access row hides pay.
--
-- APPLY THIS BEFORE deploying the builder change: until the policy exists, a
-- pay chunk would be readable by every member.
--
-- Also: a snapshot built before this has no pay stream (the head's `tables`
-- has no 'pay' key). mcp_snapshot_needs_build now says so, so the next
-- builder run rewrites it instead of waiting for a Greenhouse sync.
--
-- Idempotent. Not applied automatically.

CREATE OR REPLACE FUNCTION public.member_sees_offer_pay(p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_org_admin(p_org)
      OR NOT EXISTS (
        SELECT 1 FROM public.member_access ma
         WHERE ma.organization_id = p_org
           AND ma.user_id = (SELECT auth.uid())
           AND ma.hide_offer_pay
      );
$$;
REVOKE ALL ON FUNCTION public.member_sees_offer_pay(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.member_sees_offer_pay(uuid) TO authenticated;

DROP POLICY IF EXISTS mcp_row_snapshot_chunks_select ON public.mcp_row_snapshot_chunks;
CREATE POLICY mcp_row_snapshot_chunks_select ON public.mcp_row_snapshot_chunks
  FOR SELECT TO authenticated
  USING (
    public.is_org_member(organization_id)
    AND (table_name <> 'pay' OR public.member_sees_offer_pay(organization_id))
  );

CREATE OR REPLACE FUNCTION public.mcp_snapshot_needs_build(p_org uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.mcp_row_snapshot_heads h WHERE h.organization_id = p_org)
      OR EXISTS (SELECT 1 FROM public.mcp_row_snapshot_heads h WHERE h.organization_id = p_org AND NOT (h.tables ? 'pay'))
      OR EXISTS (
           SELECT 1 FROM public.mcp_row_snapshot_heads h
            WHERE h.organization_id = p_org
              AND h.built_at < (SELECT max(g.completed_at) FROM public.gh_sync_state g
                                 WHERE g.organization_id = p_org AND g.resource = 'applications' AND g.status = 'completed'))
      OR EXISTS (SELECT 1 FROM public.mcp_pack_runs r WHERE r.organization_id = p_org AND r.requested_at IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION public.mcp_snapshot_needs_build(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_snapshot_needs_build(uuid) TO service_role;
