-- Migration: record whether the last greenhouse-backfill pass for a resource
-- was a full backfill or an incremental delta pass.
--
-- Before this, a resource whose status reached 'completed' was skipped on
-- every later invocation, so a connected org never received new Greenhouse
-- data after its first backfill. The edge function now runs delta passes;
-- this column lets a paused delta pass be resumed and reported as such.
-- The function tolerates the column being absent, so applying this is safe
-- in either order.

ALTER TABLE gh_sync_state
  ADD COLUMN IF NOT EXISTS sync_mode TEXT
  CHECK (sync_mode IS NULL OR sync_mode IN ('full', 'delta'));

COMMENT ON COLUMN gh_sync_state.sync_mode IS
  'Mode of the most recent pass: full (initial backfill / force_full_resync) or delta (incremental re-sync after completion).';
