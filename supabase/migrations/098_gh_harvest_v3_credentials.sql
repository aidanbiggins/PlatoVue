-- 098: Harvest v3 (OAuth) credentials on gh_integrations.
--
-- Greenhouse turns off Harvest v1/v2 API keys after 2026-10-31. Harvest v3
-- authenticates with an OAuth client-credentials pair (client id + client
-- secret, optionally acting as one Greenhouse user via `sub`) minted at
-- https://auth.greenhouse.io/token. This migration only adds the columns that
-- hold that credential and the per-resource v1/v3 switch; nothing reads the
-- switch yet (resource adapters come later).
--
--   v3_client_id                OAuth client id. Not a secret on its own (the
--                               Dev Center keeps showing it); members may read
--                               it so Settings can show what is connected.
--   encrypted_v3_client_secret  OAuth client secret, encrypted exactly like
--                               encrypted_api_key: the AES-GCM vault blob
--                               { ciphertext, iv, version } (AI_VAULT_MASTER_KEY),
--                               written by greenhouse-validate-key. NEVER
--                               selectable from the client.
--   v3_sub_user_id              Optional numeric Greenhouse user id sent as
--                               `sub`. Null = the Integration Service User.
--   v3_validated_at             When greenhouse-validate-key last minted a
--                               token and read /v3/users with this credential.
--   harvest_api_version         Per-resource switch, e.g. {"users":"v3"}.
--                               A resource missing from the map stays on v1,
--                               so the default '{}' means "everything on v1".
--
-- encrypted_api_key (v1 key, NOT NULL since 029) is unchanged: v1 keeps
-- running until each resource is switched.
--
-- Access mirrors encrypted_api_key exactly:
--   * 043 replaced the table-wide SELECT with a column list, so a new column
--     has no client SELECT until granted. The secret gets no grant (and an
--     explicit column REVOKE as belt and braces); the non-secret status
--     columns are granted to members, as validated_at is.
--   * 080 narrowed client UPDATE to (req_number_source, field_mapping,
--     updated_at, updated_by) and 086 revoked client INSERT, so none of these
--     columns is client-writable. Only the service role (greenhouse-validate-key)
--     writes them.
--
-- Idempotent. Not applied automatically.

ALTER TABLE public.gh_integrations
  ADD COLUMN IF NOT EXISTS v3_client_id text,
  ADD COLUMN IF NOT EXISTS encrypted_v3_client_secret jsonb,
  ADD COLUMN IF NOT EXISTS v3_sub_user_id text,
  ADD COLUMN IF NOT EXISTS v3_validated_at timestamptz,
  ADD COLUMN IF NOT EXISTS harvest_api_version jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Each value in the switch is 'v1' or 'v3'.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'gh_integrations_harvest_api_version_check'
      AND conrelid = 'public.gh_integrations'::regclass
  ) THEN
    ALTER TABLE public.gh_integrations
      ADD CONSTRAINT gh_integrations_harvest_api_version_check CHECK (
        jsonb_typeof(harvest_api_version) = 'object'
        AND NOT jsonb_path_exists(harvest_api_version, '$.* ? (@.type() != "string" || (@ != "v1" && @ != "v3"))')
      );
  END IF;
END $$;

-- A sub user id, when present, is Greenhouse's numeric user id.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'gh_integrations_v3_sub_user_id_check'
      AND conrelid = 'public.gh_integrations'::regclass
  ) THEN
    ALTER TABLE public.gh_integrations
      ADD CONSTRAINT gh_integrations_v3_sub_user_id_check CHECK (
        v3_sub_user_id IS NULL OR v3_sub_user_id ~ '^[0-9]{1,20}$'
      );
  END IF;
END $$;

COMMENT ON COLUMN public.gh_integrations.v3_client_id IS
  'Harvest v3 OAuth client id (not secret). Written by greenhouse-validate-key.';
COMMENT ON COLUMN public.gh_integrations.encrypted_v3_client_secret IS
  'Harvest v3 OAuth client secret, vault blob { ciphertext, iv, version } (same encryption as encrypted_api_key). Service role only.';
COMMENT ON COLUMN public.gh_integrations.v3_sub_user_id IS
  'Optional numeric Greenhouse user id sent as sub when minting a v3 token. Null = Integration Service User.';
COMMENT ON COLUMN public.gh_integrations.v3_validated_at IS
  'Last successful v3 credential test (token minted, /v3/users read).';
COMMENT ON COLUMN public.gh_integrations.harvest_api_version IS
  'Per-resource Harvest API switch, values v1 or v3. Missing resource = v1; {} = all v1.';

-- Secrets are never selectable from the client (043 section 6).
REVOKE SELECT (encrypted_v3_client_secret) ON public.gh_integrations FROM anon, authenticated;
GRANT SELECT (v3_client_id, v3_sub_user_id, v3_validated_at, harvest_api_version)
  ON public.gh_integrations TO authenticated;

NOTIFY pgrst, 'reload schema';
