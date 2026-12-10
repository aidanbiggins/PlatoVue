-- Tests for migration 103 (a Greenhouse connection can be Harvest v3 only) on
-- a disposable database. Run with: node scripts/test-gh-v3-only-connection-db.js
\set ON_ERROR_STOP on
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
  -- A stand-in for any future client role that is given INSERT: the 086
  -- trigger must still force candidate-name collection off for it.
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gh_test_writer') THEN CREATE ROLE gh_test_writer NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA public TO authenticated, anon, service_role, gh_test_writer;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;

-- gh_integrations as 029 created it (reduced) with the grants 043, 080 and 086 left.
CREATE TABLE public.gh_integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL UNIQUE,
  encrypted_api_key jsonb NOT NULL,
  encrypted_webhook_secret jsonb,
  validated_at timestamptz,
  validation_error text,
  sync_enabled boolean NOT NULL DEFAULT true,
  eeoc_ingest_enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  req_number_source text NOT NULL DEFAULT 'auto',
  field_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  names_ingest_enabled boolean NOT NULL DEFAULT false,
  names_ingest_changed_by uuid,
  names_ingest_changed_at timestamptz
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
GRANT INSERT ON public.gh_integrations TO gh_test_writer;

-- 086's insert trigger, as deployed.
CREATE OR REPLACE FUNCTION public.gh_integrations_switch_starts_off()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    NEW.names_ingest_enabled := false;
    NEW.names_ingest_changed_by := NULL;
    NEW.names_ingest_changed_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER gh_integrations_switch_starts_off
  BEFORE INSERT ON public.gh_integrations
  FOR EACH ROW EXECUTE FUNCTION public.gh_integrations_switch_starts_off();

\ir ../migrations/098_gh_harvest_v3_credentials.sql

-- Two typical shapes before 103: Acme (v1 key + v3 pair + a partial switch, sync on) and an org with a v1 key only (sync off, empty switch).
INSERT INTO public.gh_integrations (organization_id, encrypted_api_key, v3_client_id, encrypted_v3_client_secret,
                                    v3_sub_user_id, v3_validated_at, harvest_api_version, sync_enabled, updated_at)
VALUES ('10000000-0000-0000-0000-00000000000a', '{"ciphertext":"k","iv":"i","version":1}', 'client-contoso',
        '{"ciphertext":"s","iv":"j","version":1}', NULL, '2026-10-05T00:00:00Z',
        '{"users":"v3","job_stages":"v3"}', true, '2026-10-01T00:00:00Z');
INSERT INTO public.gh_integrations (organization_id, encrypted_api_key, sync_enabled)
VALUES ('10000000-0000-0000-0000-00000000000b', '{"ciphertext":"k2","iv":"i2","version":1}', false);

CREATE TEMP TABLE before_103 AS SELECT * FROM public.gh_integrations;

\ir ../migrations/103_gh_v3_only_connection.sql
-- Rerunnable.
\ir ../migrations/103_gh_v3_only_connection.sql

-- ---- existing rows are untouched ---------------------------------------------------
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM before_103 b JOIN public.gh_integrations g USING (organization_id)
    WHERE g.encrypted_api_key IS DISTINCT FROM b.encrypted_api_key
       OR g.v3_client_id IS DISTINCT FROM b.v3_client_id
       OR g.encrypted_v3_client_secret IS DISTINCT FROM b.encrypted_v3_client_secret
       OR g.harvest_api_version IS DISTINCT FROM b.harvest_api_version
       OR g.sync_enabled IS DISTINCT FROM b.sync_enabled
       OR g.updated_at IS DISTINCT FROM b.updated_at
  ) THEN RAISE EXCEPTION 'migration changed an existing row'; END IF;
  IF (SELECT count(*) FROM public.gh_integrations WHERE has_harvest_v1_key) <> 2 THEN
    RAISE EXCEPTION 'has_harvest_v1_key must be true for both existing rows';
  END IF;
  IF (SELECT is_nullable FROM information_schema.columns WHERE table_name = 'gh_integrations' AND column_name = 'encrypted_api_key') <> 'YES' THEN
    RAISE EXCEPTION 'encrypted_api_key is still NOT NULL';
  END IF;
END $$;

-- ---- the service role can store a v3-only connection ------------------------------
SET LOCAL ROLE service_role;
INSERT INTO public.gh_integrations (organization_id, encrypted_api_key, v3_client_id, encrypted_v3_client_secret,
                                    v3_validated_at, harvest_api_version, sync_enabled, names_ingest_enabled)
VALUES ('10000000-0000-0000-0000-00000000000c', NULL, 'client-new', '{"ciphertext":"n","iv":"m","version":1}',
        now(), '{"users":"v3","jobs":"v3"}', true, true);
RESET ROLE;
DO $$ BEGIN
  IF (SELECT has_harvest_v1_key FROM public.gh_integrations WHERE organization_id = '10000000-0000-0000-0000-00000000000c') THEN
    RAISE EXCEPTION 'a v3-only row says it has a v1 key';
  END IF;
  -- The service role is exempt from the 086 trigger.
  IF NOT (SELECT names_ingest_enabled FROM public.gh_integrations WHERE organization_id = '10000000-0000-0000-0000-00000000000c') THEN
    RAISE EXCEPTION 'service role insert lost names_ingest_enabled';
  END IF;
END $$;

-- ---- every row keeps a usable credential --------------------------------------------
DO $$ BEGIN
  BEGIN
    INSERT INTO public.gh_integrations (organization_id) VALUES ('10000000-0000-0000-0000-00000000000d');
    RAISE EXCEPTION 'accepted a row with no credential';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.gh_integrations (organization_id, v3_client_id) VALUES ('10000000-0000-0000-0000-00000000000d', 'half');
    RAISE EXCEPTION 'accepted a client id without its secret';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.gh_integrations (organization_id, encrypted_v3_client_secret)
    VALUES ('10000000-0000-0000-0000-00000000000d', '{"ciphertext":"x","iv":"y","version":1}');
    RAISE EXCEPTION 'accepted a secret without its client id';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    -- A v1 key alongside half a pair is still refused.
    UPDATE public.gh_integrations SET encrypted_v3_client_secret = NULL
    WHERE organization_id = '10000000-0000-0000-0000-00000000000a';
    RAISE EXCEPTION 'accepted half a v3 pair next to a v1 key';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    -- The v1-only org cannot lose its only credential.
    UPDATE public.gh_integrations SET encrypted_api_key = NULL
    WHERE organization_id = '10000000-0000-0000-0000-00000000000b';
    RAISE EXCEPTION 'cleared the only credential of a v1-only row';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public.gh_integrations SET v3_client_id = NULL, encrypted_v3_client_secret = NULL
    WHERE organization_id = '10000000-0000-0000-0000-00000000000c';
    RAISE EXCEPTION 'cleared the only credential of a v3-only row';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public.gh_integrations SET has_harvest_v1_key = true;
    RAISE EXCEPTION 'wrote the generated column';
  EXCEPTION WHEN generated_always THEN NULL; END;
END $$;

-- Contoso's cutover (clearing the v1 key) is allowed because its v3 pair exists,
-- and the flag follows. Rolled back with the rest of the test.
SAVEPOINT cutover;
UPDATE public.gh_integrations SET encrypted_api_key = NULL WHERE organization_id = '10000000-0000-0000-0000-00000000000a';
DO $$ BEGIN
  IF (SELECT has_harvest_v1_key FROM public.gh_integrations WHERE organization_id = '10000000-0000-0000-0000-00000000000a') THEN
    RAISE EXCEPTION 'has_harvest_v1_key did not follow the cleared key';
  END IF;
END $$;
ROLLBACK TO SAVEPOINT cutover;

-- ---- members read the flag, never a secret, and insert nothing ----------------------
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.gh_integrations WHERE has_harvest_v1_key) <> 2 THEN
    RAISE EXCEPTION 'member cannot read has_harvest_v1_key';
  END IF;
  PERFORM v3_client_id, v3_validated_at FROM public.gh_integrations;
  BEGIN
    PERFORM encrypted_api_key FROM public.gh_integrations;
    RAISE EXCEPTION 'member read the v1 key';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM encrypted_v3_client_secret FROM public.gh_integrations;
    RAISE EXCEPTION 'member read the v3 secret';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.gh_integrations (organization_id, v3_client_id, encrypted_v3_client_secret)
    VALUES ('10000000-0000-0000-0000-00000000000e', 'mine', '{"ciphertext":"x","iv":"y","version":1}');
    RAISE EXCEPTION 'member inserted an integration';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

SET LOCAL ROLE anon;
DO $$ BEGIN
  BEGIN
    PERFORM has_harvest_v1_key FROM public.gh_integrations;
    RAISE EXCEPTION 'anon read gh_integrations';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- ---- the 086 trigger still forces names off for any other inserting role ------------
SET LOCAL ROLE gh_test_writer;
INSERT INTO public.gh_integrations (organization_id, v3_client_id, encrypted_v3_client_secret, names_ingest_enabled)
VALUES ('10000000-0000-0000-0000-00000000000f', 'other', '{"ciphertext":"x","iv":"y","version":1}', true);
RESET ROLE;
DO $$ BEGIN
  IF (SELECT names_ingest_enabled FROM public.gh_integrations WHERE organization_id = '10000000-0000-0000-0000-00000000000f') THEN
    RAISE EXCEPTION 'a non-service insert turned candidate names on';
  END IF;
END $$;

ROLLBACK;
