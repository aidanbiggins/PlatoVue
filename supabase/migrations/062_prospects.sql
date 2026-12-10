-- 062: prospects are sourcing work
--
-- A Greenhouse application can be a prospect: someone a sourcer found and
-- attached to a job before they applied. That flag is the difference between
-- a sourcer's own pipeline and an inbound applicant they were credited for,
-- so the Sourcers report can tell the two apart. Null = the sync has not
-- read the flag for this row yet.
ALTER TABLE public.candidates ADD COLUMN IF NOT EXISTS is_prospect boolean;
COMMENT ON COLUMN public.candidates.is_prospect IS 'Greenhouse application.prospect: sourced and attached to the job before applying.';
