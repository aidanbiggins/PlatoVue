-- Add the indexes Postgres expects on a foreign key's referencing column.
--
-- events has two ON DELETE CASCADE foreign keys:
--   events.candidate_id  -> candidates.candidate_id
--   events.req_id        -> requisitions.req_id
--
-- Postgres does NOT auto-create an index on the referencing side. Without one,
-- every DELETE on candidates or requisitions has to sequentially scan events
-- to find rows to cascade — O(deleted_parents × events) — which on
-- large tables (hundreds of thousands of candidates and events) can run for tens
-- of minutes per bulk wipe. A bulk wipe hit this:
-- a single DELETE FROM candidates burned 41+ minutes with no progress before
-- being cancelled.
--
-- These indexes also speed up any per-candidate / per-req event lookup in
-- application code (e.g. activity timelines).
--
-- IF NOT EXISTS so applying on an environment where someone already added the
-- indexes manually (as we did live during the incident) is a no-op.

CREATE INDEX IF NOT EXISTS idx_events_candidate_id ON public.events (candidate_id);
CREATE INDEX IF NOT EXISTS idx_events_req_id       ON public.events (req_id);
