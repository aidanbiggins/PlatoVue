-- Tests for migration 107 on a disposable database.
-- Run with: node scripts/test-new-accounts-prove-email-db.js
\set ON_ERROR_STOP on
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN CREATE ROLE supabase_auth_admin NOLOGIN; END IF;
END $$;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;

-- The auth tables GoTrue writes (reduced to the columns 107 reads), owned by
-- the test superuser; GoTrue's role may write them, as in production.
CREATE SCHEMA auth;
CREATE TABLE auth.users (
  id uuid PRIMARY KEY, email text, encrypted_password varchar(255),
  email_confirmed_at timestamptz, confirmation_sent_at timestamptz);
CREATE TABLE auth.identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), provider_id text NOT NULL, user_id uuid NOT NULL REFERENCES auth.users(id),
  provider text NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE auth.sessions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES auth.users(id));
CREATE TABLE auth.refresh_tokens (
  id bigserial PRIMARY KEY, token varchar(255), user_id varchar(255),
  session_id uuid REFERENCES auth.sessions(id) ON DELETE CASCADE);
GRANT USAGE ON SCHEMA auth TO supabase_auth_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA auth TO supabase_auth_admin;

CREATE TABLE public.organizations (id uuid PRIMARY KEY, name text, deleted_at timestamptz);
CREATE TABLE public.organization_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id),
  email text NOT NULL, role text NOT NULL DEFAULT 'member', token text NOT NULL UNIQUE,
  created_at timestamptz DEFAULT now(), expires_at timestamptz NOT NULL, accepted_at timestamptz);
ALTER TABLE public.organization_invites ENABLE ROW LEVEL SECURITY;
INSERT INTO public.organizations VALUES
  ('a0000000-0000-0000-0000-00000000000a', 'Contoso', NULL),
  ('d0000000-0000-0000-0000-00000000000d', 'Gone', now());
INSERT INTO public.organization_invites (organization_id, email, token, expires_at, accepted_at) VALUES
  ('a0000000-0000-0000-0000-00000000000a', 'New.Hire@Contoso.test', 'tok-open', now() + interval '7 days', NULL),
  ('a0000000-0000-0000-0000-00000000000a', 'late@contoso.test', 'tok-expired', now() - interval '1 day', NULL),
  ('a0000000-0000-0000-0000-00000000000a', 'done@contoso.test', 'tok-accepted', now() + interval '7 days', now()),
  ('d0000000-0000-0000-0000-00000000000d', 'gone@contoso.test', 'tok-deleted-org', now() + interval '7 days', NULL);

\ir ../migrations/107_new_accounts_prove_their_email.sql
-- Rerunnable.
\ir ../migrations/107_new_accounts_prove_their_email.sql

-- ---- grants: only GoTrue's role runs the hook --------------------------------------------
DO $$ BEGIN
  IF NOT has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created(jsonb)', 'execute') THEN RAISE EXCEPTION 'auth admin cannot run the hook'; END IF;
  IF has_function_privilege('anon', 'public.hook_before_user_created(jsonb)', 'execute') THEN RAISE EXCEPTION 'anon can run the hook'; END IF;
  IF has_function_privilege('authenticated', 'public.hook_before_user_created(jsonb)', 'execute') THEN RAISE EXCEPTION 'authenticated can run the hook'; END IF;
  IF has_function_privilege('anon', 'public.revoke_planted_password_on_link()', 'execute') THEN RAISE EXCEPTION 'anon can run the link trigger function'; END IF;
END $$;

-- ---- the hook, called as GoTrue calls it -------------------------------------------------
CREATE FUNCTION pg_temp.signup(provider text, email text, meta jsonb DEFAULT '{}', anon boolean DEFAULT false) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.hook_before_user_created(jsonb_build_object(
    'metadata', jsonb_build_object('uuid', gen_random_uuid(), 'time', now(), 'name', 'before-user-created', 'ip_address', '127.0.0.1'),
    'user', jsonb_build_object('id', gen_random_uuid(), 'aud', 'authenticated', 'role', '', 'email', email, 'phone', '',
      'app_metadata', jsonb_build_object('provider', provider, 'providers', jsonb_build_array(provider)),
      'user_metadata', meta, 'identities', '[]'::jsonb, 'is_anonymous', anon)))
$$;
GRANT EXECUTE ON FUNCTION pg_temp.signup(text, text, jsonb, boolean) TO supabase_auth_admin;

SET LOCAL ROLE supabase_auth_admin;
DO $$
DECLARE r jsonb;
BEGIN
  -- Google proves the address.
  IF pg_temp.signup('google', 'founder@new.test') <> '{}'::jsonb THEN RAISE EXCEPTION 'Google sign-up refused'; END IF;
  IF pg_temp.signup('sso:abc', 'founder@new.test') <> '{}'::jsonb THEN RAISE EXCEPTION 'SSO sign-up refused'; END IF;

  -- A password (or link) sign-up with no invite: the squatter's way in.
  r := pg_temp.signup('email', 'victim@company.test');
  IF (r #>> '{error,http_code}')::int IS DISTINCT FROM 403 THEN RAISE EXCEPTION 'password sign-up without an invite allowed: %', r; END IF;
  IF r #>> '{error,message}' NOT LIKE 'New PlatoVue accounts are created with Google for now.%' THEN RAISE EXCEPTION 'wrong message: %', r; END IF;
  -- A made-up token, or someone else's.
  IF pg_temp.signup('email', 'victim@company.test', '{"invite_token":"tok-guess"}') = '{}'::jsonb THEN RAISE EXCEPTION 'a made-up token passed'; END IF;
  IF pg_temp.signup('email', 'victim@company.test', '{"invite_token":"tok-open"}') = '{}'::jsonb THEN RAISE EXCEPTION 'a token for another address passed'; END IF;
  -- Dead invites.
  IF pg_temp.signup('email', 'late@contoso.test', '{"invite_token":"tok-expired"}') = '{}'::jsonb THEN RAISE EXCEPTION 'an expired invite passed'; END IF;
  IF pg_temp.signup('email', 'done@contoso.test', '{"invite_token":"tok-accepted"}') = '{}'::jsonb THEN RAISE EXCEPTION 'an accepted invite passed'; END IF;
  IF pg_temp.signup('email', 'gone@contoso.test', '{"invite_token":"tok-deleted-org"}') = '{}'::jsonb THEN RAISE EXCEPTION 'a deleted organization''s invite passed'; END IF;

  -- The invitee, holding their own open invite (case and spaces do not matter).
  IF pg_temp.signup('email', 'new.hire@contoso.test', '{"invite_token":"tok-open"}') <> '{}'::jsonb THEN RAISE EXCEPTION 'the invitee was refused'; END IF;
  IF pg_temp.signup('email', ' New.Hire@Contoso.test ', '{"invite_token":" tok-open "}') <> '{}'::jsonb THEN RAISE EXCEPTION 'the invitee was refused (case/space)'; END IF;

  -- Unused doors stay shut.
  IF pg_temp.signup('phone', '') = '{}'::jsonb THEN RAISE EXCEPTION 'phone sign-up allowed'; END IF;
  IF pg_temp.signup('anonymous', '', '{}', true) = '{}'::jsonb THEN RAISE EXCEPTION 'anonymous sign-up allowed'; END IF;
  IF pg_temp.signup('google', 'x@y.test', '{}', true) = '{}'::jsonb THEN RAISE EXCEPTION 'anonymous flag ignored'; END IF;
END $$;
RESET ROLE;

-- ---- the link trigger ------------------------------------------------------------------
INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, confirmation_sent_at) VALUES
  -- planted: auto-confirmed password account (no link was ever sent)
  ('10000000-0000-0000-0000-000000000001', 'victim@company.test', '$2a$10$planted', now() - interval '3 days', NULL),
  -- confirmed through an emailed link: the inbox owner set the password
  ('10000000-0000-0000-0000-000000000002', 'linked@contoso.test', '$2a$10$owner', now() - interval '30 days', now() - interval '31 days'),
  -- Google only
  ('10000000-0000-0000-0000-000000000003', 'google@new.test', '', now(), NULL);
INSERT INTO auth.identities (provider_id, user_id, provider) VALUES
  ('10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'email'),
  ('10000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'email');
INSERT INTO auth.sessions (id, user_id) VALUES
  ('5e000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'),
  ('5e000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001'),
  ('5e000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000002');
INSERT INTO auth.refresh_tokens (token, user_id, session_id) VALUES
  ('rt-1', '10000000-0000-0000-0000-000000000001', '5e000000-0000-0000-0000-000000000001'),
  ('rt-orphan', '10000000-0000-0000-0000-000000000001', NULL),
  ('rt-3', '10000000-0000-0000-0000-000000000002', '5e000000-0000-0000-0000-000000000003');

SET LOCAL ROLE supabase_auth_admin;
-- The owner signs in with Google; Supabase links the identity.
INSERT INTO auth.identities (provider_id, user_id, provider) VALUES ('g-victim', '10000000-0000-0000-0000-000000000001', 'google');
INSERT INTO auth.identities (provider_id, user_id, provider) VALUES ('g-linked', '10000000-0000-0000-0000-000000000002', 'google');
INSERT INTO auth.identities (provider_id, user_id, provider) VALUES ('g-new', '10000000-0000-0000-0000-000000000003', 'google');
-- A second email identity is not a proof and changes nothing.
INSERT INTO auth.identities (provider_id, user_id, provider) VALUES ('e-again', '10000000-0000-0000-0000-000000000002', 'email');
RESET ROLE;

DO $$ BEGIN
  IF (SELECT encrypted_password FROM auth.users WHERE id = '10000000-0000-0000-0000-000000000001') <> '' THEN RAISE EXCEPTION 'planted password survived the Google link'; END IF;
  IF EXISTS (SELECT 1 FROM auth.sessions WHERE user_id = '10000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'planted sessions survived'; END IF;
  IF EXISTS (SELECT 1 FROM auth.refresh_tokens WHERE user_id = '10000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'planted refresh tokens survived'; END IF;

  IF (SELECT encrypted_password FROM auth.users WHERE id = '10000000-0000-0000-0000-000000000002') <> '$2a$10$owner' THEN RAISE EXCEPTION 'a link-confirmed password was cleared'; END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.sessions WHERE user_id = '10000000-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'a link-confirmed account lost its sessions'; END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.refresh_tokens WHERE token = 'rt-3') THEN RAISE EXCEPTION 'a link-confirmed account lost its refresh token'; END IF;
  IF (SELECT encrypted_password FROM auth.users WHERE id = '10000000-0000-0000-0000-000000000003') <> '' THEN RAISE EXCEPTION 'a Google-only account changed'; END IF;
END $$;

ROLLBACK;
