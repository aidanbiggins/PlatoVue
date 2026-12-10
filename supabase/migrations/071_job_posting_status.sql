-- 071: where a requisition is posted.
--
-- Feeds the Leader view's "Posted?" marks. Greenhouse records whether a job
-- has a live external post (the company careers page) and a live internal
-- one; it does not record where that post was syndicated (LinkedIn, Indeed),
-- so those are inferred from applicant sources on the client. Written by the
-- backfill's job_posts pass every cycle.
--
-- posting_checked_at is set once, the first time the pass sees the
-- requisition, and never rewritten: null means "posting status not synced
-- yet" (a CSV tenant, or a Greenhouse tenant before the pass first ran),
-- which the UI shows as unknown rather than as not posted. Rewriting it every
-- cycle would mark every requisition changed every ten minutes.

ALTER TABLE public.requisitions
  ADD COLUMN IF NOT EXISTS posted_external_at timestamptz,
  ADD COLUMN IF NOT EXISTS posted_internal_at timestamptz,
  ADD COLUMN IF NOT EXISTS posting_checked_at timestamptz;

COMMENT ON COLUMN public.requisitions.posted_external_at IS 'First published time of the live external (careers page) job post; null when no external post is live.';
COMMENT ON COLUMN public.requisitions.posted_internal_at IS 'First published time of the live internal job post; null when none is live.';
COMMENT ON COLUMN public.requisitions.posting_checked_at IS 'When the job_posts pass first assessed this requisition. Null = posting status unknown.';

NOTIFY pgrst, 'reload schema';
