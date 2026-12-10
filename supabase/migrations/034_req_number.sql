-- Migration: company-facing requisition numbers.
--
-- requisitions.req_id stays the stable internal key (for Greenhouse orgs that
-- is "gh-job-<greenhouse job id>", which candidates and events reference).
-- req_number is what people at the company call the req ("JR12345"), shown in
-- the UI whenever present.
--
-- gh_integrations.req_number_source says which Greenhouse field holds it:
--   auto           requisition_id if set, else the first opening's opening_id
--   requisition_id Greenhouse job.requisition_id
--   opening_id     Greenhouse job.openings[].opening_id (first non-empty)
--   job_id         the Greenhouse numeric job id
--   custom:<key>   job.custom_fields[<key>]

ALTER TABLE requisitions
  ADD COLUMN IF NOT EXISTS req_number TEXT;

COMMENT ON COLUMN requisitions.req_number IS
  'Company-facing requisition number (e.g. Workday JR number). Display only; req_id remains the key.';

ALTER TABLE gh_integrations
  ADD COLUMN IF NOT EXISTS req_number_source TEXT NOT NULL DEFAULT 'auto'
  CHECK (req_number_source = 'auto' OR req_number_source = 'requisition_id' OR req_number_source = 'opening_id' OR req_number_source = 'job_id' OR req_number_source LIKE 'custom:%');

COMMENT ON COLUMN gh_integrations.req_number_source IS
  'Which Greenhouse job field supplies requisitions.req_number. See migration 034.';
