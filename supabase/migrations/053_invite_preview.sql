-- 053: what an invitee is allowed to see about an invite
--
-- organization_invites is readable by the inviting org's admins and by the
-- invitee (matched on email), but the joined organizations row is member-only,
-- so the invite page could only say "You've been invited to join: an
-- organization". These two SECURITY DEFINER functions return exactly the
-- fields the invitee needs, and only for invites addressed to the caller's
-- own email that are unexpired and unaccepted.

CREATE OR REPLACE FUNCTION public.invite_preview(invite_token text)
RETURNS TABLE (
  organization_id uuid,
  organization_name text,
  role text,
  email text,
  expires_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT i.organization_id, o.name, i.role, i.email, i.expires_at
  FROM public.organization_invites i
  JOIN public.organizations o ON o.id = i.organization_id AND o.deleted_at IS NULL
  WHERE i.token = invite_token
    AND i.accepted_at IS NULL
    AND i.expires_at > now()
    AND lower(i.email) = lower(coalesce((SELECT auth.jwt() ->> 'email'), ''))
$$;

REVOKE ALL ON FUNCTION public.invite_preview(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.invite_preview(text) TO authenticated;

-- Every open invite addressed to the caller for an org they are not yet in.
-- Lets a signed-in user who already belongs to other organizations discover
-- and accept an invite without being handed the link a second time.
CREATE OR REPLACE FUNCTION public.my_pending_invites()
RETURNS TABLE (
  id uuid,
  token text,
  organization_id uuid,
  organization_name text,
  role text,
  expires_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT i.id, i.token, i.organization_id, o.name, i.role, i.expires_at
  FROM public.organization_invites i
  JOIN public.organizations o ON o.id = i.organization_id AND o.deleted_at IS NULL
  WHERE lower(i.email) = lower(coalesce((SELECT auth.jwt() ->> 'email'), ''))
    AND i.accepted_at IS NULL
    AND i.expires_at > now()
    AND NOT EXISTS (
      SELECT 1 FROM public.organization_members m
      WHERE m.organization_id = i.organization_id AND m.user_id = (SELECT auth.uid())
    )
  ORDER BY i.created_at DESC
$$;

REVOKE ALL ON FUNCTION public.my_pending_invites() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_pending_invites() TO authenticated;
