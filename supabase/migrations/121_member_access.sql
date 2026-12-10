-- 121: what a member may see in the app.
--
-- An admin can restrict a member to chosen pages, lock master filters for
-- them (a recruiter seeing only their own reqs), and hide offer pay (base,
-- equity and sign-on amounts). No row means full access, so every member
-- keeps what they have until an admin restricts them, and admins are never
-- restricted (the app ignores a row for an admin).
--
-- This is enforced in the app, not by the database: the owner chose it
-- (2026-10-14) knowing a restricted member's browser still receives the
-- organization's rows, as every member's does. The table only says what the
-- app shows. Only admins write it; a member reads their own row and no one
-- else's.

CREATE TABLE IF NOT EXISTS public.member_access (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  -- Nav ids the member may open ('group:command-center', 'diagnose:offers',
  -- 'tab:open-req-status' ...). Null: every page. A page added later is not
  -- in a list written before it, so it starts hidden.
  pages text[],
  -- Master filters fixed for the member, by dimension (recruiterIds,
  -- hiringManagerIds, functions ...). Null: none locked.
  locked_filters jsonb,
  hide_offer_pay boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id),
  CONSTRAINT member_access_locked_filters_object CHECK (locked_filters IS NULL OR jsonb_typeof(locked_filters) = 'object')
);

ALTER TABLE public.member_access ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.member_access FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_access TO authenticated;

DROP POLICY IF EXISTS member_access_select ON public.member_access;
CREATE POLICY member_access_select ON public.member_access FOR SELECT TO authenticated
  USING ((user_id = (SELECT auth.uid()) AND public.is_org_member(organization_id)) OR public.is_org_admin(organization_id));

-- Admins write rows for members of their own organization only.
DROP POLICY IF EXISTS member_access_insert ON public.member_access;
CREATE POLICY member_access_insert ON public.member_access FOR INSERT TO authenticated
  WITH CHECK (
    public.is_org_admin(organization_id)
    AND EXISTS (SELECT 1 FROM public.organization_members m WHERE m.organization_id = member_access.organization_id AND m.user_id = member_access.user_id)
  );

DROP POLICY IF EXISTS member_access_update ON public.member_access;
CREATE POLICY member_access_update ON public.member_access FOR UPDATE TO authenticated
  USING (public.is_org_admin(organization_id))
  WITH CHECK (
    public.is_org_admin(organization_id)
    AND EXISTS (SELECT 1 FROM public.organization_members m WHERE m.organization_id = member_access.organization_id AND m.user_id = member_access.user_id)
  );

DROP POLICY IF EXISTS member_access_delete ON public.member_access;
CREATE POLICY member_access_delete ON public.member_access FOR DELETE TO authenticated
  USING (public.is_org_admin(organization_id));

-- A member who leaves the organization takes their restrictions with them.
CREATE OR REPLACE FUNCTION public.member_access_drop_on_leave()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.member_access WHERE organization_id = OLD.organization_id AND user_id = OLD.user_id;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.member_access_drop_on_leave() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS member_access_drop_on_leave ON public.organization_members;
CREATE TRIGGER member_access_drop_on_leave AFTER DELETE ON public.organization_members
  FOR EACH ROW EXECUTE FUNCTION public.member_access_drop_on_leave();

-- ── A restricted member's Claude connection ───────────────────────────────
--
-- The connector reads organization-wide numbers and knows nothing of what
-- the app hides, so the owner chose (2026-10-14) that a restricted member
-- cannot connect an app to that organization. Enforced where 119 decides
-- what a connection token reaches: an existing grant stops working the
-- moment an admin restricts the member, a new grant is refused, and the
-- consent page does not offer the organization. Admins are never restricted.

-- Whether the caller is restricted in this organization (only the caller:
-- no one can ask it about anyone else).
CREATE OR REPLACE FUNCTION public.member_access_restricted(org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.member_access a WHERE a.organization_id = org_id AND a.user_id = auth.uid())
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.organization_id = org_id AND m.user_id = auth.uid() AND m.role = 'admin');
$$;
REVOKE ALL ON FUNCTION public.member_access_restricted(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.member_access_restricted(uuid) TO authenticated;

-- 119's check, plus: not for an organization where the member is restricted.
CREATE OR REPLACE FUNCTION public.delegated_org_allowed(org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.jwt_client_id() IS NULL
      OR (
        EXISTS (
          SELECT 1 FROM public.mcp_client_organizations c
           WHERE c.user_id = auth.uid()
             AND c.client_id = public.jwt_client_id()
             AND c.organization_id = org_id
        )
        AND NOT public.member_access_restricted(org_id)
      );
$$;
GRANT EXECUTE ON FUNCTION public.delegated_org_allowed(uuid) TO PUBLIC;

-- 119's, plus: a restricted member cannot grant an app the organization.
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
  IF EXISTS (SELECT 1 FROM unnest(p_org_ids) AS o(id) WHERE public.member_access_restricted(o.id)) THEN
    RAISE EXCEPTION 'An admin restricted what you can see in one of those organizations, so it cannot be connected to an app' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.mcp_client_organizations WHERE user_id = v_user AND client_id = p_client_id;
  INSERT INTO public.mcp_client_organizations (user_id, client_id, organization_id)
    SELECT DISTINCT v_user, p_client_id, o.id FROM unnest(p_org_ids) AS o(id);
END;
$$;

DROP POLICY IF EXISTS mcp_client_organizations_not_restricted ON public.mcp_client_organizations;
CREATE POLICY mcp_client_organizations_not_restricted ON public.mcp_client_organizations
  AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (NOT public.member_access_restricted(organization_id));

-- 119's listing, without the organizations where the member is restricted:
-- the consent page offers only what can be granted.
CREATE OR REPLACE FUNCTION public.mcp_user_organizations(p_client_id text)
RETURNS TABLE (organization_id uuid, name text, role text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT o.id, o.name, m.role
    FROM public.organization_members m
    JOIN public.organizations o ON o.id = m.organization_id
   WHERE m.user_id = (SELECT auth.uid())
     AND o.deleted_at IS NULL
     AND public.delegated_org_allowed(o.id)
     AND NOT public.member_access_restricted(o.id)
     AND (
       public.jwt_client_id() IS NOT NULL
       OR NOT EXISTS (SELECT 1 FROM public.mcp_client_organizations c
                       WHERE c.user_id = (SELECT auth.uid()) AND c.client_id = p_client_id)
       OR EXISTS (SELECT 1 FROM public.mcp_client_organizations c
                   WHERE c.user_id = (SELECT auth.uid()) AND c.client_id = p_client_id AND c.organization_id = o.id)
     )
   ORDER BY o.name, o.id;
$$;
