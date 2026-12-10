-- Migration: which Greenhouse interview names a tenant has, and where each maps.
--
-- Interview kit names drive the stage-entry events built from
-- /scheduled_interviews. Recording the distinct names with their resolved
-- canonical stage lets an admin (or support) see why a funnel stage is empty
-- or overfull without re-querying Harvest.

CREATE TABLE IF NOT EXISTS gh_interview_names (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  canonical_stage TEXT,          -- null = unmapped, skipped at ingest
  seen_count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, name)
);

ALTER TABLE gh_interview_names ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "gh_interview_names_select" ON gh_interview_names;
CREATE POLICY "gh_interview_names_select" ON gh_interview_names
  FOR SELECT USING (
    organization_id IN (SELECT organization_id FROM organization_members WHERE user_id = auth.uid())
  );
GRANT SELECT ON gh_interview_names TO authenticated;

COMMENT ON TABLE gh_interview_names IS 'Distinct Greenhouse interview names per org with the canonical stage each resolved to at the last sync.';
