\set ON_ERROR_STOP on
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF; END $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
CREATE TABLE public.organizations(id uuid PRIMARY KEY);
CREATE TABLE public.test_members(organization_id uuid, user_id uuid, admin boolean);
CREATE TABLE public.users(organization_id uuid, user_id text);
CREATE FUNCTION public.user_org_ids() RETURNS SETOF uuid LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ SELECT organization_id FROM test_members WHERE user_id = auth.uid() $$;
CREATE FUNCTION public.is_org_admin(target uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ SELECT EXISTS(SELECT 1 FROM test_members WHERE organization_id=target AND user_id=auth.uid() AND admin) $$;
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
GRANT USAGE ON SCHEMA public, auth TO authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
INSERT INTO organizations VALUES ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002');
INSERT INTO test_members VALUES
  ('00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',true),
  ('00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',false),
  ('00000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000003',true);
INSERT INTO users VALUES ('00000000-0000-0000-0000-000000000001','gh-hm-1');
\ir ../supabase/migrations/064_org_structure.sql
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',false);
SELECT public.publish_org_structure('00000000-0000-0000-0000-000000000001',0,
  '{"schemaVersion":1,"asOf":"2026-09-12","sourceName":"Synthetic test","nodes":[{"id":"root","name":"Example Leader","parentId":null,"kind":"person"}],"matches":{"root":"gh-hm-1"}}');
DO $$
DECLARE payload jsonb := public.read_org_structure('00000000-0000-0000-0000-000000000001')->'payload';
BEGIN
  BEGIN
    PERFORM public.publish_org_structure('00000000-0000-0000-0000-000000000001',0,payload);
    RAISE EXCEPTION 'Expected revision conflict';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  BEGIN
    PERFORM public.publish_org_structure('00000000-0000-0000-0000-000000000001',1,jsonb_set(payload,'{nodes,0,parentId}','"root"'));
    RAISE EXCEPTION 'Expected cycle rejection';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.publish_org_structure('00000000-0000-0000-0000-000000000001',1,jsonb_set(payload,'{nodes,0,parentId}','"missing"'));
    RAISE EXCEPTION 'Expected missing parent rejection';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.publish_org_structure('00000000-0000-0000-0000-000000000001',1,jsonb_set(payload,'{matches,root}','"other-org-person"'));
    RAISE EXCEPTION 'Expected identity rejection';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.publish_org_structure('00000000-0000-0000-0000-000000000001',1,payload || '{"candidateNames":["must not save"]}');
    RAISE EXCEPTION 'Expected unexpected field rejection';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',false);
DO $$ BEGIN
  IF public.read_org_structure('00000000-0000-0000-0000-000000000001')->>'revision' <> '1' THEN RAISE EXCEPTION 'Member read failed'; END IF;
  BEGIN
    PERFORM public.publish_org_structure('00000000-0000-0000-0000-000000000001',1,'{}');
    RAISE EXCEPTION 'Expected admin-only publication';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    DELETE FROM public.org_structure_versions;
    RAISE EXCEPTION 'Expected immutable versions';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',false);
DO $$ BEGIN
  IF public.read_org_structure('00000000-0000-0000-0000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'Cross-org data exposed'; END IF;
  BEGIN
    PERFORM public.publish_org_structure('00000000-0000-0000-0000-000000000001',1,'{}');
    RAISE EXCEPTION 'Expected cross-org write rejection';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
INSERT INTO users VALUES ('00000000-0000-0000-0000-000000000001','gh-hm-2');
INSERT INTO users SELECT '00000000-0000-0000-0000-000000000001'::uuid,'scale-account-' || position || '-' || account_kind FROM generate_series(1,10000) position CROSS JOIN (VALUES ('primary'),('secondary')) kinds(account_kind);
SET statement_timeout='5s';
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',false);
DO $$
DECLARE payload jsonb := public.read_org_structure('00000000-0000-0000-0000-000000000001')->'payload'; saved jsonb; large_nodes jsonb; large_matches jsonb;
BEGIN
  payload := jsonb_set(jsonb_set(payload,'{schemaVersion}','2'),'{matches}','{"root":["gh-hm-1","gh-hm-2"]}');
  saved := public.publish_org_structure('00000000-0000-0000-0000-000000000001',1,payload);
  IF jsonb_array_length(saved->'payload'->'matches'->'root') <> 2 THEN RAISE EXCEPTION 'Multiple accounts were lost'; END IF;
  BEGIN
    PERFORM public.publish_org_structure('00000000-0000-0000-0000-000000000001',2,jsonb_set(payload,'{matches}','{"root":["gh-hm-1","gh-hm-1"]}'));
    RAISE EXCEPTION 'Expected duplicate account rejection';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.publish_org_structure('00000000-0000-0000-0000-000000000001',2,jsonb_set(payload,'{matches}','{"root":["gh-hm-1","other-workspace-id"]}'));
    RAISE EXCEPTION 'Expected cross-workspace account rejection';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  SELECT jsonb_agg(jsonb_build_object('id',position::text,'name','Synthetic Person ' || position,'kind','person','parentId',CASE WHEN position=1 THEN NULL ELSE '1' END)) INTO large_nodes FROM generate_series(1,10000) position;
  SELECT jsonb_object_agg(position::text,jsonb_build_array('scale-account-' || position || '-primary','scale-account-' || position || '-secondary')) INTO large_matches FROM generate_series(1,10000) position;
  saved := public.publish_org_structure('00000000-0000-0000-0000-000000000001',2,jsonb_set(jsonb_set(payload,'{nodes}',large_nodes),'{matches}',large_matches));
  IF jsonb_array_length(saved->'payload'->'nodes') <> 10000 THEN RAISE EXCEPTION 'Large structure was truncated'; END IF;
  IF (SELECT count(*) FROM jsonb_each(saved->'payload'->'matches')) <> 10000 THEN RAISE EXCEPTION 'Large account mapping was truncated'; END IF;
END $$;
SELECT 'Org Structure: publication, multi-account matching, 10000-node scale, revision, graph, privacy and tenant-boundary checks passed' AS result;
