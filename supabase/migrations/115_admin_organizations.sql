-- 115: the super-admin Organizations page.
--
-- One function, admin_organizations_overview(), returns one row per
-- organization (live and deleted) with what each has connected: members and
-- admins, Greenhouse and its last completed sync, row counts, the data window
-- and timezone, the benchmark and people-names settings, connector (MCP)
-- activity, and when the row snapshot and packs were last built. Only a super
-- admin may call it, and every call writes an audit row (admin_audit), as the
-- benchmarks staff view does. Aggregates only: no requisition title, no
-- candidate row, no person's name leaves this function.
--
-- Idempotent. Not applied automatically.

-- 1. The audit of staff views ---------------------------------------------------
-- benchmark_audit's action column is CHECK-constrained to its own actions, so
-- staff views of other pages get their own table with the same shape and RLS.
CREATE TABLE IF NOT EXISTS public.admin_audit (
  id         bigserial PRIMARY KEY,
  user_id    uuid NOT NULL,
  action     text NOT NULL,
  details    jsonb,
  at         timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.admin_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.admin_audit TO authenticated;
DROP POLICY IF EXISTS admin_audit_select ON public.admin_audit;
CREATE POLICY admin_audit_select ON public.admin_audit
  FOR SELECT TO authenticated USING (public.is_super_admin());
CREATE INDEX IF NOT EXISTS idx_admin_audit_at ON public.admin_audit (at DESC);

-- 2. The overview ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_organizations_overview()
RETURNS TABLE (
  organization_id       uuid,
  name                  text,
  created_at            timestamptz,
  deleted_at            timestamptz,
  members               integer,
  admins                integer,
  has_greenhouse        boolean,
  greenhouse_last_sync  timestamptz,
  requisitions          integer,
  candidates            integer,
  events                integer,
  data_window_days      integer,
  timezone              text,
  benchmarks_opt_in     boolean,
  mcp_show_people_names boolean,
  mcp_calls_30d         integer,
  mcp_last_call         timestamptz,
  mcp_snapshot_built_at timestamptz,
  mcp_pack_built_at     timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Only super admins can list organizations' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.admin_audit (user_id, action, details)
    VALUES ((SELECT auth.uid()), 'view_organizations',
            jsonb_build_object('organizations', (SELECT count(*) FROM public.organizations)));
  RETURN QUERY
    WITH members AS (
      SELECT m.organization_id,
             count(*)::integer AS members,
             count(*) FILTER (WHERE m.role = 'admin')::integer AS admins
        FROM public.organization_members m GROUP BY m.organization_id
    ),
    sync AS (
      SELECT g.organization_id, max(g.completed_at) AS last_sync
        FROM public.gh_sync_state g WHERE g.status = 'completed' GROUP BY g.organization_id
    ),
    reqs AS (SELECT r.organization_id, count(*)::integer AS n FROM public.requisitions r GROUP BY r.organization_id),
    cands AS (SELECT c.organization_id, count(*)::integer AS n FROM public.candidates c GROUP BY c.organization_id),
    evs AS (SELECT e.organization_id, count(*)::integer AS n FROM public.events e GROUP BY e.organization_id),
    mcp AS (
      SELECT a.organization_id,
             count(*) FILTER (WHERE a.created_at > now() - interval '30 days')::integer AS calls_30d,
             max(a.created_at) AS last_call
        FROM public.mcp_audit a WHERE a.organization_id IS NOT NULL GROUP BY a.organization_id
    ),
    packs AS (SELECT p.organization_id, max(p.built_at) AS built_at FROM public.mcp_pack_cache p GROUP BY p.organization_id)
    SELECT o.id,
           o.name,
           o.created_at,
           o.deleted_at,
           coalesce(mem.members, 0),
           coalesce(mem.admins, 0),
           EXISTS (SELECT 1 FROM public.gh_integrations gi WHERE gi.organization_id = o.id),
           sync.last_sync,
           coalesce(reqs.n, 0),
           coalesce(cands.n, 0),
           coalesce(evs.n, 0),
           CASE WHEN jsonb_typeof(os.config -> 'dataWindowDays') = 'number' THEN (os.config ->> 'dataWindowDays')::integer ELSE NULL END,
           nullif(os.config ->> 'timezone', ''),
           o.benchmarks_opt_in,
           o.mcp_show_people_names,
           coalesce(mcp.calls_30d, 0),
           mcp.last_call,
           snap.built_at,
           packs.built_at
      FROM public.organizations o
      LEFT JOIN members mem ON mem.organization_id = o.id
      LEFT JOIN sync ON sync.organization_id = o.id
      LEFT JOIN reqs ON reqs.organization_id = o.id
      LEFT JOIN cands ON cands.organization_id = o.id
      LEFT JOIN evs ON evs.organization_id = o.id
      LEFT JOIN public.organization_settings os ON os.organization_id = o.id
      LEFT JOIN mcp ON mcp.organization_id = o.id
      LEFT JOIN public.mcp_row_snapshot_heads snap ON snap.organization_id = o.id
      LEFT JOIN packs ON packs.organization_id = o.id
     ORDER BY o.deleted_at NULLS FIRST, mcp.last_call DESC NULLS LAST, o.created_at DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_organizations_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_organizations_overview() TO authenticated;
