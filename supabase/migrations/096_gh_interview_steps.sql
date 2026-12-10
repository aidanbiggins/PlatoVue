-- 096: Which Greenhouse job stage each interview step sits in.
--
-- Interview events were staged by the interview's NAME (pin, then the
-- tenant's stage-name mapping, then a regex), and skipped when the name
-- mapped to nothing. Panels named after a competency or an interviewer
-- ("Teamwork & Trust") map to nothing, so their scheduled
-- interviews never became events and their scorecards kept to_stage null.
--
-- Greenhouse already says where each step belongs: Harvest v1 /job_stages
-- lists every stage's interview steps (`interviews[].id`), and that id is
-- the `interview.id` on /scheduled_interviews and the `interview_step.id`
-- on /scorecards. greenhouse-backfill records the step → stage link here
-- from its job_stages pass (and from /jobs/{id}/stages for a step it has
-- not seen), then stages an interview by its job stage through
-- gh_stage_mapping when no admin pin applies
-- (supabase/functions/_shared/greenhouseInterviewStage.ts).
--
-- Rows are Greenhouse ids and step names (interview kit names, no
-- candidate data). Access copies gh_stage_mapping / gh_interview_names:
-- organization members read, only the service role writes.
--
-- Idempotent. Rerunnable.

CREATE TABLE IF NOT EXISTS gh_interview_steps (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  gh_interview_id BIGINT NOT NULL,   -- the interview step id
  gh_stage_id BIGINT NOT NULL,       -- the job stage containing it (gh_stage_mapping.gh_stage_id, stored there as text)
  job_id BIGINT,
  name TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, gh_interview_id)
);

ALTER TABLE gh_interview_steps ENABLE ROW LEVEL SECURITY;

-- Take back the default grants first, then grant exactly what is needed.
REVOKE ALL ON gh_interview_steps FROM PUBLIC, anon, authenticated;
GRANT SELECT ON gh_interview_steps TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON gh_interview_steps TO service_role;

DROP POLICY IF EXISTS "gh_interview_steps_select" ON gh_interview_steps;
CREATE POLICY "gh_interview_steps_select" ON gh_interview_steps
  FOR SELECT USING (organization_id IN (SELECT public.user_org_ids()));

COMMENT ON TABLE gh_interview_steps IS 'Greenhouse interview step id -> the job stage containing it, from /job_stages interviews[]. Stages interviews and scorecards whose names do not map.';
