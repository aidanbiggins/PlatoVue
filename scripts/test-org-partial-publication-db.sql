\set ON_ERROR_STOP on
RESET ROLE;
BEGIN;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',false);
DO $$ DECLARE published jsonb; current_version bigint; BEGIN
  SELECT coalesce(max(revision),0) INTO current_version FROM public.org_structure_versions WHERE organization_id='00000000-0000-0000-0000-000000000001';
  published := public.publish_org_structure('00000000-0000-0000-0000-000000000001',current_version,
    '{"schemaVersion":2,"asOf":"2026-09-12","sourceName":"Synthetic partial chart","nodes":[{"id":"root","name":"Unmatched leader","parentId":null,"kind":"person"},{"id":"manager","name":"Synthetic Manager (On Leave)","parentId":"root","kind":"person"},{"id":"employee","name":"Unmatched employee","parentId":"manager","kind":"person"}],"matches":{"manager":["gh-hm-1"]}}');
  IF jsonb_array_length(published->'payload'->'nodes')<>3 THEN RAISE EXCEPTION 'Unmatched people were removed'; END IF;
  IF published->'payload'->'matches' <> '{"manager":["gh-hm-1"]}'::jsonb THEN RAISE EXCEPTION 'Partial matches changed'; END IF;
  IF published->'payload'->'nodes'->1->>'parentId' <> 'root' THEN RAISE EXCEPTION 'Unmatched ancestor link lost'; END IF;
  IF published->'payload'->'nodes'->1->>'name' <> 'Synthetic Manager (On Leave)' THEN RAISE EXCEPTION 'Display name altered'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
