-- Migration: ATS source category on candidates.
--
-- Greenhouse records a specific source ("Indeed", "Jobs page on your
-- website") and a source TYPE ("Job Boards", "Referrals", "Agencies"...).
-- raw_source already holds the specific name; source_type holds the ATS's own
-- category so the normalizer can bucket tenant-specific names (agency names,
-- custom job boards) without a hand-maintained list.

ALTER TABLE candidates
  ADD COLUMN IF NOT EXISTS source_type TEXT;

COMMENT ON COLUMN candidates.source_type IS
  'ATS-provided source category (Greenhouse source.type name). Specific source stays in raw_source.';
