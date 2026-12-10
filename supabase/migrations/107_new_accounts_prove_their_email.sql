-- 107: a new account proves its address, so no one can plant one for someone else.
--
-- No mail sender is connected, so the project auto-confirms password sign-ups
-- (mailer_autoconfirm) and anyone can register victim@company.com with a
-- password of their choosing. Supabase links a later Google sign-in at the
-- same address into that existing, "confirmed" account. When the real owner
-- signs in with Google (to sign up and create their own organization, or to
-- accept an invite), both people share one user id, and the planted password
-- reads every organization that user joins: RLS keys on auth.uid(), and 105's
-- proof check gates only invite listing. Production already has an account
-- whose email identity predates its linked Google identity.
--
-- 1. hook_before_user_created, an Auth "Before User Created" hook. It is
--    switched on in the project's Auth settings (scripts/self-serve-release-check.js
--    --apply-auth-config), not by this file. A new account from the email
--    provider (a password, or an emailed link) is refused unless the sign-up
--    carries the token of an open invite to that exact address: the invite
--    page passes it, so invitees keep every door they have today. Google,
--    other OAuth and SSO prove the address and are always allowed (Microsoft
--    does not while autoconfirm is on, or without its xms_edov claim, so the
--    release check keeps that provider off). Phone and
--    anonymous sign-ups are refused (neither is used). Self-serve sign-up is
--    therefore Google until a sender is connected.
--
-- 2. revoke_planted_password_on_link, AFTER INSERT on auth.identities. When an
--    OAuth or SSO identity is linked onto an account whose address was never
--    confirmed through an emailed link, the account's password is cleared and
--    every session it had is ended, so a password someone else set stops
--    working the moment the owner proves the address. Accounts confirmed by a
--    link (made while confirmation was on) keep their password. The person
--    who just signed in keeps going on the new session; they can set a
--    password again from a reset link.
--
-- Still open until mailer_autoconfirm is off (needs a sender). Then
-- `node scripts/self-serve-release-check.js --open-email-signup` turns
-- autoconfirm and this hook off in one change, and the login page and the
-- landing offer email sign-up from their next load (src/lib/signupDoors.ts
-- reads the public Auth settings):
--   * an organization admin holds its invite tokens, so they can plant a
--     password account for an address they invited. A Google sign-in clears
--     it (2); an owner who only ever signs in by emailed link would share it.
--   * after (2), the planted session's last access token works until it
--     expires (jwt_exp, 1 hour).
--
-- Idempotent. Not applied automatically.

-- ---- 1. the sign-up hook --------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.hook_before_user_created(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_provider text := coalesce(event #>> '{user,app_metadata,provider}', '');
  v_anonymous boolean := coalesce((event #>> '{user,is_anonymous}')::boolean, false);
  v_email text := lower(btrim(coalesce(event #>> '{user,email}', '')));
  v_token text := nullif(btrim(coalesce(event #>> '{user,user_metadata,invite_token}', '')), '');
BEGIN
  -- Google (and any other OAuth or SSO provider) proved the address.
  IF NOT v_anonymous AND v_provider NOT IN ('', 'email', 'phone', 'anonymous') THEN
    RETURN '{}'::jsonb;
  END IF;

  -- A password or emailed-link sign-up holding an open invite to this address.
  IF NOT v_anonymous AND v_provider = 'email' AND v_email <> '' AND v_token IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.organization_invites i
    JOIN public.organizations o ON o.id = i.organization_id AND o.deleted_at IS NULL
    WHERE i.token = v_token
      AND lower(btrim(i.email)) = v_email
      AND i.accepted_at IS NULL
      AND i.expires_at > now()
  ) THEN
    RETURN '{}'::jsonb;
  END IF;

  RETURN jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'New PlatoVue accounts are created with Google for now. Use Sign up with Google, or open the invite link your team sent you.'
  ));
END;
$$;
COMMENT ON FUNCTION public.hook_before_user_created(jsonb) IS
  'Auth Before User Created hook: email-provider sign-ups need an open invite token for that address; OAuth/SSO always pass. 107.';

GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
REVOKE ALL ON FUNCTION public.hook_before_user_created(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hook_before_user_created(jsonb) TO supabase_auth_admin;
-- The hook reads invites as its owner (SECURITY DEFINER); nothing else is granted.

-- ---- 2. a linked Google sign-in ends a planted password -------------------------------

CREATE OR REPLACE FUNCTION public.revoke_planted_password_on_link()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.provider IN ('email', 'phone', 'anonymous') THEN
    RETURN NEW;
  END IF;
  -- Only a link onto an account that already signs in with an email identity.
  IF NOT EXISTS (
    SELECT 1 FROM auth.identities i
    WHERE i.user_id = NEW.user_id AND i.provider = 'email' AND i.id IS DISTINCT FROM NEW.id
  ) THEN
    RETURN NEW;
  END IF;
  -- Confirmed through an emailed link: the inbox owner chose that password.
  IF EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = NEW.user_id
      AND u.confirmation_sent_at IS NOT NULL
      AND u.email_confirmed_at IS NOT NULL
      AND u.email_confirmed_at >= u.confirmation_sent_at
  ) THEN
    RETURN NEW;
  END IF;

  UPDATE auth.users SET encrypted_password = ''
  WHERE id = NEW.user_id AND coalesce(encrypted_password, '') <> '';
  -- Sessions cascade to their refresh tokens and amr claims; older tokens
  -- without a session are removed by user.
  DELETE FROM auth.sessions WHERE user_id = NEW.user_id;
  DELETE FROM auth.refresh_tokens WHERE user_id = NEW.user_id::text;
  RETURN NEW;
END;
$$;
COMMENT ON FUNCTION public.revoke_planted_password_on_link() IS
  'When an OAuth/SSO identity links onto an account never confirmed by an emailed link, clear its password and end its sessions. 107.';
REVOKE ALL ON FUNCTION public.revoke_planted_password_on_link() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS revoke_planted_password_on_link ON auth.identities;
CREATE TRIGGER revoke_planted_password_on_link
  AFTER INSERT ON auth.identities
  FOR EACH ROW EXECUTE FUNCTION public.revoke_planted_password_on_link();
