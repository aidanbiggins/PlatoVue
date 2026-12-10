-- Migration: compensation bands on reqs, offer terms and rejection reason on candidates.
--
-- Feeds the Offers analysis: was the offer inside the req's band, and did
-- the candidate accept? Values come from ATS custom fields chosen per tenant
-- in gh_integrations.field_mapping (comp_min / comp_mid / comp_max on jobs,
-- offer_salary on offers). rejection_reason is the ATS's own reason label
-- for a rejection or a declined offer.

ALTER TABLE requisitions
  ADD COLUMN IF NOT EXISTS comp_band_min NUMERIC,
  ADD COLUMN IF NOT EXISTS comp_band_mid NUMERIC,
  ADD COLUMN IF NOT EXISTS comp_band_max NUMERIC,
  ADD COLUMN IF NOT EXISTS comp_currency TEXT;

ALTER TABLE candidates
  ADD COLUMN IF NOT EXISTS offer_base_salary NUMERIC,
  ADD COLUMN IF NOT EXISTS offer_currency TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

COMMENT ON COLUMN requisitions.comp_band_mid IS 'Band midpoint as published on the req (not derived).';
COMMENT ON COLUMN candidates.offer_base_salary IS 'Base salary on the most recent offer, from the tenant-configured offer field.';
COMMENT ON COLUMN candidates.rejection_reason IS 'ATS rejection reason label; for declined offers this is the decline reason.';
