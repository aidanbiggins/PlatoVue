-- Tests for migration 104 (organization creation) on a disposable database.
-- Run with: node scripts/test-org-creation-hardening-db.js
\set ON_ERROR_STOP on
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;

CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
GRANT USAGE ON SCHEMA auth TO authenticated, anon;
GRANT USAGE ON SCHEMA public TO authenticated, anon;
-- Supabase's defaults: new tables and functions are granted to anon and authenticated.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;

CREATE TABLE auth.users (id uuid PRIMARY KEY, email text);
INSERT INTO auth.users VALUES
  ('20000000-0000-0000-0000-000000000001', 'founder@new.test'),
  ('20000000-0000-0000-0000-000000000002', 'victim@contoso.test'),
  ('20000000-0000-0000-0000-000000000003', 'owner@platovue.test'),
  ('20000000-0000-0000-0000-900000093004', 'early@new.test');

-- The production shapes (reduced) and the functions, trigger and policy as deployed.
CREATE TABLE public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, slug text NOT NULL UNIQUE,
  created_at timestamptz DEFAULT now(), created_by uuid REFERENCES auth.users(id), deleted_at timestamptz);
CREATE TABLE public.organization_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id), role text NOT NULL CHECK (role IN ('admin','member')),
  UNIQUE (organization_id, user_id));
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
CREATE POLICY organizations_insert ON public.organizations FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);
-- The tests read back what they made.
CREATE POLICY organizations_select ON public.organizations FOR SELECT USING (true);
CREATE TABLE public.super_admins (user_id uuid PRIMARY KEY REFERENCES auth.users(id));
INSERT INTO public.super_admins VALUES ('20000000-0000-0000-0000-000000000003');
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.super_admins WHERE user_id = auth.uid())
$$;
CREATE FUNCTION public.is_org_admin(org uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.organization_members WHERE organization_id = org AND user_id = auth.uid() AND role = 'admin')
$$;
-- As deployed: an admin may update (and delete) any column of their organization.
CREATE POLICY org_update ON public.organizations FOR UPDATE
  USING (public.is_org_admin(id) OR public.is_super_admin()) WITH CHECK (public.is_org_admin(id) OR public.is_super_admin());
CREATE POLICY org_delete ON public.organizations FOR DELETE USING (public.is_org_admin(id) OR public.is_super_admin());

CREATE FUNCTION public.auto_add_org_creator() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.created_by IS NOT NULL THEN
    INSERT INTO public.organization_members (organization_id, user_id, role)
    VALUES (NEW.id, NEW.created_by, 'admin') ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER on_organization_created AFTER INSERT ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.auto_add_org_creator();

CREATE FUNCTION public.generate_org_slug(org_name text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE base_slug text; final_slug text; counter int := 0;
BEGIN
  base_slug := trim(both '-' from lower(regexp_replace(org_name, '[^a-zA-Z0-9]+', '-', 'g')));
  final_slug := base_slug;
  WHILE EXISTS (SELECT 1 FROM public.organizations WHERE slug = final_slug) LOOP
    counter := counter + 1; final_slug := base_slug || '-' || counter;
  END LOOP;
  RETURN final_slug;
END;
$$;

CREATE FUNCTION public.create_organization(org_name text, org_slug text, creator_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE new_org_id uuid;
BEGIN
  INSERT INTO organizations (name, slug, created_by) VALUES (org_name, org_slug, creator_id) RETURNING id INTO new_org_id;
  INSERT INTO organization_members (organization_id, user_id, role) VALUES (new_org_id, creator_id, 'admin')
  ON CONFLICT (organization_id, user_id) DO NOTHING;
  RETURN new_org_id;
END;
$$;
CREATE FUNCTION public.create_organization(org_name text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE new_org_id uuid; org_slug text;
BEGIN
  SELECT public.generate_org_slug(org_name) INTO org_slug;
  INSERT INTO public.organizations (name, slug, created_by) VALUES (org_name, org_slug, auth.uid()) RETURNING id INTO new_org_id;
  INSERT INTO public.organization_members (organization_id, user_id, role) VALUES (new_org_id, auth.uid(), 'admin');
  RETURN new_org_id;
END;
$$;

-- An account that made 3 organizations before 104 (one since deleted).
INSERT INTO public.organizations (name, slug, created_by, deleted_at) VALUES
  ('Early One', 'early-1', '20000000-0000-0000-0000-900000093004', NULL),
  ('Early Two', 'early-2', '20000000-0000-0000-0000-900000093004', NULL),
  ('Early Gone', 'early-gone', '20000000-0000-0000-0000-900000093004', now());

-- Before 104, anon could make an organization with someone else as admin.
DO $$ BEGIN
  IF NOT has_function_privilege('anon', 'public.create_organization(text,text,uuid)', 'execute') THEN
    RAISE EXCEPTION 'fixture does not reproduce the anon grant';
  END IF;
END $$;

\ir ../migrations/104_org_creation_hardening.sql
-- Rerunnable.
\ir ../migrations/104_org_creation_hardening.sql

-- ---- grants ---------------------------------------------------------------------------
DO $$ BEGIN
  IF has_function_privilege('anon', 'public.create_organization(text,text,uuid)', 'execute') THEN RAISE EXCEPTION 'anon can still call the 3-arg create_organization'; END IF;
  IF has_function_privilege('anon', 'public.create_organization(text)', 'execute') THEN RAISE EXCEPTION 'anon can still call the 1-arg create_organization'; END IF;
  IF NOT has_function_privilege('authenticated', 'public.create_organization(text,text,uuid)', 'execute') THEN RAISE EXCEPTION 'signed-in users lost the 3-arg create_organization'; END IF;
  IF NOT has_function_privilege('authenticated', 'public.create_organization(text)', 'execute') THEN RAISE EXCEPTION 'signed-in users lost the 1-arg create_organization'; END IF;
END $$;

-- ---- a signed-in user creates an organization for themselves -----------------------------
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000001', true); END $$;
DO $$
DECLARE v_org uuid; v_org2 uuid; v_org3 uuid;
BEGIN
  -- The call the app makes.
  v_org := public.create_organization('Acme', 'acme-1', '20000000-0000-0000-0000-000000000001');
  IF (SELECT count(*) FROM public.organization_members WHERE organization_id = v_org) <> 1 THEN RAISE EXCEPTION 'creator membership not exactly one row'; END IF;
  IF (SELECT role FROM public.organization_members WHERE organization_id = v_org AND user_id = '20000000-0000-0000-0000-000000000001') <> 'admin' THEN
    RAISE EXCEPTION 'creator is not admin';
  END IF;
  -- A null creator means the caller.
  v_org2 := public.create_organization('Acme Two', 'acme-2', NULL);
  IF (SELECT created_by FROM public.organizations WHERE id = v_org2) <> '20000000-0000-0000-0000-000000000001' THEN RAISE EXCEPTION 'null creator not the caller'; END IF;
  -- The 1-arg form no longer trips over the trigger's membership.
  v_org3 := public.create_organization('Beta Co');
  IF (SELECT slug FROM public.organizations WHERE id = v_org3) <> 'beta-co' THEN RAISE EXCEPTION '1-arg slug wrong'; END IF;
  IF (SELECT count(*) FROM public.organization_members WHERE organization_id = v_org3) <> 1 THEN RAISE EXCEPTION '1-arg membership not exactly one row'; END IF;

  -- Never for someone else.
  BEGIN
    PERFORM public.create_organization('Hijack', 'hijack', '20000000-0000-0000-0000-000000000002');
    RAISE EXCEPTION 'created an organization with another user as admin';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

-- The cap: a 4th live organization is refused, in both forms.
DO $$
DECLARE v_org uuid;
BEGIN
  BEGIN
    PERFORM public.create_organization('Acme Four', 'acme-4', NULL);
    RAISE EXCEPTION 'created a 4th organization (3-arg)';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM NOT LIKE 'You have already created 3 organizations%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.create_organization('Acme Four');
    RAISE EXCEPTION 'created a 4th organization (1-arg)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

-- Deleting does not give a slot back: the admin soft-deletes, as the app does.
DO $$ BEGIN
  UPDATE public.organizations SET deleted_at = now() WHERE slug = 'acme-2';
  IF NOT FOUND THEN RAISE EXCEPTION 'the admin could not soft-delete their organization'; END IF;
  BEGIN
    PERFORM public.create_organization('Acme Again', 'acme-again', NULL);
    RAISE EXCEPTION 'cap ignored after a soft delete';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM NOT LIKE 'You have already created 3 organizations%' THEN RAISE; END IF;
  END;
END $$;

-- The creator cannot be moved by the admin: not to nobody, not onto someone else.
DO $$ BEGIN
  BEGIN
    UPDATE public.organizations SET created_by = NULL WHERE slug = 'acme-1';
    RAISE EXCEPTION 'the admin cleared created_by';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE public.organizations SET created_by = '20000000-0000-0000-0000-000000000002' WHERE slug = 'acme-1';
    RAISE EXCEPTION 'the admin charged an organization to another account';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- Other columns stay editable.
  UPDATE public.organizations SET name = 'Acme Renamed' WHERE slug = 'acme-1';
  IF NOT FOUND THEN RAISE EXCEPTION 'the admin could not rename their organization'; END IF;
END $$;
-- Hard-deleting an organization that holds no data does not give a slot back either.
DO $$ BEGIN
  DELETE FROM public.organizations WHERE slug = 'beta-co';
  IF NOT FOUND THEN RAISE EXCEPTION 'the admin could not hard-delete their empty organization'; END IF;
  BEGIN
    PERFORM public.create_organization('After Hard Delete', 'after-hard-delete', NULL);
    RAISE EXCEPTION 'cap ignored after a hard delete';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- Even when the service role moves the creator (it may), the count stays with the account that created it.
UPDATE public.organizations SET created_by = NULL WHERE slug = 'acme-1';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.create_organization('After Creator Moved', 'after-creator-moved', NULL);
    RAISE EXCEPTION 'cap ignored after created_by moved';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

-- No direct insert, not even naming yourself: the functions are the only way in.
DO $$ BEGIN
  BEGIN
    INSERT INTO public.organizations (name, slug, created_by) VALUES ('Direct', 'direct', '20000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'direct insert got around the functions';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.organizations (name, slug, created_by) VALUES ('Direct hijack', 'direct-hijack', '20000000-0000-0000-0000-000000000002');
    RAISE EXCEPTION 'direct insert named another user as creator';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- A super admin is not capped.
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000003', true); END $$;
DO $$ BEGIN
  FOR i IN 1..4 LOOP PERFORM public.create_organization('Owner test ' || i, 'owner-test-' || i, NULL); END LOOP;
  IF (SELECT count(*) FROM public.organizations WHERE created_by = '20000000-0000-0000-0000-000000000003') <> 4 THEN
    RAISE EXCEPTION 'super admin was capped';
  END IF;
  -- A super admin may reassign a creator.
  UPDATE public.organizations SET created_by = '20000000-0000-0000-0000-000000000001' WHERE slug = 'owner-test-4';
  IF NOT FOUND THEN RAISE EXCEPTION 'super admin could not reassign a creator'; END IF;
END $$;
RESET ROLE;

-- Organizations made before 104 count: the early account (two live, one deleted) is at the cap.
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-900000093004', true); END $$;
DO $$ BEGIN
  BEGIN
    PERFORM public.create_organization('Early Four', 'early-4', NULL);
    RAISE EXCEPTION 'organizations made before 104 did not count';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- The ledger is closed to the API roles, and holds every creation once.
DO $$ BEGIN
  IF has_table_privilege('authenticated', 'public.organization_creations', 'SELECT')
     OR has_table_privilege('authenticated', 'public.organization_creations', 'DELETE')
     OR has_table_privilege('anon', 'public.organization_creations', 'SELECT') THEN
    RAISE EXCEPTION 'the API roles can reach organization_creations';
  END IF;
  IF (SELECT count(*) FROM public.organization_creations WHERE created_by = '20000000-0000-0000-0000-000000000001') <> 3 THEN
    RAISE EXCEPTION 'founder ledger is not exactly their 3 creations';
  END IF;
  IF (SELECT count(*) FROM public.organization_creations WHERE created_by = '20000000-0000-0000-0000-900000093004') <> 3 THEN
    RAISE EXCEPTION 'the backfill missed an organization made before 104';
  END IF;
END $$;

DO $$ BEGIN
  IF has_table_privilege('authenticated', 'public.organizations', 'INSERT') THEN RAISE EXCEPTION 'authenticated keeps INSERT on organizations'; END IF;
  IF has_table_privilege('anon', 'public.organizations', 'INSERT') THEN RAISE EXCEPTION 'anon keeps INSERT on organizations'; END IF;
  IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.organizations'::regclass AND polname = 'organizations_insert') THEN
    RAISE EXCEPTION 'organizations_insert policy still there';
  END IF;
END $$;

-- ---- no session: nothing ----------------------------------------------------------------
SET LOCAL ROLE anon;
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', '', true); END $$;
DO $$ BEGIN
  BEGIN
    PERFORM public.create_organization('Anon', 'anon-org', '20000000-0000-0000-0000-000000000002');
    RAISE EXCEPTION 'anon created an organization';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.organizations (name, slug, created_by) VALUES ('Anon direct', 'anon-direct', '20000000-0000-0000-0000-000000000002');
    RAISE EXCEPTION 'anon inserted an organization';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- A signed-in role with no sub (a broken token) is refused inside the function too.
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.create_organization('Nobody', 'nobody', NULL);
    RAISE EXCEPTION 'created an organization without a user';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = '20000000-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION 'the victim was made a member of something';
  END IF;
END $$;

ROLLBACK;
