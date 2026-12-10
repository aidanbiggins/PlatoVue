-- 110: candidate names — an "initials only" level between hidden and full.
--
-- An admin can let a member see a candidate's initials ("J…S") instead of
-- the full name: enough of a clue for someone who knows the candidates,
-- nothing to anyone looking over their shoulder. The level is a second
-- permission value; a member holds at most one of the two.
--
--   * set_candidate_names_permission(p_org, p_user, p_level) sets the level
--     ('none', 'initials', 'full'); the two older grant/revoke functions stay
--     for clients that still call them (revoke now clears either level).
--   * read_candidate_names returns status 'ok_initials' for an initials-only
--     reader, so a candidate-names function older than this migration refuses
--     the read (it treats any status but 'ok' as an error) rather than
--     returning full names. The audit row carries reason 'initials'.
--
-- Idempotent. Apply before the candidate-names function that understands
-- 'ok_initials' is deployed, and grant nobody the initials level until the
-- client that shows it is live.

ALTER TABLE public.organization_member_permissions
  DROP CONSTRAINT IF EXISTS organization_member_permissions_permission_check;
ALTER TABLE public.organization_member_permissions
  ADD CONSTRAINT organization_member_permissions_permission_check
  CHECK (permission IN ('candidate_names.view', 'candidate_names.initials'));

CREATE OR REPLACE FUNCTION public.set_candidate_names_permission(p_org uuid, p_user uuid, p_level text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_perm text; removed integer; inserted integer := 0;
BEGIN
  PERFORM public.assert_candidate_names_admin(p_org);
  IF p_level IS NULL OR p_level NOT IN ('none', 'initials', 'full') THEN
    RAISE EXCEPTION 'Level must be none, initials or full' USING ERRCODE = '22023';
  END IF;
  IF p_user IS NULL OR NOT EXISTS (SELECT 1 FROM public.organization_members WHERE organization_id = p_org AND user_id = p_user) THEN
    RAISE EXCEPTION 'The person must be a member of this organization' USING ERRCODE = '42501';
  END IF;
  v_perm := CASE p_level WHEN 'full' THEN 'candidate_names.view' WHEN 'initials' THEN 'candidate_names.initials' END;
  -- One level per member: whatever else they held goes.
  DELETE FROM public.organization_member_permissions
    WHERE organization_id = p_org AND user_id = p_user
      AND permission IN ('candidate_names.view', 'candidate_names.initials')
      AND (v_perm IS NULL OR permission <> v_perm);
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF v_perm IS NOT NULL THEN
    INSERT INTO public.organization_member_permissions (organization_id, user_id, permission, granted_by)
      VALUES (p_org, p_user, v_perm, (SELECT auth.uid()))
      ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS inserted = ROW_COUNT;
  END IF;
  IF inserted = 1 THEN
    INSERT INTO public.candidate_name_access_log (organization_id, user_id, action, target_user_id, reason)
      VALUES (p_org, (SELECT auth.uid()), 'grant', p_user, p_level);
  ELSIF removed > 0 THEN
    INSERT INTO public.candidate_name_access_log (organization_id, user_id, action, target_user_id)
      VALUES (p_org, (SELECT auth.uid()), 'revoke', p_user);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.set_candidate_names_permission(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_candidate_names_permission(uuid, uuid, text) TO authenticated;

-- The older grant keeps the one-level rule: a stale admin screen granting
-- full names to a member who holds initials replaces the level, not adds to it.
CREATE OR REPLACE FUNCTION public.grant_candidate_names_permission(p_org uuid, p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE inserted integer;
BEGIN
  PERFORM public.assert_candidate_names_admin(p_org);
  IF p_user IS NULL OR NOT EXISTS (SELECT 1 FROM public.organization_members WHERE organization_id = p_org AND user_id = p_user) THEN
    RAISE EXCEPTION 'The person must be a member of this organization' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.organization_member_permissions
    WHERE organization_id = p_org AND user_id = p_user AND permission = 'candidate_names.initials';
  INSERT INTO public.organization_member_permissions (organization_id, user_id, permission, granted_by)
    VALUES (p_org, p_user, 'candidate_names.view', (SELECT auth.uid()))
    ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  IF inserted = 1 THEN
    INSERT INTO public.candidate_name_access_log (organization_id, user_id, action, target_user_id, reason)
      VALUES (p_org, (SELECT auth.uid()), 'grant', p_user, 'full');
  END IF;
END;
$$;

-- The older revoke clears either level.
CREATE OR REPLACE FUNCTION public.revoke_candidate_names_permission(p_org uuid, p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE removed integer;
BEGIN
  PERFORM public.assert_candidate_names_admin(p_org);
  DELETE FROM public.organization_member_permissions
    WHERE organization_id = p_org AND user_id = p_user
      AND permission IN ('candidate_names.view', 'candidate_names.initials');
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF removed >= 1 THEN
    INSERT INTO public.candidate_name_access_log (organization_id, user_id, action, target_user_id)
      VALUES (p_org, (SELECT auth.uid()), 'revoke', p_user);
  END IF;
END;
$$;

-- The read knows the level. 'full' wins if a member somehow holds both.
CREATE OR REPLACE FUNCTION public.read_candidate_names(p_org uuid, p_user uuid, p_candidate_ids text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_audit bigint;
  v_level text;
  v_ids text[];
  v_pks text[];
  v_keys text[];
  v_requested integer;
  v_rows jsonb;
BEGIN
  IF p_org IS NULL OR p_user IS NULL THEN RAISE EXCEPTION 'Organization and user required' USING ERRCODE = '22023'; END IF;
  IF cardinality(p_candidate_ids) > 200 THEN RAISE EXCEPTION 'At most 200 ids per call' USING ERRCODE = '22023'; END IF;
  SELECT count(DISTINCT x)::int INTO v_requested FROM unnest(p_candidate_ids) x;

  SELECT CASE
      WHEN bool_or(permission = 'candidate_names.view') THEN 'full'
      WHEN bool_or(permission = 'candidate_names.initials') THEN 'initials'
    END
    INTO v_level
    FROM public.organization_member_permissions
    WHERE organization_id = p_org AND user_id = p_user
      AND permission IN ('candidate_names.view', 'candidate_names.initials');
  IF v_level IS NULL THEN
    INSERT INTO public.candidate_name_access_log (organization_id, user_id, action, requested, reason)
      VALUES (p_org, p_user, 'read_denied', v_requested, 'no_permission');
    RETURN jsonb_build_object('status', 'no_permission');
  END IF;

  SELECT array_agg(c.candidate_id), array_agg(public.candidate_person_key(c))
    INTO v_ids, v_pks
    FROM public.candidates c
    WHERE c.organization_id = p_org AND c.candidate_id = ANY(p_candidate_ids);
  SELECT array_agg(DISTINCT pk) FILTER (WHERE pk IS NOT NULL) INTO v_keys FROM unnest(v_pks) pk;

  v_audit := public.record_candidate_name_access(p_org, p_user, 'read', v_keys, v_requested,
    CASE WHEN v_level = 'initials' THEN 'initials' END, NULL);
  IF v_audit IS NULL THEN RETURN jsonb_build_object('status', 'rate_limited'); END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'candidate_id', k.candidate_id, 'person_key', k.person_key,
      'ciphertext', n.ciphertext, 'iv', n.iv, 'key_version', n.key_version, 'anonymized_at', n.anonymized_at)), '[]'::jsonb)
    INTO v_rows
    FROM unnest(v_ids, v_pks) AS k(candidate_id, person_key)
    JOIN public.candidate_names n ON n.organization_id = p_org AND n.person_key = k.person_key;

  RETURN jsonb_build_object(
    'status', CASE WHEN v_level = 'initials' THEN 'ok_initials' ELSE 'ok' END,
    'level', v_level, 'audit_id', v_audit, 'rows', v_rows);
END;
$$;
REVOKE ALL ON FUNCTION public.read_candidate_names(uuid, uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_candidate_names(uuid, uuid, text[]) TO service_role;

NOTIFY pgrst, 'reload schema';
