-- 056: member emails for admins; accepted invites are not errors
--
-- The Members table showed user ids because auth.users is not readable from
-- the client. get_org_members returns emails to the org's admins. And an
-- invitee who reopens an accepted link saw "Invite not found or expired";
-- invite_preview now also returns accepted invites addressed to the caller so
-- the page can send them into the organization instead.

CREATE OR REPLACE FUNCTION public.get_org_members(p_org_id uuid)
RETURNS TABLE (user_id uuid, email text, role text, joined_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.assert_org_admin(p_org_id);
  RETURN QUERY
  SELECT m.user_id, u.email::text, m.role::text, m.created_at
  FROM public.organization_members m
  LEFT JOIN auth.users u ON u.id = m.user_id
  WHERE m.organization_id = p_org_id
  ORDER BY m.created_at;
END;
$$;
REVOKE ALL ON FUNCTION public.get_org_members(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_org_members(uuid) TO authenticated;

DROP FUNCTION IF EXISTS public.invite_preview(text);
CREATE OR REPLACE FUNCTION public.invite_preview(invite_token text)
RETURNS TABLE (
  organization_id uuid,
  organization_name text,
  role text,
  email text,
  expires_at timestamptz,
  accepted_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT i.organization_id, o.name, i.role, i.email, i.expires_at, i.accepted_at
  FROM public.organization_invites i
  JOIN public.organizations o ON o.id = i.organization_id AND o.deleted_at IS NULL
  WHERE i.token = invite_token
    AND lower(i.email) = lower(coalesce((SELECT auth.jwt() ->> 'email'), ''))
    AND (i.accepted_at IS NOT NULL OR i.expires_at > now())
$$;
REVOKE ALL ON FUNCTION public.invite_preview(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.invite_preview(text) TO authenticated;
