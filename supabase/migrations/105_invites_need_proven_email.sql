-- 105: open invites are listed only to a session that proved it owns the address.
--
-- Sign-up is open and the project auto-confirms password sign-ups
-- (mailer_autoconfirm) because no mail sender is connected, so anyone can
-- register ANY address with a password without owning it. Invites were found
-- by matching the session's email claim:
--   * my_pending_invites() (053) returned each open invite's TOKEN to a
--     session whose JWT email matched, and
--   * org_invites_select let the same session read the invite row (token
--     included) directly.
-- accept_organization_invite() then checks only that auth.users.email
-- matches, which the squatter's account does. So whoever registered an
-- invitee's address first could join that organization and read its data.
--
-- After this migration both read paths require a session whose sign-in
-- proved the address: Google (or another OAuth provider), an emailed link
-- (magic link, OTP, recovery, invite, sign-up confirmation, email change),
-- or SSO. A password session sees no listed invites; the invitee joins
-- through the link in the invite email (/invite/<token>), which still works
-- exactly as before: holding the token is the proof. Admins still see their
-- organization's invites. Invite-only joining is otherwise unchanged.
--
-- The proof is the session's `amr` claim (authentication methods), which
-- Supabase keeps for the life of the session, refreshes included.
--
-- accept_invite(text), an older token-only path with no email check that
-- nothing in the app calls (it uses accept_organization_invite), loses its
-- grants.
--
-- Turning mailer_autoconfirm off once a sender is connected closes the rest
-- (an unconfirmed password account sharing an address with a later Google
-- sign-in); that is a project setting, not part of this migration.
--
-- Idempotent. Not applied automatically.

CREATE OR REPLACE FUNCTION public.session_proves_email()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof((SELECT auth.jwt()) -> 'amr') = 'array'
           THEN (SELECT auth.jwt()) -> 'amr'
           ELSE '[]'::jsonb END
    ) AS a(entry)
    -- Entries are {"method": "...", "timestamp": ...}; a bare string is read too.
    WHERE coalesce(a.entry ->> 'method', a.entry #>> '{}') IN (
      'oauth', 'otp', 'magiclink', 'recovery', 'invite', 'email/signup', 'email_change', 'sso/saml'
    )
  )
$$;
COMMENT ON FUNCTION public.session_proves_email() IS
  'True when the current session signed in by a method that proves the email address (OAuth, an emailed link or code, SSO). False for a password session. 105.';
REVOKE ALL ON FUNCTION public.session_proves_email() FROM PUBLIC;
-- Evaluated inside org_invites_select for any caller, so anon may run it (it answers false).
GRANT EXECUTE ON FUNCTION public.session_proves_email() TO anon, authenticated;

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
    AND public.session_proves_email()
    AND i.accepted_at IS NULL
    AND i.expires_at > now()
    AND NOT EXISTS (
      SELECT 1 FROM public.organization_members m
      WHERE m.organization_id = i.organization_id AND m.user_id = (SELECT auth.uid())
    )
  ORDER BY i.created_at DESC
$$;
-- Supabase grants EXECUTE on new public functions to anon by default.
REVOKE ALL ON FUNCTION public.my_pending_invites() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_pending_invites() TO authenticated;

DROP POLICY IF EXISTS org_invites_select ON public.organization_invites;
CREATE POLICY org_invites_select ON public.organization_invites
  FOR SELECT
  USING (
    public.is_org_admin(organization_id)
    OR (
      lower(email) = lower(coalesce((SELECT auth.jwt() ->> 'email'), ''))
      AND (SELECT public.session_proves_email())
    )
  );

DO $$
BEGIN
  IF to_regprocedure('public.accept_invite(text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.accept_invite(text) FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
