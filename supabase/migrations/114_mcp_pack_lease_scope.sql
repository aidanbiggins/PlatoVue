-- 114: the pack lease checks the scope key the builder actually writes.
--
-- 112's mcp_pack_next_org joined mcp_pack_cache on scope_key = 'default', a
-- key api/mcp-build.mjs never writes (it writes 'last_90d' and 'last_365d'),
-- so every active organization looked unbuilt and was rebuilt on every tick,
-- back to back, inside one invocation. Found on 2026-10-09 from production lease timestamps. Same function, one line changed. Idempotent.

CREATE OR REPLACE FUNCTION public.mcp_pack_next_org()
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_org uuid;
BEGIN
  INSERT INTO public.mcp_pack_runs (organization_id)
    SELECT DISTINCT a.organization_id
      FROM public.mcp_audit a JOIN public.organizations o ON o.id = a.organization_id
     WHERE a.created_at > now() - interval '7 days' AND o.deleted_at IS NULL
    ON CONFLICT DO NOTHING;
  SELECT r.organization_id INTO v_org
    FROM public.mcp_pack_runs r
    JOIN public.organizations o ON o.id = r.organization_id
    LEFT JOIN public.mcp_pack_cache c ON c.organization_id = r.organization_id AND c.scope_key = 'last_90d'
   WHERE o.deleted_at IS NULL
     AND (r.lease_until IS NULL OR r.lease_until < now())
     AND (r.last_error IS NULL OR r.last_finished_at IS NULL OR r.last_finished_at < now() - interval '5 minutes' OR r.requested_at > r.last_finished_at)
     AND (
       r.requested_at IS NOT NULL
       OR (
         EXISTS (SELECT 1 FROM public.mcp_audit a WHERE a.organization_id = r.organization_id AND a.created_at > now() - interval '7 days')
         AND (
           c.organization_id IS NULL
           OR c.built_at < now() - interval '1 hour'
           OR c.built_at < (SELECT max(g.completed_at) FROM public.gh_sync_state g
                             WHERE g.organization_id = r.organization_id AND g.resource = 'applications' AND g.status = 'completed')
         )
       )
     )
   ORDER BY (r.requested_at IS NOT NULL) DESC, c.built_at NULLS FIRST, r.last_finished_at NULLS FIRST, r.organization_id
   LIMIT 1
   FOR UPDATE OF r SKIP LOCKED;
  IF v_org IS NULL THEN RETURN NULL; END IF;
  UPDATE public.mcp_pack_runs SET lease_until = now() + interval '30 minutes', last_started_at = now(), last_error = NULL
   WHERE organization_id = v_org;
  RETURN v_org;
END;
$$;
REVOKE ALL ON FUNCTION public.mcp_pack_next_org() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_pack_next_org() TO service_role;
