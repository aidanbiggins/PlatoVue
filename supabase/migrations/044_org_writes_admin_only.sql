-- 044: renaming or soft-deleting an organization is an admin action, not a
-- member action (the client already gates it on canDeleteOrg / canManage).
DROP POLICY IF EXISTS org_update ON public.organizations;
DROP POLICY IF EXISTS org_delete ON public.organizations;
CREATE POLICY org_update ON public.organizations FOR UPDATE
  USING (public.is_org_admin(id) OR public.is_super_admin())
  WITH CHECK (public.is_org_admin(id) OR public.is_super_admin());
CREATE POLICY org_delete ON public.organizations FOR DELETE
  USING (public.is_org_admin(id) OR public.is_super_admin());
