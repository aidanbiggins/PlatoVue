-- Tests for migration 137 (forecast track records) on a disposable database.
-- Run with: node scripts/test-forecast-track-db.js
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
CREATE TABLE public.organizations (id uuid PRIMARY KEY, name text NOT NULL DEFAULT 'org', created_by uuid, example_data_at timestamptz, deleted_at timestamptz);
CREATE TABLE public.requisitions (organization_id uuid NOT NULL, req_id text NOT NULL);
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

-- pg_cron, pg_net and vault, as far as 137 uses them.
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
\ir ../migrations/137_forecast_track_records.sql
COMMIT;
BEGIN;
\ir ../migrations/137_forecast_track_records.sql
COMMIT;

-- Org B holds example data, C is deleted, D has no roles, E is staff-made.
UPDATE public.organizations SET example_data_at = now() WHERE id = '10000000-0000-0000-0000-00000000000b';
INSERT INTO public.organizations (id, deleted_at, created_by) VALUES
  ('10000000-0000-0000-0000-00000000000c', now(), NULL),
  ('10000000-0000-0000-0000-00000000000d', NULL, NULL),
  ('10000000-0000-0000-0000-00000000000e', NULL, '20000000-0000-0000-0000-000000000009');
INSERT INTO public.requisitions SELECT id, 'r1' FROM public.organizations WHERE id <> '10000000-0000-0000-0000-00000000000d';

-- ---- The lease ------------------------------------------------------------------
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM cron.job WHERE jobname = 'forecast-track-build' AND schedule = '22 * * * *') = 1, 'one schedule after a rerun';
  SET LOCAL ROLE service_role;
  ASSERT public.forecast_track_next_org() = '10000000-0000-0000-0000-00000000000a', 'only org A is due';
  ASSERT public.forecast_track_next_org() IS NULL, 'leased, nothing else due';
  ASSERT public.forecast_track_next_org('10000000-0000-0000-0000-00000000000a') IS NULL, 'an ask does not break a lease';
  ASSERT public.forecast_track_next_org('10000000-0000-0000-0000-00000000000b') IS NULL, 'an ask does not reach example data';
  PERFORM public.forecast_track_finish('10000000-0000-0000-0000-00000000000a', '{"version":1}', NULL);
  ASSERT public.forecast_track_next_org() IS NULL, 'built: not due for a week';
  ASSERT public.forecast_track_next_org('10000000-0000-0000-0000-00000000000a') = '10000000-0000-0000-0000-00000000000a', 'an ask builds it now';
  PERFORM public.forecast_track_finish('10000000-0000-0000-0000-00000000000a', NULL, 'boom');
  ASSERT (SELECT payload ->> 'version' = '1' AND last_error = 'boom' AND lease_until IS NULL FROM public.forecast_track_records WHERE organization_id = '10000000-0000-0000-0000-00000000000a'), 'a failure keeps the last payload';
  ASSERT public.forecast_track_next_org() IS NULL, 'failed: waits a day';
  UPDATE public.forecast_track_records SET attempted_at = now() - interval '25 hours';
  ASSERT public.forecast_track_next_org() = '10000000-0000-0000-0000-00000000000a', 'failed yesterday: due';
  PERFORM public.forecast_track_finish('10000000-0000-0000-0000-00000000000a', '{"version":1}', NULL);
  UPDATE public.forecast_track_records SET attempted_at = now() - interval '8 days';
  ASSERT public.forecast_track_next_org() = '10000000-0000-0000-0000-00000000000a', 'built last week: due';
  PERFORM public.forecast_track_finish('10000000-0000-0000-0000-00000000000a', '{"version":1}', NULL);
END $$;

-- ---- Who reads it ---------------------------------------------------------------
CREATE FUNCTION pg_temp.seen(claims text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  PERFORM set_config('request.jwt.claims', claims, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM (SELECT organization_id, payload, computed_at FROM public.forecast_track_records) s;
  RESET ROLE;
  RETURN n;
END $$;
DO $$ BEGIN
  ASSERT pg_temp.seen('{"sub":"20000000-0000-0000-0000-000000000001"}') = 1, 'a member reads their own';
  ASSERT pg_temp.seen('{"sub":"20000000-0000-0000-0000-000000000003"}') = 0, 'another organization does not';
  ASSERT pg_temp.seen('{"sub":"20000000-0000-0000-0000-000000000009"}') = 1, 'a super admin does';
  ASSERT pg_temp.seen('{"sub":"20000000-0000-0000-0000-000000000001","client_id":"claude-app"}') = 0, 'a connection token does not';
END $$;
DO $$ BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"20000000-0000-0000-0000-000000000002"}', true);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM last_error FROM public.forecast_track_records; RAISE EXCEPTION 'read the error column'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE public.forecast_track_records SET payload = NULL; RAISE EXCEPTION 'wrote'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.forecast_track_next_org(); RAISE EXCEPTION 'leased'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.forecast_track_finish('10000000-0000-0000-0000-00000000000a', NULL, NULL); RAISE EXCEPTION 'finished'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.forecast_track_build_post(); RAISE EXCEPTION 'posted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SET LOCAL ROLE anon;
  BEGIN PERFORM payload FROM public.forecast_track_records; RAISE EXCEPTION 'anon read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

-- ---- The poster -----------------------------------------------------------------
DO $$ BEGIN
  PERFORM public.forecast_track_build_post();
  ASSERT (SELECT count(*) FROM net.calls) = 0, 'quiet without its secrets';
  INSERT INTO vault.decrypted_secrets VALUES ('gh_cron_secret', 's'), ('forecast_track_url', 'https://app.test/api/forecast-track-build');
  PERFORM public.forecast_track_build_post();
  ASSERT (SELECT count(*) FROM net.calls WHERE headers ->> 'x-gh-cron-secret' = 's') = 1, 'posts with the shared secret';
END $$;
