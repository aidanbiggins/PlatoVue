-- 051: precomputed lane boundaries per org and table
--
-- `key_boundaries()` (050) sorts every key of the table, which takes ~4-5 s
-- on 500k events: fine once a night, not on every page load. This table
-- holds the result per organization and table; a nightly pg_cron job
-- refreshes it, and the migration computes the first set right away. The
-- browser reads its own org's rows (RLS) and falls back to sampling when a
-- row is missing or stale.

CREATE TABLE IF NOT EXISTS public.org_key_boundaries (
  organization_id uuid NOT NULL,
  table_name      text NOT NULL,
  boundaries      text[] NOT NULL,
  row_estimate    bigint NOT NULL DEFAULT 0,
  computed_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, table_name)
);

ALTER TABLE public.org_key_boundaries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS org_key_boundaries_select ON public.org_key_boundaries;
CREATE POLICY org_key_boundaries_select ON public.org_key_boundaries FOR SELECT
  USING (organization_id IN (SELECT public.user_org_ids()));

REVOKE ALL ON public.org_key_boundaries FROM PUBLIC;
REVOKE ALL ON public.org_key_boundaries FROM anon;
REVOKE ALL ON public.org_key_boundaries FROM authenticated;
GRANT SELECT ON public.org_key_boundaries TO authenticated;

-- Lane counts match the client's page size (10,000 rows) and its parallelism
-- (8 lanes at a time): events get up to 16 lanes, candidates up to 8.
CREATE OR REPLACE FUNCTION public.refresh_key_boundaries()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  org record;
  spec record;
  n bigint;
  lanes int;
BEGIN
  FOR org IN SELECT id FROM public.organizations LOOP
    FOR spec IN
      SELECT * FROM (VALUES ('events', 16), ('candidates', 8)) AS t(table_name, max_lanes)
    LOOP
      EXECUTE format('SELECT count(*) FROM public.%I WHERE organization_id = $1', spec.table_name)
        INTO n USING org.id;
      -- One lane per ~10k rows, at least 2, at most max_lanes.
      lanes := LEAST(spec.max_lanes, GREATEST(2, (n / 10000)::int));
      IF n < 20000 THEN
        DELETE FROM public.org_key_boundaries WHERE organization_id = org.id AND table_name = spec.table_name;
        CONTINUE;
      END IF;
      INSERT INTO public.org_key_boundaries (organization_id, table_name, boundaries, row_estimate, computed_at)
      VALUES (org.id, spec.table_name, public.key_boundaries(spec.table_name, org.id, lanes), n, now())
      ON CONFLICT (organization_id, table_name) DO UPDATE
        SET boundaries = EXCLUDED.boundaries,
            row_estimate = EXCLUDED.row_estimate,
            computed_at = EXCLUDED.computed_at;
    END LOOP;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_key_boundaries() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'refresh-key-boundaries') THEN
    PERFORM cron.unschedule('refresh-key-boundaries');
  END IF;
  PERFORM cron.schedule('refresh-key-boundaries', '40 3 * * *', 'select public.refresh_key_boundaries()');
END;
$$;

SELECT public.refresh_key_boundaries();
