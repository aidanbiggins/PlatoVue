-- The start date the ATS recorded on an accepted offer, kept apart from the
-- hire date. Decision of 2026-09-21: the accepted offer is the hire event, so
-- on Greenhouse rows hired_at is the acceptance timestamp, always. The
-- scheduled start, when Greenhouse carries one, lives here and is shown as
-- "accepted, awaiting start" until it passes. Nullable: null means the ATS
-- recorded none. It is never a claim that anyone actually started.
--
-- Where accepted offers carry no start date, this
-- changes no existing row there; tenants that record start dates will see
-- hires dated by acceptance rather than by start once the functions that
-- write hired_at are redeployed.
ALTER TABLE public.candidates ADD COLUMN IF NOT EXISTS planned_start_at timestamptz;

COMMENT ON COLUMN public.candidates.planned_start_at IS
  'Start date recorded on the accepted offer (Greenhouse offer.start_date). Null = not recorded. Not a verified start.';

NOTIFY pgrst, 'reload schema';
