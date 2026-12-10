CREATE OR REPLACE FUNCTION public.list_open_req_snapshots(p_org uuid)
RETURNS TABLE(id uuid,captured_at timestamptz,structure_revision bigint,rule_version text,record_count integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT id,captured_at,structure_revision,rule_version,jsonb_array_length(records)
  FROM public.open_req_snapshots WHERE organization_id=p_org ORDER BY captured_at DESC,id LIMIT 365;
$$;
REVOKE ALL ON FUNCTION public.list_open_req_snapshots(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_open_req_snapshots(uuid) TO authenticated;
