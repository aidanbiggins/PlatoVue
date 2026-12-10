-- ROLLBACK for 119 + 120 (written 2026-10-11 before applying, from the live database).
-- Not a migration: run by hand only to undo 119/120.
ALTER ROLE authenticator RESET pgrst.db_pre_request;
NOTIFY pgrst, 'reload config';
DROP POLICY IF EXISTS mcp_client_organizations_no_delegated_insert ON public.mcp_client_organizations;
DROP POLICY IF EXISTS mcp_client_organizations_no_delegated_delete ON public.mcp_client_organizations;
DROP POLICY IF EXISTS user_ai_vault_no_delegated ON public.user_ai_vault;
DROP POLICY IF EXISTS org_ai_keys_no_delegated ON public.org_ai_keys;

CREATE OR REPLACE FUNCTION public.is_org_admin(org_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members
    WHERE user_id = auth.uid()
    AND organization_id = org_id
    AND role = 'admin'
  )
$function$
;

CREATE OR REPLACE FUNCTION public.is_org_admin_or_super(org_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
AS $function$
BEGIN
  -- Check if super admin
  IF EXISTS (SELECT 1 FROM super_admins WHERE user_id = auth.uid()) THEN
    RETURN true;
  END IF;

  -- Check if org admin
  RETURN EXISTS (
    SELECT 1 FROM organization_members
    WHERE organization_id = org_id
    AND user_id = auth.uid()
    AND role = 'admin'
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.is_org_member(org_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members
    WHERE user_id = auth.uid()
    AND organization_id = org_id
  )
$function$
;

CREATE OR REPLACE FUNCTION public.is_super_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.super_admins
    WHERE user_id = auth.uid()
  )
$function$
;

CREATE OR REPLACE FUNCTION public.mcp_set_client_organizations(p_client_id text, p_org_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE v_user uuid := (SELECT auth.uid());
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501'; END IF;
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
$function$
;

CREATE OR REPLACE FUNCTION public.mcp_user_organizations(p_client_id text)
 RETURNS TABLE(organization_id uuid, name text, role text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT o.id, o.name, m.role
    FROM public.organization_members m
    JOIN public.organizations o ON o.id = m.organization_id
   WHERE m.user_id = (SELECT auth.uid())
     AND o.deleted_at IS NULL
     AND (
       NOT EXISTS (SELECT 1 FROM public.mcp_client_organizations c
                    WHERE c.user_id = (SELECT auth.uid()) AND c.client_id = p_client_id)
       OR EXISTS (SELECT 1 FROM public.mcp_client_organizations c
                   WHERE c.user_id = (SELECT auth.uid()) AND c.client_id = p_client_id AND c.organization_id = o.id)
     )
   ORDER BY o.name, o.id;
$function$
;

CREATE OR REPLACE FUNCTION public.user_org_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT organization_id
  FROM public.organization_members
  WHERE user_id = auth.uid()
$function$
;
