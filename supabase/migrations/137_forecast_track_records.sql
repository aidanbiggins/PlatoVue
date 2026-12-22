-- 137: how past Open Req fill odds turned out, one row per organization.
--
-- api/forecast-track-build.mjs (Vercel) replays past days once a week and
-- stores the result: per past role, the odds given, the colour shown and
-- whether the people there that day filled it. Requisition ids only: no
-- candidate or person id, name or title. A page load is too short for the
-- replay.
--
--   1. forecast_track_records       the payload members read, and the
--                                   builder's own lease columns, which no
--                                   client role can select
--   2. forecast_track_next_org()    leases the next organization due (server only)
--   3. forecast_track_finish()      stores the payload or the error (server only)
--   4. forecast_track_build_post()  pg_net poster on the vault secret
--                                   forecast_track_url, scheduled hourly at :22;
--                                   quiet until that secret is seeded
--
-- Needs 133 (adoption_excluded). Idempotent. Not applied automatically. After
-- the function is deployed, seed (operator):
--   select vault.create_secret('https://<app origin>/api/forecast-track-build', 'forecast_track_url');

-- ── 1. The record ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.forecast_track_records (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  payload jsonb,
  computed_at timestamptz,
  attempted_at timestamptz,
  lease_until timestamptz,
  last_error text
);
COMMENT ON TABLE public.forecast_track_records IS
  'How past Open Req fill odds turned out, by requisition id. No candidate or person ids. Written by api/forecast-track-build.mjs. 137.';

ALTER TABLE public.forecast_track_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.forecast_track_records FROM PUBLIC, anon, authenticated;
GRANT SELECT (organization_id, payload, computed_at) ON public.forecast_track_records TO authenticated;
DROP POLICY IF EXISTS forecast_track_records_select ON public.forecast_track_records;
CREATE POLICY forecast_track_records_select ON public.forecast_track_records
  FOR SELECT TO authenticated
  USING (public.jwt_client_id() IS NULL AND (public.is_org_member(organization_id) OR public.is_super_admin()));

-- ── 2. The next organization due ────────────────────────────────────────────
-- Due: never built, built more than 7 days ago, or failed more than a day ago.
-- Left out: deleted, example data, staff and test organizations, and those
-- with no roles (one that had a record and was cleared is rebuilt, to empty).
CREATE OR REPLACE FUNCTION public.forecast_track_next_org(p_org uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
BEGIN
  -- One picker at a time, so two calls never lease the same organization.
  PERFORM pg_advisory_xact_lock(hashtext('forecast_track_next_org'));
  SELECT o.id INTO v_org
    FROM public.organizations o
    LEFT JOIN public.forecast_track_records r ON r.organization_id = o.id
   WHERE o.deleted_at IS NULL
     AND (p_org IS NULL OR o.id = p_org)
     AND (r.lease_until IS NULL OR r.lease_until < now())
     AND (p_org IS NOT NULL
          OR r.attempted_at IS NULL
          OR (r.last_error IS NULL AND r.attempted_at < now() - interval '7 days')
          OR (r.last_error IS NOT NULL AND r.attempted_at < now() - interval '1 day'))
     AND NOT public.adoption_excluded(o.id, NULL, NULL)
     AND (r.payload IS NOT NULL OR EXISTS (SELECT 1 FROM public.requisitions q WHERE q.organization_id = o.id))
   ORDER BY r.attempted_at ASC NULLS FIRST, o.id
   LIMIT 1;
  IF v_org IS NULL THEN RETURN NULL; END IF;
  -- Marked failed until it finishes, so a run that dies waits a day, not an hour.
  INSERT INTO public.forecast_track_records AS t (organization_id, attempted_at, lease_until, last_error)
    VALUES (v_org, now(), now() + interval '10 minutes', 'unfinished')
  ON CONFLICT (organization_id) DO UPDATE
    SET attempted_at = EXCLUDED.attempted_at, lease_until = EXCLUDED.lease_until, last_error = EXCLUDED.last_error;
  RETURN v_org;
END;
$$;
REVOKE ALL ON FUNCTION public.forecast_track_next_org(uuid) FROM PUBLIC, anon, authenticated;

-- ── 3. The result ───────────────────────────────────────────────────────────
-- A failure keeps the last good payload.
CREATE OR REPLACE FUNCTION public.forecast_track_finish(p_org uuid, p_payload jsonb, p_error text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.forecast_track_records
     SET lease_until = NULL,
         last_error = left(p_error, 300),
         payload = CASE WHEN p_error IS NULL THEN p_payload ELSE payload END,
         computed_at = CASE WHEN p_error IS NULL THEN now() ELSE computed_at END
   WHERE organization_id = p_org;
$$;
REVOKE ALL ON FUNCTION public.forecast_track_finish(uuid, jsonb, text) FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT, UPDATE ON public.forecast_track_records TO service_role;
    GRANT EXECUTE ON FUNCTION public.forecast_track_next_org(uuid) TO service_role;
    GRANT EXECUTE ON FUNCTION public.forecast_track_finish(uuid, jsonb, text) TO service_role;
  END IF;
END $$;

-- ── 4. The hourly poster ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.forecast_track_build_post()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_secret text;
  v_url text;
BEGIN
  SELECT s.decrypted_secret INTO v_secret FROM vault.decrypted_secrets s WHERE s.name = 'gh_cron_secret';
  SELECT s.decrypted_secret INTO v_url FROM vault.decrypted_secrets s WHERE s.name = 'forecast_track_url';
  IF v_secret IS NULL OR v_url IS NULL THEN
    RETURN;
  END IF;
  PERFORM net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-gh-cron-secret', v_secret),
    body := jsonb_build_object('scheduled', true),
    timeout_milliseconds := 300000  -- the builder budgets 300 s
  );
EXCEPTION WHEN others THEN
  RAISE WARNING 'forecast_track_build_post failed: %', sqlerrm;
END;
$$;
REVOKE ALL ON FUNCTION public.forecast_track_build_post() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  PERFORM cron.unschedule('forecast-track-build') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'forecast-track-build');
  PERFORM cron.schedule('forecast-track-build', '22 * * * *', $cron$select public.forecast_track_build_post()$cron$);
END;
$$;
