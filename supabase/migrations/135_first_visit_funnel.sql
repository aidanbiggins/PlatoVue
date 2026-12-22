-- 135: the first-visit funnel, one row per new organization.
--
-- admin_first_visit_funnel() returns one row for each organization created in
-- the last 90 days, with what its people did on their first visits: the
-- first-run screen, example data loaded or failed (and why, as a fixed code),
-- Greenhouse connected and its first sync ready, a CSV import, the first-visit
-- roles panel shown and opened, and whether anyone came back on a later
-- calendar day within 7 days. Counts, never rates: there are few new
-- organizations. Only a super admin may call it, and every call writes an
-- admin_audit row, as 115's Organizations overview does.
--
-- Each row also carries the events it counted (id, type, time and the
-- properties that are fixed codes), so every number on the page opens exactly
-- the rows behind it. Free text in event_properties never leaves this function:
-- any member can write those properties, so only listed keys whose values are
-- a boolean, a number or a short code are passed on.
--
-- What is left out:
--   * test organizations ('first-run-check-' prefix) and organizations a super
--     admin created (first_visit_org_excluded below). 133's adoption_excluded
--     also leaves out organizations that hold example data, but loading
--     example data is exactly a first-visit success, so this readout cannot use
--     it. The narrow helper repeats only its two organization rules; 133's
--     meaning is unchanged.
--   * events a super admin recorded (staff opening a new organization is not
--     its people coming back).
--
-- "Came back": a session_started on a later calendar day than the day the
-- organization was created, at most 7 days later, both days read in the
-- organization's timezone (organization_settings.config.timezone; UTC when
-- unset or not a known zone). The number is days, so its rows are the first
-- session of each such day, each carrying that local day (local_day).
--
-- first_run_shown counts only for organizations with no Greenhouse
-- connection: a Greenhouse organization can show the first-run screen for a
-- moment before its connection check answers, so its count is null.
--
-- Apply as one transaction (BEGIN/COMMIT around the file). Rerunnable.

-- ── 1. Which organizations the readout leaves out ─────────────────────────
CREATE OR REPLACE FUNCTION public.first_visit_org_excluded(p_org uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.organizations o
     WHERE o.id = p_org
       AND (
         left(lower(o.name), 16) = 'first-run-check-'
         OR EXISTS (SELECT 1 FROM public.super_admins s WHERE s.user_id = o.created_by)
       )
  );
$$;
REVOKE ALL ON FUNCTION public.first_visit_org_excluded(uuid) FROM PUBLIC, anon, authenticated;

-- ── 2. The readout ─────────────────────────────────────────────────────────
-- Every table is aliased and every column qualified; use_column settles any
-- name the return columns share with a table column.
DROP FUNCTION IF EXISTS public.admin_first_visit_funnel();
CREATE FUNCTION public.admin_first_visit_funnel()
RETURNS TABLE (
  organization_id        uuid,
  name                   text,
  created_at             timestamptz,
  deleted_at             timestamptz,
  timezone               text,
  has_greenhouse         boolean,
  creator_email_confirmed boolean,
  first_run_shown        integer,
  sample_data_loaded     integer,
  sample_data_failed     integer,
  sample_data_failed_classes text[],
  gh_connect_succeeded   integer,
  gh_first_sync_ready    integer,
  gh_first_sync_minutes  integer,
  csv_import_succeeded   integer,
  first_value_shown      integer,
  first_value_opened     integer,
  return_days            integer,
  events                 jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Only super admins can read the first-visit funnel' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.admin_audit (user_id, action, details)
    VALUES (auth.uid(), 'view_first_visit_funnel',
            jsonb_build_object('organizations',
              (SELECT count(*) FROM public.organizations o WHERE o.created_at > now() - interval '90 days')));
  RETURN QUERY
    WITH orgs AS (
      SELECT o.id AS org_id, o.name AS org_name, o.created_at AS org_created, o.deleted_at AS org_deleted,
             o.created_by AS org_creator,
             coalesce(tz.name, 'UTC') AS org_tz,
             EXISTS (SELECT 1 FROM public.gh_integrations gi WHERE gi.organization_id = o.id) AS org_gh
        FROM public.organizations o
        LEFT JOIN public.organization_settings os ON os.organization_id = o.id
        LEFT JOIN pg_catalog.pg_timezone_names tz ON tz.name = nullif(os.config ->> 'timezone', '')
       WHERE o.created_at > now() - interval '90 days'
         AND NOT public.first_visit_org_excluded(o.id)
    ),
    evs AS (
      SELECT pa.id AS ev_id, pa.organization_id AS ev_org, pa.event_type AS ev_type, pa.created_at AS ev_at,
             coalesce(pa.event_properties, '{}'::jsonb) AS ev_props,
             orgs.org_tz AS ev_tz, orgs.org_created AS ev_org_created
        FROM public.product_analytics pa
        JOIN orgs ON orgs.org_id = pa.organization_id
       WHERE pa.event_type IN ('first_run_shown', 'sample_data_loaded', 'sample_data_failed', 'gh_connect_succeeded',
                               'gh_first_sync_ready', 'csv_import_succeeded', 'first_value_shown', 'first_value_opened',
                               'session_started')
         AND pa.created_at IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.super_admins s WHERE s.user_id = pa.user_id)
    ),
    -- The events the row counts: every funnel event, a first_run_shown only
    -- without Greenhouse, and for a return the first session_started of each
    -- later local day within 7 (the number is days, so its rows are one per day).
    counted AS (
      SELECT r.ev_id, r.ev_org, r.ev_type, r.ev_at, r.ev_props, r.ev_local_day
        FROM (
          SELECT e.*,
                 CASE WHEN e.ev_type = 'session_started' THEN (e.ev_at AT TIME ZONE e.ev_tz)::date END AS ev_local_day,
                 row_number() OVER (
                   PARTITION BY e.ev_org, e.ev_type,
                                CASE WHEN e.ev_type = 'session_started' THEN (e.ev_at AT TIME ZONE e.ev_tz)::date END
                   ORDER BY e.ev_at, e.ev_id) AS ev_rank
            FROM evs e
            JOIN orgs ON orgs.org_id = e.ev_org
           WHERE (e.ev_type <> 'first_run_shown' OR NOT orgs.org_gh)
             AND (e.ev_type <> 'session_started'
                  OR (e.ev_at AT TIME ZONE e.ev_tz)::date
                       BETWEEN (e.ev_org_created AT TIME ZONE e.ev_tz)::date + 1
                           AND (e.ev_org_created AT TIME ZONE e.ev_tz)::date + 7)
        ) r
       WHERE r.ev_type <> 'session_started' OR r.ev_rank = 1
    ),
    -- Only fixed codes go to the browser: listed keys, a boolean, a number,
    -- or a short lowercase code; error_class only from its known set.
    coded AS (
      SELECT c.ev_id, c.ev_org, c.ev_type, c.ev_at, c.ev_local_day,
             CASE WHEN c.ev_type = 'sample_data_failed' THEN
               CASE WHEN c.ev_props ->> 'error_class' IN ('permission', 'ats_check', 'already_has_data', 'org_changed',
                                                          'persist', 'worker', 'pii_prompt', 'exception')
                    THEN c.ev_props ->> 'error_class' ELSE 'other' END
             END AS ev_error_class,
             coalesce((
               SELECT jsonb_object_agg(p.key, p.value)
                 FROM jsonb_each(CASE WHEN jsonb_typeof(c.ev_props) = 'object' THEN c.ev_props ELSE '{}'::jsonb END) p
                WHERE p.key IN ('demo', 'role', 'greenhouse_offered', 'credential', 'file_count', 'viewport',
                                'source', 'flagged_count', 'kind', 'minutes_since_connect', 'example')
                  AND (jsonb_typeof(p.value) IN ('boolean', 'number')
                       OR (jsonb_typeof(p.value) = 'string' AND (p.value #>> '{}') ~ '^[a-z0-9_]{1,32}$'))
             ), '{}'::jsonb) AS ev_codes
        FROM counted c
    ),
    per_org AS (
      SELECT k.ev_org,
             count(*) FILTER (WHERE k.ev_type = 'first_run_shown')::integer AS n_first_run,
             count(*) FILTER (WHERE k.ev_type = 'sample_data_loaded')::integer AS n_loaded,
             count(*) FILTER (WHERE k.ev_type = 'sample_data_failed')::integer AS n_failed,
             array_agg(DISTINCT k.ev_error_class ORDER BY k.ev_error_class) FILTER (WHERE k.ev_error_class IS NOT NULL) AS failed_classes,
             count(*) FILTER (WHERE k.ev_type = 'gh_connect_succeeded')::integer AS n_gh_connect,
             count(*) FILTER (WHERE k.ev_type = 'gh_first_sync_ready')::integer AS n_gh_ready,
             min(k.ev_at) FILTER (WHERE k.ev_type = 'gh_connect_succeeded') AS first_gh_connect,
             min(k.ev_at) FILTER (WHERE k.ev_type = 'gh_first_sync_ready') AS first_gh_ready,
             count(*) FILTER (WHERE k.ev_type = 'csv_import_succeeded')::integer AS n_csv,
             count(*) FILTER (WHERE k.ev_type = 'first_value_shown')::integer AS n_value_shown,
             count(*) FILTER (WHERE k.ev_type = 'first_value_opened')::integer AS n_value_opened,
             count(DISTINCT k.ev_local_day)::integer AS n_return_days,
             jsonb_agg(
               jsonb_build_object('id', k.ev_id, 'type', k.ev_type, 'at', k.ev_at, 'codes',
                                  CASE WHEN k.ev_error_class IS NOT NULL
                                         THEN k.ev_codes || jsonb_build_object('error_class', k.ev_error_class)
                                       WHEN k.ev_local_day IS NOT NULL
                                         THEN k.ev_codes || jsonb_build_object('local_day', to_char(k.ev_local_day, 'YYYY-MM-DD'))
                                       ELSE k.ev_codes END)
               ORDER BY k.ev_at, k.ev_id) AS ev_list
        FROM coded k
       GROUP BY k.ev_org
    )
    SELECT orgs.org_id,
           orgs.org_name,
           orgs.org_created,
           orgs.org_deleted,
           orgs.org_tz,
           orgs.org_gh,
           CASE WHEN orgs.org_creator IS NULL THEN NULL
                ELSE (SELECT u.email_confirmed_at IS NOT NULL FROM auth.users u WHERE u.id = orgs.org_creator) END,
           CASE WHEN orgs.org_gh THEN NULL ELSE coalesce(po.n_first_run, 0) END,
           coalesce(po.n_loaded, 0),
           coalesce(po.n_failed, 0),
           coalesce(po.failed_classes, ARRAY[]::text[]),
           coalesce(po.n_gh_connect, 0),
           coalesce(po.n_gh_ready, 0),
           -- Whole minutes from the first connect to the first sync ready; null
           -- when either is missing or they are out of order.
           CASE WHEN po.first_gh_connect IS NOT NULL AND po.first_gh_ready >= po.first_gh_connect
                THEN floor(extract(epoch FROM po.first_gh_ready - po.first_gh_connect) / 60)::integer END,
           coalesce(po.n_csv, 0),
           coalesce(po.n_value_shown, 0),
           coalesce(po.n_value_opened, 0),
           coalesce(po.n_return_days, 0),
           coalesce(po.ev_list, '[]'::jsonb)
      FROM orgs
      LEFT JOIN per_org po ON po.ev_org = orgs.org_id
     ORDER BY orgs.org_created DESC, orgs.org_id;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_first_visit_funnel() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_first_visit_funnel() TO authenticated;


-- 135 (part): "Your Greenhouse data is in PlatoVue" (owner call 7, 2026-12-21).
-- A third onboarding email, kind 'gh_ready': once per workspace, to the admin
-- who connected Greenhouse (gh_integrations.created_by), when the first sync
-- has the jobs and applications in. The onboarding-emails function decides
-- and sends (compose.ts ghReadyDecision), behind the same switch, dry run and
-- ledger claim as the other two.
--
--   1. The ledger (126) and the wording table (127) accept the new kind.
--   2. Its wording, editable on the Organizations page like the others.
--   3. The save RPC (127) accepts the new kind; nothing else about it changes.
--   4. Workspaces whose first sync had already finished when this is applied
--      are marked done, unsent, so the email only ever follows a first sync
--      that finishes after it ships.
--   5. A sweep every 10 minutes, posted only while a connection made in the
--      last 7 days has no gh_ready row.
--
-- Same plumbing as 126: onboarding_emails_post (pg_net, errors swallowed,
-- vault secrets gh_cron_secret / onboarding_emails_url). Rerunnable. Apply as
-- one transaction (BEGIN/COMMIT around the file). Not applied automatically.

-- >>> gh_ready email: begin
-- 1. The kind is allowed --------------------------------------------------------
DO $$
DECLARE
  v_name text;
BEGIN
  FOR v_name IN
    SELECT c.conname FROM pg_constraint c
     WHERE c.conrelid = 'public.onboarding_emails'::regclass AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) LIKE '%kind%'
  LOOP
    EXECUTE format('ALTER TABLE public.onboarding_emails DROP CONSTRAINT %I', v_name);
  END LOOP;
  FOR v_name IN
    SELECT c.conname FROM pg_constraint c
     WHERE c.conrelid = 'public.onboarding_email_templates'::regclass AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) LIKE '%kind%'
  LOOP
    EXECUTE format('ALTER TABLE public.onboarding_email_templates DROP CONSTRAINT %I', v_name);
  END LOOP;
END;
$$;
ALTER TABLE public.onboarding_emails
  ADD CONSTRAINT onboarding_emails_kind_check CHECK (kind IN ('welcome', 'nudge', 'gh_ready'));
ALTER TABLE public.onboarding_email_templates
  ADD CONSTRAINT onboarding_email_templates_kind_check CHECK (kind IN ('welcome', 'nudge', 'gh_ready'));

-- 2. Its wording, as compose.ts's built-in fallback says it ----------------------
INSERT INTO public.onboarding_email_templates (kind, subject, body, button_label, footer) VALUES
('gh_ready',
 'Your Greenhouse data is in PlatoVue',
 $t$Your workspace "{workspace}" finished its first Greenhouse sync. Your roles and candidates are ready to look at.

From now on it syncs every 10 minutes.$t$,
 'Open PlatoVue',
 'You are getting this because you connected Greenhouse to PlatoVue.')
ON CONFLICT (kind) DO NOTHING;

-- 3. Saving accepts the new kind (127's function, one line changed) ------------
CREATE OR REPLACE FUNCTION public.admin_save_onboarding_email_template(
  p_kind         text,
  p_subject      text,
  p_body         text,
  p_button_label text,
  p_footer       text,
  p_reply_to     text
)
RETURNS public.onboarding_email_templates
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_subject text := btrim(coalesce(p_subject, ''), E' \t\r\n');
  v_body    text := btrim(coalesce(p_body, ''), E' \t\r\n');
  v_button  text := btrim(coalesce(p_button_label, ''), E' \t\r\n');
  v_footer  text := btrim(coalesce(p_footer, ''), E' \t\r\n');
  v_reply   text := nullif(btrim(coalesce(p_reply_to, ''), E' \t\r\n'), '');
  v_text    text;
  v_row     public.onboarding_email_templates;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Only super admins can edit onboarding email templates' USING ERRCODE = '42501';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('welcome', 'nudge', 'gh_ready') THEN
    RAISE EXCEPTION 'Unknown email: %', coalesce(p_kind, 'null') USING ERRCODE = '22023';
  END IF;
  IF char_length(v_subject) NOT BETWEEN 1 AND 150 THEN
    RAISE EXCEPTION 'The subject must be 1 to 150 characters' USING ERRCODE = '22023';
  END IF;
  IF v_subject ~ '[\r\n]' THEN
    RAISE EXCEPTION 'The subject must be a single line' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_body) NOT BETWEEN 1 AND 4000 THEN
    RAISE EXCEPTION 'The body must be 1 to 4000 characters' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_button) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'The button label must be 1 to 40 characters' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_footer) > 300 THEN
    RAISE EXCEPTION 'The footer must be at most 300 characters' USING ERRCODE = '22023';
  END IF;
  IF v_reply IS NOT NULL AND (char_length(v_reply) > 254 OR v_reply !~ '^[^@[:space:]<>,;"(){}]+@[^@[:space:]<>,;"(){}]+\.[^@[:space:]<>,;"(){}]+$') THEN
    RAISE EXCEPTION 'Reply-to must be one email address' USING ERRCODE = '22023';
  END IF;
  -- {workspace} is the only placeholder; any other brace is refused.
  FOREACH v_text IN ARRAY ARRAY[v_subject, v_body, v_button, v_footer] LOOP
    IF replace(v_text, '{workspace}', '') ~ '[{}]' THEN
      RAISE EXCEPTION 'Only the {workspace} placeholder is allowed; remove other { } text' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  INSERT INTO public.onboarding_email_templates AS t (kind, subject, body, button_label, footer, reply_to, updated_at, updated_by)
    VALUES (p_kind, v_subject, v_body, v_button, v_footer, v_reply, now(), (SELECT auth.uid()))
  ON CONFLICT (kind) DO UPDATE
    SET subject = EXCLUDED.subject, body = EXCLUDED.body, button_label = EXCLUDED.button_label,
        footer = EXCLUDED.footer, reply_to = EXCLUDED.reply_to,
        updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by
  RETURNING t.* INTO v_row;

  INSERT INTO public.admin_audit (user_id, action, details)
    VALUES ((SELECT auth.uid()), 'save_onboarding_email_template', jsonb_build_object('kind', p_kind));
  RETURN v_row;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_save_onboarding_email_template(text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_onboarding_email_template(text, text, text, text, text, text) TO authenticated;

-- 4. A first sync that finished before this shipped never gets the email --------
-- Done = jobs and applications both completed, or moved on to a delta pass
-- (one starts only after a completed pass). The row is claimed, not sent:
-- resend_id stays null and error says why.
INSERT INTO public.onboarding_emails (organization_id, kind, error)
SELECT gi.organization_id, 'gh_ready', 'not_sent_first_sync_before_release'
  FROM public.gh_integrations gi
 WHERE (SELECT count(*) FROM public.gh_sync_state s
         WHERE s.organization_id = gi.organization_id
           AND s.resource IN ('jobs', 'applications')
           AND (s.status = 'completed' OR s.sync_mode = 'delta')) = 2
ON CONFLICT (organization_id, kind) DO NOTHING;

-- 5. The sweep -------------------------------------------------------------------
-- Posts only when there is something to look at: a connection made in the
-- last 7 days with no gh_ready row yet. The function decides the rest.
CREATE OR REPLACE FUNCTION public.onboarding_gh_ready_sweep()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.gh_integrations gi
     WHERE gi.created_at > now() - interval '7 days'
       AND NOT EXISTS (SELECT 1 FROM public.onboarding_emails e
                        WHERE e.organization_id = gi.organization_id AND e.kind = 'gh_ready')
  ) THEN
    PERFORM public.onboarding_emails_post('{"kind":"gh_ready_sweep"}'::jsonb);
  END IF;
EXCEPTION WHEN others THEN
  RAISE WARNING 'onboarding_gh_ready_sweep failed: %', sqlerrm;
END;
$$;
REVOKE ALL ON FUNCTION public.onboarding_gh_ready_sweep() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  PERFORM cron.unschedule('onboarding-gh-ready-sweep') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'onboarding-gh-ready-sweep');
  PERFORM cron.schedule('onboarding-gh-ready-sweep', '5-59/10 * * * *', $cron$select public.onboarding_gh_ready_sweep()$cron$);
END;
$$;
-- <<< gh_ready email: end
