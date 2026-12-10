-- 061: transfers are their own outcome; source credit is not the recruiter
--
-- sourced_by_id  Greenhouse's application credited_to — the sourcer or
--                referrer ("Applied via LinkedIn (Silas Kowalski)"). It was being
--                written to credited_to_id, which metrics attribute outcomes
--                to, so hires landed on sourcers instead of the req's
--                recruiter. The sync now writes credited_to_id null for
--                Greenhouse rows and keeps the source credit here.
-- transferred_at When an application was closed because the person moved to
--                another req (rejection reason "On another job" and kin).
--                Disposition 'Transferred'; not a rejection, not a withdrawal.
ALTER TABLE public.candidates
  ADD COLUMN IF NOT EXISTS sourced_by_id text,
  ADD COLUMN IF NOT EXISTS transferred_at timestamptz;

COMMENT ON COLUMN public.candidates.sourced_by_id IS 'ATS source credit (sourcer/referrer user id). Not the recruiter of record.';
COMMENT ON COLUMN public.candidates.transferred_at IS 'Application closed because the candidate moved to another req. Disposition Transferred.';
