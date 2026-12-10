-- 045: invite rows (which carry the acceptance token) are readable only by
-- admins of the org and by the invited address itself. Members had read access
-- since 043, which let any member copy an admin invite link.
-- Acceptance goes through accept_organization_invite() (SECURITY DEFINER) and
-- does not depend on this policy.

DROP POLICY IF EXISTS org_invites_select ON public.organization_invites;
CREATE POLICY org_invites_select ON public.organization_invites FOR SELECT
  USING (
    public.is_org_admin(organization_id)
    OR lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
