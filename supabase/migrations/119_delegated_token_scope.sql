-- 119: a Claude connection (an OAuth token) reaches only what its user granted it.
--
-- External review, 2026-10-11 (finding 1, High): a user who connected Claude
-- to organization A only could still read organization B's fact pack and row
-- snapshot with that connection's token straight through the API, because
-- every policy asked "is this user a member?" and never "did the user grant
-- this connection that organization?". The restriction lived only in the MCP
-- server's code. The token could also widen its own grant.
--
-- A token Supabase's OAuth server issues to a connected app carries a
-- `client_id` claim; the app's own sign-in tokens do not. From here:
--
--   1. The shared membership checks every policy uses (is_org_member,
--      user_org_ids, is_org_admin, is_org_admin_or_super) also require, for a
--      connection token, that the user granted that connection the
--      organization (mcp_client_organizations). No grant on record means no
--      organization. A connection token is never a super admin.
--   2. mcp_user_organizations lists only the granted organizations for a
--      connection token, whatever client id it is asked about.
--   3. A connection token cannot change grants (the table and
--      mcp_set_client_organizations), and cannot read or write AI keys.
--   4. Every API request from a connection token passes a gate
--      (pgrst.db_pre_request): only the tables and functions the MCP server
--      uses. Candidate, event and member tables, invitations, organization
--      creation and the account functions answer 42501.
--
-- Sign-ins to the app itself (no client_id) behave exactly as before.
-- Edge Functions refuse connection tokens on their own (supabase/functions/
-- _shared/delegatedToken.ts).

-- ── Helpers ────────────────────────────────────────────────────────────────

-- The connected app a request comes from: the token's client_id claim, or
-- null for the app's own sign-in. Plain SQL, read the way auth.uid() reads
-- the claims: it runs inside every membership check, and a PL/pgSQL
-- exception block would open a subtransaction on each call.
CREATE OR REPLACE FUNCTION public.jwt_client_id()
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT nullif(btrim(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'client_id'), '');
$$;
GRANT EXECUTE ON FUNCTION public.jwt_client_id() TO PUBLIC;

-- Did the user grant this connection the organization? Always true for the
-- app's own sign-in. SECURITY DEFINER: the grant table is read as the owner.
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

-- ── The shared membership checks ──────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.is_org_member(org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members
     WHERE user_id = auth.uid()
       AND organization_id = org_id
  ) AND public.delegated_org_allowed(org_id);
$$;

CREATE OR REPLACE FUNCTION public.user_org_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT organization_id
    FROM public.organization_members
   WHERE user_id = auth.uid()
     AND public.delegated_org_allowed(organization_id);
$$;

CREATE OR REPLACE FUNCTION public.is_org_admin(org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members
     WHERE user_id = auth.uid()
       AND organization_id = org_id
       AND role = 'admin'
  ) AND public.delegated_org_allowed(org_id);
$$;

-- A connected app never acts as a super admin.
CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.jwt_client_id() IS NULL
     AND EXISTS (SELECT 1 FROM public.super_admins WHERE user_id = auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.is_org_admin_or_super(org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_super_admin() OR public.is_org_admin(org_id);
$$;

-- ── What a connection lists ───────────────────────────────────────────────

-- A connection token sees only its granted organizations (by its own client
-- id, not the one it names). The app's own sign-in keeps the old reading:
-- nothing ticked for a client means all the user's organizations.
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

-- ── A connection cannot change grants ─────────────────────────────────────

DROP POLICY IF EXISTS mcp_client_organizations_no_delegated_insert ON public.mcp_client_organizations;
CREATE POLICY mcp_client_organizations_no_delegated_insert ON public.mcp_client_organizations
  AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.jwt_client_id() IS NULL);
DROP POLICY IF EXISTS mcp_client_organizations_no_delegated_delete ON public.mcp_client_organizations;
CREATE POLICY mcp_client_organizations_no_delegated_delete ON public.mcp_client_organizations
  AS RESTRICTIVE FOR DELETE TO authenticated USING (public.jwt_client_id() IS NULL);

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

-- ── A connection never reads or writes AI keys ────────────────────────────

DO $$
BEGIN
  IF to_regclass('public.user_ai_vault') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS user_ai_vault_no_delegated ON public.user_ai_vault';
    EXECUTE 'CREATE POLICY user_ai_vault_no_delegated ON public.user_ai_vault AS RESTRICTIVE FOR ALL TO PUBLIC USING (public.jwt_client_id() IS NULL) WITH CHECK (public.jwt_client_id() IS NULL)';
  END IF;
  IF to_regclass('public.org_ai_keys') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS org_ai_keys_no_delegated ON public.org_ai_keys';
    EXECUTE 'CREATE POLICY org_ai_keys_no_delegated ON public.org_ai_keys AS RESTRICTIVE FOR ALL TO PUBLIC USING (public.jwt_client_id() IS NULL) WITH CHECK (public.jwt_client_id() IS NULL)';
  END IF;
END $$;

-- ── The request gate ──────────────────────────────────────────────────────

-- Run by the API before every request. The app's own sign-in, anon and the
-- service role pass straight through. A connection token may reach only
-- the tables and functions the MCP server uses (server/mcpTools.mjs,
-- server/mcpSnapshot.mjs, src/shared/rowSnapshot.ts); the policies above
-- still decide which rows.
CREATE OR REPLACE FUNCTION public.api_pre_request()
RETURNS void LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE v_path text;
BEGIN
  IF public.jwt_client_id() IS NULL THEN RETURN; END IF;
  v_path := coalesce(current_setting('request.path', true), '');
  IF v_path = ANY (ARRAY[
    '/mcp_pack_cache', '/mcp_row_snapshot_heads', '/mcp_row_snapshot_chunks',
    '/organizations', '/report_shares', '/user_preferences', '/benchmark_snapshots',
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

-- ============================================
-- NEW DATABASES: org AI key policies
-- ============================================
-- 014's CASCADE removed these (and 009 dropped is_org_admin_or_super, which this
-- migration re-creates). PlatoVue's own database had them re-added by hand.
-- Each is created only when absent (and its table exists).
DO $fresh$
DECLARE p record;
BEGIN
  FOR p IN SELECT * FROM (VALUES
    ('org_ai_keys', 'Org members can view org AI keys',
     'CREATE POLICY "Org members can view org AI keys" ON public.org_ai_keys FOR SELECT USING (EXISTS (SELECT 1 FROM public.organization_members m WHERE m.organization_id = org_ai_keys.organization_id AND m.user_id = auth.uid()) OR EXISTS (SELECT 1 FROM public.super_admins s WHERE s.user_id = auth.uid()))'),
    ('org_ai_keys', 'Admins can insert org AI keys',
     'CREATE POLICY "Admins can insert org AI keys" ON public.org_ai_keys FOR INSERT WITH CHECK (public.is_org_admin_or_super(organization_id))'),
    ('org_ai_keys', 'Admins can update org AI keys',
     'CREATE POLICY "Admins can update org AI keys" ON public.org_ai_keys FOR UPDATE USING (public.is_org_admin_or_super(organization_id)) WITH CHECK (public.is_org_admin_or_super(organization_id))'),
    ('org_ai_keys', 'Admins can delete org AI keys',
     'CREATE POLICY "Admins can delete org AI keys" ON public.org_ai_keys FOR DELETE USING (public.is_org_admin_or_super(organization_id))')
  ) AS v(tbl, pol, ddl) LOOP
    IF to_regclass('public.' || quote_ident(p.tbl)) IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = p.tbl AND policyname = p.pol) THEN
      EXECUTE p.ddl;
    END IF;
  END LOOP;
END $fresh$;
