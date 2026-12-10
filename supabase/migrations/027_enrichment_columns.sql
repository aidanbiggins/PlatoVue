-- Enrichment pipeline derived columns
-- These columns store pre-computed fields from the enrichment pipeline.
-- The pipeline gracefully degrades if these columns don't exist yet.

-- Candidate enrichment fields
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS is_hire BOOLEAN;
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS hire_type TEXT;
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS has_erroneous_hire_date BOOLEAN;
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS normalized_source TEXT;
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS raw_status TEXT;
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS raw_source TEXT;

-- Requisition enrichment fields
ALTER TABLE requisitions ADD COLUMN IF NOT EXISTS inferred_status TEXT;
ALTER TABLE requisitions ADD COLUMN IF NOT EXISTS is_acquisition BOOLEAN;

-- User enrichment fields
ALTER TABLE users ADD COLUMN IF NOT EXISTS recruiter_status TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ;

-- Enrichment metadata (pipeline config, data boundaries, confidence)
CREATE TABLE IF NOT EXISTS enrichment_metadata (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  data_boundary JSONB,
  schema_map JSONB,
  confidence_summary JSONB,
  enrichment_config JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- RLS: read for org members; writes via service_role (edge functions / pipeline)
ALTER TABLE enrichment_metadata ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "enrichment_metadata_select" ON enrichment_metadata;
CREATE POLICY "enrichment_metadata_select" ON enrichment_metadata
  FOR SELECT USING (organization_id IN (SELECT user_org_ids()));

-- Grant permissions (same pattern as other tables)
GRANT ALL ON enrichment_metadata TO authenticated;
GRANT ALL ON enrichment_metadata TO service_role;
