CREATE TABLE IF NOT EXISTS public.org_structure_versions (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  revision bigint NOT NULL CHECK (revision > 0),
  published_at timestamptz NOT NULL DEFAULT now(),
  published_by uuid NOT NULL,
  payload jsonb NOT NULL,
  PRIMARY KEY (organization_id, revision)
);

ALTER TABLE public.org_structure_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_structure_read ON public.org_structure_versions FOR SELECT
  USING ((select auth.uid()) IS NOT NULL AND organization_id IN (SELECT public.user_org_ids()));
REVOKE ALL ON public.org_structure_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.org_structure_versions TO authenticated;

CREATE OR REPLACE FUNCTION public.read_org_structure(p_org uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT jsonb_build_object('revision', revision, 'published_at', published_at,
    'published_by', published_by, 'payload', payload)
  FROM public.org_structure_versions WHERE organization_id = p_org
  ORDER BY revision DESC LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.publish_org_structure(p_org uuid, p_expected_revision bigint, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  current_revision bigint;
  saved public.org_structure_versions;
  nodes jsonb;
  node_count integer;
  reachable_count integer;
  invalid_matches boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT (public.is_org_admin(p_org) OR public.is_super_admin()) THEN
    RAISE EXCEPTION 'Organization administrator required' USING ERRCODE = '42501';
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
    OR octet_length(p_payload::text) > 16000000
    OR coalesce(p_payload->>'schemaVersion','') NOT IN ('1','2')
    OR jsonb_typeof(p_payload->'schemaVersion') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_payload->'sourceName') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_payload->'nodes') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_payload->'matches') IS DISTINCT FROM 'object'
    OR (p_payload - ARRAY['schemaVersion','asOf','sourceName','nodes','matches']) <> '{}'::jsonb
    OR coalesce(length(btrim(p_payload->>'sourceName')), 0) NOT BETWEEN 1 AND 200
    OR coalesce(p_payload->>'asOf', '') !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION 'Invalid structure payload' USING ERRCODE = '22023';
  END IF;
  PERFORM (p_payload->>'asOf')::date;
  nodes := p_payload->'nodes';
  node_count := jsonb_array_length(nodes);
  IF node_count NOT BETWEEN 1 AND 25000 THEN
    RAISE EXCEPTION 'Expected 1 to 25000 chart entries' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(nodes) entry
    WHERE jsonb_typeof(entry) <> 'object'
      OR (entry - ARRAY['id','parentId','name','title','location','employeeId','email','kind']) <> '{}'::jsonb
      OR jsonb_typeof(entry->'id') IS DISTINCT FROM 'string'
      OR jsonb_typeof(entry->'name') IS DISTINCT FROM 'string'
      OR coalesce(length(btrim(entry->>'id')),0) NOT BETWEEN 1 AND 300
      OR coalesce(length(btrim(entry->>'name')),0) NOT BETWEEN 1 AND 300
      OR coalesce(entry->>'kind','') NOT IN ('person','vacancy','unknown')
      OR EXISTS (SELECT 1 FROM jsonb_each(entry) field WHERE field.key IN ('parentId','title','location','employeeId','email')
        AND (jsonb_typeof(field.value) NOT IN ('string','null') OR length(field.value #>> '{}') > 300))
  ) OR (SELECT count(DISTINCT entry->>'id') FROM jsonb_array_elements(nodes) entry) <> node_count THEN
    RAISE EXCEPTION 'Invalid or duplicate chart entries' USING ERRCODE = '22023';
  END IF;
  WITH RECURSIVE tree AS (
    SELECT entry->>'id' AS id, 0 AS depth FROM jsonb_array_elements(nodes) entry WHERE entry->>'parentId' IS NULL
    UNION ALL
    SELECT child->>'id', tree.depth + 1 FROM tree
      JOIN jsonb_array_elements(nodes) child ON child->>'parentId' = tree.id
      WHERE tree.depth < 99
  ) SELECT count(*) INTO reachable_count FROM tree;
  IF reachable_count <> node_count THEN
    RAISE EXCEPTION 'Missing parent, reporting cycle or hierarchy deeper than 100 levels' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_each(p_payload->'matches') match
      WHERE CASE WHEN p_payload->>'schemaVersion'='1' THEN jsonb_typeof(match.value) <> 'string'
        ELSE jsonb_typeof(match.value) <> 'array' OR match.value = '[]'::jsonb END
  ) THEN
    RAISE EXCEPTION 'Invalid account match format' USING ERRCODE = '22023';
  END IF;
  WITH people AS MATERIALIZED (
    SELECT entry->>'id' AS node_id FROM jsonb_array_elements(nodes) entry WHERE entry->>'kind'='person'
  ), accounts AS MATERIALIZED (
    SELECT match.key AS node_id, account AS value, account #>> '{}' AS user_id
    FROM jsonb_each(p_payload->'matches') match
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(match.value)='array' THEN match.value ELSE jsonb_build_array(match.value) END) account
  ), workspace_accounts AS MATERIALIZED (
    SELECT DISTINCT user_id FROM public.users WHERE organization_id=p_org
  ) SELECT EXISTS (
    SELECT node_id FROM accounts EXCEPT SELECT node_id FROM people
  ) OR EXISTS (
    SELECT user_id FROM accounts EXCEPT SELECT user_id FROM workspace_accounts
  ) OR EXISTS (
    SELECT 1 FROM accounts WHERE jsonb_typeof(value)<>'string'
  ) OR EXISTS (SELECT user_id FROM accounts GROUP BY user_id HAVING count(*)>1) INTO invalid_matches;
  IF invalid_matches THEN
    RAISE EXCEPTION 'Invalid or duplicate matched identity' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text, 641));
  SELECT coalesce(max(revision),0) INTO current_revision FROM public.org_structure_versions WHERE organization_id = p_org;
  IF p_expected_revision IS NULL OR p_expected_revision <> current_revision THEN
    RAISE EXCEPTION 'Structure revision conflict' USING ERRCODE = '40001';
  END IF;
  INSERT INTO public.org_structure_versions(organization_id, revision, published_by, payload)
    VALUES (p_org, current_revision + 1, auth.uid(), p_payload) RETURNING * INTO saved;
  RETURN jsonb_build_object('revision', saved.revision, 'published_at', saved.published_at,
    'published_by', saved.published_by, 'payload', saved.payload);
END;
$$;

REVOKE ALL ON FUNCTION public.read_org_structure(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.publish_org_structure(uuid, bigint, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.read_org_structure(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.publish_org_structure(uuid, bigint, jsonb) TO authenticated;
