-- Migration: Greenhouse Harvest API integration tables
--
-- Adds per-org credential storage (encrypted), per-resource sync state with
-- cursor checkpoints, the discovered tenant fingerprint for drift detection,
-- and a webhook delivery ledger for HMAC-verified idempotent processing.
--
-- All tables are RLS'd via the standard user_org_ids() helper. Edge Functions
-- access them with the service role and enforce membership in code.
--
-- Naming: gh_* table prefix marks these as Greenhouse-specific. Other ATSes
-- would follow the same pattern (lever_*, ashby_*, workday_*) so we never
-- collide field names across integrations.

-- ============================================
-- 1. gh_integrations — per-org connection
-- ============================================

CREATE TABLE IF NOT EXISTS gh_integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,

  -- Encrypted Harvest API key, shape { ciphertext, iv, version } via ai-vault-crypto
  encrypted_api_key JSONB NOT NULL,

  -- Webhook shared secret (per-tenant). Stored encrypted with the same vault.
  encrypted_webhook_secret JSONB,

  -- Last-validated state, set by greenhouse-validate-key
  validated_at TIMESTAMPTZ,
  validation_error TEXT,

  -- Lifecycle
  sync_enabled BOOLEAN NOT NULL DEFAULT true,
  eeoc_ingest_enabled BOOLEAN NOT NULL DEFAULT false,

  -- Audit
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_gh_integrations_org ON gh_integrations(organization_id);

COMMENT ON TABLE gh_integrations IS 'Per-organization Greenhouse Harvest API integration. One row per org. encrypted_api_key shape: { ciphertext, iv, version }.';
COMMENT ON COLUMN gh_integrations.eeoc_ingest_enabled IS 'Feature flag: off by default. EEOC endpoint is permission-gated in Greenhouse Dev Center.';

-- ============================================
-- 2. gh_sync_state — per-resource cursor + checkpoints
-- ============================================

CREATE TABLE IF NOT EXISTS gh_sync_state (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,

  -- Which Harvest resource this row tracks: 'offices' | 'departments' | 'users'
  -- | 'jobs' | 'job_stages' | 'job_posts' | 'candidates' | 'applications'
  -- | 'activity_feed' | 'scorecards' | 'scheduled_interviews' | 'offers'
  -- | 'sources' | 'eeoc' | 'custom_fields'
  resource TEXT NOT NULL,

  -- Pagination/cursor state
  next_page INTEGER,          -- 1-indexed Harvest page number for the next fetch
  next_url TEXT,              -- alternative: full rel="next" URL captured from Link header
  updated_after TIMESTAMPTZ,  -- delta cursor; populated where supported
  last_activity_after TIMESTAMPTZ, -- applications-only delta cursor

  -- Progress
  rows_seen INTEGER NOT NULL DEFAULT 0,
  rows_persisted INTEGER NOT NULL DEFAULT 0,
  pages_fetched INTEGER NOT NULL DEFAULT 0,

  -- Verification
  sample_hash TEXT, -- last re-paginated sample hash for idempotency check

  -- Lifecycle
  -- 'pending' | 'running' | 'completed' | 'failed' | 'paused'
  status TEXT NOT NULL DEFAULT 'pending',
  last_error TEXT,
  last_request_id TEXT, -- Greenhouse response request-id when known

  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (organization_id, resource)
);

CREATE INDEX IF NOT EXISTS idx_gh_sync_state_org_status ON gh_sync_state(organization_id, status);

COMMENT ON TABLE gh_sync_state IS 'Per-org per-resource sync cursor. Idempotent backfill resumes from these checkpoints.';

-- ============================================
-- 3. gh_tenant_fingerprint — discovered shape, drift detection
-- ============================================

CREATE TABLE IF NOT EXISTS gh_tenant_fingerprint (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,

  -- Stable hash of the discovered shape (custom fields + stage taxonomy + scorecards).
  -- Change in this hash on a subsequent sync = drift.
  schema_hash TEXT NOT NULL,

  -- Discovered metadata, denormalized for fast reads:
  offices_count INTEGER NOT NULL DEFAULT 0,
  departments_count INTEGER NOT NULL DEFAULT 0,
  users_count INTEGER NOT NULL DEFAULT 0,
  active_jobs_count INTEGER NOT NULL DEFAULT 0,
  archived_jobs_count INTEGER NOT NULL DEFAULT 0,

  -- Full discovery payload kept as JSONB for richer queries / debugging.
  -- Shape:
  -- {
  --   "stage_taxonomy": [ { job_id, stages: [{id, name, priority}] } ],
  --   "custom_fields":  { candidate: [...], application: [...], job: [...], offer: [...] },
  --   "sources":        [{id, name, source_type}],
  --   "eeoc_available": bool,
  --   "rate_limit":     { limit, remaining, reset_at }
  -- }
  discovered_payload JSONB NOT NULL,

  discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_drift_check_at TIMESTAMPTZ,
  last_drift_detected_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_gh_fingerprint_org ON gh_tenant_fingerprint(organization_id);

COMMENT ON TABLE gh_tenant_fingerprint IS 'Snapshot of a Greenhouse tenant''s discoverable shape. schema_hash drives drift detection.';

-- ============================================
-- 4. gh_webhook_deliveries — dedupe + audit
-- ============================================

CREATE TABLE IF NOT EXISTS gh_webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,

  -- Greenhouse-Event-ID header value. Unique per delivery; reject duplicates.
  delivery_id TEXT NOT NULL,

  -- 'action' field from the webhook body (candidate_stage_change, hire_candidate, etc.)
  event_action TEXT NOT NULL,

  -- Signature verification outcome
  signature_ok BOOLEAN NOT NULL,
  signature_received TEXT,

  -- Raw payload preserved for replay/debug. Trimmed of PII fields in code (names, emails) before insert.
  payload JSONB,

  -- Processing
  -- 'received' | 'processed' | 'failed' | 'duplicate' | 'invalid_signature'
  status TEXT NOT NULL,
  processed_at TIMESTAMPTZ,
  error TEXT,

  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (organization_id, delivery_id)
);

CREATE INDEX IF NOT EXISTS idx_gh_webhook_deliveries_org ON gh_webhook_deliveries(organization_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_gh_webhook_deliveries_action ON gh_webhook_deliveries(organization_id, event_action);

COMMENT ON TABLE gh_webhook_deliveries IS 'Greenhouse webhook delivery ledger. Dedupe via UNIQUE(org, delivery_id). Idempotent processing.';

-- ============================================
-- 5. gh_stage_mapping — per-tenant stage clustering
-- ============================================

CREATE TABLE IF NOT EXISTS gh_stage_mapping (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,

  -- Greenhouse identifiers
  job_id TEXT,                -- nullable: some mappings are global, others per-job
  gh_stage_id TEXT NOT NULL,
  gh_stage_name TEXT NOT NULL,

  -- The canonical mapping result
  -- 'LEAD' | 'APPLIED' | 'SCREEN' | 'HM_SCREEN' | 'ONSITE' | 'FINAL' | 'OFFER' | 'HIRED' | 'REJECTED' | 'WITHDREW'
  canonical_stage TEXT,

  -- Confidence of the rule-based classifier. Low-confidence rows surface in
  -- the Mapping Confidence UI for review but never block ingest.
  -- 'high' | 'medium' | 'low' | 'unmapped'
  confidence TEXT NOT NULL DEFAULT 'unmapped',

  -- 'auto' | 'user_override'
  source TEXT NOT NULL DEFAULT 'auto',

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (organization_id, gh_stage_id)
);

CREATE INDEX IF NOT EXISTS idx_gh_stage_mapping_org ON gh_stage_mapping(organization_id);
CREATE INDEX IF NOT EXISTS idx_gh_stage_mapping_confidence ON gh_stage_mapping(organization_id, confidence)
  WHERE confidence IN ('low', 'unmapped');

COMMENT ON TABLE gh_stage_mapping IS 'Per-tenant cluster mapping from Greenhouse job_stage → CanonicalStage. confidence=low/unmapped rows surface in Mapping Confidence view.';

-- ============================================
-- 6. RLS — read for org members, write/update for org admins, all-access for service_role
-- ============================================

ALTER TABLE gh_integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE gh_sync_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE gh_tenant_fingerprint ENABLE ROW LEVEL SECURITY;
ALTER TABLE gh_webhook_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE gh_stage_mapping ENABLE ROW LEVEL SECURITY;

-- gh_integrations: read for members, write only admins (sensitive — holds encrypted keys)
DROP POLICY IF EXISTS "gh_integrations_select" ON gh_integrations;
CREATE POLICY "gh_integrations_select" ON gh_integrations
  FOR SELECT USING (organization_id IN (SELECT user_org_ids()));

DROP POLICY IF EXISTS "gh_integrations_insert" ON gh_integrations;
CREATE POLICY "gh_integrations_insert" ON gh_integrations
  FOR INSERT WITH CHECK (is_org_admin(organization_id) OR is_super_admin());

DROP POLICY IF EXISTS "gh_integrations_update" ON gh_integrations;
CREATE POLICY "gh_integrations_update" ON gh_integrations
  FOR UPDATE USING (is_org_admin(organization_id) OR is_super_admin());

DROP POLICY IF EXISTS "gh_integrations_delete" ON gh_integrations;
CREATE POLICY "gh_integrations_delete" ON gh_integrations
  FOR DELETE USING (is_org_admin(organization_id) OR is_super_admin());

-- gh_sync_state: read for members; Edge Functions write via service_role
DROP POLICY IF EXISTS "gh_sync_state_select" ON gh_sync_state;
CREATE POLICY "gh_sync_state_select" ON gh_sync_state
  FOR SELECT USING (organization_id IN (SELECT user_org_ids()));

-- gh_tenant_fingerprint: read for members; writes via service_role
DROP POLICY IF EXISTS "gh_tenant_fingerprint_select" ON gh_tenant_fingerprint;
CREATE POLICY "gh_tenant_fingerprint_select" ON gh_tenant_fingerprint
  FOR SELECT USING (organization_id IN (SELECT user_org_ids()));

-- gh_webhook_deliveries: read for org admins only (contains raw payloads); writes via service_role
DROP POLICY IF EXISTS "gh_webhook_deliveries_select" ON gh_webhook_deliveries;
CREATE POLICY "gh_webhook_deliveries_select" ON gh_webhook_deliveries
  FOR SELECT USING (is_org_admin(organization_id) OR is_super_admin());

-- gh_stage_mapping: read for members; admins can override mappings via UI
DROP POLICY IF EXISTS "gh_stage_mapping_select" ON gh_stage_mapping;
CREATE POLICY "gh_stage_mapping_select" ON gh_stage_mapping
  FOR SELECT USING (organization_id IN (SELECT user_org_ids()));

DROP POLICY IF EXISTS "gh_stage_mapping_update" ON gh_stage_mapping;
CREATE POLICY "gh_stage_mapping_update" ON gh_stage_mapping
  FOR UPDATE USING (is_org_admin(organization_id) OR is_super_admin());

-- ============================================
-- 7. Grants
-- ============================================

GRANT SELECT ON gh_integrations, gh_sync_state, gh_tenant_fingerprint, gh_stage_mapping TO authenticated;
GRANT SELECT ON gh_webhook_deliveries TO authenticated;
GRANT INSERT, UPDATE, DELETE ON gh_integrations TO authenticated;
GRANT UPDATE ON gh_stage_mapping TO authenticated;

-- ============================================
-- 8. Idempotency support on the persistence target tables.
-- The Greenhouse backfill and webhook handler need to upsert into
-- requisitions/candidates/events/users with deterministic IDs (gh-job-…,
-- gh-app-…, gh-evt-…). Without per-org composite unique constraints,
-- ON CONFLICT can't dedupe a re-run. These indexes are IF NOT EXISTS so
-- they're safe to apply on an existing dataset.
-- ============================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='requisitions') THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_requisitions_org_req
      ON public.requisitions (organization_id, req_id);
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='candidates') THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_candidates_org_candidate
      ON public.candidates (organization_id, candidate_id);
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='events') THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_events_org_event
      ON public.events (organization_id, event_id);
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='users') THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_users_org_user
      ON public.users (organization_id, user_id);
  END IF;
END $$;
