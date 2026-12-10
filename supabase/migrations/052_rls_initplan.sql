-- 052: evaluate auth.uid() once per query in the row-level-security policies
--
-- `auth.uid() IS NOT NULL` written directly in a policy is inlined into the
-- per-row filter, so a 10,000-row page re-parses the JWT claims 10,000
-- times. Measured as an org member on a quiet database (2026-09-09):
--
--   events     limit 10000   442 ms  ->    8 ms
--   candidates limit 10000  2050 ms  ->   12 ms
--
-- Wrapping the call as `(select auth.uid())` turns it into an InitPlan that
-- runs once. The org membership check was already a hashed sub-plan and is
-- unchanged. Semantics are identical: the caller must be signed in and a
-- member of the row's organization.

-- ============================================
-- SELECT policies
-- ============================================

ALTER POLICY candidates_select ON public.candidates
  USING (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

ALTER POLICY events_select ON public.events
  USING (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

ALTER POLICY requisitions_select ON public.requisitions
  USING (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

ALTER POLICY users_select ON public.users
  USING (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

ALTER POLICY snapshots_select ON public.data_snapshots
  USING (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

ALTER POLICY snap_cand_select ON public.snapshot_candidates
  USING (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

ALTER POLICY snap_events_select ON public.snapshot_events
  USING (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

ALTER POLICY snap_req_select ON public.snapshot_requisitions
  USING (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

ALTER POLICY org_members_select ON public.organization_members
  USING (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

ALTER POLICY org_select ON public.organizations
  USING (((select auth.uid()) IS NOT NULL) AND id IN (SELECT public.user_org_ids()));

-- Correlated per-row membership lookup -> the shared helper (hashed once).
ALTER POLICY gh_interview_names_select ON public.gh_interview_names
  USING (organization_id IN (SELECT public.user_org_ids()));

-- ============================================
-- INSERT checks (the CSV import path writes thousands of rows per statement)
-- ============================================

ALTER POLICY candidates_insert ON public.candidates
  WITH CHECK (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

ALTER POLICY events_insert ON public.events
  WITH CHECK (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

ALTER POLICY requisitions_insert ON public.requisitions
  WITH CHECK (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

ALTER POLICY users_insert ON public.users
  WITH CHECK (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

ALTER POLICY snapshots_insert ON public.data_snapshots
  WITH CHECK (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

ALTER POLICY snap_cand_insert ON public.snapshot_candidates
  WITH CHECK (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

ALTER POLICY snap_events_insert ON public.snapshot_events
  WITH CHECK (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

ALTER POLICY snap_req_insert ON public.snapshot_requisitions
  WITH CHECK (((select auth.uid()) IS NOT NULL) AND organization_id IN (SELECT public.user_org_ids()));

-- ============================================
-- Statement timeout for signed-in readers
-- ============================================
-- 8 s cancelled 10k-row pages whenever the database was busy, and a
-- cancelled page is pure wasted work that the client then retries. 20 s
-- lets a slow page finish; the client still halves its page size after a
-- timeout, so a genuinely overloaded database degrades instead of failing.
ALTER ROLE authenticated SET statement_timeout = '20s';
