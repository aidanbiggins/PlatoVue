-- Tests for migration 105 (invites listed only to a session that proved the
-- address) on a disposable database.
-- Run with: node scripts/test-invites-need-proven-email-db.js
\set ON_ERROR_STOP on
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;

CREATE SCHEMA auth;
-- Supabase's helpers, reading the claims PostgREST sets for the request.
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
$$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif((SELECT auth.jwt()) ->> 'sub', '')::uuid;
$$;
GRANT USAGE ON SCHEMA auth TO authenticated, anon;
GRANT USAGE ON SCHEMA public TO authenticated, anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;

CREATE TABLE public.organizations (id uuid PRIMARY KEY, name text, deleted_at timestamptz);
CREATE TABLE public.organization_members (organization_id uuid, user_id uuid, role text);
CREATE TABLE public.organization_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, email text, role text, token text,
  created_at timestamptz DEFAULT now(), expires_at timestamptz, accepted_at timestamptz);
ALTER TABLE public.organization_invites ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.is_org_admin(org uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.organization_members WHERE organization_id = org AND user_id = (SELECT auth.uid()) AND role = 'admin');
$$;

-- As deployed before 105.
CREATE POLICY org_invites_select ON public.organization_invites FOR SELECT
  USING (public.is_org_admin(organization_id) OR lower(email) = lower(coalesce((auth.jwt() ->> 'email'), '')));
CREATE FUNCTION public.my_pending_invites()
RETURNS TABLE (id uuid, token text, organization_id uuid, organization_name text, role text, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT i.id, i.token, i.organization_id, o.name, i.role, i.expires_at
  FROM public.organization_invites i
  JOIN public.organizations o ON o.id = i.organization_id AND o.deleted_at IS NULL
  WHERE lower(i.email) = lower(coalesce((SELECT auth.jwt() ->> 'email'), ''))
    AND i.accepted_at IS NULL AND i.expires_at > now()
    AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.organization_id = i.organization_id AND m.user_id = (SELECT auth.uid()))
  ORDER BY i.created_at DESC
$$;
CREATE FUNCTION public.accept_invite(invite_token text) RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN RETURN json_build_object('success', true); END;
$$;

INSERT INTO public.organizations VALUES ('10000000-0000-0000-0000-000000000001', 'Contoso Ltd', NULL);
INSERT INTO public.organization_members VALUES ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'admin');
INSERT INTO public.organization_invites (organization_id, email, role, token, expires_at) VALUES
  ('10000000-0000-0000-0000-000000000001', 'invitee@contoso.test', 'member', repeat('a', 64), now() + interval '7 days');

-- Sessions: the invitee signed in with Google, by an emailed link, and with a
-- password (anyone can register the address that way); the org's admin.
CREATE TEMP TABLE sessions (name text PRIMARY KEY, claims jsonb);
GRANT SELECT ON sessions TO authenticated, anon;
INSERT INTO sessions VALUES
  ('google',   '{"sub":"30000000-0000-0000-0000-000000000001","email":"Invitee@Contoso.test","amr":[{"method":"oauth","timestamp":1}]}'),
  ('link',     '{"sub":"30000000-0000-0000-0000-000000000001","email":"invitee@contoso.test","amr":[{"method":"otp","timestamp":1}]}'),
  ('magic',    '{"sub":"30000000-0000-0000-0000-000000000001","email":"invitee@contoso.test","amr":[{"method":"magiclink","timestamp":1}]}'),
  ('recovery', '{"sub":"30000000-0000-0000-0000-000000000001","email":"invitee@contoso.test","amr":[{"method":"recovery","timestamp":1},{"method":"password","timestamp":0}]}'),
  ('password', '{"sub":"30000000-0000-0000-0000-000000000002","email":"invitee@contoso.test","amr":[{"method":"password","timestamp":1}]}'),
  ('password_totp', '{"sub":"30000000-0000-0000-0000-000000000002","email":"invitee@contoso.test","amr":[{"method":"password","timestamp":1},{"method":"totp","timestamp":2}]}'),
  ('no_amr',   '{"sub":"30000000-0000-0000-0000-000000000002","email":"invitee@contoso.test"}'),
  ('admin',    '{"sub":"20000000-0000-0000-0000-000000000001","email":"admin@contoso.test","amr":[{"method":"password","timestamp":1}]}');

-- Before 105 the password session got the token: the hole this closes.
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM set_config('request.jwt.claims', (SELECT claims::text FROM sessions WHERE name = 'password'), true);
  IF NOT EXISTS (SELECT 1 FROM public.my_pending_invites()) THEN RAISE EXCEPTION 'fixture does not reproduce the leak'; END IF;
END $$;
RESET ROLE;

\ir ../migrations/105_invites_need_proven_email.sql
-- Rerunnable.
\ir ../migrations/105_invites_need_proven_email.sql

SET LOCAL ROLE authenticated;
DO $$
DECLARE s text;
BEGIN
  -- Sessions that proved the address see the invite, by list and by row.
  FOREACH s IN ARRAY ARRAY['google', 'link', 'magic', 'recovery'] LOOP
    PERFORM set_config('request.jwt.claims', (SELECT claims::text FROM sessions WHERE name = s), true);
    IF NOT public.session_proves_email() THEN RAISE EXCEPTION '% session does not prove the email', s; END IF;
    IF (SELECT count(*) FROM public.my_pending_invites()) <> 1 THEN RAISE EXCEPTION '% session lost its invite', s; END IF;
    IF (SELECT count(*) FROM public.organization_invites) <> 1 THEN RAISE EXCEPTION '% session cannot read its invite row', s; END IF;
  END LOOP;

  -- A password session (with or without a second factor) sees nothing.
  FOREACH s IN ARRAY ARRAY['password', 'password_totp', 'no_amr'] LOOP
    PERFORM set_config('request.jwt.claims', (SELECT claims::text FROM sessions WHERE name = s), true);
    IF public.session_proves_email() THEN RAISE EXCEPTION '% session counted as proving the email', s; END IF;
    IF EXISTS (SELECT 1 FROM public.my_pending_invites()) THEN RAISE EXCEPTION '% session listed an invite token', s; END IF;
    IF EXISTS (SELECT 1 FROM public.organization_invites) THEN RAISE EXCEPTION '% session read an invite row', s; END IF;
  END LOOP;

  -- The org's admin still sees its invites whatever the sign-in method.
  PERFORM set_config('request.jwt.claims', (SELECT claims::text FROM sessions WHERE name = 'admin'), true);
  IF (SELECT count(*) FROM public.organization_invites) <> 1 THEN RAISE EXCEPTION 'admin lost the invite list'; END IF;

  -- A bare-string amr is read too.
  PERFORM set_config('request.jwt.claims', '{"sub":"30000000-0000-0000-0000-000000000001","email":"invitee@contoso.test","amr":["oauth"]}', true);
  IF NOT public.session_proves_email() THEN RAISE EXCEPTION 'string amr not read'; END IF;
  -- A malformed amr is not proof.
  PERFORM set_config('request.jwt.claims', '{"sub":"30000000-0000-0000-0000-000000000001","email":"invitee@contoso.test","amr":"oauth"}', true);
  IF public.session_proves_email() THEN RAISE EXCEPTION 'non-array amr counted'; END IF;
END $$;
RESET ROLE;

-- anon: reads nothing, and the policy helper does not error for it.
SET LOCAL ROLE anon;
DO $$ BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  IF EXISTS (SELECT 1 FROM public.organization_invites) THEN RAISE EXCEPTION 'anon read an invite'; END IF;
END $$;
RESET ROLE;

DO $$ BEGIN
  IF has_function_privilege('anon', 'public.my_pending_invites()', 'execute') THEN RAISE EXCEPTION 'anon can list invites'; END IF;
  IF NOT has_function_privilege('authenticated', 'public.my_pending_invites()', 'execute') THEN RAISE EXCEPTION 'members lost my_pending_invites'; END IF;
  IF has_function_privilege('authenticated', 'public.accept_invite(text)', 'execute') THEN RAISE EXCEPTION 'token-only accept_invite still callable'; END IF;
  IF has_function_privilege('anon', 'public.accept_invite(text)', 'execute') THEN RAISE EXCEPTION 'anon can call accept_invite'; END IF;
END $$;

ROLLBACK;
