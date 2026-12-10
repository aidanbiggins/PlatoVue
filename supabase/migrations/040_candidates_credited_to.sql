-- Migration: who gets credit for an application.
--
-- Recruiter attribution by the req's CURRENT recruiter misattributes every
-- hire on a reassigned req (a recruiter who joined later "made" hires from
-- months before on the reqs handed to them). Greenhouse records the
-- credited recruiter per application (application.credited_to); this holds
-- it as a users.user_id ("gh-recruiter-<id>") so metrics can attribute by
-- candidate first and fall back to the req.

ALTER TABLE candidates
  ADD COLUMN IF NOT EXISTS credited_to_id TEXT;

COMMENT ON COLUMN candidates.credited_to_id IS
  'users.user_id of the person the ATS credits for this application; null when the ATS did not record one.';
