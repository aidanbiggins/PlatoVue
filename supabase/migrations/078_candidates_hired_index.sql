-- The Hires chart reads every candidate with a recorded hire date, keyset on
-- candidate_id (services/hiresLedgerService). Without this, that read walks
-- the primary key and filters hired_at per row: on a large tenant a
-- 1,000-row page discarded tens of thousands of rows and reached the
-- statement timeout. A partial index over hired rows only makes the same page an
-- index range scan over ~1% of the table.
--
-- Built plainly (not CONCURRENTLY) so the migration stays transactional,
-- as 049 did: the scan is one pass over candidates and the index itself is
-- a few thousand entries.
CREATE INDEX IF NOT EXISTS idx_candidates_org_hired
  ON public.candidates (organization_id, candidate_id)
  WHERE hired_at IS NOT NULL;

NOTIFY pgrst, 'reload schema';
