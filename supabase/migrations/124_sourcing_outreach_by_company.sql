-- 124: Sourcing-tool outreach by company.
--
-- sourcing_activity_weekly (089) answers "how much outreach, by whom". The
-- owner asked for the question Claude answered from Juicebox directly:
-- how much outreach went to people at a given company (Soylent, Hooli),
-- what share of all outreach that is, and how those people replied.
--
-- The company is the one on the person's Juicebox shortlist profile
-- (their current company when shortlisted), exactly as Juicebox spells
-- it: "Soylent" and "Soylent Systems" are two names, and the app adds them
-- together only when a reader picks both. Past employers are not in
-- Juicebox's analytics, so they are not here.
--
-- One row per week (Monday, UTC), company, recruiter and how the people
-- were put into outreach, attributed exactly as 089's rows are
-- (buildCompanyWeekRows in src/shared/juiceboxSync.ts), so the master
-- Recruiters filter applies to these rows the way it applies to 089's,
-- and a week's rows add up to that week's 089 outreach. `contacted` is
-- enrollments (one person put into two sequences counts twice), as in
-- 089. `company` is '' when the person has no shortlist profile.
--
-- Juicebox's company filter returns nothing and its answers stop at 100
-- rows, so the function reads a week project by project (and a busy
-- project day by day): dozens of reads a week. It reads company weeks in
-- their own pass with their own ledger, newest first under a time
-- budget, so a backfill spreads over several runs and never holds up the
-- weekly totals.
--
-- No candidate is stored: no name, profile, title, location or Juicebox
-- id, only company names and counts. Access copies 089: members of the
-- organization read, only the service role writes.

CREATE TABLE IF NOT EXISTS sourcing_outreach_company_weekly (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source TEXT NOT NULL,                 -- 'juicebox'
  week_start DATE NOT NULL,             -- a Monday, UTC
  company TEXT NOT NULL,                -- as the shortlist profile spells it; '' for no profile
  recruiter_key TEXT NOT NULL,          -- as in 089
  recruiter_email TEXT,
  recruiter_name TEXT,
  enrolled_by TEXT NOT NULL,            -- 'recruiter' | 'agent_approved' | 'agent_auto'
  contacted INTEGER NOT NULL DEFAULT 0,
  replied INTEGER NOT NULL DEFAULT 0,
  interested INTEGER NOT NULL DEFAULT 0,
  scheduling INTEGER NOT NULL DEFAULT 0,
  question INTEGER NOT NULL DEFAULT 0,
  not_interested INTEGER NOT NULL DEFAULT 0,
  meetings_booked INTEGER NOT NULL DEFAULT 0,
  no_reply INTEGER NOT NULL DEFAULT 0,
  still_running INTEGER NOT NULL DEFAULT 0,
  bounced INTEGER NOT NULL DEFAULT 0,
  cancelled INTEGER NOT NULL DEFAULT 0,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, source, week_start, company, recruiter_key, enrolled_by)
);
CREATE INDEX IF NOT EXISTS idx_sourcing_outreach_company_org_week ON sourcing_outreach_company_weekly(organization_id, week_start);
ALTER TABLE sourcing_outreach_company_weekly ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sourcing_outreach_company_weekly FROM PUBLIC, anon, authenticated;
GRANT SELECT ON sourcing_outreach_company_weekly TO authenticated;
DROP POLICY IF EXISTS sourcing_outreach_company_weekly_member_read ON sourcing_outreach_company_weekly;
CREATE POLICY sourcing_outreach_company_weekly_member_read ON sourcing_outreach_company_weekly
  FOR SELECT TO authenticated
  USING (auth.uid() IS NOT NULL AND organization_id IN (SELECT public.user_org_ids()));

-- Which company weeks the function has read, quiet weeks included (as
-- 092 does for the weekly totals): a week with no row here is "not read
-- yet", never 0. `truncated` is true when a read still hit the 100-row
-- cap after splitting, so the week may be missing companies.
CREATE TABLE IF NOT EXISTS sourcing_outreach_company_weeks (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  week_start DATE NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  truncated BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (organization_id, source, week_start)
);
ALTER TABLE sourcing_outreach_company_weeks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sourcing_outreach_company_weeks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON sourcing_outreach_company_weeks TO authenticated;
DROP POLICY IF EXISTS sourcing_outreach_company_weeks_member_read ON sourcing_outreach_company_weeks;
CREATE POLICY sourcing_outreach_company_weeks_member_read ON sourcing_outreach_company_weeks
  FOR SELECT TO authenticated
  USING (auth.uid() IS NOT NULL AND organization_id IN (SELECT public.user_org_ids()));

-- Replace one company week in one transaction (as 093): a reader sees the
-- week as the last read wrote it or as this one does, never a mix.
CREATE OR REPLACE FUNCTION public.replace_sourcing_company_week(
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
    RAISE EXCEPTION 'replace_sourcing_company_week: organization, source, week and synced_at are required';
  END IF;
  IF jsonb_typeof(COALESCE(p_rows, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'replace_sourcing_company_week: p_rows must be an array';
  END IF;

  DELETE FROM sourcing_outreach_company_weekly
  WHERE organization_id = p_organization_id AND source = p_source AND week_start = p_week_start;

  INSERT INTO sourcing_outreach_company_weekly (
    organization_id, source, week_start, company, recruiter_key, recruiter_email, recruiter_name, enrolled_by,
    contacted, replied, interested, scheduling, question, not_interested, meetings_booked, no_reply, still_running,
    bounced, cancelled, synced_at
  )
  SELECT
    p_organization_id, p_source, p_week_start, COALESCE(r.company, ''), COALESCE(r.recruiter_key, ''), r.recruiter_email, r.recruiter_name, r.enrolled_by,
    COALESCE(r.contacted, 0), COALESCE(r.replied, 0), COALESCE(r.interested, 0), COALESCE(r.scheduling, 0), COALESCE(r.question, 0),
    COALESCE(r.not_interested, 0), COALESCE(r.meetings_booked, 0), COALESCE(r.no_reply, 0), COALESCE(r.still_running, 0),
    COALESCE(r.bounced, 0), COALESCE(r.cancelled, 0), p_synced_at
  FROM jsonb_to_recordset(COALESCE(p_rows, '[]'::jsonb)) AS r(
    company TEXT, recruiter_key TEXT, recruiter_email TEXT, recruiter_name TEXT, enrolled_by TEXT,
    contacted INTEGER, replied INTEGER, interested INTEGER, scheduling INTEGER, question INTEGER, not_interested INTEGER,
    meetings_booked INTEGER, no_reply INTEGER, still_running INTEGER, bounced INTEGER, cancelled INTEGER
  );
  GET DIAGNOSTICS written = ROW_COUNT;

  INSERT INTO sourcing_outreach_company_weeks (organization_id, source, week_start, synced_at, truncated)
  VALUES (p_organization_id, p_source, p_week_start, p_synced_at, COALESCE(p_truncated, false))
  ON CONFLICT (organization_id, source, week_start)
  DO UPDATE SET synced_at = EXCLUDED.synced_at, truncated = EXCLUDED.truncated;

  RETURN written;
END;
$$;
REVOKE ALL ON FUNCTION public.replace_sourcing_company_week(UUID, TEXT, DATE, TIMESTAMPTZ, BOOLEAN, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_sourcing_company_week(UUID, TEXT, DATE, TIMESTAMPTZ, BOOLEAN, JSONB) TO service_role;
