\set ON_ERROR_STOP on

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
END;
$$;

CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
GRANT USAGE ON SCHEMA auth TO authenticated;

CREATE TABLE public.organization_members (
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'member')),
  PRIMARY KEY (organization_id, user_id)
);

CREATE FUNCTION public.user_org_ids() RETURNS SETOF uuid
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $$
  SELECT organization_id FROM organization_members WHERE user_id = auth.uid();
$$;
CREATE FUNCTION public.is_org_admin(org_id uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM organization_members
    WHERE organization_id = org_id AND user_id = auth.uid() AND role = 'admin'
  );
$$;

ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.organization_members TO authenticated;
CREATE POLICY members_write ON public.organization_members FOR INSERT
  WITH CHECK (user_id = auth.uid());
CREATE POLICY org_members_insert ON public.organization_members FOR INSERT
  WITH CHECK (public.is_org_admin(organization_id));
CREATE POLICY org_members_select ON public.organization_members FOR SELECT
  USING (organization_id IN (SELECT public.user_org_ids()));

CREATE TABLE public.requisitions (
  organization_id uuid NOT NULL,
  req_id text NOT NULL,
  req_number text,
  req_title text,
  opened_at timestamptz,
  first_opening_opened_at timestamptz,
  openings_count int
);
ALTER TABLE public.requisitions ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.requisitions TO authenticated;
CREATE POLICY requisitions_select ON public.requisitions FOR SELECT
  USING (organization_id IN (SELECT public.user_org_ids()));
CREATE VIEW public.requisition_open_date_drift AS
  SELECT organization_id, req_id, req_title FROM public.requisitions;
GRANT SELECT ON public.requisition_open_date_drift TO authenticated;

INSERT INTO organization_members VALUES
  ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'admin'),
  ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'member');
INSERT INTO requisitions (organization_id, req_id, req_title) VALUES
  ('10000000-0000-0000-0000-000000000001', 'own-req', 'Own organization'),
  ('10000000-0000-0000-0000-000000000002', 'other-req', 'Other organization');

\ir ../migrations/058_tenant_boundary_followup.sql

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000002', true);

DO $$
BEGIN
  BEGIN
    INSERT INTO public.organization_members VALUES
      ('10000000-0000-0000-0000-000000000002', auth.uid(), 'admin');
    RAISE EXCEPTION 'FAILED: self-enrollment was permitted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    INSERT INTO public.organization_members VALUES
      ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003', 'admin');
    RAISE EXCEPTION 'FAILED: member added another administrator';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  IF (SELECT count(*) FROM public.requisition_open_date_drift) <> 1 THEN
    RAISE EXCEPTION 'FAILED: view did not isolate the organization';
  END IF;
  IF EXISTS (SELECT 1 FROM public.requisition_open_date_drift WHERE req_id = 'other-req') THEN
    RAISE EXCEPTION 'FAILED: other organization was visible';
  END IF;
END;
$$;

SELECT set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000001', true);
INSERT INTO public.organization_members VALUES
  ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003', 'member');

SELECT set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-900000093004', true);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.requisition_open_date_drift) THEN
    RAISE EXCEPTION 'FAILED: unaffiliated user can read the view';
  END IF;
END;
$$;

RESET ROLE;
ROLLBACK;
