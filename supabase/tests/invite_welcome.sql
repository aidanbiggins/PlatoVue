-- Tests for migration 084 on a disposable database.
-- Run with: node scripts/test-invite-welcome-db.js
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, encrypted_password text, created_at timestamptz DEFAULT now(), deleted_at timestamptz, raw_user_meta_data jsonb DEFAULT '{}');
CREATE TABLE auth.identities (user_id uuid, provider text);
CREATE TABLE public.organizations (id uuid PRIMARY KEY, name text, deleted_at timestamptz);
CREATE TABLE public.organization_members (organization_id uuid, user_id uuid, role text);
CREATE TABLE public.profiles (id uuid PRIMARY KEY, email text, full_name text);
CREATE TABLE public.organization_invites (id uuid DEFAULT gen_random_uuid(), organization_id uuid, email text, role text, token text, invited_by uuid, created_at timestamptz DEFAULT now(), expires_at timestamptz, accepted_at timestamptz);

INSERT INTO public.organizations VALUES ('10000000-0000-0000-0000-000000000001', 'Contoso Ltd', NULL), ('10000000-0000-0000-0000-000000000002', 'Other Co', NULL), ('10000000-0000-0000-0000-000000000003', 'Gone Co', now());
INSERT INTO public.profiles VALUES ('20000000-0000-0000-0000-000000000001', 'admin@contoso.test', 'Pat Admin');
-- a Google-only account in another org, a password account, and no account at all
INSERT INTO auth.users (id, email, encrypted_password) VALUES
  ('20000000-0000-0000-0000-000000000001', 'admin@contoso.test', '$2a$hash'),
  ('20000000-0000-0000-0000-000000000009', 'no.profile.admin@contoso.test', '$2a$hash'),
  ('30000000-0000-0000-0000-000000000001', 'Google.Person@Example.test', ''),
  ('30000000-0000-0000-0000-000000000002', 'password.person@example.test', '$2a$hash');
INSERT INTO auth.identities VALUES ('30000000-0000-0000-0000-000000000001', 'google'), ('30000000-0000-0000-0000-000000000002', 'email');
INSERT INTO public.organization_members VALUES ('10000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'admin');
INSERT INTO public.organization_invites (organization_id, email, role, token, invited_by, expires_at, accepted_at) VALUES
  ('10000000-0000-0000-0000-000000000001', 'google.person@example.test', 'member', repeat('a', 64), '20000000-0000-0000-0000-000000000001', now() + interval '7 days', NULL),
  ('10000000-0000-0000-0000-000000000001', 'password.person@example.test', 'admin', repeat('b', 64), '20000000-0000-0000-0000-000000000001', now() + interval '7 days', NULL),
  ('10000000-0000-0000-0000-000000000001', 'new.person@example.test', 'member', repeat('c', 64), NULL, now() + interval '7 days', NULL),
  ('10000000-0000-0000-0000-000000000001', 'new.person@example.test', 'member', repeat('g', 64), '20000000-0000-0000-0000-000000000009', now() + interval '7 days', NULL),
  ('10000000-0000-0000-0000-000000000001', 'new.person@example.test', 'member', repeat('d', 64), NULL, now() - interval '1 day', NULL),
  ('10000000-0000-0000-0000-000000000001', 'google.person@example.test', 'member', repeat('e', 64), NULL, now() + interval '7 days', now()),
  ('10000000-0000-0000-0000-000000000003', 'new.person@example.test', 'member', repeat('f', 64), NULL, now() + interval '7 days', NULL);

\ir ../migrations/084_invite_welcome.sql

SET LOCAL ROLE anon;
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM public.invite_welcome(repeat('a', 64));
  IF r.status <> 'open' OR NOT r.account_exists OR NOT r.signs_in_with_google OR r.signs_in_with_password THEN RAISE EXCEPTION 'google account not described: %', r; END IF;
  IF r.organization_name <> 'Contoso Ltd' OR r.invited_by_name <> 'Pat Admin' OR r.other_organizations <> 1 OR r.already_member THEN RAISE EXCEPTION 'google invite details wrong: %', r; END IF;

  SELECT * INTO r FROM public.invite_welcome(repeat('b', 64));
  IF NOT r.account_exists OR r.signs_in_with_google OR NOT r.signs_in_with_password OR r.other_organizations <> 0 OR r.role <> 'admin' THEN RAISE EXCEPTION 'password account not described: %', r; END IF;

  SELECT * INTO r FROM public.invite_welcome(repeat('c', 64));
  IF r.account_exists OR r.signs_in_with_google OR r.signs_in_with_password OR r.invited_by_name IS NOT NULL THEN RAISE EXCEPTION 'new person described as existing: %', r; END IF;

  SELECT * INTO r FROM public.invite_welcome(repeat('g', 64));
  IF r.invited_by_name <> 'no.profile.admin@contoso.test' THEN RAISE EXCEPTION 'inviter without a profile not named by email: %', r.invited_by_name; END IF;

  SELECT * INTO r FROM public.invite_welcome(repeat('d', 64));
  IF r.status <> 'expired' THEN RAISE EXCEPTION 'expired invite not flagged: %', r; END IF;
  SELECT * INTO r FROM public.invite_welcome(repeat('e', 64));
  IF r.status <> 'accepted' THEN RAISE EXCEPTION 'accepted invite not flagged: %', r; END IF;

  IF EXISTS (SELECT 1 FROM public.invite_welcome(repeat('f', 64))) THEN RAISE EXCEPTION 'invite to a deleted org answered'; END IF;
  IF EXISTS (SELECT 1 FROM public.invite_welcome(repeat('z', 64))) THEN RAISE EXCEPTION 'unknown token answered'; END IF;
  IF EXISTS (SELECT 1 FROM public.invite_welcome('short')) THEN RAISE EXCEPTION 'short token answered'; END IF;
  IF EXISTS (SELECT 1 FROM public.invite_welcome(NULL)) THEN RAISE EXCEPTION 'null token answered'; END IF;
END $$;
RESET ROLE;

DO $$ BEGIN
  IF NOT has_function_privilege('anon', 'public.invite_welcome(text)', 'execute') THEN RAISE EXCEPTION 'anon cannot read its own invite'; END IF;
  IF has_table_privilege('anon', 'auth.users', 'SELECT') THEN RAISE EXCEPTION 'test setup leaked auth.users'; END IF;
END $$;
ROLLBACK;
