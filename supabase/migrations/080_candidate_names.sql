-- 080: candidate names — the permission, the encrypted store, the audit and
-- the ingest switch. Design: docs/candidate-names-design-2026-09-22.md.
--
-- Nothing here reads or writes a plaintext name. Postgres holds ciphertext
-- only; the key lives in edge-function secrets. Every table is service-role
-- only except organization_member_permissions, which members read for their
-- own rows and admins read for their organization.

-- ============================================
-- 1. The store (service role only)
-- ============================================
CREATE TABLE IF NOT EXISTS public.candidate_names (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  person_key      text NOT NULL CHECK (person_key ~ '^(gh|csv):' AND length(person_key) <= 512),
  ciphertext      text,
  iv              text CHECK (iv IS NULL OR length(iv) = 16),
  key_version     smallint CHECK (key_version > 0),
  name_hmac       text,
  anonymized_at   timestamptz,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, person_key),
  CHECK ((anonymized_at IS NULL AND ciphertext IS NOT NULL AND iv IS NOT NULL AND key_version IS NOT NULL AND name_hmac IS NOT NULL)
      OR (anonymized_at IS NOT NULL AND ciphertext IS NULL AND iv IS NULL AND name_hmac IS NULL))
);
ALTER TABLE public.candidate_names ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.candidate_names FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.candidate_names TO service_role;
CREATE INDEX IF NOT EXISTS candidate_names_rotation_idx ON public.candidate_names (organization_id, key_version) WHERE anonymized_at IS NULL;

-- ============================================
-- 2. The permission (one value; members read their own rows, admins their org)
-- ============================================
CREATE TABLE IF NOT EXISTS public.organization_member_permissions (
  organization_id uuid NOT NULL,
  user_id         uuid NOT NULL,
  permission      text NOT NULL CHECK (permission IN ('candidate_names.view')),
  granted_by      uuid NOT NULL,
  granted_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id, permission),
  FOREIGN KEY (organization_id, user_id) REFERENCES public.organization_members(organization_id, user_id) ON DELETE CASCADE
);
ALTER TABLE public.organization_member_permissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organization_member_permissions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.organization_member_permissions TO authenticated;
GRANT ALL ON public.organization_member_permissions TO service_role;
DROP POLICY IF EXISTS member_permissions_select ON public.organization_member_permissions;
CREATE POLICY member_permissions_select ON public.organization_member_permissions FOR SELECT
  USING ((SELECT auth.uid()) IS NOT NULL AND (user_id = (SELECT auth.uid()) OR public.is_org_admin(organization_id)));

-- ============================================
-- 3. The ingest switch: writable only through set_candidate_names_ingest
-- ============================================
ALTER TABLE public.gh_integrations
  ADD COLUMN IF NOT EXISTS names_ingest_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS names_ingest_changed_by uuid,
  ADD COLUMN IF NOT EXISTS names_ingest_changed_at timestamptz;
-- 029 granted UPDATE table-wide; a table-level grant covers columns added
-- later, so narrow it to the columns the settings page writes today.
REVOKE UPDATE ON public.gh_integrations FROM authenticated;
GRANT UPDATE (req_number_source, field_mapping, updated_at, updated_by) ON public.gh_integrations TO authenticated;
GRANT SELECT (names_ingest_enabled, names_ingest_changed_by, names_ingest_changed_at) ON public.gh_integrations TO authenticated;

-- ============================================
-- 4. The audit (service role writes; admins read through an RPC)
-- ============================================
CREATE TABLE IF NOT EXISTS public.candidate_name_access_log (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id         uuid,
  action          text NOT NULL CHECK (action IN ('read','read_denied','grant','revoke','ingest','ingest_enabled','ingest_disabled','migrate','anonymize','delete','rotate')),
  target_user_id  uuid,
  person_keys     text[],
  requested       integer,
  returned        integer,
  reason          text,
  at              timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.candidate_name_access_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.candidate_name_access_log FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.candidate_name_access_log TO service_role;
CREATE INDEX IF NOT EXISTS candidate_name_access_log_rate_idx ON public.candidate_name_access_log (organization_id, user_id, at DESC);
CREATE INDEX IF NOT EXISTS candidate_name_access_log_at_idx ON public.candidate_name_access_log (at);

-- ============================================
-- 5. Adjacent tightening found by the review
-- ============================================
-- Webhook deliveries: org admins only. Platform super admins are not readers
-- of tenant payloads.
DROP POLICY IF EXISTS "gh_webhook_deliveries_select" ON public.gh_webhook_deliveries;
CREATE POLICY "gh_webhook_deliveries_select" ON public.gh_webhook_deliveries
  FOR SELECT USING (public.is_org_admin(organization_id));
-- Snapshot tables: the client writer never had a caller; members keep SELECT.
DROP POLICY IF EXISTS snapshot_candidates_insert_policy ON public.snapshot_candidates;
DROP POLICY IF EXISTS snapshot_candidates_update_policy ON public.snapshot_candidates;
DROP POLICY IF EXISTS snapshot_events_insert_policy ON public.snapshot_events;
DROP POLICY IF EXISTS snapshot_events_update_policy ON public.snapshot_events;
REVOKE INSERT, UPDATE ON public.snapshot_candidates, public.snapshot_events FROM authenticated;

-- ============================================
-- 6. Functions
-- ============================================

-- The one place the identity rule lives. A Greenhouse application row is a
-- person only through its ATS person id; without one it has no key.
CREATE OR REPLACE FUNCTION public.candidate_person_key(c public.candidates)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN c.candidate_id LIKE 'gh-app-%' THEN
      CASE WHEN nullif(btrim(c.ats_candidate_id), '') IS NOT NULL THEN 'gh:' || btrim(c.ats_candidate_id) END
    ELSE 'csv:' || c.candidate_id
  END;
$$;

CREATE OR REPLACE FUNCTION public.candidate_person_keys(p_org uuid, p_candidate_ids text[])
RETURNS TABLE (candidate_id text, person_key text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_org IS NULL THEN RAISE EXCEPTION 'Organization required' USING ERRCODE = '22023'; END IF;
  IF cardinality(p_candidate_ids) > 2000 THEN RAISE EXCEPTION 'At most 2000 ids per call' USING ERRCODE = '22023'; END IF;
  RETURN QUERY
    SELECT c.candidate_id, public.candidate_person_key(c)
    FROM public.candidates c
    WHERE c.organization_id = p_org
      AND c.candidate_id = ANY(p_candidate_ids)
      AND public.candidate_person_key(c) IS NOT NULL;
END;
$$;

-- Admin check for this feature: the caller's own membership row, nothing
-- else. Platform super-admin status neither holds nor grants.
CREATE OR REPLACE FUNCTION public.assert_candidate_names_admin(p_org uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.is_org_admin(p_org) THEN
    RAISE EXCEPTION 'Only organization admins can manage candidate names' USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.grant_candidate_names_permission(p_org uuid, p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE inserted integer;
BEGIN
  PERFORM public.assert_candidate_names_admin(p_org);
  IF p_user IS NULL OR NOT EXISTS (SELECT 1 FROM public.organization_members WHERE organization_id = p_org AND user_id = p_user) THEN
    RAISE EXCEPTION 'The person must be a member of this organization' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.organization_member_permissions (organization_id, user_id, permission, granted_by)
    VALUES (p_org, p_user, 'candidate_names.view', (SELECT auth.uid()))
    ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  IF inserted = 1 THEN
    INSERT INTO public.candidate_name_access_log (organization_id, user_id, action, target_user_id)
      VALUES (p_org, (SELECT auth.uid()), 'grant', p_user);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_candidate_names_permission(p_org uuid, p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE removed integer;
BEGIN
  PERFORM public.assert_candidate_names_admin(p_org);
  DELETE FROM public.organization_member_permissions
    WHERE organization_id = p_org AND user_id = p_user AND permission = 'candidate_names.view';
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF removed = 1 THEN
    INSERT INTO public.candidate_name_access_log (organization_id, user_id, action, target_user_id)
      VALUES (p_org, (SELECT auth.uid()), 'revoke', p_user);
  END IF;
END;
$$;

-- The switch for the user-less scheduled sync. Enabling forgets the
-- candidates sync row so the next tick walks /candidates from the start.
CREATE OR REPLACE FUNCTION public.set_candidate_names_ingest(p_org uuid, p_enabled boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE changed integer;
BEGIN
  PERFORM public.assert_candidate_names_admin(p_org);
  IF p_enabled IS NULL THEN RAISE EXCEPTION 'Enabled flag required' USING ERRCODE = '22023'; END IF;
  UPDATE public.gh_integrations
    SET names_ingest_enabled = p_enabled, names_ingest_changed_by = (SELECT auth.uid()), names_ingest_changed_at = now()
    WHERE organization_id = p_org;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed = 0 THEN RAISE EXCEPTION 'This organization has no Greenhouse integration' USING ERRCODE = '22023'; END IF;
  IF p_enabled THEN
    DELETE FROM public.gh_sync_state WHERE organization_id = p_org AND resource = 'candidates';
  END IF;
  INSERT INTO public.candidate_name_access_log (organization_id, user_id, action)
    VALUES (p_org, (SELECT auth.uid()), CASE WHEN p_enabled THEN 'ingest_enabled' ELSE 'ingest_disabled' END);
END;
$$;

-- Members ask whether the organization holds any names, so a denied viewer
-- can be told "hidden" rather than "missing".
CREATE OR REPLACE FUNCTION public.org_has_candidate_names(p_org uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT EXISTS (SELECT 1 FROM public.user_org_ids() org_id WHERE org_id = p_org) THEN
    RAISE EXCEPTION 'Workspace membership required' USING ERRCODE = '42501';
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.candidate_names WHERE organization_id = p_org AND anonymized_at IS NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.candidate_names_audit(p_org uuid, p_days integer DEFAULT 30)
RETURNS SETOF public.candidate_name_access_log
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.assert_candidate_names_admin(p_org);
  RETURN QUERY
    SELECT * FROM public.candidate_name_access_log
    WHERE organization_id = p_org AND at > now() - make_interval(days => greatest(coalesce(p_days, 30), 1))
    ORDER BY at DESC
    LIMIT 500;
END;
$$;

-- Edge functions write the audit row before they decrypt. For a read, the
-- row also enforces the one rate rule: more than 120 reads by one person in
-- one minute turns the row into a denial and returns null.
CREATE OR REPLACE FUNCTION public.record_candidate_name_access(
  p_org uuid, p_user uuid, p_action text, p_person_keys text[] DEFAULT NULL,
  p_requested integer DEFAULT NULL, p_reason text DEFAULT NULL, p_target uuid DEFAULT NULL)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE new_id bigint; recent integer;
BEGIN
  INSERT INTO public.candidate_name_access_log (organization_id, user_id, action, target_user_id, person_keys, requested, reason)
    VALUES (p_org, p_user, p_action, p_target, p_person_keys, p_requested, p_reason)
    RETURNING id INTO new_id;
  IF p_action = 'read' THEN
    SELECT count(*) INTO recent FROM public.candidate_name_access_log
      WHERE organization_id = p_org AND user_id = p_user AND action = 'read' AND at > now() - interval '1 minute';
    IF recent > 120 THEN
      UPDATE public.candidate_name_access_log SET action = 'read_denied', reason = 'rate_limited' WHERE id = new_id;
      RETURN NULL;
    END IF;
  END IF;
  RETURN new_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_candidate_name_access(p_id bigint, p_returned integer)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.candidate_name_access_log SET returned = p_returned WHERE id = p_id;
$$;

-- One-time migration helper: dropped again by 081 with the column.
CREATE OR REPLACE FUNCTION public.null_candidate_names(p_org uuid, p_ids text[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE changed integer;
BEGIN
  UPDATE public.candidates SET name = NULL
    WHERE organization_id = p_org AND candidate_id = ANY(p_ids) AND name IS NOT NULL;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END;
$$;

-- Org clear removes the store and keeps the audit; org delete removes both.
CREATE OR REPLACE FUNCTION public.clear_candidate_names(p_org uuid, p_including_audit boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE names integer := 0; audit integer := 0;
BEGIN
  DELETE FROM public.candidate_names WHERE organization_id = p_org;
  GET DIAGNOSTICS names = ROW_COUNT;
  IF p_including_audit THEN
    DELETE FROM public.candidate_name_access_log WHERE organization_id = p_org;
    GET DIAGNOSTICS audit = ROW_COUNT;
  ELSE
    INSERT INTO public.candidate_name_access_log (organization_id, action, requested) VALUES (p_org, 'delete', names);
  END IF;
  RETURN jsonb_build_object('candidate_names', names, 'audit_rows', audit);
END;
$$;

CREATE OR REPLACE FUNCTION public.prune_candidate_name_access_log()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE removed integer;
BEGIN
  DELETE FROM public.candidate_name_access_log
    WHERE action IN ('read', 'read_denied') AND at < now() - interval '365 days';
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$$;

-- ============================================
-- 7. Privileges: revoke the default PUBLIC EXECUTE, then grant by caller
-- ============================================
REVOKE ALL ON FUNCTION public.candidate_person_key(public.candidates) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.candidate_person_keys(uuid, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.assert_candidate_names_admin(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.grant_candidate_names_permission(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_candidate_names_permission(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_candidate_names_ingest(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.org_has_candidate_names(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.candidate_names_audit(uuid, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_candidate_name_access(uuid, uuid, text, text[], integer, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_candidate_name_access(bigint, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.null_candidate_names(uuid, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clear_candidate_names(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prune_candidate_name_access_log() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.grant_candidate_names_permission(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_candidate_names_permission(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_candidate_names_ingest(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.org_has_candidate_names(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.candidate_names_audit(uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.candidate_person_key(public.candidates) TO service_role;
GRANT EXECUTE ON FUNCTION public.candidate_person_keys(uuid, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_candidate_name_access(uuid, uuid, text, text[], integer, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_candidate_name_access(bigint, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.null_candidate_names(uuid, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.clear_candidate_names(uuid, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.prune_candidate_name_access_log() TO service_role;

-- ============================================
-- 8. Nightly prune of read rows (guarded so a test database without pg_cron loads this file)
-- ============================================
DO $$
BEGIN
  -- Dynamic SQL: plpgsql parses every expression up front, and cron.job does
  -- not exist on a database without the extension.
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    EXECUTE $cron$
      SELECT cron.schedule('prune-candidate-name-access-log', '25 3 * * *', 'select public.prune_candidate_name_access_log()')
      WHERE NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'prune-candidate-name-access-log')
    $cron$;
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
