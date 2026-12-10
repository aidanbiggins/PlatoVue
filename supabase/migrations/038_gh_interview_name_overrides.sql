-- Migration: admin overrides for interview-name → stage mapping.
--
-- Interview kit names are not always stage names ("Final Interview" may be
-- the onsite loop at one company and a last-round at another). Admins can
-- pin a name to a canonical interview stage, or skip it. override_set
-- distinguishes "skip" (override_set=true, override_stage=null) from "no
-- override" (override_set=false).

ALTER TABLE gh_interview_names
  ADD COLUMN IF NOT EXISTS override_stage TEXT
  CHECK (override_stage IS NULL OR override_stage IN ('SCREEN','HM_SCREEN','ONSITE','FINAL'));
ALTER TABLE gh_interview_names
  ADD COLUMN IF NOT EXISTS override_set BOOLEAN NOT NULL DEFAULT false;

DROP POLICY IF EXISTS "gh_interview_names_update" ON gh_interview_names;
CREATE POLICY "gh_interview_names_update" ON gh_interview_names
  FOR UPDATE USING (is_org_admin(organization_id) OR is_super_admin());
GRANT UPDATE (override_stage, override_set) ON gh_interview_names TO authenticated;

COMMENT ON COLUMN gh_interview_names.override_stage IS 'Admin-pinned canonical stage for this interview name; null with override_set=true means skip.';
