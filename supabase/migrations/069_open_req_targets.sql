CREATE TABLE public.open_req_target_versions (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  req_id text NOT NULL CHECK (length(req_id) BETWEEN 1 AND 300),
  revision bigint NOT NULL CHECK (revision > 0),
  target_date date CHECK (target_date BETWEEN date '2000-01-01' AND date '2200-12-31'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  PRIMARY KEY (organization_id, req_id, revision)
);
ALTER TABLE public.open_req_target_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY open_req_targets_read ON public.open_req_target_versions FOR SELECT
  USING ((SELECT auth.uid()) IS NOT NULL AND organization_id IN (SELECT public.user_org_ids()));
REVOKE ALL ON public.open_req_target_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.open_req_target_versions TO authenticated;

CREATE FUNCTION public.read_open_req_targets(p_org uuid, p_req_ids text[])
RETURNS SETOF public.open_req_target_versions LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.user_org_ids() org_id WHERE org_id = p_org) THEN
    RAISE EXCEPTION 'Workspace membership required' USING ERRCODE = '42501';
  END IF;
  IF cardinality(p_req_ids) > 500 THEN RAISE EXCEPTION 'Read at most 500 requisitions' USING ERRCODE = '22023'; END IF;
  RETURN QUERY SELECT DISTINCT ON (target.req_id) target.* FROM public.open_req_target_versions target
    WHERE target.organization_id = p_org AND target.req_id = ANY(p_req_ids)
    ORDER BY target.req_id, target.revision DESC;
END;
$$;

CREATE FUNCTION public.save_open_req_target(p_org uuid, p_req_id text, p_expected_revision bigint, p_target_date date)
RETURNS public.open_req_target_versions LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE current_revision bigint; saved public.open_req_target_versions;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.user_org_ids() org_id WHERE org_id = p_org) THEN
    RAISE EXCEPTION 'Workspace membership required' USING ERRCODE = '42501';
  END IF;
  IF p_req_id IS NULL OR length(p_req_id) NOT BETWEEN 1 AND 300 OR p_expected_revision IS NULL OR p_expected_revision < 0
    OR (p_target_date IS NOT NULL AND (NOT isfinite(p_target_date) OR p_target_date NOT BETWEEN date '2000-01-01' AND date '2200-12-31')) THEN
    RAISE EXCEPTION 'Invalid target' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.requisitions WHERE organization_id = p_org AND req_id = p_req_id) THEN
    RAISE EXCEPTION 'Requisition is not in this workspace' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text || ':' || p_req_id, 0));
  SELECT coalesce(max(revision), 0) INTO current_revision FROM public.open_req_target_versions WHERE organization_id = p_org AND req_id = p_req_id;
  IF current_revision <> p_expected_revision THEN RAISE EXCEPTION 'Target changed; reload before saving' USING ERRCODE = '40001'; END IF;
  INSERT INTO public.open_req_target_versions(organization_id, req_id, revision, target_date, updated_by)
    VALUES (p_org, p_req_id, current_revision + 1, p_target_date, auth.uid()) RETURNING * INTO saved;
  RETURN saved;
END;
$$;
REVOKE ALL ON FUNCTION public.read_open_req_targets(uuid,text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.save_open_req_target(uuid,text,bigint,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.read_open_req_targets(uuid,text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_open_req_target(uuid,text,bigint,date) TO authenticated;
NOTIFY pgrst, 'reload schema';
