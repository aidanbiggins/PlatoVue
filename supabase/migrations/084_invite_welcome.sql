-- 084: what an invite link can tell the person holding it, before they sign in.
--
-- The invite page used to say only "Please log in to accept this invite". A
-- person whose account was made with Google months ago had no password to
-- remember and no way to know it; another made a second account under a
-- different email, which an invite (bound to one address) can never open.
--
-- Keyed on the invite's secret token (64 random characters, handed only to the
-- invitee), this returns the organization, the role, who sent it, the invited
-- email, and whether an account exists for that email and how it signs in, so
-- the page can say "Welcome back, continue with Google" or "Create your
-- account". It never names the account's other organizations, only how many.
-- Callable signed out. Acceptance is still judged only by
-- accept_organization_invite (043), which requires the invited email.

CREATE OR REPLACE FUNCTION public.invite_welcome(invite_token text)
RETURNS TABLE (
  status text,                 -- open | accepted | expired
  organization_id uuid,
  organization_name text,
  role text,
  invited_email text,
  invited_by_name text,
  expires_at timestamptz,
  account_exists boolean,
  signs_in_with_google boolean,
  signs_in_with_password boolean,
  already_member boolean,
  other_organizations integer
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE
  v record;
  v_user uuid;
  v_password boolean := false;
  v_google boolean := false;
BEGIN
  IF invite_token IS NULL OR length(invite_token) < 32 THEN RETURN; END IF;

  SELECT i.organization_id AS org_id, i.email, i.role AS invite_role, i.invited_by, i.expires_at AS expires, i.accepted_at,
         o.name AS org_name, o.deleted_at AS org_deleted
    INTO v
    FROM public.organization_invites i
    JOIN public.organizations o ON o.id = i.organization_id
    WHERE i.token = invite_token;
  IF NOT FOUND OR v.org_deleted IS NOT NULL THEN RETURN; END IF;

  SELECT au.id, coalesce(au.encrypted_password, '') <> '',
         EXISTS (SELECT 1 FROM auth.identities ai WHERE ai.user_id = au.id AND ai.provider = 'google')
    INTO v_user, v_password, v_google
    FROM auth.users au
    WHERE lower(au.email) = lower(v.email) AND au.deleted_at IS NULL
    ORDER BY au.created_at
    LIMIT 1;

  RETURN QUERY SELECT
    CASE WHEN v.accepted_at IS NOT NULL THEN 'accepted' WHEN v.expires <= now() THEN 'expired' ELSE 'open' END,
    v.org_id,
    v.org_name,
    v.invite_role,
    v.email,
    -- Who sent it: the profile's name, else the account's own name, else its email.
    (SELECT coalesce(
        (SELECT nullif(btrim(p.full_name), '') FROM public.profiles p WHERE p.id = v.invited_by),
        nullif(btrim(au.raw_user_meta_data ->> 'full_name'), ''),
        nullif(btrim(au.raw_user_meta_data ->> 'name'), ''),
        au.email)
      FROM auth.users au WHERE au.id = v.invited_by),
    v.expires,
    v_user IS NOT NULL,
    coalesce(v_google, false),
    coalesce(v_password, false),
    v_user IS NOT NULL AND EXISTS (SELECT 1 FROM public.organization_members m WHERE m.organization_id = v.org_id AND m.user_id = v_user),
    CASE WHEN v_user IS NULL THEN 0 ELSE (
      SELECT count(*)::int FROM public.organization_members m
      JOIN public.organizations o2 ON o2.id = m.organization_id AND o2.deleted_at IS NULL
      WHERE m.user_id = v_user AND m.organization_id <> v.org_id) END;
END;
$$;

REVOKE ALL ON FUNCTION public.invite_welcome(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.invite_welcome(text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
