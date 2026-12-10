-- 104: only a signed-in user creates an organization, only for themselves,
-- and only a few of them.
--
-- Sign-up is open, so anyone can hold a session, and the anon key ships in
-- the page. Before this migration:
--   * create_organization(org_name, org_slug, creator_id) (SECURITY DEFINER)
--     was executable by anon and trusted creator_id, so a caller could make
--     an organization with ANY user as its admin.
--   * organizations_insert only checked auth.uid() IS NOT NULL, and the
--     on_organization_created trigger makes created_by an admin, so a direct
--     insert could do the same.
--   * create_organization(org_name) inserted the creator's membership after
--     the trigger had already added it, with no ON CONFLICT, so it failed.
--   * nothing limited how many organizations one account could make, and
--     every organization that connects Greenhouse is synced every 10 minutes
--     on the database Contoso shares.
--
-- After it, both functions create the organization for auth.uid() only
-- (creator_id must be the caller or null), only signed-in users may call
-- them, and one account may create at most 3 organizations, ever (super
-- admins excepted). The functions are the only way in: the
-- organizations_insert policy is dropped and anon/authenticated lose INSERT
-- on the table (the client already calls the 3-argument RPC only), so a
-- direct insert cannot get around the cap. Invite-only joining of existing
-- organizations is unchanged.
--
-- The cap counts a ledger, organization_creations, not the live rows, so
-- nothing an organization's admin can do to their own rows resets it:
--   * deleting does not help: the app soft-deletes (deleted_at, which the
--     admin may set), org_delete lets an admin hard-delete an organization
--     that holds no data, and the ledger keeps both;
--   * created_by cannot be moved: org_update lets an admin write any column,
--     so a trigger refuses a change of creator from the API roles (super
--     admins, the service role and SECURITY DEFINER code are unaffected).
-- A deleted organization also stops syncing (108).
--
-- Idempotent. Not applied automatically.

-- ---- the ledger ------------------------------------------------------------------------

-- One row per organization ever created by a user. No foreign key, so a
-- hard-deleted organization keeps its row. Nothing but the definer functions
-- below reads or writes it.
CREATE TABLE IF NOT EXISTS public.organization_creations (
  organization_id uuid PRIMARY KEY,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS organization_creations_created_by_idx
  ON public.organization_creations (created_by);
ALTER TABLE public.organization_creations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organization_creations FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.organization_creations IS
  'Every organization a user created, kept after a soft or hard delete; the create_organization cap counts it. 104.';

-- Organizations made before this migration count too.
INSERT INTO public.organization_creations (organization_id, created_by, created_at)
SELECT o.id, o.created_by, coalesce(o.created_at, now())
FROM public.organizations o
WHERE o.created_by IS NOT NULL
ON CONFLICT (organization_id) DO NOTHING;

-- Every new organization with a creator is recorded, whatever made it.
CREATE OR REPLACE FUNCTION public.record_organization_creation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.created_by IS NOT NULL THEN
    INSERT INTO public.organization_creations (organization_id, created_by)
    VALUES (NEW.id, NEW.created_by)
    ON CONFLICT (organization_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.record_organization_creation() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS record_organization_creation ON public.organizations;
CREATE TRIGGER record_organization_creation
  AFTER INSERT ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.record_organization_creation();

-- ---- the creator cannot be moved --------------------------------------------------------

-- SECURITY INVOKER on purpose: current_user is the role that ran the UPDATE.
CREATE OR REPLACE FUNCTION public.organizations_keep_creator()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.created_by IS DISTINCT FROM OLD.created_by
     AND current_user IN ('anon', 'authenticated')
     AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'An organization''s creator cannot be changed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
-- A trigger function needs no EXECUTE grant to fire.
REVOKE ALL ON FUNCTION public.organizations_keep_creator() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS organizations_keep_creator ON public.organizations;
CREATE TRIGGER organizations_keep_creator
  BEFORE UPDATE OF created_by ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.organizations_keep_creator();

-- ---- the functions ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_organization(org_name text, org_slug text, creator_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  new_org_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to create an organization' USING ERRCODE = '42501';
  END IF;
  IF creator_id IS NOT NULL AND creator_id <> v_uid THEN
    RAISE EXCEPTION 'You can only create an organization for yourself' USING ERRCODE = '42501';
  END IF;

  -- One account creates at most 3 organizations, deleted ones included (the
  -- ledger above). The lock makes two calls at once from the same account
  -- count one after the other.
  PERFORM pg_advisory_xact_lock(hashtext('create_organization:' || v_uid::text));
  IF NOT public.is_super_admin()
     AND (SELECT count(*) FROM public.organization_creations c WHERE c.created_by = v_uid) >= 3 THEN
    RAISE EXCEPTION 'You have already created 3 organizations, the most one account can create. Deleted organizations count too.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.organizations (name, slug, created_by)
  VALUES (org_name, org_slug, v_uid)
  RETURNING id INTO new_org_id;

  -- on_organization_created already added the creator; this keeps the
  -- function correct without the trigger.
  INSERT INTO public.organization_members (organization_id, user_id, role)
  VALUES (new_org_id, v_uid, 'admin')
  ON CONFLICT (organization_id, user_id) DO NOTHING;

  RETURN new_org_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_organization(org_name text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  new_org_id uuid;
  org_slug text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to create an organization' USING ERRCODE = '42501';
  END IF;

  -- One account creates at most 3 organizations, deleted ones included (the
  -- ledger above). The lock makes two calls at once from the same account
  -- count one after the other.
  PERFORM pg_advisory_xact_lock(hashtext('create_organization:' || v_uid::text));
  IF NOT public.is_super_admin()
     AND (SELECT count(*) FROM public.organization_creations c WHERE c.created_by = v_uid) >= 3 THEN
    RAISE EXCEPTION 'You have already created 3 organizations, the most one account can create. Deleted organizations count too.' USING ERRCODE = '42501';
  END IF;

  SELECT public.generate_org_slug(org_name) INTO org_slug;

  INSERT INTO public.organizations (name, slug, created_by)
  VALUES (org_name, org_slug, v_uid)
  RETURNING id INTO new_org_id;

  INSERT INTO public.organization_members (organization_id, user_id, role)
  VALUES (new_org_id, v_uid, 'admin')
  ON CONFLICT (organization_id, user_id) DO NOTHING;

  RETURN new_org_id;
END;
$$;

-- Supabase grants EXECUTE on new public functions to anon by default, so
-- revoking from PUBLIC alone leaves anon able to call them.
REVOKE ALL ON FUNCTION public.create_organization(text, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_organization(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_organization(text, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_organization(text) TO authenticated;

-- The functions are the only way to create an organization: no insert
-- policy, and no INSERT grant for the API roles (SECURITY DEFINER functions
-- and the service role are unaffected).
DROP POLICY IF EXISTS organizations_insert ON public.organizations;
REVOKE INSERT ON public.organizations FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';
