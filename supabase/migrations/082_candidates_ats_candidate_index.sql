-- 082: the Greenhouse name walk asks "which of these 200 people do we hold an
-- application for" per page (knownAtsCandidateIds). Without an index on the
-- ATS person id that is a sequential scan of the organization's rows per
-- page, which exceeded the 8 s service-role statement timeout under load and
-- failed the walk partway through for a large org.
CREATE INDEX IF NOT EXISTS idx_candidates_org_ats_candidate
  ON public.candidates (organization_id, ats_candidate_id)
  WHERE ats_candidate_id IS NOT NULL;
