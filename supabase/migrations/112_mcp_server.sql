-- 112: PlatoVue MCP server (docs/mcp-server-plan-2026-10-08.md, sections 3, 5, 7, 10).
--
-- A connected Claude reads a precomputed, PII-scrubbed fact pack per
-- organization, through the user's own token, so Row-Level Security applies.
-- This file holds everything the database owns: the pack cache (one row per
-- organization and scope; only the builder, the service role, writes), the
-- audit (who called which tool, never the payload), the organizations a user
-- ticked for an OAuth client (owner decision D3), the per-user rate limit in
-- SQL (D8: 120 calls an hour), and the builder's lease and schedule (D5: build
-- only for organizations with an MCP call in the last 7 days, at least hourly
-- and after a changed Greenhouse sync).
--
-- Idempotent. Not applied automatically. After applying, seed the vault
-- secret the scheduler needs (operator):
--   select vault.create_secret('https://app.platovue.com/api/mcp-build', 'mcp_build_url');
-- It reuses gh_cron_secret (041) as the shared cron secret. The kill switch
-- (MCP_DISABLED) is a Vercel environment variable, not part of this file.

-- 1. The pack cache ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mcp_pack_cache (
  organization_id  uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  scope_key        text NOT NULL,
  pack             jsonb NOT NULL,
  as_of            timestamptz NOT NULL,
  built_at         timestamptz NOT NULL DEFAULT now(),
  data_window_days integer,
  timezone         text NOT NULL DEFAULT 'UTC',
  builder_version  text NOT NULL,
  bytes            integer NOT NULL,
  PRIMARY KEY (organization_id, scope_key)
);
COMMENT ON TABLE public.mcp_pack_cache IS
  'Scrubbed AskFactPack per organization and scope; aggregates only, no candidate identifiers. Only the builder (service role) writes. 112.';
CREATE INDEX IF NOT EXISTS mcp_pack_cache_built_at_idx ON public.mcp_pack_cache (built_at);

ALTER TABLE public.mcp_pack_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mcp_pack_cache FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mcp_pack_cache TO authenticated;
DROP POLICY IF EXISTS mcp_pack_cache_select ON public.mcp_pack_cache;
CREATE POLICY mcp_pack_cache_select ON public.mcp_pack_cache
  FOR SELECT TO authenticated
  USING (public.is_org_member(organization_id));
-- No insert/update/delete for the API roles: only the builder (service role) writes.

-- 2. The audit ---------------------------------------------------------------
-- organization_id cascades with the organization: an audit row about a deleted
-- organization has nothing left to protect, and the visible trail is the
-- organization's own.
CREATE TABLE IF NOT EXISTS public.mcp_audit (
  id              bigserial PRIMARY KEY,
  user_id         uuid NOT NULL,
  organization_id uuid REFERENCES public.organizations (id) ON DELETE CASCADE,
  client_id       text,
  tool            text NOT NULL,
  as_of           timestamptz,
  status          text NOT NULL CHECK (status IN ('ok', 'denied', 'rate_limited', 'no_pack', 'error')),
  created_at      timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.mcp_audit IS
  'One row per MCP tool call: who, which organization, which tool, which pack clock. Never the question or the payload. 112.';
CREATE INDEX IF NOT EXISTS mcp_audit_org_created_idx ON public.mcp_audit (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS mcp_audit_user_created_idx ON public.mcp_audit (user_id, created_at DESC);

ALTER TABLE public.mcp_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mcp_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mcp_audit TO authenticated;
DROP POLICY IF EXISTS mcp_audit_select ON public.mcp_audit;
CREATE POLICY mcp_audit_select ON public.mcp_audit
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.is_super_admin()
    OR (organization_id IS NOT NULL AND public.is_org_admin(organization_id))
  );
-- Writes only through mcp_record_call / mcp_record_outcome (service role).

-- 3. Which organizations a user ticked for an OAuth client (D3) ---------------
CREATE TABLE IF NOT EXISTS public.mcp_client_organizations (
  user_id         uuid NOT NULL,
  client_id       text NOT NULL,
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, client_id, organization_id)
);
ALTER TABLE public.mcp_client_organizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mcp_client_organizations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.mcp_client_organizations TO authenticated;
DROP POLICY IF EXISTS mcp_client_organizations_select ON public.mcp_client_organizations;
CREATE POLICY mcp_client_organizations_select ON public.mcp_client_organizations
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS mcp_client_organizations_insert ON public.mcp_client_organizations;
CREATE POLICY mcp_client_organizations_insert ON public.mcp_client_organizations
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND organization_id IN (SELECT public.user_org_ids()));
DROP POLICY IF EXISTS mcp_client_organizations_delete ON public.mcp_client_organizations;
CREATE POLICY mcp_client_organizations_delete ON public.mcp_client_organizations
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

-- Replace the caller's ticked organizations for one client in one transaction.
-- SECURITY INVOKER on purpose: the table's own RLS policies stay the
-- authority, so the function can never do more than the caller could with
-- plain INSERT and DELETE; it only adds the clear error for a foreign
-- organization and the atomic replace. An empty list is rejected: "nothing
-- ticked" means "all my organizations" to the reader, so a consent page must
-- not be able to produce it by accident.
CREATE OR REPLACE FUNCTION public.mcp_set_client_organizations(p_client_id text, p_org_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE v_user uuid := (SELECT auth.uid());
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501'; END IF;
  IF p_client_id IS NULL OR btrim(p_client_id) = '' THEN RAISE EXCEPTION 'Client id required' USING ERRCODE = '22023'; END IF;
  IF p_org_ids IS NULL OR coalesce(array_length(p_org_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Choose at least one organization' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_org_ids) AS o(id) WHERE o.id IS NULL OR o.id NOT IN (SELECT public.user_org_ids())) THEN
    RAISE EXCEPTION 'Not a member of one of those organizations' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.mcp_client_organizations WHERE user_id = v_user AND client_id = p_client_id;
  INSERT INTO public.mcp_client_organizations (user_id, client_id, organization_id)
    SELECT DISTINCT v_user, p_client_id, o.id FROM unnest(p_org_ids) AS o(id);
END;
$$;
REVOKE ALL ON FUNCTION public.mcp_set_client_organizations(text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mcp_set_client_organizations(text, uuid[]) TO authenticated;

-- 4. The organizations a token covers ------------------------------------------
-- Called with the user's JWT. SECURITY INVOKER: reads through RLS. Only the
-- caller's own memberships, even for a super admin (the server asks a super
-- admin to name one organization; nothing aggregates across).
CREATE OR REPLACE FUNCTION public.mcp_user_organizations(p_client_id text)
RETURNS TABLE (organization_id uuid, name text, role text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT o.id, o.name, m.role
    FROM public.organization_members m
    JOIN public.organizations o ON o.id = m.organization_id
   WHERE m.user_id = (SELECT auth.uid())
     AND o.deleted_at IS NULL
     AND (
       NOT EXISTS (SELECT 1 FROM public.mcp_client_organizations c
                    WHERE c.user_id = (SELECT auth.uid()) AND c.client_id = p_client_id)
       OR EXISTS (SELECT 1 FROM public.mcp_client_organizations c
                   WHERE c.user_id = (SELECT auth.uid()) AND c.client_id = p_client_id AND c.organization_id = o.id)
     )
   ORDER BY o.name, o.id;
$$;
REVOKE ALL ON FUNCTION public.mcp_user_organizations(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mcp_user_organizations(text) TO authenticated;

-- 5. Audit writes and the rate limit --------------------------------------------
-- Called with the user's own JWT, so the serving function never holds the
-- service-role key. The user is auth.uid(), never a parameter. These functions
-- are the only way to write mcp_audit. A call naming an organization the
-- caller is not a member of is recorded as 'denied' with no organization (so a
-- foreign organization's admins and builder never see it) and returns 'denied'.
-- The rate limit counts the caller's 'ok' rows in the last hour (D8: 120); a
-- per-user advisory lock makes concurrent calls count each other.
CREATE OR REPLACE FUNCTION public.mcp_record_call(
  p_org uuid, p_client_id text, p_tool text, p_as_of timestamptz, p_limit integer DEFAULT 120)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := (SELECT auth.uid()); recent integer;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501'; END IF;
  IF p_tool IS NULL THEN RAISE EXCEPTION 'Tool required' USING ERRCODE = '22023'; END IF;
  IF p_org IS NOT NULL AND NOT public.is_org_member(p_org) THEN
    INSERT INTO public.mcp_audit (user_id, organization_id, client_id, tool, as_of, status)
      VALUES (v_user, NULL, p_client_id, p_tool, p_as_of, 'denied');
    RETURN 'denied';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('mcp_record_call:' || v_user::text, 0));
  SELECT count(*) INTO recent FROM public.mcp_audit
   WHERE user_id = v_user AND status = 'ok' AND created_at > now() - interval '1 hour';
  IF recent >= coalesce(p_limit, 120) THEN
    INSERT INTO public.mcp_audit (user_id, organization_id, client_id, tool, as_of, status)
      VALUES (v_user, p_org, p_client_id, p_tool, p_as_of, 'rate_limited');
    RETURN 'rate_limited';
  END IF;
  INSERT INTO public.mcp_audit (user_id, organization_id, client_id, tool, as_of, status)
    VALUES (v_user, p_org, p_client_id, p_tool, p_as_of, 'ok');
  RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public.mcp_record_call(uuid, text, text, timestamptz, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mcp_record_call(uuid, text, text, timestamptz, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.mcp_record_outcome(p_org uuid, p_client_id text, p_tool text, p_status text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := (SELECT auth.uid());
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501'; END IF;
  IF p_tool IS NULL OR p_status IS NULL OR p_status NOT IN ('denied', 'no_pack', 'error') THEN
    RAISE EXCEPTION 'Status must be denied, no_pack or error' USING ERRCODE = '22023';
  END IF;
  IF p_org IS NOT NULL AND NOT public.is_org_member(p_org) THEN
    INSERT INTO public.mcp_audit (user_id, organization_id, client_id, tool, status)
      VALUES (v_user, NULL, p_client_id, p_tool, 'denied');
    RETURN;
  END IF;
  INSERT INTO public.mcp_audit (user_id, organization_id, client_id, tool, status)
    VALUES (v_user, p_org, p_client_id, p_tool, p_status);
END;
$$;
REVOKE ALL ON FUNCTION public.mcp_record_outcome(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mcp_record_outcome(uuid, text, text, text) TO authenticated;

-- 6. The builder's bookkeeping: one organization per invocation, under a lease --
CREATE TABLE IF NOT EXISTS public.mcp_pack_runs (
  organization_id  uuid PRIMARY KEY REFERENCES public.organizations (id) ON DELETE CASCADE,
  lease_until      timestamptz,
  last_started_at  timestamptz,
  last_finished_at timestamptz,
  last_error       text,
  requested_at     timestamptz
);
ALTER TABLE public.mcp_pack_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mcp_pack_runs FROM PUBLIC, anon, authenticated;
-- Service role only.

-- Leases (30 minutes) the live organization that most needs a build. Eligible:
--  * asked for now (mcp_pack_request), or
--  * active (any mcp_audit row in the last 7 days, D5) AND stale: no 'default'
--    pack, the pack is over an hour old, or the pack is older than the latest
--    completed Greenhouse applications sync (gh_sync_state.completed_at).
-- An organization whose last build failed waits 5 minutes before the retry.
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
    LEFT JOIN public.mcp_pack_cache c ON c.organization_id = r.organization_id AND c.scope_key = 'default'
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

-- A tool found no pack: mark the organization wanted now (sorts first).
-- Callable with a member's JWT (the serving function holds no service key) or
-- by the service role (the builder). A user must be a member of the organization.
CREATE OR REPLACE FUNCTION public.mcp_pack_request(p_org uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (SELECT auth.uid()) IS NOT NULL AND NOT public.is_org_member(p_org) THEN
    RAISE EXCEPTION 'Not a member of that organization' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.mcp_pack_runs (organization_id, requested_at)
    SELECT o.id, now() FROM public.organizations o WHERE o.id = p_org AND o.deleted_at IS NULL
  ON CONFLICT (organization_id) DO UPDATE SET requested_at = now();
END;
$$;
REVOKE ALL ON FUNCTION public.mcp_pack_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mcp_pack_request(uuid) TO authenticated, service_role;

-- Clears the lease. A request that arrived after the build started stays wanted.
CREATE OR REPLACE FUNCTION public.mcp_pack_finish(p_org uuid, p_error text DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.mcp_pack_runs
     SET lease_until = NULL, last_finished_at = now(), last_error = p_error,
         requested_at = CASE WHEN requested_at > last_started_at THEN requested_at ELSE NULL END
   WHERE organization_id = p_org;
$$;
REVOKE ALL ON FUNCTION public.mcp_pack_finish(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_pack_finish(uuid, text) TO service_role;

-- 7. The schedule: every 10 minutes at minute 5, clear of the Greenhouse sync
-- and the open-req snapshots (both */10). The function is told nothing but 'scheduled'.
CREATE OR REPLACE FUNCTION public.mcp_scheduled_build()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE secret text; url text;
BEGIN
  SELECT decrypted_secret INTO secret FROM vault.decrypted_secrets WHERE name = 'gh_cron_secret';
  SELECT decrypted_secret INTO url FROM vault.decrypted_secrets WHERE name = 'mcp_build_url';
  IF secret IS NULL OR url IS NULL THEN
    RAISE WARNING 'mcp_scheduled_build: vault secrets gh_cron_secret / mcp_build_url not seeded';
    RETURN;
  END IF;
  PERFORM net.http_post(
    url := url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-gh-cron-secret', secret),
    body := jsonb_build_object('scheduled', true),
    timeout_milliseconds := 300000  -- the function budgets 300 s for one organization
  );
END;
$$;
REVOKE ALL ON FUNCTION public.mcp_scheduled_build() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'mcp-pack-build';
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
SELECT cron.schedule('mcp-pack-build', '5-55/10 * * * *', 'select public.mcp_scheduled_build()');

-- 8. Retention (D7): audit rows older than 90 days go, nightly at 03:35 UTC.
CREATE OR REPLACE FUNCTION public.prune_mcp_audit()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE removed integer;
BEGIN
  DELETE FROM public.mcp_audit WHERE created_at < now() - interval '90 days';
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$$;
REVOKE ALL ON FUNCTION public.prune_mcp_audit() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_mcp_audit() TO service_role;

DO $$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'prune-mcp-audit';
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
SELECT cron.schedule('prune-mcp-audit', '35 3 * * *', 'select public.prune_mcp_audit()');

NOTIFY pgrst, 'reload schema';
