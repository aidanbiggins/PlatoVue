-- Tests for migration 108 (a deleted organization stops syncing) on a disposable database.
-- Run with: node scripts/test-deleted-orgs-stop-syncing-db.js
\set ON_ERROR_STOP on
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;

-- Stand-ins for Vault and pg_net: the secrets the schedulers read, and a
-- record of every request they would send.
CREATE SCHEMA vault;
CREATE TABLE vault.decrypted_secrets (name text PRIMARY KEY, decrypted_secret text);
INSERT INTO vault.decrypted_secrets VALUES
  ('gh_cron_secret', 'test-secret'),
  ('gh_backfill_url', 'https://functions.test/greenhouse-backfill');
CREATE SCHEMA net;
CREATE TABLE net.sent (url text, body jsonb);
CREATE FUNCTION net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) RETURNS bigint
LANGUAGE sql AS $$ INSERT INTO net.sent VALUES (url, body); SELECT 1::bigint $$;

-- The production shapes (reduced).
CREATE TABLE public.organizations (id uuid PRIMARY KEY, name text NOT NULL, deleted_at timestamptz);
CREATE TABLE public.gh_integrations (organization_id uuid PRIMARY KEY REFERENCES public.organizations(id), sync_enabled boolean NOT NULL DEFAULT true);
CREATE TABLE public.juicebox_integrations (organization_id uuid PRIMARY KEY REFERENCES public.organizations(id), sync_enabled boolean NOT NULL DEFAULT true, status text NOT NULL);

INSERT INTO public.organizations VALUES
  ('30000000-0000-0000-0000-000000000001', 'Live', NULL),
  ('30000000-0000-0000-0000-000000000002', 'Deleted', now()),
  ('30000000-0000-0000-0000-000000000003', 'Live, sync off', NULL);
INSERT INTO public.gh_integrations VALUES
  ('30000000-0000-0000-0000-000000000001', true),
  ('30000000-0000-0000-0000-000000000002', true),
  ('30000000-0000-0000-0000-000000000003', false);
INSERT INTO public.juicebox_integrations VALUES
  ('30000000-0000-0000-0000-000000000001', true, 'connected'),
  ('30000000-0000-0000-0000-000000000002', true, 'connected'),
  ('30000000-0000-0000-0000-000000000003', true, 'disconnected');

\ir ../migrations/108_deleted_orgs_stop_syncing.sql
-- Rerunnable.
\ir ../migrations/108_deleted_orgs_stop_syncing.sql

DO $$ BEGIN PERFORM public.gh_scheduled_sync(); PERFORM public.juicebox_scheduled_sync(); END $$;

DO $$ BEGIN
  IF (SELECT array_agg(body ->> 'organization_id' ORDER BY 1) FROM net.sent WHERE url LIKE '%/greenhouse-backfill') IS DISTINCT FROM ARRAY['30000000-0000-0000-0000-000000000001'] THEN
    RAISE EXCEPTION 'Greenhouse sync went to more than the live, enabled organization: %', (SELECT array_agg(body) FROM net.sent);
  END IF;
  IF (SELECT array_agg(body ->> 'organization_id' ORDER BY 1) FROM net.sent WHERE url LIKE '%/juicebox-integration') IS DISTINCT FROM ARRAY['30000000-0000-0000-0000-000000000001'] THEN
    RAISE EXCEPTION 'Juicebox sync went to more than the live, connected organization: %', (SELECT array_agg(body) FROM net.sent);
  END IF;
  IF (SELECT body ->> 'scheduled' FROM net.sent WHERE url LIKE '%/greenhouse-backfill') <> 'true' THEN
    RAISE EXCEPTION 'the scheduled flag was lost';
  END IF;
END $$;

-- Restored, it syncs again on the next tick.
UPDATE public.organizations SET deleted_at = NULL WHERE id = '30000000-0000-0000-0000-000000000002';
TRUNCATE net.sent;
DO $$ BEGIN PERFORM public.gh_scheduled_sync(); END $$;
DO $$ BEGIN
  IF (SELECT count(*) FROM net.sent) <> 2 THEN RAISE EXCEPTION 'a restored organization did not sync'; END IF;
END $$;

-- Only pg_cron (postgres) runs them.
DO $$ BEGIN
  IF has_function_privilege('anon', 'public.gh_scheduled_sync()', 'execute')
     OR has_function_privilege('authenticated', 'public.gh_scheduled_sync()', 'execute')
     OR has_function_privilege('authenticated', 'public.juicebox_scheduled_sync()', 'execute') THEN
    RAISE EXCEPTION 'an API role can start a scheduled sync';
  END IF;
END $$;

ROLLBACK;
