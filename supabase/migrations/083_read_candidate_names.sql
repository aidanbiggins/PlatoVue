-- 083: one round trip for a name read.
--
-- The candidate-names function used to check the grant, look up person keys,
-- write the audit row and read the store in four sequential calls. This
-- function does all four in one transaction: the audit row exists if and only
-- if ciphertext is returned, and the rate rule still turns the 121st read in a
-- minute into a denial. Service role only; decryption stays in the function.

CREATE OR REPLACE FUNCTION public.read_candidate_names(p_org uuid, p_user uuid, p_candidate_ids text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_audit bigint;
  v_ids text[];
  v_pks text[];
  v_keys text[];
  v_requested integer;
  v_rows jsonb;
BEGIN
  IF p_org IS NULL OR p_user IS NULL THEN RAISE EXCEPTION 'Organization and user required' USING ERRCODE = '22023'; END IF;
  IF cardinality(p_candidate_ids) > 200 THEN RAISE EXCEPTION 'At most 200 ids per call' USING ERRCODE = '22023'; END IF;
  SELECT count(DISTINCT x)::int INTO v_requested FROM unnest(p_candidate_ids) x;

  IF NOT EXISTS (
    SELECT 1 FROM public.organization_member_permissions
    WHERE organization_id = p_org AND user_id = p_user AND permission = 'candidate_names.view'
  ) THEN
    INSERT INTO public.candidate_name_access_log (organization_id, user_id, action, requested, reason)
      VALUES (p_org, p_user, 'read_denied', v_requested, 'no_permission');
    RETURN jsonb_build_object('status', 'no_permission');
  END IF;

  -- The lookup is held in two parallel arrays (no temporary table: creating
  -- one costs catalog work and locks, which made a read take seconds on a
  -- busy database).
  SELECT array_agg(c.candidate_id), array_agg(public.candidate_person_key(c))
    INTO v_ids, v_pks
    FROM public.candidates c
    WHERE c.organization_id = p_org AND c.candidate_id = ANY(p_candidate_ids);
  SELECT array_agg(DISTINCT pk) FILTER (WHERE pk IS NOT NULL) INTO v_keys FROM unnest(v_pks) pk;

  v_audit := public.record_candidate_name_access(p_org, p_user, 'read', v_keys, v_requested, NULL, NULL);
  IF v_audit IS NULL THEN RETURN jsonb_build_object('status', 'rate_limited'); END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'candidate_id', k.candidate_id, 'person_key', k.person_key,
      'ciphertext', n.ciphertext, 'iv', n.iv, 'key_version', n.key_version, 'anonymized_at', n.anonymized_at)), '[]'::jsonb)
    INTO v_rows
    FROM unnest(v_ids, v_pks) AS k(candidate_id, person_key)
    JOIN public.candidate_names n ON n.organization_id = p_org AND n.person_key = k.person_key;

  RETURN jsonb_build_object('status', 'ok', 'audit_id', v_audit, 'rows', v_rows);
END;
$$;

REVOKE ALL ON FUNCTION public.read_candidate_names(uuid, uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_candidate_names(uuid, uuid, text[]) TO service_role;

NOTIFY pgrst, 'reload schema';
