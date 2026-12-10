-- Tests for migration 098 (Harvest v3 credentials) on a disposable database.
-- Run with: node scripts/test-gh-harvest-v3-credentials-db.js
\set ON_ERROR_STOP on
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
GRANT USAGE ON SCHEMA public TO authenticated, anon, service_role;
-- Supabase's default: new tables are granted to anon and authenticated by name.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;

-- gh_integrations as 029 created it (reduced) with the grants 043, 080 and 086 left.
CREATE TABLE public.gh_integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL UNIQUE,
  encrypted_api_key jsonb NOT NULL,
  validated_at timestamptz,
  validation_error text,
  sync_enabled boolean NOT NULL DEFAULT true,
  eeoc_ingest_enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  req_number_source text,
  field_mapping jsonb
);
GRANT ALL ON public.gh_integrations TO service_role;
REVOKE ALL ON public.gh_integrations FROM anon;
REVOKE SELECT, TRUNCATE, REFERENCES, TRIGGER ON public.gh_integrations FROM authenticated;
GRANT SELECT (id, organization_id, validated_at, validation_error, sync_enabled, eeoc_ingest_enabled,
              created_at, created_by, updated_at, updated_by, req_number_source, field_mapping)
  ON public.gh_integrations TO authenticated;
REVOKE UPDATE ON public.gh_integrations FROM authenticated;
GRANT UPDATE (req_number_source, field_mapping, updated_at, updated_by) ON public.gh_integrations TO authenticated;
REVOKE INSERT ON public.gh_integrations FROM authenticated, anon;

INSERT INTO public.gh_integrations (organization_id, encrypted_api_key)
VALUES ('10000000-0000-0000-0000-00000000000a', '{"ciphertext":"c","iv":"i","version":1}');

\ir ../migrations/098_gh_harvest_v3_credentials.sql
-- Rerunnable.
\ir ../migrations/098_gh_harvest_v3_credentials.sql

-- ---- columns and default -------------------------------------------------------
DO $$ BEGIN
  IF (SELECT harvest_api_version FROM public.gh_integrations) <> '{}'::jsonb THEN RAISE EXCEPTION 'existing row did not get the empty switch'; END IF;
  IF (SELECT encrypted_api_key FROM public.gh_integrations) IS NULL THEN RAISE EXCEPTION 'v1 key column changed'; END IF;
  IF (SELECT is_nullable FROM information_schema.columns WHERE table_name = 'gh_integrations' AND column_name = 'encrypted_api_key') <> 'NO' THEN
    RAISE EXCEPTION 'encrypted_api_key must stay NOT NULL';
  END IF;
  IF (SELECT data_type FROM information_schema.columns WHERE table_name = 'gh_integrations' AND column_name = 'encrypted_v3_client_secret') <> 'jsonb' THEN
    RAISE EXCEPTION 'secret must be a vault blob (jsonb) like encrypted_api_key';
  END IF;
END $$;

-- ---- the service role writes the credential ---------------------------------------
SET LOCAL ROLE service_role;
UPDATE public.gh_integrations SET
  v3_client_id = 'client-1',
  encrypted_v3_client_secret = '{"ciphertext":"s","iv":"j","version":1}',
  v3_sub_user_id = '4567',
  v3_validated_at = now(),
  harvest_api_version = '{"users":"v3","jobs":"v1"}';
RESET ROLE;

-- ---- switch values are v1 or v3 only; sub is numeric ------------------------------
DO $$ BEGIN
  BEGIN
    UPDATE public.gh_integrations SET harvest_api_version = '{"users":"v4"}';
    RAISE EXCEPTION 'accepted v4';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public.gh_integrations SET harvest_api_version = '{"users":3}';
    RAISE EXCEPTION 'accepted a number';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public.gh_integrations SET harvest_api_version = '["v3"]';
    RAISE EXCEPTION 'accepted an array';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public.gh_integrations SET v3_sub_user_id = 'jane';
    RAISE EXCEPTION 'accepted a non-numeric sub';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public.gh_integrations SET harvest_api_version = NULL;
    RAISE EXCEPTION 'accepted a null switch';
  EXCEPTION WHEN not_null_violation THEN NULL; END;
END $$;

-- ---- members read status, never the secret; nobody but the service role writes -----
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  IF (SELECT v3_client_id FROM public.gh_integrations) <> 'client-1' THEN RAISE EXCEPTION 'member cannot read the client id'; END IF;
  PERFORM v3_sub_user_id, v3_validated_at, harvest_api_version FROM public.gh_integrations;
  BEGIN
    PERFORM encrypted_v3_client_secret FROM public.gh_integrations;
    RAISE EXCEPTION 'member read the v3 secret';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM encrypted_api_key FROM public.gh_integrations;
    RAISE EXCEPTION 'member read the v1 key';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE public.gh_integrations SET v3_client_id = 'mine';
    RAISE EXCEPTION 'member wrote the client id';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE public.gh_integrations SET encrypted_v3_client_secret = '{}';
    RAISE EXCEPTION 'member wrote the secret';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE public.gh_integrations SET harvest_api_version = '{"users":"v3"}';
    RAISE EXCEPTION 'member flipped the switch';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

SET LOCAL ROLE anon;
DO $$ BEGIN
  BEGIN
    PERFORM v3_client_id FROM public.gh_integrations;
    RAISE EXCEPTION 'anon read gh_integrations';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

ROLLBACK;
