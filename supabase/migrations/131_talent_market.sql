-- 131: the talent market beside a Hiring Blueprint (pilot, owner 2026-10-22:
-- People Data Labs + BLS, shown to every organization).
--
-- The server route api/talent-market.mjs reads public BLS OEWS figures and,
-- when PDL_API_KEY is set, a People Data Labs pool count, for one role and
-- place at a time. It runs as the signed-in user, so everything here is under
-- Row-Level Security.
--
--   talent_market_choices  which BLS metro an office is in, and which federal
--                          occupation (SOC) a job title is: the page suggests
--                          one by name; an admin's pick becomes the org's.
--   talent_market_cache    the figures fetched, per org (a title and place say
--                          what a company is hiring for, so nothing is shared
--                          across organizations). Aggregates only: counts and
--                          wages, never a person's record.
--   pdl_credit_ledger      one row per PDL credit spent, so the pilot cannot
--                          spend past the free plan's 100 a month. Written only
--                          through claim_pdl_credit.
--
-- Idempotent. Not applied automatically.

CREATE TABLE IF NOT EXISTS public.talent_market_choices (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('place', 'occupation')),
  -- The office name as the ATS records it, or the normalized job title.
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 200),
  -- A BLS OEWS area code (7 digits) or SOC code (6 digits), and its BLS name.
  code text NOT NULL CHECK (code ~ '^[0-9]{6,7}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, kind, key)
);

ALTER TABLE public.talent_market_choices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.talent_market_choices FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.talent_market_choices TO authenticated;

DROP POLICY IF EXISTS talent_market_choices_select ON public.talent_market_choices;
CREATE POLICY talent_market_choices_select ON public.talent_market_choices FOR SELECT TO authenticated
  USING (public.is_org_member(organization_id));

DROP POLICY IF EXISTS talent_market_choices_write ON public.talent_market_choices;
CREATE POLICY talent_market_choices_write ON public.talent_market_choices FOR ALL TO authenticated
  USING (public.is_org_admin(organization_id))
  WITH CHECK (public.is_org_admin(organization_id) AND updated_by = (SELECT auth.uid()));

CREATE TABLE IF NOT EXISTS public.talent_market_cache (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('bls', 'pdl')),
  query_key text NOT NULL CHECK (char_length(query_key) BETWEEN 1 AND 400),
  result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object'),
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, source, query_key)
);

ALTER TABLE public.talent_market_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.talent_market_cache FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.talent_market_cache TO authenticated;

DROP POLICY IF EXISTS talent_market_cache_select ON public.talent_market_cache;
CREATE POLICY talent_market_cache_select ON public.talent_market_cache FOR SELECT TO authenticated
  USING (public.is_org_member(organization_id));

DROP POLICY IF EXISTS talent_market_cache_insert ON public.talent_market_cache;
CREATE POLICY talent_market_cache_insert ON public.talent_market_cache FOR INSERT TO authenticated
  WITH CHECK (public.is_org_member(organization_id));

DROP POLICY IF EXISTS talent_market_cache_update ON public.talent_market_cache;
CREATE POLICY talent_market_cache_update ON public.talent_market_cache FOR UPDATE TO authenticated
  USING (public.is_org_member(organization_id))
  WITH CHECK (public.is_org_member(organization_id));

CREATE TABLE IF NOT EXISTS public.pdl_credit_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  spent_by uuid NOT NULL,
  spent_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pdl_credit_ledger_spent_at_idx ON public.pdl_credit_ledger (spent_at);

ALTER TABLE public.pdl_credit_ledger ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pdl_credit_ledger FROM PUBLIC, anon, authenticated;

-- Claims one PDL credit for this organization if the whole pilot has spent
-- fewer than 90 this calendar month (UTC): the free plan's 100, less 10 kept
-- for checks by hand. An operating guard, not a metric. Serialized, so two
-- requests cannot both take the last credit.
CREATE OR REPLACE FUNCTION public.claim_pdl_credit(p_organization_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  spent integer;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.is_org_member(p_organization_id) THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('pdl_credit_ledger'));
  SELECT count(*) INTO spent FROM public.pdl_credit_ledger
    WHERE spent_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  IF spent >= 90 THEN
    RETURN false;
  END IF;
  INSERT INTO public.pdl_credit_ledger (organization_id, spent_by) VALUES (p_organization_id, (SELECT auth.uid()));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_pdl_credit(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_pdl_credit(uuid) TO authenticated;

COMMENT ON TABLE public.talent_market_choices IS 'Talent market pilot: office → BLS metro and title → SOC picks. Members read; admins write. 131.';
COMMENT ON TABLE public.talent_market_cache IS 'Talent market pilot: fetched BLS/PDL aggregates per organization (no person records). Members read and write their own org. 131.';
COMMENT ON TABLE public.pdl_credit_ledger IS 'Talent market pilot: PDL credits spent; written only by claim_pdl_credit (90 a month across the pilot). 131.';
