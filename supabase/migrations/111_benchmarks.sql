-- 111: cross-company benchmarks (docs/benchmarks-plan-2026-10-08.md).
--
-- A nightly job computes, for each live organization, a few recruiting
-- metrics with the app's own code and stores only aggregates: one row per
-- organization, metric and period, with the sample size behind it. No
-- candidate ids, names or requisition titles. The value is NULL, never 0,
-- when the sample is too small. Super admins read every row; an organization
-- reads its own. The cross-company answer comes through one function that
-- applies the anonymity floor server-side (owner decision D1: at least 5
-- contributing organizations, none more than half the sample), over
-- organizations that opted in (D2: opt-in, default off). The internal
-- comparison (super admins) is unaffected by opt-in and is audited.
--
-- Idempotent. Not applied automatically. After applying, seed the vault
-- secret the scheduler needs (operator):
--   select vault.create_secret('https://<ref>.supabase.co/functions/v1/benchmark-snapshot', 'benchmark_snapshot_url');
-- It reuses gh_cron_secret (041) as the shared cron secret.

-- 1. Opt-in per organization ------------------------------------------------
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS benchmarks_opt_in boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.organizations.benchmarks_opt_in IS
  'Contributes to the anonymous cross-customer benchmark aggregate (111). Default off; an org admin sets it.';

-- 2. The snapshots ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.benchmark_snapshots (
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  metric_key      text NOT NULL CHECK (metric_key IN ('ttf_days', 'offer_accept_rate', 'days_to_first_screen', 'scorecard_latency_hours')),
  period          text NOT NULL CHECK (period IN ('trailing_90d', 'trailing_365d')),
  value           numeric,
  sample_size     integer NOT NULL CHECK (sample_size >= 0),
  computed_at     timestamptz NOT NULL DEFAULT now(),
  computed_on     date NOT NULL DEFAULT (now() AT TIME ZONE 'utc')::date,
  PRIMARY KEY (organization_id, metric_key, period, computed_on)
);
COMMENT ON TABLE public.benchmark_snapshots IS
  'Aggregates only: one row per organization, metric, period and day. value NULL = not enough data; sample_size always set. 111.';
CREATE INDEX IF NOT EXISTS benchmark_snapshots_latest_idx ON public.benchmark_snapshots (metric_key, period, computed_on DESC);

ALTER TABLE public.benchmark_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.benchmark_snapshots FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.benchmark_snapshots TO authenticated;
DROP POLICY IF EXISTS benchmark_snapshots_select ON public.benchmark_snapshots;
CREATE POLICY benchmark_snapshots_select ON public.benchmark_snapshots
  FOR SELECT TO authenticated
  USING (public.is_super_admin() OR organization_id IN (SELECT public.user_org_ids()));
-- No insert/update/delete for the API roles: only the job (service role) writes.

-- 3. The audit: who looked across companies, who opted in or out -------------
CREATE TABLE IF NOT EXISTS public.benchmark_audit (
  id              bigserial PRIMARY KEY,
  user_id         uuid NOT NULL,
  organization_id uuid,
  action          text NOT NULL CHECK (action IN ('view_internal', 'opt_in', 'opt_out')),
  details         jsonb,
  at              timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.benchmark_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.benchmark_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.benchmark_audit TO authenticated;
DROP POLICY IF EXISTS benchmark_audit_select ON public.benchmark_audit;
CREATE POLICY benchmark_audit_select ON public.benchmark_audit
  FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (organization_id IS NOT NULL AND public.is_org_admin(organization_id)));

CREATE OR REPLACE FUNCTION public.set_benchmarks_opt_in(p_org uuid, p_enabled boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.is_org_admin(p_org) THEN
    RAISE EXCEPTION 'Only organization admins can change benchmark sharing' USING ERRCODE = '42501';
  END IF;
  IF p_enabled IS NULL THEN RAISE EXCEPTION 'Enabled flag required' USING ERRCODE = '22023'; END IF;
  UPDATE public.organizations SET benchmarks_opt_in = p_enabled WHERE id = p_org AND benchmarks_opt_in IS DISTINCT FROM p_enabled;
  IF FOUND THEN
    INSERT INTO public.benchmark_audit (user_id, organization_id, action)
      VALUES ((SELECT auth.uid()), p_org, CASE WHEN p_enabled THEN 'opt_in' ELSE 'opt_out' END);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.set_benchmarks_opt_in(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_benchmarks_opt_in(uuid, boolean) TO authenticated;

-- 4. The cross-company answer, with the floor applied here ------------------
-- The latest row per organization for the metric and period, from live,
-- opted-in organizations with a value. Below the floor, nothing but the
-- reason. Any signed-in member may ask; the answer never names an organization.
CREATE OR REPLACE FUNCTION public.benchmark_cohort(p_metric text, p_period text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_n integer; v_total numeric; v_max numeric; v_median numeric; v_p25 numeric; v_p75 numeric; v_as_of timestamptz;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501'; END IF;
  WITH latest AS (
    SELECT DISTINCT ON (s.organization_id) s.organization_id, s.value, s.sample_size, s.computed_at
      FROM public.benchmark_snapshots s
      JOIN public.organizations o ON o.id = s.organization_id
     WHERE s.metric_key = p_metric AND s.period = p_period AND s.value IS NOT NULL AND s.sample_size > 0
       AND o.deleted_at IS NULL AND o.benchmarks_opt_in
     ORDER BY s.organization_id, s.computed_on DESC
  )
  SELECT count(*), coalesce(sum(sample_size), 0), coalesce(max(sample_size), 0),
         percentile_cont(0.5) WITHIN GROUP (ORDER BY value), percentile_cont(0.25) WITHIN GROUP (ORDER BY value),
         percentile_cont(0.75) WITHIN GROUP (ORDER BY value), max(computed_at)
    INTO v_n, v_total, v_max, v_median, v_p25, v_p75, v_as_of
    FROM latest;
  IF v_n < 5 THEN
    RETURN jsonb_build_object('metric_key', p_metric, 'period', p_period, 'organizations', v_n, 'median', NULL, 'p25', NULL, 'p75', NULL,
      'suppressed', true, 'reason', 'too_few_organizations', 'as_of', NULL);
  END IF;
  IF v_total > 0 AND v_max / v_total > 0.5 THEN
    RETURN jsonb_build_object('metric_key', p_metric, 'period', p_period, 'organizations', v_n, 'median', NULL, 'p25', NULL, 'p75', NULL,
      'suppressed', true, 'reason', 'one_organization_dominates', 'as_of', NULL);
  END IF;
  RETURN jsonb_build_object('metric_key', p_metric, 'period', p_period, 'organizations', v_n, 'median', v_median, 'p25', v_p25, 'p75', v_p75,
    'suppressed', false, 'reason', NULL, 'as_of', v_as_of);
END;
$$;
REVOKE ALL ON FUNCTION public.benchmark_cohort(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.benchmark_cohort(text, text) TO authenticated;

-- 5. The internal comparison: super admins only, every view audited ----------
-- The latest row per organization, metric and period, with the organization's
-- name, over live organizations (opt-in does not apply here: D2). The audit
-- row names the organizations shown.
CREATE OR REPLACE FUNCTION public.benchmark_internal_rows()
RETURNS TABLE (organization_id uuid, organization_name text, metric_key text, period text, value numeric, sample_size integer, computed_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Only super admins can compare organizations' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.benchmark_audit (user_id, action, details)
    SELECT (SELECT auth.uid()), 'view_internal', jsonb_build_object('organization_ids', coalesce(jsonb_agg(DISTINCT s.organization_id), '[]'::jsonb))
      FROM public.benchmark_snapshots s JOIN public.organizations o ON o.id = s.organization_id WHERE o.deleted_at IS NULL;
  RETURN QUERY
    SELECT DISTINCT ON (s.organization_id, s.metric_key, s.period)
           s.organization_id, o.name, s.metric_key, s.period, s.value, s.sample_size, s.computed_at
      FROM public.benchmark_snapshots s
      JOIN public.organizations o ON o.id = s.organization_id
     WHERE o.deleted_at IS NULL
     ORDER BY s.organization_id, s.metric_key, s.period, s.computed_on DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.benchmark_internal_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.benchmark_internal_rows() TO authenticated;

-- 6. The job's bookkeeping: one organization per invocation, under a lease ---
CREATE TABLE IF NOT EXISTS public.benchmark_runs (
  organization_id  uuid PRIMARY KEY REFERENCES public.organizations (id) ON DELETE CASCADE,
  lease_until      timestamptz,
  last_started_at  timestamptz,
  last_finished_at timestamptz,
  last_error       text
);
ALTER TABLE public.benchmark_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.benchmark_runs FROM PUBLIC, anon, authenticated;
-- Service role only.

-- The live organization that has waited longest, leased for 30 minutes.
CREATE OR REPLACE FUNCTION public.benchmark_next_org()
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_org uuid;
BEGIN
  INSERT INTO public.benchmark_runs (organization_id)
    SELECT id FROM public.organizations WHERE deleted_at IS NULL
    ON CONFLICT DO NOTHING;
  SELECT r.organization_id INTO v_org
    FROM public.benchmark_runs r JOIN public.organizations o ON o.id = r.organization_id
   WHERE o.deleted_at IS NULL AND (r.lease_until IS NULL OR r.lease_until < now())
   ORDER BY r.last_finished_at NULLS FIRST, r.organization_id
   LIMIT 1
   FOR UPDATE OF r SKIP LOCKED;
  IF v_org IS NULL THEN RETURN NULL; END IF;
  UPDATE public.benchmark_runs SET lease_until = now() + interval '30 minutes', last_started_at = now(), last_error = NULL
   WHERE organization_id = v_org;
  RETURN v_org;
END;
$$;
REVOKE ALL ON FUNCTION public.benchmark_next_org() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.benchmark_next_org() TO service_role;

CREATE OR REPLACE FUNCTION public.benchmark_finish(p_org uuid, p_error text DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.benchmark_runs SET lease_until = NULL, last_finished_at = now(), last_error = p_error WHERE organization_id = p_org;
$$;
REVOKE ALL ON FUNCTION public.benchmark_finish(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.benchmark_finish(uuid, text) TO service_role;

-- 7. The schedule: one organization per tick, 02:10–03:30 UTC, clear of the
-- 03:40 and 03:50 jobs. The function is told nothing but 'scheduled'.
CREATE OR REPLACE FUNCTION public.benchmark_scheduled_snapshot()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE secret text; url text;
BEGIN
  SELECT decrypted_secret INTO secret FROM vault.decrypted_secrets WHERE name = 'gh_cron_secret';
  SELECT decrypted_secret INTO url FROM vault.decrypted_secrets WHERE name = 'benchmark_snapshot_url';
  IF secret IS NULL OR url IS NULL THEN
    RAISE WARNING 'benchmark_scheduled_snapshot: vault secrets gh_cron_secret / benchmark_snapshot_url not seeded';
    RETURN;
  END IF;
  PERFORM net.http_post(
    url := url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-gh-cron-secret', secret),
    body := jsonb_build_object('scheduled', true),
    timeout_milliseconds := 300000  -- the function budgets 280 s for one organization
  );
END;
$$;
REVOKE ALL ON FUNCTION public.benchmark_scheduled_snapshot() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname IN ('benchmark-snapshot-2', 'benchmark-snapshot-3');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
SELECT cron.schedule('benchmark-snapshot-2', '10-50/10 2 * * *', 'select public.benchmark_scheduled_snapshot()');
SELECT cron.schedule('benchmark-snapshot-3', '0-30/10 3 * * *', 'select public.benchmark_scheduled_snapshot()');

NOTIFY pgrst, 'reload schema';
