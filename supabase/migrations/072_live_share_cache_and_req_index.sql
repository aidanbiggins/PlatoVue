-- 072: live share links.
--
-- A live Leader view link loads the rows behind one leader's scope on every
-- open (supabase/functions/report-share). Two things make that fast enough:
--
-- 1. candidates had no index on req_id, so "applications on these
--    requisitions" was a sequential scan of the whole table per request.
-- 2. The scrubbed rows are cached on the share row for ten minutes (the
--    Greenhouse sync cadence), so a leader reloading the page does not
--    re-read the database each time.

CREATE INDEX IF NOT EXISTS idx_candidates_org_req ON public.candidates (organization_id, req_id);

ALTER TABLE public.report_shares
  ADD COLUMN IF NOT EXISTS live_cache jsonb,
  ADD COLUMN IF NOT EXISTS live_cached_at timestamptz;

COMMENT ON COLUMN public.report_shares.live_cache IS 'Scrubbed rows for a live leader-view link, as last served. Refreshed by the report-share function when older than its TTL.';

NOTIFY pgrst, 'reload schema';
