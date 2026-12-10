-- The ATS's own person id for an application, so the UI can deep-link a
-- candidate row back to the ATS (Greenhouse: /people/{candidate_id}?application_id=...).
-- Greenhouse candidate rows carry no name (PII is not persisted); this id is
-- the only way an operator can get from a PlatoVue row to the record to fix.
alter table public.candidates add column if not exists ats_candidate_id text;
comment on column public.candidates.ats_candidate_id is
  'ATS person/candidate id (Greenhouse candidate_id). Used only to build deep links; not a PII field.';
