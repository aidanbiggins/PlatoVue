-- Tests for migration 136 (weekly digests) on a disposable database.
-- Run with: node scripts/test-weekly-digests-db.js
--
-- The migration is applied twice, each time inside one BEGIN/COMMIT as it is
-- applied in production, so it is proved transaction-safe and rerunnable.
-- pg_cron, pg_net and vault are stubbed (a jobs table, a calls table, a
-- secrets table). The database is thrown away after the run.
\set ON_ERROR_STOP on

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;

-- One setting drives both the user (sub) and the connected app (client_id), as in production.
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid;
$$;
GRANT USAGE ON SCHEMA auth TO authenticated, anon, service_role;
GRANT USAGE ON SCHEMA public TO authenticated, anon, service_role;
-- Supabase's default: new tables and functions are granted to the API roles by name.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

-- The production shapes the migration touches, reduced to the columns it uses.
CREATE TABLE public.organizations (id uuid PRIMARY KEY, name text NOT NULL DEFAULT 'org', created_by uuid, example_data_at timestamptz);
CREATE TABLE public.organization_members (organization_id uuid NOT NULL, user_id uuid NOT NULL, role text NOT NULL, PRIMARY KEY (organization_id, user_id));
CREATE TABLE public.mcp_client_organizations (user_id uuid NOT NULL, client_id text NOT NULL, organization_id uuid NOT NULL);
CREATE TABLE public.super_admins (user_id uuid PRIMARY KEY);
-- 115's audit table.
CREATE TABLE public.admin_audit (id bigserial PRIMARY KEY, user_id uuid NOT NULL, action text NOT NULL, details jsonb, at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON public.admin_audit FROM PUBLIC, anon, authenticated;

-- The helpers exactly as migration 119 defines them.
CREATE FUNCTION public.jwt_client_id()
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT nullif(btrim(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'client_id'), '');
$$;
GRANT EXECUTE ON FUNCTION public.jwt_client_id() TO PUBLIC;
CREATE FUNCTION public.delegated_org_allowed(org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.jwt_client_id() IS NULL
      OR EXISTS (
        SELECT 1 FROM public.mcp_client_organizations c
         WHERE c.user_id = auth.uid()
           AND c.client_id = public.jwt_client_id()
           AND c.organization_id = org_id
      );
$$;
CREATE FUNCTION public.is_org_member(org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members
     WHERE user_id = auth.uid()
       AND organization_id = org_id
  ) AND public.delegated_org_allowed(org_id);
$$;
CREATE FUNCTION public.is_super_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.jwt_client_id() IS NULL
     AND EXISTS (SELECT 1 FROM public.super_admins WHERE user_id = auth.uid());
$$;
-- 133's rule, revoked from the client as 133 leaves it.
CREATE FUNCTION public.adoption_excluded(p_org uuid, p_user uuid, p_props jsonb DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(p_props ->> 'example', '') = 'true'
      OR EXISTS (SELECT 1 FROM public.super_admins s WHERE s.user_id = p_user)
      OR EXISTS (
        SELECT 1 FROM public.organizations o
         WHERE o.id = p_org
           AND (left(lower(o.name), 16) = 'first-run-check-'
                OR o.example_data_at IS NOT NULL
                OR EXISTS (SELECT 1 FROM public.super_admins s WHERE s.user_id = o.created_by))
      );
$$;
REVOKE ALL ON FUNCTION public.adoption_excluded(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- pg_cron, pg_net and vault, as far as 136 uses them.
CREATE SCHEMA cron;
CREATE TABLE cron.job (jobid bigserial PRIMARY KEY, jobname text UNIQUE, schedule text, command text);
CREATE FUNCTION cron.schedule(job_name text, schedule text, command text) RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO cron.job (jobname, schedule, command) VALUES (job_name, schedule, command) RETURNING jobid;
$$;
CREATE FUNCTION cron.unschedule(job_name text) RETURNS boolean LANGUAGE sql AS $$
  DELETE FROM cron.job WHERE jobname = job_name RETURNING true;
$$;
CREATE SCHEMA net;
CREATE TABLE net.calls (id bigserial PRIMARY KEY, url text, headers jsonb, body jsonb, timeout_milliseconds integer);
CREATE FUNCTION net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v_id bigint;
BEGIN
  IF url LIKE '%/fail' THEN RAISE EXCEPTION 'pg_net is down'; END IF;
  INSERT INTO net.calls (url, headers, body, timeout_milliseconds) VALUES (url, headers, body, timeout_milliseconds) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
CREATE SCHEMA vault;
CREATE TABLE vault.decrypted_secrets (name text PRIMARY KEY, decrypted_secret text);

-- Org A: members 1 (member) and 2 (admin). Org B: member 3. Super admin 9 belongs to no org.
-- Members 1 and 4 of A granted a connection ('claude-app') org A; 4 never sets a switch.
INSERT INTO public.organizations (id) VALUES ('10000000-0000-0000-0000-00000000000a'), ('10000000-0000-0000-0000-00000000000b');
INSERT INTO auth.users VALUES
  ('20000000-0000-0000-0000-000000000001'), ('20000000-0000-0000-0000-000000000002'),
  ('20000000-0000-0000-0000-000000000003'), ('20000000-0000-0000-0000-900000093004'),
  ('20000000-0000-0000-0000-000000000009');
INSERT INTO public.organization_members VALUES
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'member'),
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000002', 'admin'),
  ('10000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-000000000003', 'admin'),
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-900000093004', 'member');
INSERT INTO public.mcp_client_organizations VALUES
  ('20000000-0000-0000-0000-900000093004', 'claude-app', '10000000-0000-0000-0000-00000000000a'),
  ('20000000-0000-0000-0000-000000000001', 'claude-app', '10000000-0000-0000-0000-00000000000a'),
  ('20000000-0000-0000-0000-000000000009', 'claude-app', '10000000-0000-0000-0000-00000000000a');
INSERT INTO public.super_admins VALUES ('20000000-0000-0000-0000-000000000009');

-- Applied twice, each as one transaction.
BEGIN;
\ir ../migrations/136_weekly_digests.sql
COMMIT;
BEGIN;
\ir ../migrations/136_weekly_digests.sql
COMMIT;

-- ---- Shape, grants and schedules ------------------------------------------------
DO $$ BEGIN
  IF (SELECT count(*) FROM pg_policies WHERE tablename = 'weekly_digest_prefs') <> 5 THEN
    RAISE EXCEPTION 'expected 5 policies on weekly_digest_prefs';
  END IF;
  IF (SELECT count(*) FROM pg_policies WHERE tablename IN ('weekly_digests', 'weekly_digest_runs')) <> 0 THEN
    RAISE EXCEPTION 'the ledger and the lease must have no client policies';
  END IF;
  IF NOT (SELECT bool_and(relrowsecurity) FROM pg_class
           WHERE oid IN ('public.weekly_digests'::regclass, 'public.weekly_digest_prefs'::regclass, 'public.weekly_digest_runs'::regclass)) THEN
    RAISE EXCEPTION 'RLS is off on a 136 table';
  END IF;
  IF has_table_privilege('anon', 'public.weekly_digests', 'SELECT') OR has_table_privilege('authenticated', 'public.weekly_digests', 'SELECT')
     OR has_table_privilege('authenticated', 'public.weekly_digests', 'INSERT') OR has_table_privilege('authenticated', 'public.weekly_digests', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.weekly_digest_runs', 'SELECT') OR has_table_privilege('anon', 'public.weekly_digest_runs', 'SELECT') THEN
    RAISE EXCEPTION 'a client role holds a privilege on the ledger or the lease';
  END IF;
  IF has_function_privilege('anon', 'public.admin_weekly_digest_drafts(uuid, date)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon may call the drafts readout';
  END IF;
  IF has_table_privilege('anon', 'public.weekly_digest_prefs', 'SELECT') OR has_table_privilege('anon', 'public.weekly_digest_prefs', 'INSERT') THEN
    RAISE EXCEPTION 'anon holds a privilege on weekly_digest_prefs';
  END IF;
  IF has_table_privilege('authenticated', 'public.weekly_digest_prefs', 'DELETE') OR has_table_privilege('authenticated', 'public.weekly_digest_prefs', 'TRUNCATE') THEN
    RAISE EXCEPTION 'authenticated can delete from weekly_digest_prefs';
  END IF;
  IF NOT (has_table_privilege('service_role', 'public.weekly_digests', 'INSERT') AND has_table_privilege('service_role', 'public.weekly_digests', 'UPDATE')
          AND has_table_privilege('service_role', 'public.weekly_digest_prefs', 'SELECT')
          AND has_function_privilege('service_role', 'public.weekly_digest_claim(uuid, date)', 'EXECUTE')
          AND has_function_privilege('service_role', 'public.weekly_digest_finish(uuid, date, text)', 'EXECUTE')
          AND has_function_privilege('service_role', 'public.adoption_excluded(uuid, uuid, jsonb)', 'EXECUTE')) THEN
    RAISE EXCEPTION 'the builder (service role) is missing a grant';
  END IF;
  IF has_function_privilege('authenticated', 'public.adoption_excluded(uuid, uuid, jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.adoption_excluded(uuid, uuid, jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'adoption_excluded was opened to the client';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'weekly-digest-build' AND schedule = '7 * * * *'
        AND command = 'select public.weekly_digest_build_post()') <> 1 THEN
    RAISE EXCEPTION 'weekly-digest-build is not scheduled once at :07';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'weekly-digest-send' AND schedule = '37 * * * *'
        AND command = 'select public.weekly_digest_send_post()') <> 1 THEN
    RAISE EXCEPTION 'weekly-digest-send is not scheduled once at :37';
  END IF;
  IF (SELECT count(*) FROM cron.job) <> 2 THEN RAISE EXCEPTION 'rerunning added jobs'; END IF;
END $$;

-- ---- The posters are quiet without their vault secrets ----------------------------
DO $$ BEGIN
  PERFORM public.weekly_digest_build_post();
  PERFORM public.weekly_digest_send_post();
  IF (SELECT count(*) FROM net.calls) <> 0 THEN RAISE EXCEPTION 'a poster posted without its secrets'; END IF;
END $$;
-- Only the shared secret: still nothing.
INSERT INTO vault.decrypted_secrets VALUES ('gh_cron_secret', 'cron-secret');
DO $$ BEGIN
  PERFORM public.weekly_digest_build_post();
  PERFORM public.weekly_digest_send_post();
  IF (SELECT count(*) FROM net.calls) <> 0 THEN RAISE EXCEPTION 'a poster posted without its URL'; END IF;
END $$;
-- Seeded: each poster posts to its own URL with the shared secret header,
-- the send poster with or without drafts waiting (the sender decides).
INSERT INTO vault.decrypted_secrets VALUES
  ('digest_build_url', 'https://app.example.test/api/weekly-digest-build'),
  ('digest_send_url', 'https://proj.example.test/functions/v1/weekly-digest');
DO $$ DECLARE c record; BEGIN
  PERFORM public.weekly_digest_build_post();
  IF (SELECT count(*) FROM net.calls) <> 1 THEN RAISE EXCEPTION 'expected one build post'; END IF;
  SELECT * INTO c FROM net.calls;
  IF c.url <> 'https://app.example.test/api/weekly-digest-build' OR c.headers ->> 'x-gh-cron-secret' <> 'cron-secret'
     OR c.body <> '{"scheduled": true}'::jsonb THEN
    RAISE EXCEPTION 'build post carried the wrong url, header or body';
  END IF;
  DELETE FROM net.calls;
  IF EXISTS (SELECT 1 FROM public.weekly_digests) THEN RAISE EXCEPTION 'fixture: the ledger should be empty here'; END IF;
  PERFORM public.weekly_digest_send_post();
  SELECT * INTO c FROM net.calls;
  IF (SELECT count(*) FROM net.calls) <> 1 OR c.url <> 'https://proj.example.test/functions/v1/weekly-digest'
     OR c.headers ->> 'x-gh-cron-secret' <> 'cron-secret' THEN
    RAISE EXCEPTION 'send post missing, or carried the wrong url or header';
  END IF;
  DELETE FROM net.calls;
END $$;

-- ---- The ledger: the service role writes; nobody on the client reads or writes ---
SET ROLE service_role;
INSERT INTO public.weekly_digests (organization_id, user_id, week_start, content, sent_action_ids, status) VALUES
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', '2026-12-14', '{"version":"weekly-digest/1"}', '{action_1}', 'draft'),
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000002', '2026-12-14', '{}', '{}', 'skipped');
UPDATE public.weekly_digests SET skip_reason = 'opted_out' WHERE user_id = '20000000-0000-0000-0000-000000000002';
-- The same key again is a conflict, not a second row (one row per member and week).
INSERT INTO public.weekly_digests (organization_id, user_id, week_start, content, status)
  VALUES ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', '2026-12-14', '{}', 'draft')
  ON CONFLICT (organization_id, user_id, week_start) DO NOTHING;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.weekly_digests) <> 2 THEN RAISE EXCEPTION 'expected 2 ledger rows'; END IF;
  BEGIN
    INSERT INTO public.weekly_digests (organization_id, user_id, week_start, content, status)
      VALUES ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', '2026-12-07', '{}', 'queued');
    RAISE EXCEPTION 'unknown status accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.weekly_digests (organization_id, user_id, week_start, status)
      VALUES ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', '2026-12-07', 'draft');
    RAISE EXCEPTION 'a row without content was accepted';
  EXCEPTION WHEN not_null_violation THEN NULL;
  END;
END $$;
-- A failed post is a warning, never an error for pg_cron.
UPDATE vault.decrypted_secrets SET decrypted_secret = 'https://app.example.test/fail' WHERE name = 'digest_build_url';
DO $$ BEGIN PERFORM public.weekly_digest_build_post(); END $$;

-- Every client role: the ledger, the lease and the job functions are closed.
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000002","role":"authenticated"}';
DO $$ DECLARE n int; BEGIN
  BEGIN SELECT count(*) INTO n FROM public.weekly_digests; RAISE EXCEPTION 'org admin read the ledger';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.weekly_digests (organization_id, user_id, week_start, content, status)
      VALUES ('10000000-0000-0000-0000-00000000000a', auth.uid(), '2026-12-07', '{}', 'sent');
    RAISE EXCEPTION 'org admin wrote the ledger';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE public.weekly_digests SET status = 'sent'; RAISE EXCEPTION 'org admin updated the ledger';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN SELECT count(*) INTO n FROM public.weekly_digest_runs; RAISE EXCEPTION 'org admin read the lease';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.weekly_digest_claim('10000000-0000-0000-0000-00000000000a', '2026-12-14'); RAISE EXCEPTION 'client took the lease';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.weekly_digest_finish('10000000-0000-0000-0000-00000000000a', '2026-12-14', NULL); RAISE EXCEPTION 'client finished the lease';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.weekly_digest_build_post(); RAISE EXCEPTION 'client ran the build poster';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.weekly_digest_send_post(); RAISE EXCEPTION 'client ran the send poster';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.adoption_excluded('10000000-0000-0000-0000-00000000000a', NULL, NULL); RAISE EXCEPTION 'client ran adoption_excluded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE anon;
SET request.jwt.claims = '{"role":"anon"}';
DO $$ DECLARE n int; BEGIN
  BEGIN SELECT count(*) INTO n FROM public.weekly_digests; RAISE EXCEPTION 'anon read the ledger';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.weekly_digest_build_post(); RAISE EXCEPTION 'anon ran the build poster';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.admin_weekly_digest_drafts('10000000-0000-0000-0000-00000000000a', '2026-12-14'); RAISE EXCEPTION 'anon read drafts';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- ---- The lease: one holder at a time, free again when finished or expired -------
SET ROLE service_role;
DO $$ BEGIN
  IF NOT public.weekly_digest_claim('10000000-0000-0000-0000-00000000000a', '2026-12-14') THEN RAISE EXCEPTION 'first claim refused'; END IF;
  IF public.weekly_digest_claim('10000000-0000-0000-0000-00000000000a', '2026-12-14') THEN RAISE EXCEPTION 'second claim granted while held'; END IF;
  IF NOT public.weekly_digest_claim('10000000-0000-0000-0000-00000000000b', '2026-12-14') THEN RAISE EXCEPTION 'another organization was blocked'; END IF;
  PERFORM public.weekly_digest_finish('10000000-0000-0000-0000-00000000000a', '2026-12-14', 'boom');
  IF (SELECT last_error FROM public.weekly_digest_runs WHERE organization_id = '10000000-0000-0000-0000-00000000000a') <> 'boom' THEN
    RAISE EXCEPTION 'finish did not record the error';
  END IF;
  IF NOT public.weekly_digest_claim('10000000-0000-0000-0000-00000000000a', '2026-12-14') THEN RAISE EXCEPTION 'finished lease not reclaimable'; END IF;
  IF (SELECT last_error FROM public.weekly_digest_runs WHERE organization_id = '10000000-0000-0000-0000-00000000000a') IS NOT NULL THEN
    RAISE EXCEPTION 'a new claim kept the old error';
  END IF;
  UPDATE public.weekly_digest_runs SET lease_until = now() - interval '1 minute' WHERE organization_id = '10000000-0000-0000-0000-00000000000b';
  IF NOT public.weekly_digest_claim('10000000-0000-0000-0000-00000000000b', '2026-12-14') THEN RAISE EXCEPTION 'expired lease not reclaimable'; END IF;
  -- 133's rule answers for the builder: a staff-made organization is excluded.
  IF public.adoption_excluded('10000000-0000-0000-0000-00000000000a', NULL, NULL) THEN RAISE EXCEPTION 'org A should count'; END IF;
END $$;
RESET ROLE;
UPDATE public.organizations SET created_by = '20000000-0000-0000-0000-000000000009' WHERE id = '10000000-0000-0000-0000-00000000000b';
SET ROLE service_role;
DO $$ BEGIN
  IF NOT public.adoption_excluded('10000000-0000-0000-0000-00000000000b', NULL, NULL) THEN RAISE EXCEPTION 'staff-made org B should be excluded'; END IF;
END $$;
RESET ROLE;

-- ---- Drafts for review: super admins only, every call audited, content never in the audit
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000009","role":"authenticated"}';
DO $$ DECLARE n int; s text; BEGIN
  SELECT count(*) INTO n FROM public.admin_weekly_digest_drafts('10000000-0000-0000-0000-00000000000a', '2026-12-14');
  IF n <> 2 THEN RAISE EXCEPTION 'super admin read % drafts, expected 2', n; END IF;
  SELECT d.skip_reason INTO s FROM public.admin_weekly_digest_drafts('10000000-0000-0000-0000-00000000000a', '2026-12-14') d
   WHERE d.user_id = '20000000-0000-0000-0000-000000000002';
  IF s <> 'opted_out' THEN RAISE EXCEPTION 'skip reason not returned: %', s; END IF;
  SELECT (d.content ->> 'version') INTO s FROM public.admin_weekly_digest_drafts('10000000-0000-0000-0000-00000000000a', '2026-12-14') d
   WHERE d.status = 'draft';
  IF s <> 'weekly-digest/1' THEN RAISE EXCEPTION 'content not returned'; END IF;
  SELECT count(*) INTO n FROM public.admin_weekly_digest_drafts('10000000-0000-0000-0000-00000000000b', '2026-12-14');
  IF n <> 0 THEN RAISE EXCEPTION 'org B has no drafts'; END IF;
END $$;
RESET ROLE;
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.admin_audit
   WHERE user_id = '20000000-0000-0000-0000-000000000009' AND action = 'view_weekly_digest_drafts';
  IF n <> 4 THEN RAISE EXCEPTION 'expected 4 audit rows, got %', n; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.admin_audit WHERE details = jsonb_build_object(
       'organization_id', '10000000-0000-0000-0000-00000000000a', 'week_start', '2026-12-14', 'rows', 2)) THEN
    RAISE EXCEPTION 'audit row does not carry org, week and count';
  END IF;
  IF EXISTS (SELECT 1 FROM public.admin_audit WHERE details::text LIKE '%weekly-digest/1%' OR details ? 'content') THEN
    RAISE EXCEPTION 'audit repeated the content';
  END IF;
END $$;

-- An org admin, a member and the super admin's own connection token are refused (and not audited).
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000002","role":"authenticated"}';
DO $$ DECLARE n int; BEGIN
  BEGIN SELECT count(*) INTO n FROM public.admin_weekly_digest_drafts('10000000-0000-0000-0000-00000000000a', '2026-12-14');
    RAISE EXCEPTION 'org admin read drafts';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000001","role":"authenticated"}';
DO $$ DECLARE n int; BEGIN
  BEGIN SELECT count(*) INTO n FROM public.admin_weekly_digest_drafts('10000000-0000-0000-0000-00000000000a', '2026-12-14');
    RAISE EXCEPTION 'member read drafts';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000009","role":"authenticated","client_id":"claude-app"}';
DO $$ DECLARE n int; BEGIN
  BEGIN SELECT count(*) INTO n FROM public.admin_weekly_digest_drafts('10000000-0000-0000-0000-00000000000a', '2026-12-14');
    RAISE EXCEPTION 'a connection token read drafts';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET request.jwt.claims = '';
DO $$ DECLARE n int; BEGIN
  BEGIN SELECT count(*) INTO n FROM public.admin_weekly_digest_drafts('10000000-0000-0000-0000-00000000000a', '2026-12-14');
    RAISE EXCEPTION 'no user read drafts';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.admin_audit) <> 4 THEN RAISE EXCEPTION 'a refused call was audited'; END IF;
END $$;

-- ---- Prefs: member 1 of A writes and reads their own switch ----------------------
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000001","role":"authenticated"}';
DO $$ DECLARE n int; e boolean; BEGIN
  -- The client's upsert: on by default, then off.
  INSERT INTO public.weekly_digest_prefs (user_id, organization_id) VALUES (auth.uid(), '10000000-0000-0000-0000-00000000000a');
  SELECT enabled INTO e FROM public.weekly_digest_prefs;
  IF NOT e THEN RAISE EXCEPTION 'a new switch is not on'; END IF;
  INSERT INTO public.weekly_digest_prefs (user_id, organization_id, enabled, updated_at)
    VALUES (auth.uid(), '10000000-0000-0000-0000-00000000000a', false, now())
    ON CONFLICT (user_id, organization_id) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at;
  SELECT enabled INTO e FROM public.weekly_digest_prefs;
  IF e THEN RAISE EXCEPTION 'the switch did not turn off'; END IF;
  SELECT count(*) INTO n FROM public.weekly_digest_prefs;
  IF n <> 1 THEN RAISE EXCEPTION 'member reads % rows, expected 1', n; END IF;

  -- Not as another member, and not in an organization they do not belong to.
  BEGIN
    INSERT INTO public.weekly_digest_prefs (user_id, organization_id, enabled)
      VALUES ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-00000000000a', false);
    RAISE EXCEPTION 'member wrote another member''s switch';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.weekly_digest_prefs (user_id, organization_id, enabled)
      VALUES (auth.uid(), '10000000-0000-0000-0000-00000000000b', false);
    RAISE EXCEPTION 'member wrote a switch in another organization';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- Nobody deletes, not even their own row.
  BEGIN
    DELETE FROM public.weekly_digest_prefs;
    RAISE EXCEPTION 'member deleted their switch';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- Member 2 of A (an admin): their own switch only, never member 1's.
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000002","role":"authenticated"}';
INSERT INTO public.weekly_digest_prefs (user_id, organization_id) VALUES ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-00000000000a');
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.weekly_digest_prefs;
  IF n <> 1 THEN RAISE EXCEPTION 'member 2 reads % rows, expected 1', n; END IF;
  UPDATE public.weekly_digest_prefs SET enabled = true WHERE user_id = '20000000-0000-0000-0000-000000000001';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'member 2 turned member 1''s switch'; END IF;
  BEGIN
    UPDATE public.weekly_digest_prefs SET user_id = '20000000-0000-0000-0000-000000000001' WHERE user_id = auth.uid();
    RAISE EXCEPTION 'member 2 moved their row onto member 1';
  EXCEPTION WHEN insufficient_privilege OR unique_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.weekly_digest_prefs (user_id, organization_id, enabled)
      VALUES ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-00000000000a', true)
      ON CONFLICT (user_id, organization_id) DO UPDATE SET enabled = excluded.enabled;
    RAISE EXCEPTION 'member 2 upserted member 1''s switch';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- A member of another organization reads nothing and writes nothing in A.
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000003","role":"authenticated"}';
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.weekly_digest_prefs;
  IF n <> 0 THEN RAISE EXCEPTION 'outsider reads % rows', n; END IF;
  UPDATE public.weekly_digest_prefs SET enabled = true;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'outsider updated % rows', n; END IF;
  BEGIN
    INSERT INTO public.weekly_digest_prefs (user_id, organization_id) VALUES (auth.uid(), '10000000-0000-0000-0000-00000000000a');
    RAISE EXCEPTION 'outsider wrote a switch in another organization';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- A connection token (client_id), granted org A by member 1: reads its user's row, never writes.
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000001","role":"authenticated","client_id":"claude-app"}';
DO $$ DECLARE n int; BEGIN
  IF NOT public.is_org_member('10000000-0000-0000-0000-00000000000a') THEN RAISE EXCEPTION 'fixture: token not granted org A'; END IF;
  SELECT count(*) INTO n FROM public.weekly_digest_prefs;
  IF n <> 1 THEN RAISE EXCEPTION 'token reads % rows of its user, expected 1', n; END IF;
  UPDATE public.weekly_digest_prefs SET enabled = true;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'connection token turned the switch'; END IF;
  BEGIN
    INSERT INTO public.weekly_digest_prefs (user_id, organization_id, enabled)
      VALUES (auth.uid(), '10000000-0000-0000-0000-00000000000a', true)
      ON CONFLICT (user_id, organization_id) DO UPDATE SET enabled = excluded.enabled;
    RAISE EXCEPTION 'connection token upserted the switch';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- Member 4's token, with no row yet, cannot create one either.
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"20000000-0000-0000-0000-900000093004","role":"authenticated","client_id":"claude-app"}';
DO $$ BEGIN
  IF NOT public.is_org_member('10000000-0000-0000-0000-00000000000a') THEN RAISE EXCEPTION 'fixture: token 4 not granted org A'; END IF;
  BEGIN
    INSERT INTO public.weekly_digest_prefs (user_id, organization_id, enabled)
      VALUES (auth.uid(), '10000000-0000-0000-0000-00000000000a', false);
    RAISE EXCEPTION 'connection token inserted a switch';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- anon and a session with no user: nothing.
SET ROLE anon;
SET request.jwt.claims = '{"role":"anon"}';
DO $$ DECLARE n int; BEGIN
  BEGIN SELECT count(*) INTO n FROM public.weekly_digest_prefs; RAISE EXCEPTION 'anon read the switches';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.weekly_digest_prefs (user_id, organization_id, enabled)
      VALUES ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-00000000000a', true);
    RAISE EXCEPTION 'anon wrote a switch';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE authenticated;
SET request.jwt.claims = '';
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.weekly_digest_prefs;
  IF n <> 0 THEN RAISE EXCEPTION 'no user reads % rows', n; END IF;
  BEGIN
    INSERT INTO public.weekly_digest_prefs (user_id, organization_id) VALUES ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-00000000000a');
    RAISE EXCEPTION 'no user wrote a switch';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- ---- Nothing above changed member 1's switch; rows go with their organization ---
-- The builder (service role) reads every member's switch.
SET ROLE service_role;
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.weekly_digest_prefs;
  IF n <> 2 THEN RAISE EXCEPTION 'service role reads % switches, expected 2', n; END IF;
END $$;
RESET ROLE;
DO $$ DECLARE n int; BEGIN
  IF (SELECT enabled FROM public.weekly_digest_prefs WHERE user_id = '20000000-0000-0000-0000-000000000001') THEN
    RAISE EXCEPTION 'member 1''s switch changed';
  END IF;
  DELETE FROM public.organizations WHERE id = '10000000-0000-0000-0000-00000000000a';
  SELECT count(*) INTO n FROM public.weekly_digest_prefs;
  IF n <> 0 THEN RAISE EXCEPTION 'switches outlived their organization'; END IF;
  SELECT count(*) INTO n FROM public.weekly_digests;
  IF n <> 0 THEN RAISE EXCEPTION 'ledger rows outlived their organization'; END IF;
END $$;

-- A third application of the file keeps everything as it was.
BEGIN;
\ir ../migrations/136_weekly_digests.sql
COMMIT;
DO $$ BEGIN
  IF (SELECT count(*) FROM cron.job) <> 2 THEN RAISE EXCEPTION 'a rerun added jobs'; END IF;
END $$;

\echo 'weekly_digests tests passed'
