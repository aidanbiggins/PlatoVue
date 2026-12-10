-- How many openings a job carries in the ATS (Greenhouse: job.openings.length).
-- The weekly report pack's "Open Reqs" sheet reports it in the "Openings"
-- column, the way the Greenhouse export the pack replaces does. Until this
-- migration lands the client falls back to counting raw_data.opening_ids, and
-- the backfill's resilient upsert simply strips the column, so nothing breaks
-- while it is absent.
--
-- NULL means the source did not record an opening list. It is not 1.
alter table public.requisitions add column if not exists openings_count integer;
comment on column public.requisitions.openings_count is
  'Number of openings on the job in the ATS (Greenhouse job.openings.length). NULL when the source recorded none.';
