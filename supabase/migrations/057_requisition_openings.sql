-- 057: keep the opening dates Greenhouse already sends us
--
-- A Greenhouse job carries an `openings` array — one entry per headcount
-- slot — and each entry has its own `opened_at`, `closed_at`, `close_reason`,
-- and, once filled, the `application_id` of the hire that filled it. That is
-- the timestamp Greenhouse's own Time to Fill report measures from:
-- "the time between the opening's open date on a job and the candidate's
-- hire date".
--
-- We were fetching that array on every sync and keeping only the opening_id
-- strings and a count (backfill index.ts:764, 771). The job-level `opened_at`
-- we measured from instead is not a stable substitute: against an earlier
-- Greenhouse export, some jobs moved their open date FORWARD by weeks to
-- months and none moved backward, and some requisitions now report an open
-- date later than the moment our row was first inserted. The per-opening dates do not move that way.
--
-- Nothing here fabricates a timestamp. The openings are stored verbatim, and
-- `first_opening_opened_at` is the minimum of dates Greenhouse supplied.

ALTER TABLE public.requisitions
  ADD COLUMN IF NOT EXISTS first_opening_opened_at timestamptz;

COMMENT ON COLUMN public.requisitions.first_opening_opened_at IS
  'Earliest openings[].opened_at Greenhouse reported for this job. Unlike the job-level opened_at, this does not ratchet forward when the opening set changes. Null when the job carries no opening with a date.';

-- The per-hire join runs client-side against raw_data.openings, which now
-- carries {id, opening_id, status, opened_at, closed_at, close_reason,
-- application_id} per opening. This index serves SQL analysis and support.
CREATE INDEX IF NOT EXISTS idx_requisitions_first_opening
  ON public.requisitions (organization_id, first_opening_opened_at);

-- How far the job-level date has drifted from the first opening, per req.
-- Read-only helper for diagnosing this class of problem; members only see
-- their own org through the underlying table's RLS.
CREATE OR REPLACE VIEW public.requisition_open_date_drift AS
  SELECT
    r.organization_id,
    r.req_id,
    r.req_number,
    r.req_title,
    r.opened_at                                   AS job_opened_at,
    r.first_opening_opened_at,
    r.openings_count,
    EXTRACT(day FROM (r.opened_at - r.first_opening_opened_at))::int AS drift_days
  FROM public.requisitions r
  WHERE r.first_opening_opened_at IS NOT NULL;

REVOKE ALL ON public.requisition_open_date_drift FROM PUBLIC;
REVOKE ALL ON public.requisition_open_date_drift FROM anon;
GRANT SELECT ON public.requisition_open_date_drift TO authenticated;
