-- Migration: group greenhouse-backfill delta passes into cycles.
--
-- Each delta resource records the cycle it last ran in. A resource whose
-- cycle_started_at matches the cycle still in flight is skipped until that
-- cycle finishes, so users/jobs are not re-pulled on every 25-second chunk
-- while applications is still paging. The function tolerates the column
-- being absent (it degrades to re-running small resources each chunk).

ALTER TABLE gh_sync_state
  ADD COLUMN IF NOT EXISTS cycle_started_at TIMESTAMPTZ;

COMMENT ON COLUMN gh_sync_state.cycle_started_at IS
  'Start time of the delta cycle this resource last ran in. Null before the first delta pass.';
