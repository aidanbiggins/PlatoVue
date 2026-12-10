-- 113: PlatoVue MCP server, org- and manager-level questions
-- (docs/mcp-filters-plan-2026-10-09.md, sections 2, 4, 9 step 1).
--
-- Filtered questions cannot be answered from the company-wide pack (112), so
-- the builder also writes the organization's prepared rows, the same rows the
-- dashboard computes from, as a compressed row snapshot: one head row per
-- organization and the gzip chunks of one snapshot id. The MCP server reads
-- it through the user's own token, so Row-Level Security applies; only the
-- service role writes. Nothing stored here carries a candidate name.
--
-- Also here: the organization switch that lets an admin show real recruiter
-- and hiring manager names to AI connections (default off), and the rule for
-- when a snapshot needs rebuilding (owner decision F3: a completed Greenhouse
-- applications sync newer than the snapshot, or an explicit request; never
-- merely hourly). The pack rule in mcp_pack_next_org is unchanged.
--
-- Idempotent. Not applied automatically.

-- 1. The row snapshot ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mcp_row_snapshot_heads (
  organization_id  uuid PRIMARY KEY REFERENCES public.organizations (id) ON DELETE CASCADE,
  snapshot_id      uuid NOT NULL,
  as_of            timestamptz NOT NULL,
  built_at         timestamptz NOT NULL,
  builder_version  text NOT NULL,
  timezone         text NOT NULL DEFAULT 'UTC',
  tables           jsonb NOT NULL
);
COMMENT ON TABLE public.mcp_row_snapshot_heads IS
  'One row per organization: which snapshot id is current, the clock it was prepared with, and per-table chunk counts. Readers read this first, then the chunks of that id.';

CREATE TABLE IF NOT EXISTS public.mcp_row_snapshot_chunks (
  organization_id  uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  snapshot_id      uuid NOT NULL,
  table_name       text NOT NULL,
  chunk_no         integer NOT NULL,
  payload          text NOT NULL,
  rows             integer NOT NULL,
  bytes            integer NOT NULL,
  PRIMARY KEY (organization_id, snapshot_id, table_name, chunk_no)
);
COMMENT ON COLUMN public.mcp_row_snapshot_chunks.payload IS 'base64 of gzip(NDJSON), at most about 1.5 MB per chunk';
CREATE INDEX IF NOT EXISTS mcp_row_snapshot_chunks_snapshot_idx ON public.mcp_row_snapshot_chunks (organization_id, snapshot_id);

ALTER TABLE public.mcp_row_snapshot_heads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_row_snapshot_chunks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mcp_row_snapshot_heads, public.mcp_row_snapshot_chunks FROM PUBLIC, anon;
GRANT SELECT ON public.mcp_row_snapshot_heads, public.mcp_row_snapshot_chunks TO authenticated;
-- No INSERT/UPDATE/DELETE for API roles: the builder (service role) is the only writer.

DROP POLICY IF EXISTS mcp_row_snapshot_heads_select ON public.mcp_row_snapshot_heads;
CREATE POLICY mcp_row_snapshot_heads_select ON public.mcp_row_snapshot_heads
  FOR SELECT TO authenticated USING (public.is_org_member(organization_id));
DROP POLICY IF EXISTS mcp_row_snapshot_chunks_select ON public.mcp_row_snapshot_chunks;
CREATE POLICY mcp_row_snapshot_chunks_select ON public.mcp_row_snapshot_chunks
  FOR SELECT TO authenticated USING (public.is_org_member(organization_id));

-- 2. Real people names for AI connections (owner decision in plan section 4) ----
-- Readable by members through the existing organizations select policy (009:
-- org_read lets any signed-in user read a live organization's row), which is
-- fine for a boolean policy flag. Only organization admins and super admins
-- change it.
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS mcp_show_people_names boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.organizations.mcp_show_people_names IS
  'When true, AI connections (the MCP server) see real recruiter and hiring manager names beside the anonymized ids. Never candidate names. Default off.';

CREATE OR REPLACE FUNCTION public.set_mcp_show_people_names(p_org uuid, p_enabled boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT (public.is_org_admin(p_org) OR public.is_super_admin()) THEN
    RAISE EXCEPTION 'Only organization admins can change people names for AI connections' USING ERRCODE = '42501';
  END IF;
  IF p_enabled IS NULL THEN RAISE EXCEPTION 'Enabled flag required' USING ERRCODE = '22023'; END IF;
  UPDATE public.organizations SET mcp_show_people_names = p_enabled
   WHERE id = p_org AND deleted_at IS NULL AND mcp_show_people_names IS DISTINCT FROM p_enabled;
END;
$$;
REVOKE ALL ON FUNCTION public.set_mcp_show_people_names(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_mcp_show_people_names(uuid, boolean) TO authenticated;

-- 3. When a snapshot needs rebuilding (F3) -----------------------------------------
-- The builder asks this while it holds the organization's lease from
-- mcp_pack_next_org (whose pack rule is unchanged). True when there is no
-- head, when a completed Greenhouse applications sync finished after the head
-- was built, or when the organization is explicitly requested (requested_at
-- is still set during the build; mcp_pack_finish clears it afterwards).
CREATE OR REPLACE FUNCTION public.mcp_snapshot_needs_build(p_org uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.mcp_row_snapshot_heads h WHERE h.organization_id = p_org)
      OR EXISTS (
           SELECT 1 FROM public.mcp_row_snapshot_heads h
            WHERE h.organization_id = p_org
              AND h.built_at < (SELECT max(g.completed_at) FROM public.gh_sync_state g
                                 WHERE g.organization_id = p_org AND g.resource = 'applications' AND g.status = 'completed'))
      OR EXISTS (SELECT 1 FROM public.mcp_pack_runs r WHERE r.organization_id = p_org AND r.requested_at IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION public.mcp_snapshot_needs_build(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_snapshot_needs_build(uuid) TO service_role;
