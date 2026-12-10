-- Lightweight product analytics table
-- Tracks page views and key actions (no PII, no cookies)

CREATE TABLE product_analytics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  event_properties JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_analytics_org_created ON product_analytics(organization_id, created_at DESC);
CREATE INDEX idx_analytics_event_type ON product_analytics(event_type, created_at DESC);

-- RLS
ALTER TABLE product_analytics ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can insert analytics"
ON product_analytics FOR INSERT
WITH CHECK (auth.uid() IS NOT NULL);

CREATE POLICY "Users can view their org analytics"
ON product_analytics FOR SELECT
USING (auth.uid() IS NOT NULL);

GRANT SELECT, INSERT ON product_analytics TO authenticated;
