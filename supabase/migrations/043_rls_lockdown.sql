-- 043: tenant boundary lockdown (security review 2026-09-07).
--
-- Live pg_policies showed permissive catch-all policies (USING (true)) on the
-- core data tables, invites readable/updatable by anyone, self-service org
-- membership, and SECURITY DEFINER admin functions executable by any user.
-- Everything below is additive to the existing org-scoped per-command
-- policies, which stay in place; edge functions use the service role and
-- are unaffected.

-- 1. Drop the catch-alls. The per-command org-scoped policies remain.
DROP POLICY IF EXISTS candidates_all   ON public.candidates;
DROP POLICY IF EXISTS events_all       ON public.events;
DROP POLICY IF EXISTS requisitions_all ON public.requisitions;
DROP POLICY IF EXISTS users_all        ON public.users;

-- users had no per-command policies of its own; give it the same shape.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='users' AND policyname='users_select') THEN
    CREATE POLICY users_select ON public.users FOR SELECT
      USING (auth.uid() IS NOT NULL AND organization_id IN (SELECT public.user_org_ids()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='users' AND policyname='users_insert') THEN
    CREATE POLICY users_insert ON public.users FOR INSERT
      WITH CHECK (auth.uid() IS NOT NULL AND organization_id IN (SELECT public.user_org_ids()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='users' AND policyname='users_update') THEN
    CREATE POLICY users_update ON public.users FOR UPDATE
      USING (organization_id IN (SELECT public.user_org_ids()))
      WITH CHECK (organization_id IN (SELECT public.user_org_ids()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='users' AND policyname='users_delete') THEN
    CREATE POLICY users_delete ON public.users FOR DELETE
      USING (organization_id IN (SELECT public.user_org_ids()));
  END IF;
END $$;

-- 2. Invites: members of the org only; only admins change them. Acceptance
--    goes through the SECURITY DEFINER RPC, which needs no direct read.
DROP POLICY IF EXISTS org_invites_select ON public.organization_invites;
DROP POLICY IF EXISTS org_invites_update ON public.organization_invites;
DROP POLICY IF EXISTS org_invites_insert ON public.organization_invites;
DROP POLICY IF EXISTS org_invites_delete ON public.organization_invites;
CREATE POLICY org_invites_select ON public.organization_invites FOR SELECT
  USING (organization_id IN (SELECT public.user_org_ids()));
CREATE POLICY org_invites_insert ON public.organization_invites FOR INSERT
  WITH CHECK (public.is_org_admin(organization_id));
CREATE POLICY org_invites_update ON public.organization_invites FOR UPDATE
  USING (public.is_org_admin(organization_id)) WITH CHECK (public.is_org_admin(organization_id));
CREATE POLICY org_invites_delete ON public.organization_invites FOR DELETE
  USING (public.is_org_admin(organization_id));

-- 3. Membership: nobody adds themselves; admins manage; anyone may leave.
DROP POLICY IF EXISTS org_members_insert ON public.organization_members;
DROP POLICY IF EXISTS org_members_update ON public.organization_members;
DROP POLICY IF EXISTS org_members_delete ON public.organization_members;
CREATE POLICY org_members_insert ON public.organization_members FOR INSERT
  WITH CHECK (public.is_org_admin(organization_id));
CREATE POLICY org_members_update ON public.organization_members FOR UPDATE
  USING (public.is_org_admin(organization_id)) WITH CHECK (public.is_org_admin(organization_id));
CREATE POLICY org_members_delete ON public.organization_members FOR DELETE
  USING (public.is_org_admin(organization_id) OR user_id = auth.uid());

-- 4. Invite acceptance requires the invited address.
CREATE OR REPLACE FUNCTION public.accept_organization_invite(invite_token uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  invite_record RECORD;
  new_membership_id UUID;
  v_email TEXT;
BEGIN
  SELECT * INTO invite_record FROM public.organization_invites
   WHERE token = invite_token AND expires_at > NOW() AND accepted_at IS NULL;
  IF invite_record IS NULL THEN RAISE EXCEPTION 'Invalid or expired invite'; END IF;
  SELECT lower(email) INTO v_email FROM auth.users WHERE id = auth.uid();
  IF v_email IS NULL OR lower(invite_record.email) <> v_email THEN
    RAISE EXCEPTION 'This invite was sent to a different email address';
  END IF;
  IF EXISTS (SELECT 1 FROM public.organization_members WHERE organization_id = invite_record.organization_id AND user_id = auth.uid()) THEN
    RAISE EXCEPTION 'You are already a member of this organization';
  END IF;
  INSERT INTO public.organization_members (organization_id, user_id, role)
  VALUES (invite_record.organization_id, auth.uid(), invite_record.role)
  RETURNING id INTO new_membership_id;
  UPDATE public.organization_invites SET accepted_at = NOW(), accepted_by = auth.uid() WHERE id = invite_record.id;
  RETURN new_membership_id;
END; $$;

CREATE OR REPLACE FUNCTION public.accept_organization_invite(invite_token text, accepting_user_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_invite RECORD;
  v_membership_id UUID;
  v_user_email TEXT;
BEGIN
  -- The caller may only accept for themselves.
  IF accepting_user_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Cannot accept an invite for another user'; END IF;
  SELECT lower(email) INTO v_user_email FROM auth.users WHERE id = accepting_user_id;
  SELECT * INTO v_invite FROM organization_invites WHERE token = invite_token AND accepted_at IS NULL AND expires_at > now();
  IF NOT FOUND THEN RAISE EXCEPTION 'Invite not found or expired'; END IF;
  IF v_user_email IS NULL OR lower(v_invite.email) <> v_user_email THEN
    RAISE EXCEPTION 'This invite was sent to a different email address';
  END IF;
  IF EXISTS (SELECT 1 FROM organization_members WHERE organization_id = v_invite.organization_id AND user_id = accepting_user_id) THEN
    RAISE EXCEPTION 'You are already a member of this organization';
  END IF;
  INSERT INTO organization_members (organization_id, user_id, role)
  VALUES (v_invite.organization_id, accepting_user_id, v_invite.role) RETURNING id INTO v_membership_id;
  UPDATE organization_invites SET accepted_at = now() WHERE id = v_invite.id;
  RETURN v_membership_id;
END; $$;

-- 5. Admin-only functions are not callable from the client.
REVOKE EXECUTE ON FUNCTION public.clear_org_data(uuid)   FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.seed_super_admin(uuid) FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.gh_scheduled_sync()    FROM anon, authenticated;

-- 6. Secrets are never selectable from the client: members read the
--    integration's settings, never the encrypted key or webhook secret.
REVOKE ALL ON public.gh_integrations FROM anon;
REVOKE SELECT, TRUNCATE, REFERENCES, TRIGGER ON public.gh_integrations FROM authenticated;
GRANT SELECT (id, organization_id, validated_at, validation_error, sync_enabled, eeoc_ingest_enabled,
              created_at, created_by, updated_at, updated_by, req_number_source, field_mapping)
  ON public.gh_integrations TO authenticated;
REVOKE ALL ON public.org_ai_keys FROM anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.org_ai_keys FROM authenticated;

-- Functions carry a default EXECUTE grant to PUBLIC; revoking from named
-- roles alone leaves it in place.
REVOKE EXECUTE ON FUNCTION public.clear_org_data(uuid)   FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.seed_super_admin(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.gh_scheduled_sync()    FROM PUBLIC;
