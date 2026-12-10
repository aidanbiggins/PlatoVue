-- 086: candidate-name hardening (adversarial review 2026-09-23, CN2, CN5, CN6).
--
-- CN2  A tombstone is terminal. The edge functions check for one before they
--      write, but an ingest or rotation already past that check could upsert
--      over an anonymize that committed in between, clearing anonymized_at and
--      restoring the ciphertext. The rule now lives in the table: an update
--      can never clear a tombstone, whichever writer sends it.
-- CN5  The read rate rule counted committed rows only, so overlapping reads
--      each saw 119 and both passed. Reads by one person in one organization
--      now take a transaction lock before counting.
-- CN6  gh_integrations kept the table-wide INSERT grant from 029, so an admin
--      could create an integration with name collection already on and no
--      enablement audit. Integrations are created by the key validator
--      (service role); authenticated callers lose INSERT, and any insert not
--      made by the service role starts with the switch off.
--
-- Also: an organization "clear names" keeps its tombstones, so a person this
-- organization forgot cannot come back with the next sync. Deleting the
-- organization (p_including_audit) still removes everything.

-- CN2 -----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.candidate_names_keep_tombstone()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.anonymized_at IS NOT NULL THEN
    -- Skip the row: the tombstone and its empty ciphertext stay as they are.
    -- A second tombstone for the same person is a no-op too.
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.candidate_names_keep_tombstone() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS candidate_names_keep_tombstone ON public.candidate_names;
CREATE TRIGGER candidate_names_keep_tombstone
  BEFORE UPDATE ON public.candidate_names
  FOR EACH ROW EXECUTE FUNCTION public.candidate_names_keep_tombstone();

CREATE OR REPLACE FUNCTION public.clear_candidate_names(p_org uuid, p_including_audit boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE names integer := 0; audit integer := 0;
BEGIN
  IF p_including_audit THEN
    DELETE FROM public.candidate_names WHERE organization_id = p_org;
    GET DIAGNOSTICS names = ROW_COUNT;
    DELETE FROM public.candidate_name_access_log WHERE organization_id = p_org;
    GET DIAGNOSTICS audit = ROW_COUNT;
  ELSE
    DELETE FROM public.candidate_names WHERE organization_id = p_org AND anonymized_at IS NULL;
    GET DIAGNOSTICS names = ROW_COUNT;
    INSERT INTO public.candidate_name_access_log (organization_id, action, requested) VALUES (p_org, 'delete', names);
  END IF;
  RETURN jsonb_build_object('candidate_names', names, 'audit_rows', audit);
END;
$$;
REVOKE ALL ON FUNCTION public.clear_candidate_names(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_candidate_names(uuid, boolean) TO service_role;

-- CN5 -----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_candidate_name_access(
  p_org uuid, p_user uuid, p_action text, p_person_keys text[] DEFAULT NULL,
  p_requested integer DEFAULT NULL, p_reason text DEFAULT NULL, p_target uuid DEFAULT NULL)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE new_id bigint; recent integer;
BEGIN
  IF p_action = 'read' THEN
    -- One person's reads in one organization queue here until the earlier
    -- transaction commits, so the count below sees every read before it.
    -- Other people and other organizations do not wait.
    PERFORM pg_advisory_xact_lock(hashtextextended('candidate_names_read:' || p_org::text || ':' || coalesce(p_user::text, ''), 0));
  END IF;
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
REVOKE ALL ON FUNCTION public.record_candidate_name_access(uuid, uuid, text, text[], integer, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_candidate_name_access(uuid, uuid, text, text[], integer, text, uuid) TO service_role;

-- CN6 -----------------------------------------------------------------------
REVOKE INSERT ON public.gh_integrations FROM authenticated, anon;
DROP POLICY IF EXISTS "gh_integrations_insert" ON public.gh_integrations;

CREATE OR REPLACE FUNCTION public.gh_integrations_switch_starts_off()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  -- Only the audited toggle (set_candidate_names_ingest, an UPDATE) turns
  -- collection on. Belt and braces for any future insert grant.
  IF current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    NEW.names_ingest_enabled := false;
    NEW.names_ingest_changed_by := NULL;
    NEW.names_ingest_changed_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.gh_integrations_switch_starts_off() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS gh_integrations_switch_starts_off ON public.gh_integrations;
CREATE TRIGGER gh_integrations_switch_starts_off
  BEFORE INSERT ON public.gh_integrations
  FOR EACH ROW EXECUTE FUNCTION public.gh_integrations_switch_starts_off();

NOTIFY pgrst, 'reload schema';
