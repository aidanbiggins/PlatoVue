-- Negative tests for migration 080 on a disposable database.
-- Run with: node scripts/test-candidate-names-db.js
\set ON_ERROR_STOP on
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;

CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
GRANT USAGE ON SCHEMA auth TO authenticated, service_role;
GRANT USAGE ON SCHEMA public TO authenticated, service_role, anon;

-- The production shapes the migration touches, reduced to the columns it uses.
CREATE TABLE public.organizations (id uuid PRIMARY KEY, deleted_at timestamptz);
CREATE TABLE public.organization_members (
  id uuid DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, user_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('admin','member')), UNIQUE (organization_id, user_id));
CREATE TABLE public.super_admins (user_id uuid PRIMARY KEY);
CREATE TABLE public.gh_integrations (
  id uuid DEFAULT gen_random_uuid(), organization_id uuid NOT NULL UNIQUE, sync_enabled boolean DEFAULT true,
  eeoc_ingest_enabled boolean DEFAULT false, req_number_source text, field_mapping jsonb,
  encrypted_api_key jsonb, updated_at timestamptz, updated_by uuid);
CREATE TABLE public.gh_sync_state (organization_id uuid, resource text, status text, completed_at timestamptz);
CREATE TABLE public.gh_webhook_deliveries (id uuid, organization_id uuid, payload jsonb);
CREATE TABLE public.snapshot_candidates (id uuid, organization_id uuid, raw_data jsonb);
CREATE TABLE public.snapshot_events (id uuid, organization_id uuid);
CREATE TABLE public.candidates (organization_id uuid, candidate_id text PRIMARY KEY, ats_candidate_id text, name text);

CREATE FUNCTION public.user_org_ids() RETURNS SETOF uuid LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
  SELECT organization_id FROM public.organization_members WHERE user_id = auth.uid();
$$;
CREATE FUNCTION public.is_org_admin(org_id uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = auth.uid() AND organization_id = org_id AND role = 'admin');
$$;
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.super_admins WHERE user_id = auth.uid());
$$;

-- Production grants the migration narrows (029, 043, 015).
ALTER TABLE public.gh_integrations ENABLE ROW LEVEL SECURITY;
GRANT INSERT, UPDATE, DELETE ON public.gh_integrations TO authenticated;
GRANT SELECT (id, organization_id, sync_enabled, eeoc_ingest_enabled, req_number_source, field_mapping, updated_at, updated_by) ON public.gh_integrations TO authenticated;
CREATE POLICY gh_integrations_update ON public.gh_integrations FOR UPDATE USING (public.is_org_admin(organization_id) OR public.is_super_admin());
CREATE POLICY gh_integrations_insert ON public.gh_integrations FOR INSERT WITH CHECK (public.is_org_admin(organization_id) OR public.is_super_admin());
CREATE POLICY gh_integrations_select ON public.gh_integrations FOR SELECT USING (organization_id IN (SELECT public.user_org_ids()));
ALTER TABLE public.gh_webhook_deliveries ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.gh_webhook_deliveries TO authenticated;
CREATE POLICY "gh_webhook_deliveries_select" ON public.gh_webhook_deliveries FOR SELECT USING (public.is_org_admin(organization_id) OR public.is_super_admin());
ALTER TABLE public.snapshot_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.snapshot_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.snapshot_candidates, public.snapshot_events TO authenticated;
CREATE POLICY snapshot_candidates_update_policy ON public.snapshot_candidates FOR UPDATE USING (true);
CREATE POLICY snapshot_events_update_policy ON public.snapshot_events FOR UPDATE USING (true);
GRANT SELECT ON public.gh_sync_state, public.candidates, public.organization_members TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;

-- Two organizations; org 1 has an admin, a member, and a super admin who is also a member (not admin).
INSERT INTO public.organizations VALUES ('10000000-0000-0000-0000-000000000001', NULL), ('10000000-0000-0000-0000-000000000002', NULL);
INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
  ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'admin'),
  ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'member'),
  ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-900000093004', 'member'),
  ('10000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000003', 'admin');
INSERT INTO public.super_admins VALUES ('20000000-0000-0000-0000-900000093004');
INSERT INTO public.gh_integrations (organization_id) VALUES ('10000000-0000-0000-0000-000000000001');
INSERT INTO public.gh_sync_state VALUES ('10000000-0000-0000-0000-000000000001', 'candidates', 'completed', now()), ('10000000-0000-0000-0000-000000000001', 'applications', 'completed', now());
INSERT INTO public.candidates VALUES
  ('10000000-0000-0000-0000-000000000001', 'gh-app-1', '77', NULL),
  ('10000000-0000-0000-0000-000000000001', 'gh-app-2', '77', NULL),
  ('10000000-0000-0000-0000-000000000001', 'gh-app-3', NULL, NULL),
  ('10000000-0000-0000-0000-000000000001', 'csv-9', NULL, 'Legacy Name'),
  ('10000000-0000-0000-0000-000000000002', 'gh-app-1-other', '88', NULL);

\ir ../migrations/080_candidate_names.sql
\ir ../migrations/083_read_candidate_names.sql
\ir ../migrations/086_candidate_names_hardening.sql

-- ---------------------------------------------------------------
-- The identity rule (as the migration's own owner)
-- ---------------------------------------------------------------
DO $$ BEGIN
  IF (SELECT public.candidate_person_key(c) FROM public.candidates c WHERE candidate_id = 'gh-app-1') <> 'gh:77' THEN RAISE EXCEPTION 'gh key wrong'; END IF;
  IF (SELECT public.candidate_person_key(c) FROM public.candidates c WHERE candidate_id = 'gh-app-3') IS NOT NULL THEN RAISE EXCEPTION 'gh row without an ats id must have no key'; END IF;
  IF (SELECT public.candidate_person_key(c) FROM public.candidates c WHERE candidate_id = 'csv-9') <> 'csv:csv-9' THEN RAISE EXCEPTION 'csv key wrong'; END IF;
END $$;

-- ---------------------------------------------------------------
-- As the service role: person keys are org-scoped, the audit rate rule works, clear works
-- ---------------------------------------------------------------
SET LOCAL ROLE service_role;
DO $$ DECLARE n integer; rid bigint; BEGIN
  SELECT count(*) INTO n FROM public.candidate_person_keys('10000000-0000-0000-0000-000000000001', ARRAY['gh-app-1','gh-app-2','gh-app-3','gh-app-1-other','nope']);
  IF n <> 2 THEN RAISE EXCEPTION 'expected 2 keyed rows in org 1, got %', n; END IF;
  IF (SELECT count(DISTINCT person_key) FROM public.candidate_person_keys('10000000-0000-0000-0000-000000000001', ARRAY['gh-app-1','gh-app-2'])) <> 1 THEN RAISE EXCEPTION 'two applications of one person must share a key'; END IF;
  SELECT count(*) INTO n FROM public.candidate_person_keys('10000000-0000-0000-0000-000000000001', ARRAY['gh-app-1-other']);
  IF n <> 0 THEN RAISE EXCEPTION 'a foreign org id must not resolve'; END IF;
  BEGIN
    PERFORM public.candidate_person_keys('10000000-0000-0000-0000-000000000001', (SELECT array_agg('x' || g) FROM generate_series(1, 2001) g));
    RAISE EXCEPTION 'over-bound call accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- 120 reads pass, the 121st in the same minute is turned into a denial
  FOR i IN 1..120 LOOP
    rid := public.record_candidate_name_access('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'read', ARRAY['gh:77'], 1, NULL, NULL);
    IF rid IS NULL THEN RAISE EXCEPTION 'read % denied too early', i; END IF;
  END LOOP;
  rid := public.record_candidate_name_access('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'read', ARRAY['gh:77'], 1, NULL, NULL);
  IF rid IS NOT NULL THEN RAISE EXCEPTION '121st read was not denied'; END IF;
  IF (SELECT count(*) FROM public.candidate_name_access_log WHERE action = 'read_denied' AND reason = 'rate_limited') <> 1 THEN RAISE EXCEPTION 'denial row missing'; END IF;
  PERFORM public.finish_candidate_name_access((SELECT max(id) FROM public.candidate_name_access_log WHERE action = 'read'), 1);
  IF (SELECT returned FROM public.candidate_name_access_log WHERE action = 'read' ORDER BY id DESC LIMIT 1) <> 1 THEN RAISE EXCEPTION 'returned not recorded'; END IF;

  -- a live row and a tombstone both satisfy the shape check; a half row does not
  INSERT INTO public.candidate_names (organization_id, person_key, ciphertext, iv, key_version, name_hmac)
    VALUES ('10000000-0000-0000-0000-000000000001', 'gh:77', 'Y2lwaGVy', 'AAAAAAAAAAAAAAAA', 1, 'aG1hYw==');
  INSERT INTO public.candidate_names (organization_id, person_key, anonymized_at)
    VALUES ('10000000-0000-0000-0000-000000000001', 'gh:78', now());

  -- 086: a tombstone is terminal, whichever writer arrives after it.
  INSERT INTO public.candidate_names (organization_id, person_key, ciphertext, iv, key_version, name_hmac)
    VALUES ('10000000-0000-0000-0000-000000000001', 'gh:90', 'Y2lwaGVy', 'AAAAAAAAAAAAAAAA', 1, 'aG1hYw==');
  INSERT INTO public.candidate_names (organization_id, person_key, anonymized_at, ciphertext, iv, key_version, name_hmac)
    VALUES ('10000000-0000-0000-0000-000000000001', 'gh:90', now(), NULL, NULL, NULL, NULL)
    ON CONFLICT (organization_id, person_key) DO UPDATE SET anonymized_at = EXCLUDED.anonymized_at, ciphertext = NULL, iv = NULL, key_version = NULL, name_hmac = NULL;
  -- a late ingest (the upsert storeCandidateNames sends) cannot bring it back
  INSERT INTO public.candidate_names (organization_id, person_key, ciphertext, iv, key_version, name_hmac, anonymized_at)
    VALUES ('10000000-0000-0000-0000-000000000001', 'gh:90', 'bmV3', 'BBBBBBBBBBBBBBBB', 1, 'bmV3', NULL)
    ON CONFLICT (organization_id, person_key) DO UPDATE SET ciphertext = EXCLUDED.ciphertext, iv = EXCLUDED.iv, key_version = EXCLUDED.key_version, name_hmac = EXCLUDED.name_hmac, anonymized_at = EXCLUDED.anonymized_at;
  IF (SELECT anonymized_at IS NULL OR ciphertext IS NOT NULL FROM public.candidate_names WHERE person_key = 'gh:90') THEN RAISE EXCEPTION 'late ingest resurrected a tombstone'; END IF;
  UPDATE public.candidate_names SET anonymized_at = NULL, ciphertext = 'bmV3', iv = 'BBBBBBBBBBBBBBBB', key_version = 2, name_hmac = 'bmV3' WHERE person_key = 'gh:78';
  IF (SELECT anonymized_at IS NULL OR ciphertext IS NOT NULL FROM public.candidate_names WHERE person_key = 'gh:78') THEN RAISE EXCEPTION 'direct update cleared a tombstone'; END IF;
  BEGIN
    INSERT INTO public.candidate_names (organization_id, person_key, ciphertext) VALUES ('10000000-0000-0000-0000-000000000001', 'gh:79', 'x');
    RAISE EXCEPTION 'half row accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.candidate_names (organization_id, person_key, ciphertext, iv, key_version, name_hmac) VALUES ('10000000-0000-0000-0000-000000000001', 'bad:1', 'x', 'AAAAAAAAAAAAAAAA', 1, 'h');
    RAISE EXCEPTION 'unprefixed key accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;

  -- the legacy null-out
  IF public.null_candidate_names('10000000-0000-0000-0000-000000000001', ARRAY['csv-9']) <> 1 THEN RAISE EXCEPTION 'null-out count'; END IF;
  IF (SELECT name FROM public.candidates WHERE candidate_id = 'csv-9') IS NOT NULL THEN RAISE EXCEPTION 'name not nulled'; END IF;

  -- prune keeps everything but old reads
  INSERT INTO public.candidate_name_access_log (organization_id, action, at) VALUES
    ('10000000-0000-0000-0000-000000000001', 'read', now() - interval '366 days'),
    ('10000000-0000-0000-0000-000000000001', 'read', now() - interval '364 days'),
    ('10000000-0000-0000-0000-000000000001', 'grant', now() - interval '366 days');
  IF public.prune_candidate_name_access_log() <> 1 THEN RAISE EXCEPTION 'prune removed the wrong rows'; END IF;
END $$;
RESET ROLE;

-- ---------------------------------------------------------------
-- As the member (no grant): reads nothing, cannot grant, cannot flip the switch
-- ---------------------------------------------------------------
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000002', true); END $$;
DO $$ DECLARE n integer; BEGIN
  IF (SELECT count(*) FROM public.organization_member_permissions) <> 0 THEN RAISE EXCEPTION 'member sees permission rows'; END IF;
  BEGIN PERFORM ciphertext FROM public.candidate_names; RAISE EXCEPTION 'member read the store';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM 1 FROM public.candidate_name_access_log; RAISE EXCEPTION 'member read the audit';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.grant_candidate_names_permission('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002'); RAISE EXCEPTION 'member granted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.set_candidate_names_ingest('10000000-0000-0000-0000-000000000001', true); RAISE EXCEPTION 'member flipped the switch';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.candidate_names_audit('10000000-0000-0000-0000-000000000001', 30); RAISE EXCEPTION 'member read the audit RPC';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.record_candidate_name_access('10000000-0000-0000-0000-000000000001', auth.uid(), 'read'); RAISE EXCEPTION 'member wrote an audit row';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.candidate_person_keys('10000000-0000-0000-0000-000000000001', ARRAY['gh-app-1']); RAISE EXCEPTION 'member resolved keys';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF NOT public.org_has_candidate_names('10000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'member should learn the org holds names'; END IF;
  BEGIN PERFORM public.org_has_candidate_names('10000000-0000-0000-0000-000000000002'); RAISE EXCEPTION 'outsider learned about another org';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE public.snapshot_candidates SET raw_data = '{}'; RAISE EXCEPTION 'member updated snapshot rows';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

-- ---------------------------------------------------------------
-- As the org admin: the switch is reachable only through the RPC; grants audit
-- ---------------------------------------------------------------
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000001', true); END $$;
DO $$ BEGIN
  BEGIN UPDATE public.gh_integrations SET names_ingest_enabled = true WHERE organization_id = '10000000-0000-0000-0000-000000000001'; RAISE EXCEPTION 'admin flipped the switch directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE public.gh_integrations SET names_ingest_changed_by = auth.uid() WHERE organization_id = '10000000-0000-0000-0000-000000000001'; RAISE EXCEPTION 'admin wrote changed_by directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE public.gh_integrations SET req_number_source = 'custom', updated_at = now() WHERE organization_id = '10000000-0000-0000-0000-000000000001';
  IF NOT has_column_privilege('authenticated', 'public.gh_integrations', 'names_ingest_enabled', 'SELECT') THEN RAISE EXCEPTION 'switch not readable'; END IF;
  IF (SELECT names_ingest_enabled FROM public.gh_integrations WHERE organization_id = '10000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'switch on by default'; END IF;

  PERFORM public.set_candidate_names_ingest('10000000-0000-0000-0000-000000000001', true);
  IF (SELECT names_ingest_changed_by FROM public.gh_integrations WHERE organization_id = '10000000-0000-0000-0000-000000000001') <> auth.uid() THEN RAISE EXCEPTION 'changed_by not stamped'; END IF;
  IF EXISTS (SELECT 1 FROM public.gh_sync_state WHERE resource = 'candidates') THEN RAISE EXCEPTION 'candidates sync row not reset'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.gh_sync_state WHERE resource = 'applications') THEN RAISE EXCEPTION 'applications sync row touched'; END IF;
  BEGIN PERFORM public.set_candidate_names_ingest('10000000-0000-0000-0000-000000000002', true); RAISE EXCEPTION 'admin flipped another org';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  PERFORM public.grant_candidate_names_permission('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002');
  PERFORM public.grant_candidate_names_permission('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002');  -- idempotent, one audit row
  PERFORM public.grant_candidate_names_permission('10000000-0000-0000-0000-000000000001', auth.uid());                                -- self-grant allowed
  BEGIN PERFORM public.grant_candidate_names_permission('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003'); RAISE EXCEPTION 'granted to a non-member';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.grant_candidate_names_permission('10000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000003'); RAISE EXCEPTION 'granted in another org';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (SELECT count(*) FROM public.organization_member_permissions) <> 2 THEN RAISE EXCEPTION 'admin should see both grants'; END IF;
  IF (SELECT count(*) FROM public.candidate_names_audit('10000000-0000-0000-0000-000000000001', 30) WHERE action = 'grant') <> 2 THEN RAISE EXCEPTION 'grant audit rows'; END IF;
  IF (SELECT count(*) FROM public.candidate_names_audit('10000000-0000-0000-0000-000000000001', 30) WHERE action = 'ingest_enabled' AND user_id = auth.uid()) <> 1 THEN RAISE EXCEPTION 'switch audit row'; END IF;
  PERFORM public.revoke_candidate_names_permission('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002');
  IF (SELECT count(*) FROM public.candidate_names_audit('10000000-0000-0000-0000-000000000001', 30) WHERE action = 'revoke') <> 1 THEN RAISE EXCEPTION 'revoke audit row'; END IF;
  BEGIN INSERT INTO public.organization_member_permissions VALUES ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'candidate_names.view', auth.uid()); RAISE EXCEPTION 'admin inserted a grant directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM 1 FROM public.gh_webhook_deliveries; EXCEPTION WHEN insufficient_privilege THEN RAISE EXCEPTION 'admin lost delivery access'; END;
END $$;

-- the member now holds a grant only if re-granted; the other org's admin sees nothing
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000003', true); END $$;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.organization_member_permissions) <> 0 THEN RAISE EXCEPTION 'other org admin sees grants'; END IF;
  BEGIN PERFORM public.candidate_names_audit('10000000-0000-0000-0000-000000000001', 30); RAISE EXCEPTION 'other org admin read the audit';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

-- the super admin (member, not admin, of org 1): grants nothing, reads no tenant payloads
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-900000093004', true); END $$;
DO $$ BEGIN
  BEGIN PERFORM public.grant_candidate_names_permission('10000000-0000-0000-0000-000000000001', auth.uid()); RAISE EXCEPTION 'super admin granted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.set_candidate_names_ingest('10000000-0000-0000-0000-000000000001', false); RAISE EXCEPTION 'super admin flipped the switch';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.candidate_names_audit('10000000-0000-0000-0000-000000000001', 30); RAISE EXCEPTION 'super admin read the audit';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (SELECT count(*) FROM public.gh_webhook_deliveries) <> 0 THEN RAISE EXCEPTION 'super admin read deliveries'; END IF;
  IF (SELECT count(*) FROM public.organization_member_permissions) <> 0 THEN RAISE EXCEPTION 'super admin sees grants'; END IF;
END $$;

-- the outsider (org 2 admin) against org 1: nothing
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000003', true); END $$;
DO $$ BEGIN
  BEGIN PERFORM public.org_has_candidate_names('10000000-0000-0000-0000-000000000001'); RAISE EXCEPTION 'outsider probed the store';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- ---------------------------------------------------------------
-- One-round-trip read, as the service role
-- ---------------------------------------------------------------
SET LOCAL ROLE service_role;
DO $$ DECLARE r jsonb; BEGIN
  -- member 2 lost the grant above: refused and audited
  r := public.read_candidate_names('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', ARRAY['gh-app-1']);
  IF r->>'status' <> 'no_permission' THEN RAISE EXCEPTION 'ungranted read not refused: %', r; END IF;
  IF (SELECT action FROM public.candidate_name_access_log ORDER BY id DESC LIMIT 1) <> 'read_denied' THEN RAISE EXCEPTION 'denial not audited'; END IF;
  -- the admin holds a self-grant: rows for this org only, both applications of person 77, audit row first
  r := public.read_candidate_names('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', ARRAY['gh-app-1','gh-app-2','gh-app-3','gh-app-1-other','gh-app-1']);
  IF r->>'status' <> 'ok' THEN RAISE EXCEPTION 'granted read refused: %', r; END IF;
  IF jsonb_array_length(r->'rows') <> 2 THEN RAISE EXCEPTION 'expected 2 rows (both applications of person 77), got %', r->'rows'; END IF;
  IF (SELECT requested FROM public.candidate_name_access_log WHERE id = (r->>'audit_id')::bigint) <> 4 THEN RAISE EXCEPTION 'requested should count distinct ids'; END IF;
  IF (SELECT person_keys FROM public.candidate_name_access_log WHERE id = (r->>'audit_id')::bigint) <> ARRAY['gh:77'] THEN RAISE EXCEPTION 'audit person keys wrong'; END IF;
  BEGIN
    PERFORM public.read_candidate_names('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', (SELECT array_agg('x' || g) FROM generate_series(1, 201) g));
    RAISE EXCEPTION 'over-bound read accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF has_function_privilege('authenticated', 'public.read_candidate_names(uuid,uuid,text[])', 'execute') THEN RAISE EXCEPTION 'authenticated can read names directly'; END IF;
END $$;

-- ---------------------------------------------------------------
-- Clear and delete, as the service role
-- ---------------------------------------------------------------
SET LOCAL ROLE service_role;
DO $$ DECLARE r jsonb; BEGIN
  r := public.clear_candidate_names('10000000-0000-0000-0000-000000000001', false);
  IF (r->>'candidate_names')::int <> 1 THEN RAISE EXCEPTION 'clear removed % rows', r->>'candidate_names'; END IF;
  -- 086: clearing names keeps the tombstones, so a forgotten person stays forgotten
  IF (SELECT count(*) FROM public.candidate_names WHERE organization_id = '10000000-0000-0000-0000-000000000001' AND anonymized_at IS NOT NULL) <> 2 THEN RAISE EXCEPTION 'clear removed tombstones'; END IF;
  IF (SELECT count(*) FROM public.candidate_name_access_log WHERE organization_id = '10000000-0000-0000-0000-000000000001') = 0 THEN RAISE EXCEPTION 'clear wiped the audit'; END IF;
  IF (SELECT count(*) FROM public.candidate_name_access_log WHERE action = 'delete') <> 1 THEN RAISE EXCEPTION 'clear not audited'; END IF;
  r := public.clear_candidate_names('10000000-0000-0000-0000-000000000001', true);
  IF (SELECT count(*) FROM public.candidate_name_access_log WHERE organization_id = '10000000-0000-0000-0000-000000000001') <> 0 THEN RAISE EXCEPTION 'delete kept the audit'; END IF;
END $$;
RESET ROLE;

-- ---------------------------------------------------------------
-- 086: an integration cannot be created with collection already on
-- ---------------------------------------------------------------
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000003', true); END $$;
DO $$ BEGIN
  BEGIN
    INSERT INTO public.gh_integrations (organization_id, encrypted_api_key, names_ingest_enabled) VALUES ('10000000-0000-0000-0000-000000000002', '{}', true);
    RAISE EXCEPTION 'admin inserted an integration directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- and should an insert grant ever come back, the row still starts with the switch off
GRANT INSERT ON public.gh_integrations TO authenticated;
CREATE POLICY gh_integrations_insert ON public.gh_integrations FOR INSERT WITH CHECK (public.is_org_admin(organization_id) OR public.is_super_admin());
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000003', true); END $$;
INSERT INTO public.gh_integrations (organization_id, encrypted_api_key, names_ingest_enabled, names_ingest_changed_by, names_ingest_changed_at)
  VALUES ('10000000-0000-0000-0000-000000000002', '{}', true, '20000000-0000-0000-0000-000000000003', now());
RESET ROLE;
REVOKE INSERT ON public.gh_integrations FROM authenticated;
DROP POLICY gh_integrations_insert ON public.gh_integrations;
DO $$ BEGIN
  IF (SELECT names_ingest_enabled OR names_ingest_changed_by IS NOT NULL FROM public.gh_integrations WHERE organization_id = '10000000-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'insert turned collection on'; END IF;
END $$;

-- ---------------------------------------------------------------
-- Privilege matrix
-- ---------------------------------------------------------------
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'candidate_person_keys(uuid,text[])', 'record_candidate_name_access(uuid,uuid,text,text[],integer,text,uuid)',
    'finish_candidate_name_access(bigint,integer)', 'null_candidate_names(uuid,text[])', 'clear_candidate_names(uuid,boolean)',
    'prune_candidate_name_access_log()', 'assert_candidate_names_admin(uuid)'] LOOP
    IF has_function_privilege('authenticated', 'public.' || f, 'execute') THEN RAISE EXCEPTION 'authenticated can execute %', f; END IF;
    IF has_function_privilege('anon', 'public.' || f, 'execute') THEN RAISE EXCEPTION 'anon can execute %', f; END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'grant_candidate_names_permission(uuid,uuid)', 'revoke_candidate_names_permission(uuid,uuid)', 'set_candidate_names_ingest(uuid,boolean)',
    'org_has_candidate_names(uuid)', 'candidate_names_audit(uuid,integer)'] LOOP
    IF NOT has_function_privilege('authenticated', 'public.' || f, 'execute') THEN RAISE EXCEPTION 'authenticated cannot execute %', f; END IF;
    IF has_function_privilege('anon', 'public.' || f, 'execute') THEN RAISE EXCEPTION 'anon can execute %', f; END IF;
  END LOOP;
  IF has_table_privilege('authenticated', 'public.candidate_names', 'SELECT') THEN RAISE EXCEPTION 'store selectable'; END IF;
  IF has_table_privilege('authenticated', 'public.candidate_name_access_log', 'SELECT') THEN RAISE EXCEPTION 'audit selectable'; END IF;
  IF has_table_privilege('authenticated', 'public.gh_integrations', 'UPDATE') THEN RAISE EXCEPTION 'table-wide update survived'; END IF;
  IF has_column_privilege('authenticated', 'public.gh_integrations', 'names_ingest_enabled', 'UPDATE') THEN RAISE EXCEPTION 'switch column updatable'; END IF;
  IF has_table_privilege('authenticated', 'public.snapshot_candidates', 'INSERT') THEN RAISE EXCEPTION 'snapshot insert survived'; END IF;
  IF has_table_privilege('authenticated', 'public.gh_integrations', 'INSERT') THEN RAISE EXCEPTION 'integration insert survived (086)'; END IF;
END $$;

ROLLBACK;
