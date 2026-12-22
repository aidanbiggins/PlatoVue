-- 136: the Monday email's ledger, each member's on/off switch, and the two
-- hourly jobs (item 3, slices 4-5). DRY RUN FIRST: the builder writes drafts
-- and never sends; the send function stays off until DIGEST_EMAILS_ENABLED=1.
--
--   1. weekly_digests          one row per member, organization and week: the
--                              email's content (no candidate names or ids; the
--                              builder's PII gate refuses anything else),
--                              which actions it sent (for next week's streak),
--                              and where it stands: draft, sending, sent,
--                              skipped (with why) or failed. Server only.
--   2. weekly_digest_prefs     a member's own switch. No row means on (owner
--                              call 3: on by default for real-data
--                              organizations, off in every email and in
--                              Settings). Own rows only; a connected app's
--                              token cannot write (134's pattern).
--   3. weekly_digest_runs      the builder's lease, one per organization and
--                              week, so two runs never build the same
--                              organization at once. Server only. (Not in the
--                              shared contract the other slices code against;
--                              only api/weekly-digest-build.mjs uses it.)
--   4. admin_weekly_digest_drafts(org, week)
--                              super admins read a week's rows to review the
--                              dry run; every call writes an admin_audit row.
--   5. weekly_digest_build_post() / weekly_digest_send_post()
--                              pg_net posters on the vault secrets
--                              digest_build_url / digest_send_url with the
--                              shared gh_cron_secret header, scheduled hourly
--                              at :07 (build) and :37 (send). A secret that is
--                              not seeded makes a poster do nothing, quietly.
--   6. The builder may call adoption_excluded (133) for an organization's
--      staff / test / example-data rule (a grant only; its body is unchanged).
--
-- Seeding (operator, NOT in this file: deploy-specific URLs):
--   select vault.create_secret('https://<app origin>/api/weekly-digest-build', 'digest_build_url');
--   select vault.create_secret('https://<ref>.supabase.co/functions/v1/weekly-digest', 'digest_send_url');
--
-- Apply as one transaction (BEGIN/COMMIT around the file). Rerunnable. Not
-- applied automatically.

-- ── 1. The ledger ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.weekly_digests (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- The Monday of the week the email reports on (lastCompleteWeek, org dates).
  week_start date NOT NULL,
  content jsonb NOT NULL,
  sent_action_ids text[] NOT NULL DEFAULT '{}',
  status text NOT NULL CHECK (status IN ('draft', 'sending', 'sent', 'skipped', 'failed')),
  skip_reason text,
  resend_id text,
  error text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  sent_at timestamptz,
  PRIMARY KEY (organization_id, user_id, week_start)
);
COMMENT ON TABLE public.weekly_digests IS
  'The Monday email per member and week: content (no candidate names or ids), the action ids it sent, and its status. Server only (service role). Migration 136.';
CREATE INDEX IF NOT EXISTS weekly_digests_org_week_idx ON public.weekly_digests (organization_id, week_start);
CREATE INDEX IF NOT EXISTS weekly_digests_status_idx ON public.weekly_digests (status) WHERE status IN ('draft', 'sending');

-- Server only: RLS on, no client policies, no client grants.
ALTER TABLE public.weekly_digests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.weekly_digests FROM PUBLIC, anon, authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.weekly_digests TO service_role;
  END IF;
END $$;

-- ── 2. Each member's switch ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.weekly_digest_prefs (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz DEFAULT now(),
  PRIMARY KEY (user_id, organization_id)
);
COMMENT ON TABLE public.weekly_digest_prefs IS
  'A member''s Monday email switch per organization; no row means on. Own rows only; a connected app cannot write. Migration 136.';

ALTER TABLE public.weekly_digest_prefs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS weekly_digest_prefs_own_read ON public.weekly_digest_prefs;
CREATE POLICY weekly_digest_prefs_own_read ON public.weekly_digest_prefs
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND public.is_org_member(organization_id));

DROP POLICY IF EXISTS weekly_digest_prefs_own_insert ON public.weekly_digest_prefs;
CREATE POLICY weekly_digest_prefs_own_insert ON public.weekly_digest_prefs
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND public.is_org_member(organization_id));

DROP POLICY IF EXISTS weekly_digest_prefs_own_update ON public.weekly_digest_prefs;
CREATE POLICY weekly_digest_prefs_own_update ON public.weekly_digest_prefs
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND public.is_org_member(organization_id))
  WITH CHECK (user_id = (SELECT auth.uid()) AND public.is_org_member(organization_id));

-- A connected app cannot write (123/134's pattern).
DROP POLICY IF EXISTS weekly_digest_prefs_no_app_insert ON public.weekly_digest_prefs;
CREATE POLICY weekly_digest_prefs_no_app_insert ON public.weekly_digest_prefs
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.jwt_client_id() IS NULL);

DROP POLICY IF EXISTS weekly_digest_prefs_no_app_update ON public.weekly_digest_prefs;
CREATE POLICY weekly_digest_prefs_no_app_update ON public.weekly_digest_prefs
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.jwt_client_id() IS NULL)
  WITH CHECK (public.jwt_client_id() IS NULL);

-- Supabase grants new tables to anon and authenticated by default: take it
-- all back, then give members only what the policies above use. No delete.
REVOKE ALL ON public.weekly_digest_prefs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.weekly_digest_prefs TO authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT, UPDATE ON public.weekly_digest_prefs TO service_role;
  END IF;
END $$;

-- ── 3. The builder's lease ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.weekly_digest_runs (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  week_start date NOT NULL,
  lease_until timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  last_error text,
  PRIMARY KEY (organization_id, week_start)
);
ALTER TABLE public.weekly_digest_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.weekly_digest_runs FROM PUBLIC, anon, authenticated;

-- True when this caller now holds the organization's lease for the week
-- (ten minutes: the function's budget is 300 s); false while another run does.
CREATE OR REPLACE FUNCTION public.weekly_digest_claim(p_org uuid, p_week date)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claimed boolean;
BEGIN
  INSERT INTO public.weekly_digest_runs AS r (organization_id, week_start, lease_until, started_at, finished_at, last_error)
    VALUES (p_org, p_week, now() + interval '10 minutes', now(), NULL, NULL)
  ON CONFLICT (organization_id, week_start) DO UPDATE
    SET lease_until = EXCLUDED.lease_until, started_at = EXCLUDED.started_at, finished_at = NULL, last_error = NULL
    WHERE r.lease_until IS NULL OR r.lease_until < now()
  RETURNING true INTO v_claimed;
  RETURN coalesce(v_claimed, false);
END;
$$;
REVOKE ALL ON FUNCTION public.weekly_digest_claim(uuid, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.weekly_digest_finish(p_org uuid, p_week date, p_error text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.weekly_digest_runs
     SET lease_until = NULL, finished_at = now(), last_error = left(p_error, 300)
   WHERE organization_id = p_org AND week_start = p_week;
$$;
REVOKE ALL ON FUNCTION public.weekly_digest_finish(uuid, date, text) FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT, UPDATE ON public.weekly_digest_runs TO service_role;
    GRANT EXECUTE ON FUNCTION public.weekly_digest_claim(uuid, date) TO service_role;
    GRANT EXECUTE ON FUNCTION public.weekly_digest_finish(uuid, date, text) TO service_role;
  END IF;
END $$;

-- ── 4. Super admins review a week's drafts ──────────────────────────────────
DROP FUNCTION IF EXISTS public.admin_weekly_digest_drafts(uuid, date);
CREATE FUNCTION public.admin_weekly_digest_drafts(p_org uuid, p_week date)
RETURNS TABLE (
  user_id     uuid,
  status      text,
  skip_reason text,
  content     jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_rows integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Only super admins can read weekly digest drafts' USING ERRCODE = '42501';
  END IF;
  SELECT count(*)::integer INTO v_rows
    FROM public.weekly_digests d
   WHERE d.organization_id = p_org AND d.week_start = p_week;
  -- Ids and a count only: the audit never repeats the content.
  INSERT INTO public.admin_audit (user_id, action, details)
    VALUES (auth.uid(), 'view_weekly_digest_drafts',
            jsonb_build_object('organization_id', p_org, 'week_start', p_week, 'rows', v_rows));
  RETURN QUERY
    SELECT d.user_id, d.status, d.skip_reason, d.content
      FROM public.weekly_digests d
     WHERE d.organization_id = p_org AND d.week_start = p_week
     ORDER BY d.status, d.user_id;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_weekly_digest_drafts(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_weekly_digest_drafts(uuid, date) TO authenticated;

-- ── 5. The hourly posters ───────────────────────────────────────────────────
-- Quiet without their vault secrets (digest_send_url stays unseeded until the
-- send function ships, so a warning would log every hour); a failed post is
-- a warning and never an error for pg_cron.
CREATE OR REPLACE FUNCTION public.weekly_digest_build_post()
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
  SELECT s.decrypted_secret INTO v_url FROM vault.decrypted_secrets s WHERE s.name = 'digest_build_url';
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
  RAISE WARNING 'weekly_digest_build_post failed: %', sqlerrm;
END;
$$;
REVOKE ALL ON FUNCTION public.weekly_digest_build_post() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.weekly_digest_send_post()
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
  SELECT s.decrypted_secret INTO v_url FROM vault.decrypted_secrets s WHERE s.name = 'digest_send_url';
  IF v_secret IS NULL OR v_url IS NULL THEN
    RETURN;
  END IF;
  PERFORM net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-gh-cron-secret', v_secret),
    body := jsonb_build_object('scheduled', true),
    timeout_milliseconds := 60000
  );
EXCEPTION WHEN others THEN
  RAISE WARNING 'weekly_digest_send_post failed: %', sqlerrm;
END;
$$;
REVOKE ALL ON FUNCTION public.weekly_digest_send_post() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  PERFORM cron.unschedule('weekly-digest-build') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'weekly-digest-build');
  PERFORM cron.schedule('weekly-digest-build', '7 * * * *', $cron$select public.weekly_digest_build_post()$cron$);
  PERFORM cron.unschedule('weekly-digest-send') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'weekly-digest-send');
  PERFORM cron.schedule('weekly-digest-send', '37 * * * *', $cron$select public.weekly_digest_send_post()$cron$);
END;
$$;

-- ── 6. The builder reads 133's one exclusion rule ───────────────────────────
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role')
     AND to_regprocedure('public.adoption_excluded(uuid, uuid, jsonb)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.adoption_excluded(uuid, uuid, jsonb) TO service_role;
  END IF;
END $$;
