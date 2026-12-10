-- Fix overly-broad RLS on product_analytics.
-- Original policy (017) allowed any authenticated user to read ALL orgs' rows.
-- This tightens SELECT to the caller's own organization(s) via user_org_ids(),
-- and INSERT to only allow writing to orgs the caller belongs to.

-- Drop the original broad policies
DROP POLICY IF EXISTS "Users can view their org analytics" ON product_analytics;
DROP POLICY IF EXISTS "Users can insert analytics" ON product_analytics;

-- Tightened SELECT: only rows for the caller's org(s)
CREATE POLICY "Users can view their org analytics"
ON product_analytics FOR SELECT
USING (
  auth.uid() IS NOT NULL
  AND organization_id IN (SELECT public.user_org_ids())
);

-- Tightened INSERT: can only insert into own org(s)
CREATE POLICY "Users can insert analytics"
ON product_analytics FOR INSERT
WITH CHECK (
  auth.uid() IS NOT NULL
  AND organization_id IN (SELECT public.user_org_ids())
);
