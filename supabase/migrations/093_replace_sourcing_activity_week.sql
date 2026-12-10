-- 093: Replace one sourcing-tool week in one transaction.
--
-- A sync replaced a week in three writes: upsert the new groups, delete
-- the groups that are gone, write the week's ledger row (092). A failure
-- after the upsert left the old groups beside the new ones: a week that
-- held 104 by agents and 10 by a person, re-read as 20 by a person, read
-- 124, a total no sync ever saw. This function does all three in one
-- transaction, so a reader sees the week as the last sync wrote it or as
-- this one does, never a mix; a failure anywhere leaves it untouched.
--
-- p_rows is the week's groups as the juicebox-integration function builds
-- them (buildWeekRows in src/shared/juiceboxSync.ts): an empty array for a
-- quiet week, which then holds no rows and reads 0, not "not synced".
-- p_truncated says one of the week's reads hit Juicebox's 100-row cap.
-- Every row and the ledger row carry p_synced_at.
--
-- The function writes nothing outside (p_organization_id, p_source,
-- p_week_start). Only the service role (the function) calls it; it runs
-- with the caller's rights, and the service role already writes both
-- tables. Needs 092. Until this is applied, the function keeps the three
-- writes (it falls back when the function is missing).

CREATE OR REPLACE FUNCTION public.replace_sourcing_activity_week(
  p_organization_id UUID,
  p_source TEXT,
  p_week_start DATE,
  p_synced_at TIMESTAMPTZ,
  p_truncated BOOLEAN,
  p_rows JSONB
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  written INTEGER;
BEGIN
  IF p_organization_id IS NULL OR p_source IS NULL OR p_week_start IS NULL OR p_synced_at IS NULL THEN
    RAISE EXCEPTION 'replace_sourcing_activity_week: organization, source, week and synced_at are required';
  END IF;
  IF jsonb_typeof(COALESCE(p_rows, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'replace_sourcing_activity_week: p_rows must be an array';
  END IF;

  DELETE FROM sourcing_activity_weekly
  WHERE organization_id = p_organization_id AND source = p_source AND week_start = p_week_start;

  INSERT INTO sourcing_activity_weekly (
    organization_id, source, week_start, recruiter_key, recruiter_email, recruiter_name, enrolled_by,
    contacted, replied, interested, scheduling, meetings_booked, not_interested, no_reply, still_running, bounced,
    searches, profiles_viewed, exported, synced_at
  )
  SELECT
    p_organization_id, p_source, p_week_start, COALESCE(r.recruiter_key, ''), r.recruiter_email, r.recruiter_name, r.enrolled_by,
    COALESCE(r.contacted, 0), COALESCE(r.replied, 0), COALESCE(r.interested, 0), COALESCE(r.scheduling, 0),
    COALESCE(r.meetings_booked, 0), COALESCE(r.not_interested, 0), COALESCE(r.no_reply, 0), COALESCE(r.still_running, 0),
    COALESCE(r.bounced, 0), COALESCE(r.searches, 0), COALESCE(r.profiles_viewed, 0), COALESCE(r.exported, 0), p_synced_at
  FROM jsonb_to_recordset(COALESCE(p_rows, '[]'::jsonb)) AS r(
    recruiter_key TEXT, recruiter_email TEXT, recruiter_name TEXT, enrolled_by TEXT,
    contacted INTEGER, replied INTEGER, interested INTEGER, scheduling INTEGER, meetings_booked INTEGER,
    not_interested INTEGER, no_reply INTEGER, still_running INTEGER, bounced INTEGER,
    searches INTEGER, profiles_viewed INTEGER, exported INTEGER
  );
  GET DIAGNOSTICS written = ROW_COUNT;

  INSERT INTO sourcing_activity_weeks (organization_id, source, week_start, synced_at, truncated)
  VALUES (p_organization_id, p_source, p_week_start, p_synced_at, COALESCE(p_truncated, false))
  ON CONFLICT (organization_id, source, week_start)
  DO UPDATE SET synced_at = EXCLUDED.synced_at, truncated = EXCLUDED.truncated;

  RETURN written;
END;
$$;
-- Supabase grants EXECUTE on new functions to anon and authenticated by
-- name, so PUBLIC alone is not enough (as in 089). Only the function's
-- service role calls it.
REVOKE ALL ON FUNCTION public.replace_sourcing_activity_week(UUID, TEXT, DATE, TIMESTAMPTZ, BOOLEAN, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_sourcing_activity_week(UUID, TEXT, DATE, TIMESTAMPTZ, BOOLEAN, JSONB) TO service_role;
