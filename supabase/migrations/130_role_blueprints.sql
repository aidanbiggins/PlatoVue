-- 130: saved Hiring Blueprints (docs/blueprint-plan-2026-10-21.md, D7/D8).
--
-- A saved blueprint is the role it plans (function, level, hires, start
-- date, confidence, any what-if edits) and a frozen copy of what the plan
-- said when it was saved, so plan vs actual compares against the plan as it
-- was, not one recomputed on newer data. Owner decision 2026-10-22: every
-- member of the organization sees the organization's blueprints; the author
-- or an admin changes or deletes one. A read-only link for a hiring manager
-- goes through report_shares (048) as kind 'blueprint', not this table.
--
-- Aggregates only: `summary` is src/shared/blueprintSummary.ts (no candidate
-- ids, no names). `req_id` links the blueprint to the req it became, set by
-- hand (D8).
--
-- Idempotent. Not applied automatically.

CREATE TABLE IF NOT EXISTS public.role_blueprints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  created_by uuid NOT NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  -- The page's inputs: { profile, hires, target, confidence, edits }.
  params jsonb NOT NULL CHECK (jsonb_typeof(params) = 'object'),
  -- The plan when saved (BlueprintSummary).
  summary jsonb NOT NULL CHECK (jsonb_typeof(summary) = 'object'),
  req_id text,
  linked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS role_blueprints_org_created_idx ON public.role_blueprints (organization_id, created_at DESC);

ALTER TABLE public.role_blueprints ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.role_blueprints FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.role_blueprints TO authenticated;
-- Who wrote it, and for which organization, never change.
GRANT UPDATE (name, params, summary, req_id, linked_at, updated_at) ON public.role_blueprints TO authenticated;

DROP POLICY IF EXISTS role_blueprints_select ON public.role_blueprints;
CREATE POLICY role_blueprints_select ON public.role_blueprints FOR SELECT TO authenticated
  USING (public.is_org_member(organization_id));

DROP POLICY IF EXISTS role_blueprints_insert ON public.role_blueprints;
CREATE POLICY role_blueprints_insert ON public.role_blueprints FOR INSERT TO authenticated
  WITH CHECK (created_by = (SELECT auth.uid()) AND public.is_org_member(organization_id));

DROP POLICY IF EXISTS role_blueprints_update ON public.role_blueprints;
CREATE POLICY role_blueprints_update ON public.role_blueprints FOR UPDATE TO authenticated
  USING (public.is_org_member(organization_id) AND (created_by = (SELECT auth.uid()) OR public.is_org_admin(organization_id)))
  WITH CHECK (public.is_org_member(organization_id) AND (created_by = (SELECT auth.uid()) OR public.is_org_admin(organization_id)));

DROP POLICY IF EXISTS role_blueprints_delete ON public.role_blueprints;
CREATE POLICY role_blueprints_delete ON public.role_blueprints FOR DELETE TO authenticated
  USING (public.is_org_member(organization_id) AND (created_by = (SELECT auth.uid()) OR public.is_org_admin(organization_id)));

COMMENT ON TABLE public.role_blueprints IS
  'Saved Hiring Blueprints: inputs + frozen aggregate summary (no candidate ids or names). Org members read; author or admin writes. 130.';
