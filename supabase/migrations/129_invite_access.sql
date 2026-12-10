-- 129: an invite carries what the invitee may see.
--
-- Owner, 2026-10-20: "I need to be able to edit an invitee's access before
-- they sign up. Otherwise, they might sign up and get access before I have a
-- chance to limit their view."
--
-- Member access (121) is a row per member, so it could only be written after
-- the invitee joined, and a member with no row has full access. An invite is
-- open from the moment it is created: my_pending_invites() lists it to anyone
-- signed in with that address. So the restriction rides on the invite itself
-- and accept_organization_invite() writes it into member_access in the same
-- transaction that adds the membership. There is no moment of full access.
--
--   organization_invites  + access_pages, access_locked_filters, access_hide_offer_pay
--                           (same meaning as member_access; all unset = full access)
--   accept_organization_invite(text, uuid)
--                         locks the invite row, adds the member, copies a
--                         member invite's restriction into member_access
--   accept_organization_invite(uuid)
--                         an older overload nothing calls (and broken: it
--                         compares a text token to a uuid and writes a column
--                         that does not exist). Dropped, so no path joins an
--                         organization without the copy.
--   organization_invites  connection tokens cannot insert, update or delete
--                         (123's rule: a connected app cannot change who sees what)
--
-- Admin invites carry no restriction: admins are never restricted (121).
-- Idempotent. Not applied automatically.

ALTER TABLE public.organization_invites ADD COLUMN IF NOT EXISTS access_pages text[];
ALTER TABLE public.organization_invites ADD COLUMN IF NOT EXISTS access_locked_filters jsonb;
ALTER TABLE public.organization_invites ADD COLUMN IF NOT EXISTS access_hide_offer_pay boolean NOT NULL DEFAULT false;

-- The copy into member_access must never fail on a bad lock (that would stop
-- the invitee joining at all), so the invite is held to member_access's rule.
ALTER TABLE public.organization_invites DROP CONSTRAINT IF EXISTS organization_invites_access_lock_valid;
ALTER TABLE public.organization_invites ADD CONSTRAINT organization_invites_access_lock_valid
  CHECK (public.member_access_lock_valid(access_locked_filters));

-- An admin invite has nothing to restrict.
ALTER TABLE public.organization_invites DROP CONSTRAINT IF EXISTS organization_invites_admin_full_access;
ALTER TABLE public.organization_invites ADD CONSTRAINT organization_invites_admin_full_access
  CHECK (role <> 'admin' OR (access_pages IS NULL AND access_locked_filters IS NULL AND NOT access_hide_offer_pay));

CREATE OR REPLACE FUNCTION public.accept_organization_invite(invite_token text, accepting_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_invite RECORD;
  v_membership_id UUID;
  v_user_email TEXT;
  v_has_lock boolean;
BEGIN
  -- The caller may only accept for themselves.
  IF accepting_user_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Cannot accept an invite for another user'; END IF;
  SELECT lower(email) INTO v_user_email FROM auth.users WHERE id = accepting_user_id;
  -- FOR UPDATE: an admin editing this invite's access at the same moment
  -- waits, then finds it accepted and changes nothing.
  SELECT * INTO v_invite FROM organization_invites
   WHERE token = invite_token AND accepted_at IS NULL AND expires_at > now()
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invite not found or expired'; END IF;
  IF v_user_email IS NULL OR lower(v_invite.email) <> v_user_email THEN
    RAISE EXCEPTION 'This invite was sent to a different email address';
  END IF;
  IF EXISTS (SELECT 1 FROM organization_members WHERE organization_id = v_invite.organization_id AND user_id = accepting_user_id) THEN
    RAISE EXCEPTION 'You are already a member of this organization';
  END IF;
  INSERT INTO organization_members (organization_id, user_id, role)
  VALUES (v_invite.organization_id, accepting_user_id, v_invite.role) RETURNING id INTO v_membership_id;

  -- What the admin chose for this member, written before the membership is
  -- visible to anyone (same transaction). The app's isRestricted rule: any
  -- page list, any non-empty locked filter, or pay hidden.
  v_has_lock := v_invite.access_locked_filters IS NOT NULL AND EXISTS (
    SELECT 1 FROM jsonb_each(v_invite.access_locked_filters) AS e(key, value)
     WHERE jsonb_typeof(e.value) = 'array' AND jsonb_array_length(e.value) > 0
  );
  IF v_invite.role <> 'admin'
     AND (v_invite.access_pages IS NOT NULL OR v_has_lock OR v_invite.access_hide_offer_pay) THEN
    INSERT INTO member_access (organization_id, user_id, pages, locked_filters, hide_offer_pay, updated_by, updated_at)
    VALUES (
      v_invite.organization_id, accepting_user_id, v_invite.access_pages,
      CASE WHEN v_has_lock THEN v_invite.access_locked_filters END,
      v_invite.access_hide_offer_pay, v_invite.invited_by, now()
    )
    ON CONFLICT (organization_id, user_id) DO UPDATE
      SET pages = EXCLUDED.pages, locked_filters = EXCLUDED.locked_filters,
          hide_offer_pay = EXCLUDED.hide_offer_pay, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  END IF;

  UPDATE organization_invites SET accepted_at = now() WHERE id = v_invite.id;
  RETURN v_membership_id;
END; $function$;
REVOKE ALL ON FUNCTION public.accept_organization_invite(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_organization_invite(text, uuid) TO authenticated;

DROP FUNCTION IF EXISTS public.accept_organization_invite(uuid);

DO $$
DECLARE c text;
BEGIN
  FOREACH c IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.organization_invites', 'organization_invites_no_app_' || lower(c));
    IF c = 'INSERT' THEN
      EXECUTE 'CREATE POLICY organization_invites_no_app_insert ON public.organization_invites AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.jwt_client_id() IS NULL)';
    ELSIF c = 'UPDATE' THEN
      EXECUTE 'CREATE POLICY organization_invites_no_app_update ON public.organization_invites AS RESTRICTIVE FOR UPDATE TO authenticated USING (public.jwt_client_id() IS NULL) WITH CHECK (public.jwt_client_id() IS NULL)';
    ELSE
      EXECUTE 'CREATE POLICY organization_invites_no_app_delete ON public.organization_invites AS RESTRICTIVE FOR DELETE TO authenticated USING (public.jwt_client_id() IS NULL)';
    END IF;
  END LOOP;
END $$;
