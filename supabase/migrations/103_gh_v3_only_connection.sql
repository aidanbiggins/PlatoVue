-- 103: a Greenhouse connection can be Harvest v3 (OAuth) only.
--
-- Greenhouse retired Harvest v1 keys for most customers, so a new org brings
-- only a v3 client id + secret. Until now encrypted_api_key (the v1 key) was
-- NOT NULL (029), so greenhouse-validate-key could store a v3 credential only
-- on a row a v1 key had already created, and a new customer could not connect.
--
-- Readers already handle a null v1 key:
--   * greenhouse-backfill: effectiveApiSwitch / credentialRefusal read every
--     resource from v3 when no v1 key loads.
--   * greenhouse-discover: prefers v3, reads the v1 key only without one.
--   * gh_scheduled_sync (041) reads organization_id + sync_enabled only.
--   * greenhouse-webhook reads encrypted_webhook_secret only.
--
-- Grants and RLS are unchanged: the service role (greenhouse-validate-key) is
-- still the only writer of credentials; 043/098 keep both secrets unreadable
-- by members, and 086 left authenticated no INSERT.
--
-- Idempotent. Not applied automatically.

ALTER TABLE public.gh_integrations ALTER COLUMN encrypted_api_key DROP NOT NULL;

DO $$
BEGIN
  -- Every row still holds a usable credential: the v1 key or the whole v3 pair.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'gh_integrations_has_credential'
      AND conrelid = 'public.gh_integrations'::regclass
  ) THEN
    ALTER TABLE public.gh_integrations ADD CONSTRAINT gh_integrations_has_credential CHECK (
      encrypted_api_key IS NOT NULL
      OR (v3_client_id IS NOT NULL AND encrypted_v3_client_secret IS NOT NULL)
    );
  END IF;
  -- A client id without its secret (or the reverse) cannot mint a token.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'gh_integrations_v3_pair_check'
      AND conrelid = 'public.gh_integrations'::regclass
  ) THEN
    ALTER TABLE public.gh_integrations ADD CONSTRAINT gh_integrations_v3_pair_check CHECK (
      (v3_client_id IS NULL) = (encrypted_v3_client_secret IS NULL)
    );
  END IF;
END $$;

-- Lets Settings show the legacy v1 section only to orgs that hold a key,
-- without exposing the ciphertext.
ALTER TABLE public.gh_integrations
  ADD COLUMN IF NOT EXISTS has_harvest_v1_key boolean
  GENERATED ALWAYS AS (encrypted_api_key IS NOT NULL) STORED;
GRANT SELECT (has_harvest_v1_key) ON public.gh_integrations TO authenticated;

COMMENT ON COLUMN public.gh_integrations.encrypted_api_key IS
  'Harvest v1 API key, vault blob { ciphertext, iv, version }. Null when the org connected with Harvest v3 only (103). Service role only.';
COMMENT ON COLUMN public.gh_integrations.has_harvest_v1_key IS
  'True when a Harvest v1 key is stored. Readable by members; the key itself is not.';

NOTIFY pgrst, 'reload schema';
