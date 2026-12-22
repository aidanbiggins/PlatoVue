-- 133: the example-data flag lives on the server, and one rule says which
-- usage counts toward adoption.
--
-- Until now "this workspace holds example data" lived only in the browser
-- that loaded it (localStorage importSource_<org>). In a second browser, a
-- cleared cache or on a phone the Example data chip was gone, a Greenhouse
-- connect did not remove the example rows first, and a load that failed
-- halfway (the flag was written after the save) left an organization that
-- every retry refused as "already has data".
--
--   1. organizations.example_data_at: when the organization got example data,
--      null for real data (or none). Read with the organization row; the
--      table is already granted to authenticated as a whole (012), so the new
--      column needs no grant of its own.
--   2. set_example_data(org, on): the app sets the flag BEFORE it saves the
--      example rows, and clears it on Clear data, on a Replace import and
--      when a Greenhouse connect removes the example rows. Organization admins
--      (and super admins) only; a connected app's token never (119/123: an app
--      cannot change settings).
--   3. clear_org_data also clears the flag. Its body is 026's (its
--      batches) plus 028's enrichment cleanup and that line; it stays
--      uncallable from the client (043).
--   4. adoption_excluded(org, user, event properties): the one rule for what a
--      usage readout leaves out (staff, the end-to-end test organizations,
--      organizations a super admin created, and example data). Only
--      SECURITY DEFINER readouts and the operator call it.
--
-- Apply as one transaction (BEGIN/COMMIT around the file). Rerunnable.

-- ── 1. The flag ───────────────────────────────────────────────────────────

ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS example_data_at timestamptz;
COMMENT ON COLUMN public.organizations.example_data_at IS
  'When the organization got example data (set before the rows are saved); null means its data is real, or it has none. Migration 133.';

-- ── 2. Setting and clearing it ────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.set_example_data(p_org uuid, p_on boolean)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_at timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501';
  END IF;
  -- is_org_admin passes for a connection token its user granted the
  -- organization (119); an app still cannot change the organization (123).
  IF public.jwt_client_id() IS NOT NULL THEN
    RAISE EXCEPTION 'A connected app cannot change this setting' USING ERRCODE = '42501';
  END IF;
  IF p_org IS NULL OR p_on IS NULL THEN
    RAISE EXCEPTION 'Organization and value are required' USING ERRCODE = '22023';
  END IF;
  IF NOT (public.is_org_admin(p_org) OR public.is_super_admin()) THEN
    RAISE EXCEPTION 'Only organization admins can change this setting' USING ERRCODE = '42501';
  END IF;
  -- A retry keeps the first time; turning it off forgets it.
  UPDATE public.organizations
     SET example_data_at = CASE WHEN p_on THEN coalesce(example_data_at, now()) ELSE NULL END
   WHERE id = p_org AND deleted_at IS NULL
  RETURNING example_data_at INTO v_at;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Organization not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_at;
END;
$$;
REVOKE ALL ON FUNCTION public.set_example_data(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_example_data(uuid, boolean) TO authenticated;

-- ── 3. clear_org_data clears it too ───────────────────────────────────────
-- This keeps 026's batched deletes (10,000 rows at a time, so a large
-- organization stays inside the statement timeout), adds 028's
-- enrichment_metadata cleanup, and adds the one UPDATE. Not callable from the client (043);
-- CREATE OR REPLACE keeps the function's grants, and the revoke is repeated
-- so a rerun can never reopen it.

CREATE OR REPLACE FUNCTION public.clear_org_data(p_org_id UUID)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET statement_timeout = '300s'
AS $$
DECLARE
  v_events       INT := 0;
  v_candidates   INT := 0;
  v_requisitions INT := 0;
  v_users        INT := 0;
  v_enrichment   INT := 0;
  v_batch        INT;
BEGIN
  IF p_org_id IS NULL THEN
    RAISE EXCEPTION 'p_org_id is required';
  END IF;

  -- Delete in FK-safe order, the two large tables in batches
  LOOP
    DELETE FROM events
    WHERE event_id IN (
      SELECT event_id FROM events WHERE organization_id = p_org_id LIMIT 10000
    );
    GET DIAGNOSTICS v_batch = ROW_COUNT;
    v_events := v_events + v_batch;
    EXIT WHEN v_batch = 0;
  END LOOP;

  LOOP
    DELETE FROM candidates
    WHERE candidate_id IN (
      SELECT candidate_id FROM candidates WHERE organization_id = p_org_id LIMIT 10000
    );
    GET DIAGNOSTICS v_batch = ROW_COUNT;
    v_candidates := v_candidates + v_batch;
    EXIT WHEN v_batch = 0;
  END LOOP;

  DELETE FROM requisitions WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_requisitions = ROW_COUNT;

  DELETE FROM users WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_users = ROW_COUNT;

  -- Clean up enrichment metadata if table exists
  BEGIN
    DELETE FROM enrichment_metadata WHERE organization_id = p_org_id;
    GET DIAGNOSTICS v_enrichment = ROW_COUNT;
  EXCEPTION WHEN undefined_table THEN
    v_enrichment := 0;
  END;

  -- The organization no longer holds example data (133).
  UPDATE public.organizations SET example_data_at = NULL WHERE id = p_org_id;

  RETURN jsonb_build_object(
    'events', v_events,
    'candidates', v_candidates,
    'requisitions', v_requisitions,
    'users', v_users,
    'enrichment_metadata', v_enrichment
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.clear_org_data(uuid) FROM PUBLIC, anon, authenticated;

-- ── 4. The one adoption exclusion rule ────────────────────────────────────
-- True when a usage row should not count toward adoption (weekly active
-- users, first-visit funnel, email success numbers):
--   * the user is a platform super admin (staff);
--   * the organization's name starts with 'first-run-check-' (the end-to-end
--     test organizations);
--   * a super admin created the organization (staff test workspaces);
--   * the event was recorded on example data (event_properties.example), or
--     the organization holds example data now (example_data_at).
-- Reads the stored super_admins list for p_user, never the caller's token.
CREATE OR REPLACE FUNCTION public.adoption_excluded(p_org uuid, p_user uuid, p_props jsonb DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(p_props ->> 'example', '') = 'true'
      OR EXISTS (SELECT 1 FROM public.super_admins s WHERE s.user_id = p_user)
      OR EXISTS (
        SELECT 1
          FROM public.organizations o
         WHERE o.id = p_org
           AND (
             left(lower(o.name), 16) = 'first-run-check-'
             OR o.example_data_at IS NOT NULL
             OR EXISTS (SELECT 1 FROM public.super_admins s WHERE s.user_id = o.created_by)
           )
      );
$$;
REVOKE ALL ON FUNCTION public.adoption_excluded(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
